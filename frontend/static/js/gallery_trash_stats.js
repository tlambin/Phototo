// ==================== CORBEILLE ====================

const _trashViewState = {
    layout: localStorage.getItem('phototo_trash_layout') || 'GRID',
    size: localStorage.getItem('phototo_trash_size') || 'MD',
    cache: [],
    total: 0,
    hasMore: false,
    retentionDays: 30,
    renderLimit: 48,
    lastSig: '',
};
let selectedTrashPaths = new Set();
let lastClickedTrashIdx = null;
let _trashLastSorted = [];

function syncTrashLayoutSizeButtons() {
    ['GRID', 'MASONRY', 'LIST'].forEach(l => {
        const b = document.getElementById(`trash-layout-btn-${l}`);
        if (b) {
            b.classList.toggle('nav-item-active', l === _trashViewState.layout);
            b.classList.toggle('ui-pill', l !== _trashViewState.layout);
        }
    });
    const sl = document.getElementById('trash-size-slider');
    if (sl) {
        sl.value = String(typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(_trashViewState.size) : 3);
        if (typeof syncSizeSliderTrack === 'function') syncSizeSliderTrack(sl);
    }
    if (typeof syncListColsUI === 'function' && typeof getListColsPref === 'function') {
        syncListColsUI('trash-list-cols-wrap', _trashViewState.layout === 'LIST', getListColsPref('trash', 2));
    }
}

function setTrashLayout(layout) {
    _trashViewState.layout = ['GRID', 'MASONRY', 'LIST'].includes(layout) ? layout : 'GRID';
    _trashViewState.renderLimit = 48;
    localStorage.setItem('phototo_trash_layout', _trashViewState.layout);
    syncTrashLayoutSizeButtons();
    renderTrashFromCache();
}

function setTrashSize(size) {
    _trashViewState.size = String(typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(size) : 3);
    _trashViewState.renderLimit = 48;
    localStorage.setItem('phototo_trash_size', _trashViewState.size);
    syncTrashLayoutSizeButtons();
    renderTrashFromCache();
}

function toggleTrashSortOrder() {
    _toggleSortOrderInput('trash-sort-order', 'trash-sort-dir-btn', 'trash-sort-arrow', onTrashControlsChanged);
}

function onTrashControlsChanged() {
    _trashViewState.renderLimit = 48;
    if (_trashViewState.hasMore && typeof loadTrashTab === 'function') {
        loadTrashTab(false);
        return;
    }
    renderTrashFromCache();
}

async function showMoreTrashItems(showAll = false) {
    if (!showAll && _trashViewState.hasMore && (_trashViewState.renderLimit >= _trashViewState.cache.length)) {
        await loadTrashTab(true);
        return;
    }
    const total = (_trashLastSorted || []).length;
    if (showAll && _trashViewState.hasMore) {
        await loadTrashTab(true, true);
        return;
    }
    _trashViewState.renderLimit = showAll
        ? Math.max(48, total)
        : Number(_trashViewState.renderLimit || 48) + 48;
    renderTrashFromCache();
}

document.addEventListener('DOMContentLoaded', syncTrashLayoutSizeButtons);

function _getTrashGridColsClass() {
    const { layout, size } = _trashViewState;
    const lvl = typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(size) : 3;
    if (layout === 'LIST') {
        if (typeof getListGridClassForCols === 'function' && typeof getListColsPref === 'function') {
            return getListGridClassForCols(getListColsPref('trash', 2), 'group-grid', 'gap-2.5');
        }
        return 'group-grid grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5';
    }
    if (layout === 'MASONRY') {
        const sizeCls = lvl <= 2 ? 'masonry-sm' : (lvl >= 4 ? 'masonry-lg' : '');
        return `group-grid masonry-grid ${sizeCls}`.trim();
    }
    if (lvl <= 1) return 'group-grid grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 gap-2';
    if (lvl === 2) return 'group-grid grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8 gap-2.5';
    if (lvl === 4) return 'group-grid grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-3 gap-5';
    if (lvl >= 5) return 'group-grid grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-2 gap-6';
    return 'group-grid grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4';
}

function _getTrashMasonryColumnCount() {
    const w = window.innerWidth || 1280;
    const lvl = typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(_trashViewState.size) : 3;
    if (lvl <= 1) return w >= 1280 ? 10 : (w >= 768 ? 8 : 4);
    if (lvl === 2) return w >= 1280 ? 8 : (w >= 768 ? 6 : 3);
    if (lvl === 4) return w >= 1280 ? 3 : (w >= 768 ? 2 : 1);
    if (lvl >= 5) return w >= 768 ? 2 : 1;
    return w >= 1280 ? 5 : (w >= 768 ? 4 : 2);
}

function updateTrashBatchBar() {
    const bar = document.getElementById('trash-batch-bar');
    const grid = document.getElementById('trash-grid');
    const visible = currentTab === 'trash' && selectedTrashPaths.size > 0;
    if (bar) {
        bar.classList.toggle('hidden', !visible);
        const cntEl = document.getElementById('trash-batch-count');
        if (cntEl) cntEl.textContent = `${selectedTrashPaths.size} sélectionné(s)`;
    }
    if (grid) grid.classList.toggle('selection-active', visible);
    const galHasSel = selectedGalleryPaths.size > 0 && currentTab !== 'trash';
    document.body.classList.toggle('has-batch-bar', visible || galHasSel);
    syncBatchBarBounds();
}

function toggleTrashItemSelect(sortedIdx, event) {
    if (event) event.stopPropagation();
    const list = _trashLastSorted || [];
    const target = list[sortedIdx];
    if (!target || !target.source_path) return;

    const shouldSelect = !selectedTrashPaths.has(target.source_path);
    const isShift = Boolean(event && event.shiftKey && lastClickedTrashIdx !== null && lastClickedTrashIdx < list.length);
    if (isShift) {
        const start = Math.min(lastClickedTrashIdx, sortedIdx);
        const end = Math.max(lastClickedTrashIdx, sortedIdx);
        for (let i = start; i <= end; i++) {
            const p = list[i]?.source_path;
            if (!p) continue;
            if (shouldSelect) selectedTrashPaths.add(p);
            else selectedTrashPaths.delete(p);
        }
        lastClickedTrashIdx = sortedIdx;
        renderTrashFromCache();
        return;
    }

    if (shouldSelect) selectedTrashPaths.add(target.source_path);
    else selectedTrashPaths.delete(target.source_path);
    lastClickedTrashIdx = sortedIdx;

    const tile = document.querySelector(`#trash-grid [data-trash-idx="${sortedIdx}"]`);
    if (tile) {
        const isList = _trashViewState.layout === 'LIST';
        tile.classList.toggle(isList ? 'tile-selected-list' : 'tile-selected', shouldSelect);
        const btn = tile.querySelector('.tile-select-btn');
        if (btn) btn.innerHTML = getSelectIconHTML(shouldSelect, isList);
        updateTrashBatchBar();
    } else {
        renderTrashFromCache();
    }
}

function toggleSelectAllTrash(forceState) {
    const items = _trashViewState.cache || [];
    if (!items.length) return;
    const willSelect = typeof forceState === 'boolean' ? forceState : (selectedTrashPaths.size < items.length);
    if (!willSelect) {
        selectedTrashPaths.clear();
    } else {
        items.forEach(it => { if (it.source_path) selectedTrashPaths.add(it.source_path); });
    }
    lastClickedTrashIdx = null;
    renderTrashFromCache();
}

function toggleTrashGroupSelection(indices) {
    const list = _trashLastSorted || [];
    const paths = (indices || []).map(i => list[i]?.source_path).filter(Boolean);
    if (!paths.length) return;
    const allSel = paths.every(p => selectedTrashPaths.has(p));
    paths.forEach(p => {
        if (allSel) selectedTrashPaths.delete(p);
        else selectedTrashPaths.add(p);
    });
    renderTrashFromCache();
}

function openLightboxForTrashItem(sortedIdx) {
    const list = _trashLastSorted || [];
    if (!list.length) return;
    lightboxIsCustomItem = true;
    currentLightboxDupGroup = null;
    currentGalleryItems = list.filter(Boolean).map(it => ({ ...it, _isTrashContext: true }));
    const safeIdx = Math.max(0, Math.min(sortedIdx, currentGalleryItems.length - 1));
    openLightbox(safeIdx);
}

function _renderTrashCard(it, sortedIdx) {
    const enc = typeof encodeSafeArg === 'function' ? encodeSafeArg(it.source_path) : encodeURIComponent(it.source_path).replace(/'/g, '%27');
    const fname = _escTileText((it.dest_path || it.source_path || '').split(/[\\/]/).pop() || 'Média');
    const thumbUrl = typeof thumbUrlWithVer === 'function' ? thumbUrlWithVer(it.dest_path, it) : `/thumb?path=${encodeURIComponent(it.dest_path)}`;
    const isSel = Boolean(it.source_path && selectedTrashPaths.has(it.source_path));
    const layout = _trashViewState.layout;
    const size = _trashViewState.size;
    const isVid = isVideoFile(it.dest_path);
    const durText = formatDuration(it.duration_sec);
    const dim = (it.width && it.height) ? `${it.width}×${it.height}` : '';
    const mb = _formatBytesShort(it.file_size);
    const tsDate = it.trashed_at || it.timestamp || it.modified_at || 0;
    const dateTxt = tsDate ? new Date(tsDate * 1000).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '';
    const daysLeft = it.days_left;
    const daysLabel = daysLeft === null || daysLeft === undefined
        ? 'Manuel'
        : (daysLeft === 0 ? "0 j" : `${daysLeft} j`);
    const isUrgent = daysLeft !== null && daysLeft !== undefined && daysLeft <= 3;

    const selectBtn = `
        <button type="button"
                onclick="event.stopPropagation(); toggleTrashItemSelect(${sortedIdx}, event)"
                title="Sélectionner"
                class="tile-select-btn absolute top-2.5 left-2.5 z-10 cursor-pointer">
            ${getSelectIconHTML(isSel, false)}
        </button>`;
    const daysBadge = `
        <span title="${daysLeft === null ? 'Conservation manuelle' : (daysLeft === 0 ? "Expire aujourd'hui" : `${daysLeft} jour(s) avant suppression définitive`)}"
              class="absolute top-2.5 right-2.5 z-10 ${isUrgent ? 'bg-rose-600/85 text-white' : 'bg-black/35 text-white/95'} backdrop-blur-sm text-[10px] font-bold px-2 py-0.5 rounded-full pointer-events-none">
            ${daysLabel}
        </span>`;
    const videoBadge = isVid
        ? `<div class="video-badge-pill absolute bottom-2.5 left-2.5 z-10 bg-black/30 backdrop-blur-sm text-white/95 text-[10px] font-semibold tabular-nums px-1.5 py-0.5 rounded-full flex items-center gap-1 pointer-events-none">
             <svg class="w-2.5 h-2.5 opacity-90 shrink-0" fill="currentColor" viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg>
             <span class="video-badge-duration">${durText}</span>
           </div>`
        : '';
    const hoverActions = `
        <div class="opacity-0 group-hover:opacity-100 absolute bottom-2 right-2 z-10 flex items-center gap-1 transition">
            <button type="button" onclick="event.stopPropagation(); restoreTrash('${enc}')" title="Restaurer"
                    class="w-7 h-7 rounded-full bg-black/50 hover:bg-emerald-500/85 backdrop-blur-md text-white flex items-center justify-center transition cursor-pointer shadow">
                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>
            </button>
            <button type="button" onclick="event.stopPropagation(); deletePermTrash('${enc}')" title="Supprimer définitivement"
                    class="w-7 h-7 rounded-full bg-black/50 hover:bg-rose-600 backdrop-blur-md text-white flex items-center justify-center text-[11px] font-extrabold transition cursor-pointer shadow">
                ✕
            </button>
        </div>`;

    const trSzLvl = typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(size) : 3;
    if (layout === 'LIST') {
        const thumbSizeCls = trSzLvl <= 2 ? 'w-11 h-11 rounded-xl' : (trSzLvl >= 4 ? 'w-24 h-24 rounded-2xl' : 'w-16 h-16 rounded-2xl');
        const padCls = trSzLvl <= 2 ? 'p-2 gap-2.5 rounded-2xl' : (trSzLvl >= 4 ? 'p-3.5 gap-4 rounded-3xl' : 'p-2.5 gap-3.5 rounded-2xl');
        const titleCls = trSzLvl <= 2 ? 'text-xs' : (trSzLvl >= 4 ? 'text-base' : 'text-sm');
        const listSelBorder = isSel ? 'tile-selected-list' : '';
        const metaParts = [dateTxt, dim, mb].filter(Boolean).join(' • ');

        return `
        <div data-trash-idx="${sortedIdx}" onclick="openLightboxForTrashItem(${sortedIdx})"
             class="media-tile ui-card group flex items-center ${padCls} cursor-pointer shadow-sm transition-all duration-150 ${listSelBorder}">
            <button type="button" onclick="event.stopPropagation(); toggleTrashItemSelect(${sortedIdx}, event)" title="Sélectionner"
                    class="tile-select-btn shrink-0 cursor-pointer">
                ${getSelectIconHTML(isSel, true)}
            </button>
            <div class="relative shrink-0 ${thumbSizeCls} overflow-hidden bg-black/10">
                <img data-trash-src="${thumbUrl}" decoding="async" fetchpriority="low" class="w-full h-full object-cover select-none pointer-events-none"/>
                ${isVid ? `<span class="absolute bottom-1 left-1 bg-black/35 backdrop-blur-sm text-white/95 text-[9px] font-semibold tabular-nums px-1.5 py-[1px] rounded-full pointer-events-none">${durText}</span>` : ''}
            </div>
            <div class="flex-1 min-w-0">
                <div class="flex items-center gap-2 min-w-0">
                    <span class="font-bold truncate ${titleCls}">${fname}</span>
                    <span class="${isUrgent ? 'bg-rose-500/20 text-rose-400' : 'ui-pill opacity-75'} text-[10px] font-extrabold px-2 py-0.5 rounded-full shrink-0">${daysLabel}</span>
                </div>
                <div class="text-[11px] opacity-65 truncate mt-0.5">${metaParts || 'Supprimé'}</div>
            </div>
            <div class="flex items-center gap-1 shrink-0">
                <button type="button" onclick="event.stopPropagation(); restoreTrash('${enc}')" title="Restaurer"
                        class="w-8 h-8 rounded-full ui-pill hover:bg-emerald-500/20 hover:text-emerald-400 flex items-center justify-center transition cursor-pointer">
                    <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>
                </button>
                <button type="button" onclick="event.stopPropagation(); deletePermTrash('${enc}')" title="Supprimer définitivement"
                        class="w-8 h-8 rounded-full ui-pill hover:bg-rose-500/20 hover:text-rose-400 flex items-center justify-center text-xs font-extrabold transition cursor-pointer">
                    ✕
                </button>
            </div>
        </div>`;
    }

    if (layout === 'MASONRY') {
        const aspectStyle = (it.width && it.height) ? `aspect-ratio: ${it.width} / ${it.height};` : '';
        return `
        <div data-trash-idx="${sortedIdx}" onclick="openLightboxForTrashItem(${sortedIdx})" style="${aspectStyle}"
             class="media-tile masonry-item ui-card group relative w-full rounded-lg overflow-hidden cursor-pointer shadow-sm transition-all duration-150 ${isSel ? 'tile-selected' : ''}">
            <img data-trash-src="${thumbUrl}" decoding="async" fetchpriority="low" class="w-full h-auto block group-hover:scale-[1.02] transition duration-300 select-none pointer-events-none"/>
            ${selectBtn}
            ${daysBadge}
            ${videoBadge}
            ${hoverActions}
        </div>`;
    }

    return `
    <div data-trash-idx="${sortedIdx}" onclick="openLightboxForTrashItem(${sortedIdx})"
         class="media-tile ui-card group relative aspect-square rounded-[24px] overflow-hidden cursor-pointer shadow-sm transition-all duration-150 ${isSel ? 'tile-selected' : ''}">
        <img data-trash-src="${thumbUrl}" decoding="async" fetchpriority="low" class="w-full h-full object-cover group-hover:scale-[1.03] transition duration-300 select-none pointer-events-none"/>
        ${selectBtn}
        ${daysBadge}
        ${videoBadge}
        ${hoverActions}
    </div>`;
}

function _buildTrashMasonryHtml(entries) {
    const colCount = _getTrashMasonryColumnCount();
    const colsHtml = Array.from({ length: colCount }, () => []);
    const heights = new Array(colCount).fill(0);
    entries.forEach(({ it, idx }) => {
        let bestCol = 0;
        for (let c = 1; c < colCount; c++) {
            if (heights[c] < heights[bestCol] - 1e-6) bestCol = c;
        }
        const ratio = (it.width && it.height && it.width > 0) ? (it.height / it.width) : 1.0;
        heights[bestCol] += ratio;
        colsHtml[bestCol].push(_renderTrashCard(it, idx));
    });
    return colsHtml.map(buf => `<div class="masonry-col">${buf.join('')}</div>`).join('');
}

function renderTrashFromCache() {
    const grid = document.getElementById('trash-grid');
    if (!grid) return;
    const items = _trashViewState.cache || [];
    updateTrashBatchBar();

    if (!items.length) {
        _trashLastSorted = [];
        const rDays = Number(_trashViewState.retentionDays ?? 30);
        const retInfo = rDays > 0
            ? `Les médias mis à la corbeille sont conservés ${rDays} jours avant suppression définitive.`
            : 'La suppression automatique est désactivée (conservation manuelle uniquement).';
        grid.className = 'pb-10';
        grid.innerHTML = `
        <div class="ui-card rounded-3xl p-10 text-center space-y-3.5 shadow-sm">
            <div class="w-14 h-14 rounded-2xl ui-pill mx-auto flex items-center justify-center opacity-75">
                <svg class="w-7 h-7" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                    <path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>
                </svg>
            </div>
            <div class="text-base font-extrabold">La corbeille est vide</div>
            <p class="text-xs opacity-65 max-w-md mx-auto leading-relaxed">${retInfo}</p>
            <button type="button" onclick="openPageSettingsModal('trash')" class="ui-pill hover:bg-[var(--bg-hover)] px-4 py-2 rounded-full text-xs font-extrabold transition cursor-pointer">
                Configurer la durée de conservation
            </button>
        </div>`;
        if (typeof updateFloatingGroupPill === 'function') updateFloatingGroupPill();
        return;
    }

    const sortBy = document.getElementById('trash-sort-by')?.value || 'trashed_at';
    const sortOrder = document.getElementById('trash-sort-order')?.value || 'desc';
    const groupBy = document.getElementById('trash-group-by')?.value || 'NONE';
    const dir = sortOrder === 'asc' ? 1 : -1;

    const sorted = [...items].sort((a, b) => {
        if (sortBy === 'name') {
            const na = (a.dest_path || a.source_path || '').split(/[\\/]/).pop() || '';
            const nb = (b.dest_path || b.source_path || '').split(/[\\/]/).pop() || '';
            return dir * na.localeCompare(nb, 'fr', { sensitivity: 'base' });
        }
        if (sortBy === 'size') {
            return dir * (Number(a.file_size || 0) - Number(b.file_size || 0));
        }
        if (sortBy === 'days_left') {
            const da = a.days_left ?? 999999;
            const db = b.days_left ?? 999999;
            return dir * (da - db);
        }
        if (sortBy === 'date') {
            return dir * (Number(a.timestamp || a.modified_at || 0) - Number(b.timestamp || b.modified_at || 0));
        }
        return dir * (Number(a.trashed_at || 0) - Number(b.trashed_at || 0));
    });
    _trashLastSorted = sorted;

    const colsCls = _getTrashGridColsClass();
    const isMasonry = _trashViewState.layout === 'MASONRY';
    const hasSel = selectedTrashPaths.size > 0 && currentTab === 'trash';
    grid.className = `space-y-6 pb-10 ${hasSel ? 'selection-active' : ''}`.trim();

    const limit = Math.max(1, Number(_trashViewState.renderLimit || 48));
    const visibleSorted = sorted.slice(0, limit);
    const localRemaining = sorted.length - visibleSorted.length;
    const serverRemaining = Math.max(0, Number(_trashViewState.total || 0) - visibleSorted.length);
    const remainingCount = _trashViewState.hasMore ? Math.max(localRemaining, serverRemaining) : localRemaining;
    const totalDisplay = _trashViewState.hasMore ? Math.max(sorted.length, Number(_trashViewState.total || 0)) : sorted.length;
    const loadMoreHtml = remainingCount > 0 ? `
        <div id="trash-load-more-bar" class="flex flex-wrap items-center justify-center gap-2 pt-2">
            <button type="button" onclick="showMoreTrashItems(false)"
                    class="ui-card hover:bg-[var(--bg-hover)] px-4 py-2 rounded-full text-xs font-extrabold shadow-sm transition cursor-pointer">
                Afficher ${Math.min(48, remainingCount)} de plus (${remainingCount} restant${remainingCount > 1 ? 's' : ''})
            </button>
            <button type="button" onclick="showMoreTrashItems(true)"
                    class="ui-pill hover:bg-[var(--bg-hover)] px-3.5 py-2 rounded-full text-xs font-bold transition cursor-pointer">
                Tout afficher (${totalDisplay})
            </button>
        </div>` : '';

    if (groupBy !== 'NONE') {
        const sections = [];
        const secMap = new Map();
        visibleSorted.forEach((it, idx) => {
            const ts = sortBy === 'date' ? (it.timestamp || it.modified_at || 0) : (it.trashed_at || it.timestamp || 0);
            const label = formatGroupHeading(ts, groupBy);
            if (!secMap.has(label)) {
                const sec = { label, entries: [] };
                secMap.set(label, sec);
                sections.push(sec);
            }
            secMap.get(label).entries.push({ it, idx });
        });
        grid.innerHTML = sections.map(sec => {
            const idxList = sec.entries.map(e => e.idx);
            const allGrpSel = sec.entries.length > 0 && sec.entries.every(e => e.it.source_path && selectedTrashPaths.has(e.it.source_path));
            const innerHtml = isMasonry
                ? _buildTrashMasonryHtml(sec.entries)
                : sec.entries.map(({ it, idx }) => _renderTrashCard(it, idx)).join('');
            return `
            <section class="group-section space-y-3">
                <div class="group-header flex items-center justify-between gap-2 pb-1">
                    <div class="flex items-center gap-2.5 min-w-0">
                        <button type="button" onclick="toggleTrashGroupSelection(${JSON.stringify(idxList)})"
                                title="Tout sélectionner / désélectionner dans ce groupe"
                                class="group-section-select-btn shrink-0 cursor-pointer">
                            ${getSelectIconHTML(allGrpSel, true)}
                        </button>
                        <h2 class="group-section-title text-lg font-extrabold tracking-tight truncate">${_escTileText(sec.label)}</h2>
                    </div>
                    <span class="text-xs font-bold opacity-55 shrink-0">${sec.entries.length}</span>
                </div>
                <div class="${colsCls}">${innerHtml}</div>
            </section>`;
        }).join('') + loadMoreHtml;
    } else {
        const entries = visibleSorted.map((it, idx) => ({ it, idx }));
        const innerHtml = isMasonry
            ? _buildTrashMasonryHtml(entries)
            : entries.map(({ it, idx }) => _renderTrashCard(it, idx)).join('');
        grid.innerHTML = `<div class="${colsCls}">${innerHtml}</div>${loadMoreHtml}`;
    }
    if (typeof updateFloatingGroupPill === 'function') updateFloatingGroupPill();
    _observeTrashThumbs(grid);
}

let _trashThumbObserver = null;
let _trashFetchController = null;
let _trashReqSeq = 0;
let _trashThumbQueue = [];
let _trashThumbInFlight = 0;
const _TRASH_THUMB_MAX_CONCURRENT = 3;

function _pumpTrashThumbQueue() {
    while (_trashThumbInFlight < _TRASH_THUMB_MAX_CONCURRENT && _trashThumbQueue.length > 0) {
        const img = _trashThumbQueue.shift();
        if (!img || !img.isConnected) continue;
        const u = img.getAttribute('data-trash-src');
        if (!u) continue;
        _trashThumbInFlight++;
        const done = () => {
            _trashThumbInFlight = Math.max(0, _trashThumbInFlight - 1);
            _pumpTrashThumbQueue();
        };
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', done, { once: true });
        img.setAttribute('src', u);
        img.removeAttribute('data-trash-src');
    }
}

function _enqueueTrashThumb(img) {
    if (!img || !img.getAttribute('data-trash-src')) return;
    _trashThumbQueue.push(img);
    _pumpTrashThumbQueue();
}

function _observeTrashThumbs(grid) {
    _trashThumbQueue = [];
    _trashThumbInFlight = 0;
    if (_trashThumbObserver) {
        try { _trashThumbObserver.disconnect(); } catch (_) {}
        _trashThumbObserver = null;
    }
    const imgs = grid ? Array.from(grid.querySelectorAll('img[data-trash-src]')) : [];
    if (!imgs.length) return;
    if (typeof IntersectionObserver !== 'function') {
        imgs.forEach(img => {
            const u = img.getAttribute('data-trash-src');
            if (u) {
                img.setAttribute('src', u);
                img.removeAttribute('data-trash-src');
            }
        });
        return;
    }
    const rootEl = document.getElementById('main-scroll-container') || null;
    _trashThumbObserver = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            if (!entry.isIntersecting) return;
            const img = entry.target;
            _enqueueTrashThumb(img);
            _trashThumbObserver?.unobserve(img);
        });
    }, { root: rootEl, rootMargin: '80px 0px' });
    imgs.forEach(img => _trashThumbObserver.observe(img));
}

function cancelPendingTrashLoads() {
    _trashThumbQueue = [];
    _trashThumbInFlight = 0;
    if (_trashThumbObserver) {
        try { _trashThumbObserver.disconnect(); } catch (_) {}
        _trashThumbObserver = null;
    }
    if (_trashFetchController) {
        try { _trashFetchController.abort(); } catch (_) {}
        _trashFetchController = null;
    }
    const grid = document.getElementById('trash-grid');
    if (grid) {
        try {
            grid.querySelectorAll('img').forEach(img => {
                img.setAttribute('src', '');
                img.removeAttribute('src');
            });
        } catch (_) {}
        grid.innerHTML = '';
    }
}

async function loadTrashTab(append = false, fetchAll = false) {
    if (_trashFetchController) {
        try { _trashFetchController.abort(); } catch (_) {}
    }
    let renderedFromCache = false;
    if (!append) {
        if (Array.isArray(_trashViewState.cache) && _trashViewState.cache.length > 0) {
            syncTrashLayoutSizeButtons();
            renderTrashFromCache();
            renderedFromCache = true;
        } else {
            const grid = document.getElementById('trash-grid');
            if (grid) {
                grid.innerHTML = `<div class="ui-card rounded-3xl p-8 text-center text-xs font-bold opacity-65">Chargement de la corbeille…</div>`;
            }
        }
    }
    const reqSeq = ++_trashReqSeq;
    const ctrl = (typeof AbortController === 'function') ? new AbortController() : null;
    _trashFetchController = ctrl;
    try {
        const sortBy = document.getElementById('trash-sort-by')?.value || 'trashed_at';
        const sortOrder = document.getElementById('trash-sort-order')?.value || 'desc';
        const offset = append ? _trashViewState.cache.length : 0;
        const limit = fetchAll ? 2000 : 48;
        const qs = new URLSearchParams({ sort_by: sortBy, sort_order: sortOrder, limit: String(limit), offset: String(offset) });
        const res = await fetch(`/api/trash/items?${qs.toString()}`, ctrl ? { signal: ctrl.signal } : undefined);
        if (!res.ok || reqSeq !== _trashReqSeq) return;
        const d = await res.json();
        if (reqSeq !== _trashReqSeq) return;
        const fetched = d.items || [];
        const newSig = `${sortBy}|${sortOrder}|${d.total ?? fetched.length}|${d.retention_days ?? 30}|${fetched.length}|${fetched[0]?.source_path || ''}|${fetched[fetched.length - 1]?.source_path || ''}`;
        const unchanged = !append && renderedFromCache && _trashViewState.lastSig === newSig;
        if (append) {
            const seen = new Set(_trashViewState.cache.map(it => it.source_path));
            fetched.forEach(it => {
                if (it && it.source_path && !seen.has(it.source_path)) {
                    _trashViewState.cache.push(it);
                    seen.add(it.source_path);
                }
            });
            _trashViewState.renderLimit = _trashViewState.cache.length;
        } else {
            _trashViewState.cache = fetched;
            _trashViewState.renderLimit = Math.max(48, Math.min(_trashViewState.renderLimit || 48, fetched.length || 48));
            _trashViewState.lastSig = newSig;
        }
        _trashViewState.total = Number(d.total ?? _trashViewState.cache.length);
        _trashViewState.hasMore = Boolean(d.has_more);
        _trashViewState.retentionDays = d.retention_days ?? 30;
        if (!append) {
            const validPaths = new Set(_trashViewState.cache.map(it => it.source_path));
            if (!_trashViewState.hasMore) {
                for (const p of [...selectedTrashPaths]) {
                    if (!validPaths.has(p)) selectedTrashPaths.delete(p);
                }
            }
        }

        const sumEl = document.getElementById('trash-summary-label');
        if (sumEl) {
            const cnt = _trashViewState.total;
            sumEl.textContent = `${cnt} élément${cnt > 1 ? 's' : ''} (${d.total_mb} Mo)`;
        }
        const retBadge = document.getElementById('trash-retention-badge');
        if (retBadge) {
            const rd = Number(_trashViewState.retentionDays);
            retBadge.textContent = rd > 0 ? `Conservation : ${rd} j` : 'Conservation : illimitée';
        }
        const hasItems = _trashViewState.total > 0 || _trashViewState.cache.length > 0;
        document.getElementById('trash-restore-all-btn')?.classList.toggle('hidden', !hasItems);
        document.getElementById('trash-empty-btn')?.classList.toggle('hidden', !hasItems);

        if (!unchanged) {
            syncTrashLayoutSizeButtons();
            renderTrashFromCache();
        }
    } catch (e) {
        if (e && e.name === 'AbortError') return;
    } finally {
        if (_trashFetchController === ctrl) _trashFetchController = null;
    }
}

async function _runTrashBatchAction(paths, action, successMsg) {
    if (!paths || !paths.length) return;
    const res = await fetch('/api/trash/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source_paths: paths, action })
    });
    if (!res.ok) return;
    paths.forEach(p => selectedTrashPaths.delete(p));
    lastClickedTrashIdx = null;
    if (successMsg && typeof showAppToast === 'function') showAppToast(successMsg, 'success');
    await loadTrashTab();
    loadStats();
}

async function restoreTrash(enc) {
    await _runTrashBatchAction([decodeURIComponent(enc)], 'RESTORE', 'Élément restauré.');
}

async function restoreSelectedTrash() {
    const paths = Array.from(selectedTrashPaths);
    if (!paths.length) return;
    await _runTrashBatchAction(paths, 'RESTORE', `${paths.length} élément${paths.length > 1 ? 's' : ''} restauré${paths.length > 1 ? 's' : ''}.`);
}

async function restoreAllTrash() {
    if (!_trashViewState.total && !(_trashViewState.cache || []).length) return;
    const res = await fetch('/api/trash/restore_all', { method: 'POST' });
    if (!res.ok) return;
    const d = await res.json().catch(() => ({}));
    const n = Number(d.restored || 0);
    selectedTrashPaths.clear();
    lastClickedTrashIdx = null;
    _trashViewState.cache = [];
    _trashViewState.total = 0;
    _trashViewState.hasMore = false;
    if (typeof showAppToast === 'function') {
        showAppToast(`${n} élément${n > 1 ? 's' : ''} restauré${n > 1 ? 's' : ''}.`, 'success');
    }
    await loadTrashTab(false);
    loadStats();
}

async function deletePermTrash(enc) {
    if (!confirm("Supprimer définitivement cet élément ? Cette action est irréversible.")) return;
    await _runTrashBatchAction([decodeURIComponent(enc)], 'DELETE_PERMANENTLY', 'Élément supprimé définitivement.');
}

async function deleteSelectedTrashPermanently() {
    const paths = Array.from(selectedTrashPaths);
    if (!paths.length) return;
    if (!confirm(`Supprimer définitivement ${paths.length} élément${paths.length > 1 ? 's' : ''} ? Cette action est irréversible.`)) return;
    await _runTrashBatchAction(paths, 'DELETE_PERMANENTLY', `${paths.length} élément${paths.length > 1 ? 's' : ''} supprimé${paths.length > 1 ? 's' : ''} définitivement.`);
}

async function emptyAllTrash() {
    if (!confirm("Vider définitivement la corbeille ?")) return;
    const res = await fetch('/api/trash/empty_all', { method: 'POST' });
    if (res.ok) {
        selectedTrashPaths.clear();
        lastClickedTrashIdx = null;
        _trashViewState.cache = [];
        _trashViewState.total = 0;
        _trashViewState.hasMore = false;
        renderTrashFromCache();
        if (typeof showAppToast === 'function') showAppToast('Corbeille vidée.', 'info');
    }
    loadTrashTab(false);
    loadStats();
}

// ==================== CATÉGORIES & STATISTIQUES ====================

let _openedCategoryId = null;
let typesLayout = localStorage.getItem('phototo_types_layout') || 'GRID';
let typesSize = localStorage.getItem('phototo_types_size') || 'MD';
let _smartCategoriesCache = { categories: [], ai_indexed: 0 };

function syncTypesLayoutSizeButtons() {
    ['GRID', 'LIST'].forEach(m => {
        const b = document.getElementById(`types-layout-btn-${m}`);
        if (b) {
            b.classList.toggle('nav-item-active', typesLayout === m);
            b.classList.toggle('ui-pill', typesLayout !== m);
        }
    });
    const sl = document.getElementById('types-size-slider');
    if (sl) {
        sl.value = String(typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(typesSize) : 3);
        if (typeof syncSizeSliderTrack === 'function') syncSizeSliderTrack(sl);
    }
    if (typeof syncListColsUI === 'function' && typeof getListColsPref === 'function') {
        syncListColsUI('types-list-cols-wrap', typesLayout === 'LIST', getListColsPref('types', 1));
    }
}

function setTypesLayout(layout) {
    typesLayout = layout === 'LIST' ? 'LIST' : 'GRID';
    localStorage.setItem('phototo_types_layout', typesLayout);
    syncTypesLayoutSizeButtons();
    renderSmartCategoriesFromCache();
}

function setTypesSize(size) {
    typesSize = String(typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(size) : 3);
    localStorage.setItem('phototo_types_size', typesSize);
    syncTypesLayoutSizeButtons();
    renderSmartCategoriesFromCache();
}

function toggleTypesSortOrder() {
    if (typeof _toggleSortOrderInput === 'function') {
        _toggleSortOrderInput('types-sort-order', 'types-sort-dir-btn', 'types-sort-arrow', () => onTypesControlsChanged());
    }
}

function onTypesControlsChanged() {
    renderSmartCategoriesFromCache();
}

function toggleFormatsPanel(forceState) {
    const panel = document.getElementById('types-formats-panel');
    const btn = document.getElementById('type-pill-FORMATS');
    if (!panel) return;
    const willShow = typeof forceState === 'boolean' ? forceState : panel.classList.contains('hidden');
    panel.classList.toggle('hidden', !willShow);
    if (btn) btn.classList.toggle('nav-item-active', willShow);
}

function _renderTypesPills(c = {}, extCount = 0) {
    const fmtGb = (v) => `${String(Number(v || 0).toFixed(2)).replace('.', ',')} Go`;
    const pills = [
        {
            id: 'PHOTOS',
            title: 'Photos',
            sub: c.PHOTOS ? fmtGb(c.PHOTOS.gb) : 'Images fixes',
            count: (c.PHOTOS?.count ?? '...'),
            onclick: "filterGalleryByType('PHOTOS')",
            icon: `<svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>`
        },
        {
            id: 'VIDEOS',
            title: 'Vidéos',
            sub: c.VIDEOS ? fmtGb(c.VIDEOS.gb) : 'Séquences vidéo',
            count: (c.VIDEOS?.count ?? '...'),
            onclick: "filterGalleryByType('VIDEOS')",
            icon: `<svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M7 4v16M17 4v16M2 12h20"/></svg>`
        },
        {
            id: 'ANIMATED',
            title: 'Images animées',
            sub: c.ANIMATED ? fmtGb(c.ANIMATED.gb) : 'GIF, WebP, Live',
            count: (c.ANIMATED?.count ?? '...'),
            onclick: "filterGalleryByType('ANIMATED')",
            icon: `<svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M9.59 4.59A2 2 0 1 1 11 8H2m10.59 11.41A2 2 0 1 0 14 16H2m15.73-8.27A2.5 2.5 0 1 1 19.5 12H2"/></svg>`
        },
        {
            id: 'FORMATS',
            title: 'Formats',
            sub: 'Extensions détectées',
            count: extCount,
            onclick: "toggleFormatsPanel()",
            icon: `<svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>`
        }
    ];
    const grid = document.getElementById('types-cards-grid');
    if (grid) {
        grid.innerHTML = pills.map(k => `
            <button id="type-pill-${k.id}" type="button" onclick="${k.onclick}"
                    class="ui-card hover:bg-[var(--bg-hover)] rounded-3xl p-4 flex items-center justify-between gap-3 text-left shadow-sm transition group cursor-pointer">
                <div class="flex items-center gap-3 min-w-0">
                    <div class="w-10 h-10 rounded-2xl ui-pill flex items-center justify-center shrink-0 group-hover:scale-105 transition">
                        ${k.icon}
                    </div>
                    <div class="min-w-0">
                        <div class="text-xs font-extrabold truncate">${k.title}</div>
                        <div class="text-[11px] opacity-60 font-semibold truncate">${k.sub}</div>
                    </div>
                </div>
                <span class="ui-pill px-2.5 py-1 rounded-full text-xs font-extrabold tabular-nums shrink-0">${k.count}</span>
            </button>
        `).join('');
    }
}

function renderStatsTypeBreakdown(c = {}) {
    const barEl = document.getElementById('stats-type-bar');
    const listEl = document.getElementById('stats-type-breakdown');
    const totEl = document.getElementById('stats-type-total');
    if (!barEl || !listEl) return;

    const rows = [
        { key: 'PHOTOS', label: 'Photos', color: 'bg-sky-500' },
        { key: 'VIDEOS', label: 'Vidéos', color: 'bg-violet-500' },
        { key: 'ANIMATED', label: 'Images animées', color: 'bg-emerald-500' },
        { key: 'RAW', label: 'RAW', color: 'bg-amber-500' },
        { key: 'SCREENSHOTS', label: "Captures d'écran", color: 'bg-rose-500' }
    ].map(r => ({
        ...r,
        count: Number(c[r.key]?.count || 0),
        gb: Number(c[r.key]?.gb || 0)
    }));

    const totalCount = rows.reduce((acc, r) => acc + r.count, 0);
    const totalGb = rows.reduce((acc, r) => acc + r.gb, 0);
    if (totEl) totEl.textContent = `${String(totalGb.toFixed(2)).replace('.', ',')} Go`;

    if (totalCount === 0) {
        barEl.innerHTML = '';
        listEl.innerHTML = `<div class="text-xs opacity-60 font-semibold py-2">Aucun média indexé pour le moment.</div>`;
        return;
    }

    barEl.innerHTML = rows.filter(r => r.count > 0).map(r => {
        const pct = Math.max(2, (r.count / totalCount) * 100);
        return `<div class="${r.color} h-full transition-all" style="width:${pct.toFixed(1)}%" title="${r.label}: ${r.count}"></div>`;
    }).join('');

    listEl.innerHTML = rows.map(r => {
        const pct = totalCount > 0 ? ((r.count / totalCount) * 100).toFixed(1).replace('.', ',') : '0,0';
        const gbTxt = String(r.gb.toFixed(2)).replace('.', ',');
        return `
            <div class="flex items-center justify-between gap-2 text-xs">
                <div class="flex items-center gap-2 min-w-0">
                    <span class="w-2.5 h-2.5 rounded-full ${r.color} shrink-0"></span>
                    <span class="font-bold truncate">${r.label}</span>
                </div>
                <div class="flex items-center gap-2 shrink-0 tabular-nums">
                    <span class="font-extrabold">${r.count}</span>
                    <span class="opacity-50">·</span>
                    <span class="opacity-70 font-semibold">${gbTxt} Go</span>
                    <span class="ui-pill px-2 py-0.5 rounded-full text-[10px] font-bold opacity-80">${pct} %</span>
                </div>
            </div>`;
    }).join('');
}

function renderStatsCoverage(d = {}) {
    const el = document.getElementById('stats-coverage-list');
    if (!el) return;
    const cov = d.coverage || {};
    const items = [
        { label: 'Doublons exacts (BLAKE3)', data: cov.dedup },
        { label: 'Médias similaires (pHash / Vidéo)', data: cov.similar },
        { label: 'Texte OCR', data: cov.ocr },
        { label: 'Indexation IA visuelle (CLIP)', data: cov.clip },
        { label: 'Détection des visages', data: cov.faces }
    ];
    const barsHtml = items.map(it => {
        const c = it.data || { done: 0, total: 0, percent: 0 };
        const pct = Math.max(0, Math.min(100, Number(c.percent || 0)));
        return `
            <div class="space-y-1">
                <div class="flex items-center justify-between text-[11px] font-bold">
                    <span class="opacity-85">${it.label}</span>
                    <span class="tabular-nums opacity-70">${c.done || 0} / ${c.total || 0} (${pct} %)</span>
                </div>
                <div class="h-2 rounded-full ui-pill overflow-hidden">
                    <div class="h-full rounded-full transition-all duration-300" style="width:${pct}%; background-color: var(--accent);"></div>
                </div>
            </div>`;
    }).join('');

    const extrasHtml = `
        <div class="pt-2 border-t border-[var(--border-subtle)] grid grid-cols-3 gap-2">
            <button type="button" onclick="switchTab('dups')" class="ui-pill hover:bg-[var(--bg-hover)] rounded-2xl p-2.5 text-center transition cursor-pointer">
                <div class="text-xs font-extrabold tabular-nums">${Number(d.duplicates || 0)}</div>
                <div class="text-[10px] opacity-65 font-semibold truncate">Doublons</div>
            </button>
            <button type="button" onclick="switchTab('similar')" class="ui-pill hover:bg-[var(--bg-hover)] rounded-2xl p-2.5 text-center transition cursor-pointer">
                <div class="text-xs font-extrabold tabular-nums">${Number(d.similar_count || 0)}</div>
                <div class="text-[10px] opacity-65 font-semibold truncate">Similaires</div>
            </button>
            <button type="button" onclick="switchTab('sug-missing_meta')" class="ui-pill hover:bg-[var(--bg-hover)] rounded-2xl p-2.5 text-center transition cursor-pointer">
                <div class="text-xs font-extrabold tabular-nums">${Number(d.missing_meta || 0)}</div>
                <div class="text-[10px] opacity-65 font-semibold truncate">Sans date</div>
            </button>
        </div>`;

    el.innerHTML = `${barsHtml}${extrasHtml}`;
}

let _statsDetailedCache = null;
let _statsGranularity = 'years';
let _statsOrderMode = 'recent';
let _statsMetricMode = 'count';

function _formatStatsBytes(bytes) {
    const b = Number(bytes || 0);
    if (b >= 1024 * 1024 * 1024) return `${(b / (1024 * 1024 * 1024)).toFixed(2).replace('.', ',')} Go`;
    if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1).replace('.', ',')} Mo`;
    if (b >= 1024) return `${Math.round(b / 1024)} Ko`;
    return `${b} o`;
}

function _formatStatsVideoDuration(sec) {
    const total = Math.max(0, Math.round(Number(sec || 0)));
    if (total === 0) return '0 s';
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (hrs > 0) return `${hrs} h ${String(mins).padStart(2, '0')} min`;
    if (mins > 0) return `${mins} min ${String(s).padStart(2, '0')} s`;
    return `${s} s`;
}

function _syncStatsSegButtons(prefix, activeVal, values) {
    values.forEach(v => {
        const b = document.getElementById(`${prefix}-${v}`);
        if (!b) return;
        b.className = v === activeVal
            ? 'nav-item-active px-2.5 py-1 rounded-full transition cursor-pointer'
            : 'px-2.5 py-1 rounded-full opacity-75 hover:opacity-100 transition cursor-pointer';
    });
}

function setStatsGranularity(gran) {
    if (!['years', 'months', 'weeks', 'days'].includes(gran)) return;
    _statsGranularity = gran;
    ['years', 'months', 'weeks', 'days'].forEach(v => {
        const b = document.getElementById(`stats-gran-${v}`);
        if (!b) return;
        b.className = v === gran
            ? 'nav-item-active px-3 py-1 rounded-full transition cursor-pointer'
            : 'px-3 py-1 rounded-full opacity-75 hover:opacity-100 transition cursor-pointer';
    });
    renderStatsPeriodSection();
}

function setStatsOrderMode(mode) {
    _statsOrderMode = mode === 'top' ? 'top' : 'recent';
    _syncStatsSegButtons('stats-order', _statsOrderMode, ['recent', 'top']);
    renderStatsPeriodSection();
}

function setStatsMetricMode(mode) {
    _statsMetricMode = mode === 'bytes' ? 'bytes' : 'count';
    _syncStatsSegButtons('stats-metric', _statsMetricMode, ['count', 'bytes']);
    renderStatsPeriodSection();
}

function renderStatsPeriodSection() {
    const chartEl = document.getElementById('stats-period-chart');
    const listEl = document.getElementById('stats-period-list');
    if (!chartEl || !listEl) return;

    const raw = (_statsDetailedCache && Array.isArray(_statsDetailedCache[_statsGranularity]))
        ? [..._statsDetailedCache[_statsGranularity]]
        : [];
    const metric = _statsMetricMode;
    const isTop = _statsOrderMode === 'top';

    if (isTop) {
        raw.sort((a, b) => (Number(b[metric] || 0) - Number(a[metric] || 0)) || String(b.key).localeCompare(String(a.key)));
    } else {
        raw.sort((a, b) => String(b.key).localeCompare(String(a.key)));
    }

    if (!raw.length) {
        chartEl.innerHTML = `<div class="w-full text-center text-xs opacity-60 font-semibold self-center">Aucune donnée datée pour afficher cette chronologie.</div>`;
        listEl.innerHTML = '';
        return;
    }

    const chartSlice = raw.slice(0, 18);
    if (!isTop) chartSlice.reverse();
    const maxVal = Math.max(1, ...chartSlice.map(x => Number(x[metric] || 0)));

    chartEl.innerHTML = chartSlice.map(it => {
        const val = Number(it[metric] || 0);
        const hPct = Math.max(8, Math.round((val / maxVal) * 100));
        const pRatio = it.count > 0 ? Math.round(((it.photos + it.animated) / it.count) * 100) : 100;
        const vRatio = Math.max(0, 100 - pRatio);
        const valLbl = metric === 'bytes' ? _formatStatsBytes(it.bytes) : String(it.count);
        const shortLbl = _statsGranularity === 'years'
            ? it.key
            : (_statsGranularity === 'months' ? `${it.sub || ''} ${it.key.slice(2, 4)}`.trim()
            : (_statsGranularity === 'weeks' ? `S${it.key.slice(-2)}` : it.key.slice(5)));
        const tip = `${it.label} : ${it.count} média(s) (${_formatStatsBytes(it.bytes)})`;
        return `
            <button type="button" onclick="filterGalleryByPeriod('${it.date_from}', '${it.date_to}')" title="${_escTileText(tip)}"
                    class="flex-1 min-w-[34px] max-w-[68px] h-full flex flex-col items-center justify-end gap-1 group cursor-pointer">
                <span class="text-[9px] font-extrabold opacity-65 group-hover:opacity-100 tabular-nums truncate w-full text-center">${valLbl}</span>
                <div class="w-full max-w-[26px] rounded-t-xl overflow-hidden flex flex-col justify-end transition-transform group-hover:scale-105" style="height:${Math.round(hPct * 0.72)}%;">
                    ${vRatio > 0 ? `<div class="w-full bg-violet-500/85" style="height:${vRatio}%"></div>` : ''}
                    ${pRatio > 0 ? `<div class="w-full" style="height:${pRatio}%; background-color: var(--accent);"></div>` : ''}
                </div>
                <span class="text-[9px] font-bold opacity-60 group-hover:opacity-100 truncate w-full text-center">${_escTileText(shortLbl)}</span>
            </button>`;
    }).join('');

    const listMax = Math.max(1, ...raw.map(x => Number(x[metric] || 0)));
    listEl.innerHTML = raw.slice(0, 60).map(it => {
        const val = Number(it[metric] || 0);
        const pct = Math.max(4, Math.round((val / listMax) * 100));
        const parts = [];
        if (it.photos > 0) parts.push(`${it.photos} photo${it.photos > 1 ? 's' : ''}`);
        if (it.videos > 0) parts.push(`${it.videos} vidéo${it.videos > 1 ? 's' : ''}`);
        if (it.animated > 0) parts.push(`${it.animated} anim.`);
        return `
            <button type="button" onclick="filterGalleryByPeriod('${it.date_from}', '${it.date_to}')"
                    class="ui-pill hover:bg-[var(--bg-hover)] rounded-2xl p-3 text-left space-y-1.5 transition cursor-pointer group">
                <div class="flex items-center justify-between gap-2">
                    <div class="min-w-0">
                        <div class="text-xs font-extrabold truncate group-hover:underline">${_escTileText(it.label)}</div>
                        <div class="text-[10px] opacity-60 font-semibold truncate">${_escTileText(it.sub ? `${it.sub} · ` : '')}${parts.join(' · ') || '0 média'}</div>
                    </div>
                    <div class="text-right shrink-0 tabular-nums">
                        <div class="text-xs font-extrabold">${it.count}</div>
                        <div class="text-[10px] opacity-65 font-semibold">${_formatStatsBytes(it.bytes)}</div>
                    </div>
                </div>
                <div class="h-1.5 w-full rounded-full bg-black/15 overflow-hidden">
                    <div class="h-full rounded-full" style="width:${pct}%; background-color: var(--accent);"></div>
                </div>
            </button>`;
    }).join('');
}

function _renderStatsMiniColumns(containerEl, items, labelFn, titleFn) {
    if (!containerEl) return;
    if (!items || !items.length) {
        containerEl.innerHTML = `<div class="w-full text-center text-xs opacity-60 self-center">Aucune donnée.</div>`;
        return;
    }
    const maxC = Math.max(1, ...items.map(x => Number(x.count || 0)));
    containerEl.innerHTML = items.map(it => {
        const c = Number(it.count || 0);
        const hPct = c > 0 ? Math.max(10, Math.round((c / maxC) * 100)) : 4;
        const lbl = labelFn(it);
        return `
            <div title="${_escTileText(titleFn(it))}" class="flex-1 min-w-0 h-full flex flex-col items-center justify-end gap-1 group">
                <div class="w-full rounded-t-md transition-opacity ${c > 0 ? 'opacity-85 group-hover:opacity-100' : 'opacity-20'}"
                     style="height:${Math.round(hPct * 0.78)}%; background-color: var(--accent);"></div>
                <span class="text-[9px] font-bold opacity-60 truncate w-full text-center">${_escTileText(lbl)}</span>
            </div>`;
    }).join('');
}

function renderStatsDetailedSections(det) {
    _statsDetailedCache = det || null;
    if (!det) return;

    const sum = det.summary || {};
    const gbSpanEl = document.getElementById('stats-kpi-gb');
    if (gbSpanEl) {
        let spanStr = `${String(sum.total_gb ?? '0,00').replace('.', ',')} Go`;
        if (sum.first_ts && sum.last_ts) {
            const y1 = new Date(sum.first_ts * 1000).getFullYear();
            const y2 = new Date(sum.last_ts * 1000).getFullYear();
            spanStr += y1 === y2 ? ` · ${y1}` : ` · ${y1}–${y2}`;
        }
        gbSpanEl.textContent = spanStr;
    }

    renderStatsPeriodSection();

    // Jours de la semaine
    const wds = det.weekdays || [];
    const maxWd = Math.max(1, ...wds.map(x => Number(x.count || 0)));
    const bestWd = wds.reduce((best, cur) => (!best || cur.count > best.count ? cur : best), null);
    const wdPeakEl = document.getElementById('stats-weekday-peak');
    if (wdPeakEl) wdPeakEl.textContent = bestWd && bestWd.count > 0 ? `Pic : ${bestWd.label}` : '—';
    const wdEl = document.getElementById('stats-weekday-chart');
    if (wdEl) {
        wdEl.innerHTML = wds.map(w => {
            const pct = w.count > 0 ? Math.max(4, Math.round((w.count / maxWd) * 100)) : 0;
            return `
                <div class="flex items-center gap-2 text-[11px]">
                    <span class="w-8 font-bold opacity-75 shrink-0">${w.short}</span>
                    <div class="flex-1 h-2 rounded-full ui-pill overflow-hidden">
                        <div class="h-full rounded-full" style="width:${pct}%; background-color: var(--accent);"></div>
                    </div>
                    <span class="w-10 text-right font-extrabold tabular-nums">${w.count}</span>
                </div>`;
        }).join('');
    }

    // Saisonnalité (12 mois)
    const seasons = det.season_months || [];
    const bestSeason = seasons.reduce((best, cur) => (!best || cur.count > best.count ? cur : best), null);
    const sPeakEl = document.getElementById('stats-season-peak');
    if (sPeakEl) sPeakEl.textContent = bestSeason && bestSeason.count > 0 ? `Pic : ${bestSeason.full}` : '—';
    _renderStatsMiniColumns(
        document.getElementById('stats-season-chart'),
        seasons,
        it => it.label,
        it => `${it.full} : ${it.count} média(s) (${_formatStatsBytes(it.bytes)})`
    );

    // Heures de la journée (24h)
    const hrs = det.hours || [];
    const bestHr = hrs.reduce((best, cur) => (!best || cur.count > best.count ? cur : best), null);
    const hPeakEl = document.getElementById('stats-hour-peak');
    if (hPeakEl) hPeakEl.textContent = bestHr && bestHr.count > 0 ? `Pic : ${bestHr.label}` : '—';
    _renderStatsMiniColumns(
        document.getElementById('stats-hour-chart'),
        hrs,
        it => (it.hour % 6 === 0 ? `${String(it.hour).padStart(2, '0')}h` : ''),
        it => `${it.label} : ${it.count} média(s)`
    );

    // Carte Métadonnées & Classement
    const metaEl = document.getElementById('stats-meta-card');
    if (metaEl) {
        const tot = Math.max(1, Number(sum.total_files || 0));
        const pctOf = (n) => `${Math.round((Number(n || 0) / tot) * 100)} %`;
        metaEl.innerHTML = `
            <div class="flex items-center justify-between gap-2">
                <span class="opacity-75 font-semibold">Avec date exacte</span>
                <span class="font-extrabold tabular-nums">${sum.dated_count || 0} <span class="opacity-60 font-semibold">(${pctOf(sum.dated_count)})</span></span>
            </div>
            <button type="button" onclick="switchTab('sug-missing_meta')" class="w-full flex items-center justify-between gap-2 hover:opacity-80 transition cursor-pointer text-left">
                <span class="opacity-75 font-semibold">Sans date / à réparer</span>
                <span class="font-extrabold tabular-nums ${sum.undated_count > 0 ? 'text-amber-400' : ''}">${sum.undated_count || 0}</span>
            </button>
            <div class="flex items-center justify-between gap-2">
                <span class="opacity-75 font-semibold">Géolocalisés (GPS)</span>
                <span class="font-extrabold tabular-nums">${sum.geotagged_count || 0} <span class="opacity-60 font-semibold">(${pctOf(sum.geotagged_count)})</span></span>
            </div>
            <button type="button" onclick="switchTab('sug-missing_gps')" class="w-full flex items-center justify-between gap-2 hover:opacity-80 transition cursor-pointer text-left">
                <span class="opacity-75 font-semibold">Sans coordonnées GPS</span>
                <span class="font-extrabold tabular-nums">${sum.no_gps_count || 0}</span>
            </button>
            <div class="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
                <span class="opacity-75 font-semibold">Classés dans un album</span>
                <span class="font-extrabold tabular-nums">${sum.albumed_count || 0} <span class="opacity-60 font-semibold">(${pctOf(sum.albumed_count)})</span></span>
            </div>
            <div class="flex items-center justify-between gap-2">
                <span class="opacity-75 font-semibold">Hors album</span>
                <span class="font-extrabold tabular-nums">${sum.unorganized_count || 0}</span>
            </div>`;
    }

    // Carte Résolutions & Vidéos
    const techEl = document.getElementById('stats-tech-card');
    if (techEl) {
        const resMap = det.resolutions || {};
        const big = sum.largest_file;
        const avgStr = `${String(Number(sum.avg_mb || 0).toFixed(2)).replace('.', ',')} Mo`;
        techEl.innerHTML = `
            <div class="flex items-center justify-between gap-2">
                <span class="opacity-75 font-semibold">Durée vidéo cumulée</span>
                <span class="font-extrabold tabular-nums">${_formatStatsVideoDuration(sum.total_video_duration_sec)}</span>
            </div>
            <div class="flex items-center justify-between gap-2">
                <span class="opacity-75 font-semibold">Poids moyen / fichier</span>
                <span class="font-extrabold tabular-nums">${avgStr}</span>
            </div>
            ${big ? `
            <div class="flex items-center justify-between gap-2">
                <span class="opacity-75 font-semibold shrink-0">Plus gros fichier</span>
                <span class="font-extrabold truncate max-w-[60%] text-right" title="${_escTileText(big.name)}">${_escTileText(big.name)} (${String(big.mb).replace('.', ',')} Mo)</span>
            </div>` : ''}
            <div class="pt-2 border-t border-[var(--border-subtle)] grid grid-cols-2 gap-1.5 text-[11px]">
                <div class="ui-pill rounded-xl px-2.5 py-1.5 flex items-center justify-between"><span class="opacity-70 font-bold">4K+</span><span class="font-extrabold tabular-nums">${resMap['4k'] || 0}</span></div>
                <div class="ui-pill rounded-xl px-2.5 py-1.5 flex items-center justify-between"><span class="opacity-70 font-bold">Full HD</span><span class="font-extrabold tabular-nums">${resMap.full_hd || 0}</span></div>
                <div class="ui-pill rounded-xl px-2.5 py-1.5 flex items-center justify-between"><span class="opacity-70 font-bold">HD</span><span class="font-extrabold tabular-nums">${resMap.hd || 0}</span></div>
                <div class="ui-pill rounded-xl px-2.5 py-1.5 flex items-center justify-between"><span class="opacity-70 font-bold">&lt; HD</span><span class="font-extrabold tabular-nums">${resMap.sd || 0}</span></div>
            </div>`;
    }

    // Carte Principaux albums
    const albEl = document.getElementById('stats-top-albums-card');
    if (albEl) {
        const albs = det.top_albums || [];
        if (!albs.length) {
            albEl.innerHTML = `<div class="opacity-60 font-semibold py-2">Aucun album renseigné pour le moment.</div>`;
        } else {
            const maxAlb = Math.max(1, ...albs.map(a => Number(a.count || 0)));
            albEl.innerHTML = albs.map(a => {
                const pct = Math.max(5, Math.round((a.count / maxAlb) * 100));
                const enc = typeof encodeSafeArg === 'function' ? encodeSafeArg(a.name) : encodeURIComponent(a.name).replace(/'/g, '%27');
                return `
                    <button type="button" onclick="switchTab('albums'); setTimeout(() => openSingleAlbumView(decodeURIComponent('${enc}')), 40)"
                            class="w-full text-left space-y-1 hover:opacity-85 transition cursor-pointer">
                        <div class="flex items-center justify-between gap-2 text-[11px]">
                            <span class="font-extrabold truncate">${_escTileText(a.name)}</span>
                            <span class="opacity-75 font-bold tabular-nums shrink-0">${a.count} · ${_formatStatsBytes(a.bytes)}</span>
                        </div>
                        <div class="h-1.5 rounded-full ui-pill overflow-hidden">
                            <div class="h-full rounded-full" style="width:${pct}%; background-color: var(--accent);"></div>
                        </div>
                    </button>`;
            }).join('');
        }
    }
}

async function loadStatsPage() {
    _renderTypesPills({}, '...');
    try {
        const [, resTypes, resDet] = await Promise.all([
            typeof loadStats === 'function' ? loadStats() : Promise.resolve(),
            fetch('/api/types/summary'),
            fetch('/api/stats/detailed')
        ]);
        let d = { categories: {}, extensions: [] };
        if (resTypes && resTypes.ok) d = await resTypes.json();
        _renderTypesPills(d.categories || {}, (d.extensions || []).length);

        const extGrid = document.getElementById('types-ext-grid');
        if (extGrid) {
            extGrid.innerHTML = (d.extensions || []).length
                ? (d.extensions || []).map(e => `
                    <button type="button" onclick="filterGalleryByExt(decodeURIComponent('${typeof encodeSafeArg === 'function' ? encodeSafeArg(e.ext) : encodeURIComponent(e.ext || '').replace(/'/g, '%27')}'))"
                            class="ui-pill hover:bg-[var(--bg-hover)] rounded-2xl p-3 cursor-pointer flex justify-between items-center gap-2 font-bold text-xs transition text-left">
                        <div class="min-w-0">
                            <div class="font-mono font-extrabold truncate">${_escTileText(e.ext || '(aucune)')}</div>
                            <div class="text-[10px] opacity-60 font-semibold">${String(e.mb ?? 0).replace('.', ',')} Mo</div>
                        </div>
                        <span class="ui-card px-2 py-0.5 rounded-full text-[11px] font-extrabold tabular-nums shrink-0">${e.count}</span>
                    </button>
                `).join('')
                : `<div class="col-span-full text-xs opacity-60 font-semibold py-2">Aucune extension détectée.</div>`;
        }
        renderStatsTypeBreakdown(d.categories || {});

        if (resDet && resDet.ok) {
            const det = await resDet.json();
            renderStatsDetailedSections(det);
        }
    } catch (e) {
        console.error('loadStatsPage error:', e);
    }
}

async function loadTypesSummary() {
    closeSingleCategoryView();
    syncTypesLayoutSizeButtons();
    let catsData = { categories: [], ai_indexed: 0 };
    try {
        const resCats = await fetch('/api/categories/list');
        if (resCats.ok) catsData = await resCats.json();
    } catch (e) {
        console.error('loadTypesSummary error:', e);
    }
    _smartCategoriesCache = {
        categories: Array.isArray(catsData.categories) ? catsData.categories : [],
        ai_indexed: Number(catsData.ai_indexed || 0)
    };
    renderSmartCategoriesFromCache();
}

function renderSmartCategoriesFromCache() {
    renderSmartCategoriesGrid(_smartCategoriesCache.categories || [], _smartCategoriesCache.ai_indexed || 0);
}

function renderSmartCategoriesGrid(categories, aiIndexed = 0) {
    const grid = document.getElementById('smart-categories-grid');
    if (!grid) return;

    const sortBy = document.getElementById('types-sort-by')?.value || 'content';
    const sortOrder = document.getElementById('types-sort-order')?.value || 'desc';
    const filterBy = document.getElementById('types-filter-by')?.value || 'ALL';
    const dir = sortOrder === 'asc' ? 1 : -1;

    const allCats = [...(categories || [])];
    const childrenByParent = {};
    allCats.forEach(c => {
        if (c.parent_id !== null && c.parent_id !== undefined) {
            const k = Number(c.parent_id);
            if (!childrenByParent[k]) childrenByParent[k] = [];
            childrenByParent[k].push(c);
        }
    });

    let list = allCats.filter(c => c.parent_id === null || c.parent_id === undefined);
    if (filterBy === 'AI') list = list.filter(c => ['AI', 'DEFAULT'].includes(String(c.source || '').toUpperCase()));
    else if (filterBy === 'MANUAL') list = list.filter(c => String(c.source || '').toUpperCase() === 'MANUAL');
    else if (filterBy === 'NON_EMPTY') list = list.filter(c => Number(c.count || 0) > 0);
    else if (filterBy === 'EMPTY') list = list.filter(c => Number(c.count || 0) === 0);

    list.sort((a, b) => {
        if (sortBy === 'name') {
            return dir * String(a.name || '').localeCompare(String(b.name || ''), 'fr', { sensitivity: 'base' });
        }
        if (sortBy === 'added') {
            return dir * (Number(a.category_id || 0) - Number(b.category_id || 0));
        }
        const diff = Number(a.count || 0) - Number(b.count || 0);
        if (diff !== 0) return dir * diff;
        return Number(a.sort_order || a.category_id || 0) - Number(b.sort_order || b.category_id || 0);
    });

    const totalLbl = document.getElementById('types-total-label');
    if (totalLbl) totalLbl.textContent = `${list.length} catégorie${list.length > 1 ? 's' : ''}`;

    const tSzLvl = typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(typesSize) : 3;
    if (typesLayout === 'LIST') {
        grid.className = (typeof getListGridClassForCols === 'function' && typeof getListColsPref === 'function')
            ? `${getListGridClassForCols(getListColsPref('types', 1), '', 'gap-2')} pb-10`
            : 'flex flex-col gap-2 pb-10';
    } else if (tSzLvl <= 1) {
        grid.className = 'grid grid-cols-4 sm:grid-cols-6 md:grid-cols-7 lg:grid-cols-9 gap-3 pb-10';
    } else if (tSzLvl === 2) {
        grid.className = 'grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-7 gap-3.5 pb-10';
    } else if (tSzLvl === 4) {
        grid.className = 'grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6 pb-10';
    } else if (tSzLvl >= 5) {
        grid.className = 'grid grid-cols-1 sm:grid-cols-2 md:grid-cols-2 lg:grid-cols-3 gap-6 pb-10';
    } else {
        grid.className = 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-5 pb-10';
    }

    if (!list.length) {
        const hasAny = allCats.length > 0;
        const hint = hasAny
            ? 'Aucune catégorie ne correspond à ce filtre.'
            : (aiIndexed > 0
                ? 'Aucune catégorie générée pour l\'instant. Cliquez sur « Analyser » pour classer automatiquement vos photos.'
                : 'Aucune catégorie pour le moment. Cliquez sur « Analyser » pour lancer l\'IA CLIP ou sur « + Ajouter » pour créer une catégorie manuelle.');
        grid.innerHTML = `<div class="col-span-full ui-card rounded-3xl p-10 text-center text-sm font-semibold opacity-65 shadow-sm">${hint}</div>`;
        return;
    }

    const deleteSvg = `<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2.1" viewBox="0 0 24 24"><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>`;
    const emptySvg = `<svg class="w-9 h-9" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>`;

    grid.innerHTML = list.map(cat => {
        const hasCover = Boolean(cat.cover_path);
        const srcU = String(cat.source || '').toUpperCase();
        const isAi = srcU === 'AI' || srcU === 'DEFAULT';
        const escName = _escTileText(cat.name);
        const encJsName = typeof encodeSafeArg === 'function' ? encodeSafeArg(cat.name || '') : encodeURIComponent(String(cat.name || '')).replace(/'/g, '%27');
        const countTxt = `${formatCount(cat.count || 0)} élément${Number(cat.count || 0) > 1 ? 's' : ''}`;
        const srcBadgeTxt = srcU === 'DEFAULT' ? 'Auto' : (isAi ? 'IA' : 'Manuelle');
        const subs = childrenByParent[Number(cat.category_id)] || [];
        const subsHtml = subs.length
            ? `<div class="flex flex-wrap gap-1 mt-1.5">${subs.slice(0, 4).map(sc => `
                    <button type="button" onclick="event.stopPropagation(); openSingleCategoryView(${cat.category_id}, ${sc.category_id})"
                            class="ui-pill hover:bg-[var(--bg-hover)] px-2 py-0.5 rounded-full text-[10px] font-bold opacity-80 hover:opacity-100 transition cursor-pointer truncate max-w-[125px]">
                        ${_escTileText(sc.name)}
                    </button>`).join('')}${subs.length > 4 ? `<span class="ui-pill px-2 py-0.5 rounded-full text-[10px] font-bold opacity-60">+${subs.length - 4}</span>` : ''}</div>`
            : '';

        if (typesLayout === 'LIST') {
            const thumbSz = tSzLvl <= 2 ? 'w-11 h-11 rounded-xl' : (tSzLvl >= 4 ? 'w-20 h-20 rounded-2xl' : 'w-14 h-14 rounded-2xl');
            const coverThumb = hasCover
                ? `<img src="/thumb?path=${encodeURIComponent(cat.cover_path)}" loading="lazy" class="w-full h-full object-cover"/>`
                : `<div class="w-full h-full flex items-center justify-center opacity-25">${emptySvg}</div>`;
            return `
                <div onclick="openSingleCategoryView(${cat.category_id})"
                     class="album-card ui-card hover:bg-[var(--bg-hover)] rounded-2xl p-2.5 flex items-center justify-between gap-3.5 cursor-pointer group shadow-sm transition">
                    <div class="flex items-center gap-3.5 min-w-0">
                        <div class="${thumbSz} overflow-hidden bg-black/10 shrink-0">${coverThumb}</div>
                        <div class="min-w-0">
                            <div class="flex items-center gap-2 min-w-0">
                                <span class="text-sm font-extrabold truncate">${escName}</span>
                                <span class="ui-pill px-2 py-0.5 rounded-full text-[10px] font-bold opacity-75 shrink-0">${srcBadgeTxt}</span>
                            </div>
                            <div class="text-[11px] opacity-60 font-semibold mt-0.5">${countTxt}</div>
                            ${subsHtml}
                        </div>
                    </div>
                    <button type="button" onclick="event.stopPropagation(); deleteSmartCategoryById(${cat.category_id}, decodeURIComponent('${encJsName}'))" title="Supprimer"
                            class="w-8 h-8 rounded-full ui-pill hover:bg-rose-500/20 hover:text-rose-400 flex items-center justify-center opacity-0 group-hover:opacity-100 transition cursor-pointer shrink-0">
                        ${deleteSvg}
                    </button>
                </div>`;
        }

        const coverHtml = hasCover
            ? `<img src="/thumb?path=${encodeURIComponent(cat.cover_path)}" loading="lazy" class="w-full h-full object-cover group-hover:scale-105 transition duration-300"/>`
            : `<div class="w-full h-full flex items-center justify-center opacity-20">${emptySvg}</div>`;
        const srcBadge = `<span class="absolute bottom-2.5 left-2.5 bg-black/45 backdrop-blur-md border border-white/15 text-white text-[10px] font-bold px-2.5 py-0.5 rounded-full z-10 pointer-events-none">${srcBadgeTxt}</span>`;

        return `
            <div onclick="openSingleCategoryView(${cat.category_id})"
                 class="album-card cursor-pointer group flex flex-col">
                <div class="ui-card aspect-square rounded-[24px] overflow-hidden relative shadow-sm group-hover:shadow-xl transition-all duration-200">
                    ${coverHtml}
                    ${hasCover ? '<div class="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/55 via-black/15 to-transparent opacity-75 group-hover:opacity-95 transition-opacity"></div>' : ''}
                    ${srcBadge}
                    <button type="button" onclick="event.stopPropagation(); deleteSmartCategoryById(${cat.category_id}, decodeURIComponent('${encJsName}'))" title="Supprimer"
                            class="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-black/45 backdrop-blur-md border border-white/15 text-white hover:bg-rose-500/85 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity z-10 shadow-lg cursor-pointer">
                        ${deleteSvg}
                    </button>
                </div>
                <div class="pt-2.5 px-1">
                    <div class="text-sm font-extrabold truncate leading-tight">${escName}</div>
                    <div class="text-[11px] opacity-60 font-semibold mt-0.5 truncate">${countTxt}</div>
                    ${subsHtml}
                </div>
            </div>
        `;
    }).join('');
}

async function promptCreateSmartCategory(parentId = null) {
    const name = prompt(parentId ? "Nom de la nouvelle sous-catégorie :" : "Nom de la nouvelle catégorie (ex: Chats, Voitures, Montagnes) :");
    if (!name || !name.trim()) return;
    const promptTxt = prompt("Mots-clés pour l'IA (laisser vide pour utiliser le nom) :", name.trim());
    const res = await fetch('/api/categories/create', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({name: name.trim(), prompt: (promptTxt || '').trim(), parent_id: parentId || null})
    });
    if (!res.ok) {
        try {
            const err = await res.json();
            showAppToast(err.detail || "Impossible de créer la catégorie.", 'error');
        } catch (e) {}
        return;
    }
    if (parentId) {
        await loadTypesSummary();
        openSingleCategoryView(parentId, null);
    } else {
        loadTypesSummary();
    }
}

async function deleteSmartCategoryById(catId, name) {
    if (!confirm(`Supprimer la catégorie « ${name} » ?`)) return;
    await fetch('/api/categories/delete', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({category_id: catId})
    });
    loadTypesSummary();
}

function _setCategoriesStatusBanner(msg, isError = false) {
    const el = document.getElementById('categories-status-banner');
    if (!el) return;
    if (!msg) {
        el.classList.add('hidden');
        el.textContent = '';
        return;
    }
    el.textContent = msg;
    el.classList.remove('hidden', 'text-rose-600');
    if (isError) el.classList.add('text-rose-600');
}

async function analyzeSmartCategories() {
    const btn = document.getElementById('btn-analyze-categories');
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Analyse...';
    }
    _setCategoriesStatusBanner('Analyse des catégories en cours...');
    try {
        const res = await fetch('/api/categories/analyze', {method: 'POST'});
        if (!res.ok) {
            const errTxt = await res.text().catch(() => '');
            _setCategoriesStatusBanner(`Erreur lors de l'analyse (${res.status}). ${errTxt}`, true);
            return;
        }
        const d = await res.json();
        if (d.status === 'no_embeddings') {
            _setCategoriesStatusBanner("Aucune empreinte CLIP en base : lancement de l'indexation IA CLIP en arrière-plan...");
            if (typeof runTask === 'function') {
                await runTask('CLIP');
            }
            _setCategoriesStatusBanner("Indexation IA CLIP lancée en arrière-plan (voir Activités). Les catégories seront remplies automatiquement à la fin.");
        } else {
            await loadTypesSummary();
            _setCategoriesStatusBanner(`Analyse terminée : ${d.assigned || 0} correspondance(s) enregistrée(s).`);
        }
    } catch (e) {
        _setCategoriesStatusBanner(`Erreur réseau : ${e.message || e}`, true);
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = `<svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg><span>Analyser</span>`;
        }
    }
}

async function openSingleCategoryView(categoryId, subId = null) {
    _openedCategoryId = categoryId;
    const ov = document.getElementById('types-overview-panel');
    const sp = document.getElementById('category-single-panel');
    if (ov) ov.classList.add('hidden');
    if (sp) sp.classList.remove('hidden');

    const qUrl = subId ? `/api/categories/items?category_id=${categoryId}&sub_id=${subId}` : `/api/categories/items?category_id=${categoryId}`;
    const res = await fetch(qUrl);
    if (!res.ok) {
        if (typeof showAppToast === 'function') showAppToast("Impossible de charger cette catégorie.", 'error');
        return;
    }
    const d = await res.json();
    const titleEl = document.getElementById('single-category-title');
    const countEl = document.getElementById('single-category-count');
    if (titleEl) titleEl.textContent = d.category?.name || 'Catégorie';
    if (countEl) countEl.textContent = `${formatCount(d.total || 0)} élément${(d.total || 0) > 1 ? 's' : ''}`;

    const subbar = document.getElementById('single-category-subbar');
    const subs = Array.isArray(d.subcategories) ? d.subcategories : [];
    if (subbar) {
        if (subs.length > 0 || (d.category && !d.category.parent_id)) {
            subbar.classList.remove('hidden');
            const activeSub = d.active_sub_id ? Number(d.active_sub_id) : null;
            subbar.innerHTML = [
                `<button type="button" onclick="openSingleCategoryView(${categoryId}, null)"
                         class="${activeSub === null ? 'nav-item-active' : 'ui-card hover:bg-[var(--bg-hover)]'} px-3.5 py-1.5 rounded-full text-xs font-extrabold transition cursor-pointer">
                     Tout
                 </button>`,
                ...subs.map(sc => `
                    <button type="button" onclick="openSingleCategoryView(${categoryId}, ${sc.category_id})"
                            class="${activeSub === Number(sc.category_id) ? 'nav-item-active' : 'ui-card hover:bg-[var(--bg-hover)]'} px-3.5 py-1.5 rounded-full text-xs font-bold transition cursor-pointer flex items-center gap-1.5">
                        <span>${_escTileText(sc.name)}</span>
                        <span class="opacity-65 text-[10px] tabular-nums">${formatCount(sc.count || 0)}</span>
                    </button>`),
                `<button type="button" onclick="promptCreateSmartCategory(${categoryId})"
                         class="ui-pill hover:bg-[var(--bg-hover)] px-3 py-1.5 rounded-full text-xs font-extrabold transition cursor-pointer">
                     + Sous-catégorie
                 </button>`
            ].join('');
        } else {
            subbar.classList.add('hidden');
            subbar.innerHTML = '';
        }
    }

    if (typeof restoreMediaTabState === 'function') restoreMediaTabState('category_single');
    if (typeof _syncTopbarOptionsButton === 'function') _syncTopbarOptionsButton();

    const grid = document.getElementById('category-single-grid');
    if (!grid) return;
    const items = d.items || [];
    if (!items.length) {
        currentCategoryItems = [];
        currentGalleryItems = [];
        grid.innerHTML = `<div class="col-span-full ui-card rounded-3xl p-10 text-center text-sm font-semibold opacity-65 shadow-sm">Aucun média dans cette catégorie pour le moment.</div>`;
        return;
    }
    lightboxIsCustomItem = false;
    grid.className = 'space-y-6';
    if (typeof _renderPagedMediaBatchGrid === 'function') {
        _renderPagedMediaBatchGrid('category-single-grid', items);
    }
    currentCategoryItems = currentGalleryItems;
}

let currentCategoryItems = [];
function openCategoryLightbox(idx) {
    if (!currentCategoryItems.length) return;
    lightboxIsCustomItem = false;
    currentGalleryItems = currentCategoryItems;
    openLightbox(idx);
}

function closeSingleCategoryView() {
    _openedCategoryId = null;
    const ov = document.getElementById('types-overview-panel');
    const sp = document.getElementById('category-single-panel');
    if (sp) sp.classList.add('hidden');
    if (ov) ov.classList.remove('hidden');
}

async function deleteCurrentSmartCategory() {
    if (!_openedCategoryId) return;
    if (!confirm("Supprimer cette catégorie ?")) return;
    await fetch('/api/categories/delete', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({category_id: _openedCategoryId})
    });
    closeSingleCategoryView();
    loadTypesSummary();
}

function filterGalleryByType(typeCode) {
    selectedFilterTypes = typeCode ? [typeCode] : [];
    currentExtFilter = '';
    renderFilterChips();
    updateActiveFilterBadge();
    switchTab('gallery');
}

function filterGalleryByExt(ext) {
    selectedFilterTypes = [];
    selectedFilterExts = ext ? [ext] : [];
    currentExtFilter = ext;
    renderFilterChips();
    updateActiveFilterBadge();
    switchTab('gallery');
}

function filterGalleryByPeriod(dateFrom, dateTo) {
    if (!dateFrom && !dateTo) return;
    selectedFilterTypes = [];
    selectedFilterYears = [];
    selectedFilterMonths = [];
    selectedFilterExts = [];
    selectedFilterAlbums = [];
    selectedFilterFolders = [];
    selectedFilterPersons = [];
    currentExtFilter = '';
    selectedFilterPeriods = [{ from: dateFrom || '', to: dateTo || '' }];
    const dfEl = document.getElementById('gal-date-from');
    const dtEl = document.getElementById('gal-date-to');
    if (dfEl) dfEl.value = '';
    if (dtEl) dtEl.value = '';
    renderFilterChips();
    updateActiveFilterBadge();
    switchTab('gallery');
}

async function openEditorFromTools(kind) {
    if (typeof openStudioEmptyLauncher === 'function') {
        openStudioEmptyLauncher(kind === 'VIDEO' ? 'VIDEO' : 'PHOTO');
    }
}

