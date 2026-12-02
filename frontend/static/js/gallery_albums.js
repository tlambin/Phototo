// ==================== VUE ALBUMS & SOUS-ALBUMS AVEC DÉFILEMENT INFINI ====================

let allAlbumsCache = [];
let rootAlbumsCache = [];
let openedAlbumObj = null;
let albumLayout = localStorage.getItem('phototo_album_layout') || 'GRID';  // 'GRID' | 'POSTER' | 'LIST'
let albumSize = localStorage.getItem('phototo_album_size') || 'MD';      // 'SM' | 'MD' | 'LG'

function syncAlbumLayoutSizeButtons() {
    ['GRID', 'POSTER', 'LIST'].forEach(l => {
        const b = document.getElementById(`alb-layout-btn-${l}`);
        if (b) {
            b.classList.toggle('nav-item-active', l === albumLayout);
            b.classList.toggle('ui-pill', l !== albumLayout);
        }
    });
    const sl = document.getElementById('alb-size-slider');
    if (sl) {
        sl.value = String(typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(albumSize) : 3);
        if (typeof syncSizeSliderTrack === 'function') syncSizeSliderTrack(sl);
    }
    if (typeof syncListColsUI === 'function' && typeof getListColsPref === 'function') {
        syncListColsUI('alb-list-cols-wrap', albumLayout === 'LIST', getListColsPref('alb', 2));
    }
}

function setAlbumLayout(layout) {
    albumLayout = layout;
    localStorage.setItem('phototo_album_layout', layout);
    syncAlbumLayoutSizeButtons();
    renderAlbumsOverviewFromCache();
}

function setAlbumSize(size) {
    albumSize = String(typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(size) : 3);
    localStorage.setItem('phototo_album_size', albumSize);
    syncAlbumLayoutSizeButtons();
    renderAlbumsOverviewFromCache();
}

function _syncSortDirButtonUI(isAsc, btnId, arrowId) {
    const arrow = document.getElementById(arrowId);
    const btn = document.getElementById(btnId);
    if (arrow) arrow.classList.toggle('rotate-180', isAsc);
    if (btn) btn.title = isAsc ? 'Ordre croissant (cliquer pour inverser)' : 'Ordre décroissant (cliquer pour inverser)';
}

function _toggleSortOrderInput(inputId, btnId, arrowId, onChange) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const isAsc = input.value !== 'asc';
    input.value = isAsc ? 'asc' : 'desc';
    _syncSortDirButtonUI(isAsc, btnId, arrowId);
    if (typeof onChange === 'function') onChange();
}

function toggleGallerySortOrder() {
    _toggleSortOrderInput('gal-sort-order', 'gal-sort-dir-btn', 'gal-sort-arrow', refreshActiveMediaView);
}

function toggleAlbumSortOrder() {
    _toggleSortOrderInput('alb-sort-order', 'alb-sort-dir-btn', 'alb-sort-arrow', onAlbumControlsChanged);
}

function onAlbumControlsChanged() {
    renderAlbumsOverviewFromCache();
}

document.addEventListener('DOMContentLoaded', syncAlbumLayoutSizeButtons);

function getAlbumGridClass() {
    const lvl = typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(albumSize) : 3;
    if (albumLayout === 'LIST') {
        if (typeof getListGridClassForCols === 'function' && typeof getListColsPref === 'function') {
            return getListGridClassForCols(getListColsPref('alb', 2), '', 'gap-2.5');
        }
        return 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5';
    }
    if (albumLayout === 'POSTER') {
        if (lvl <= 1) return 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3';
        if (lvl === 2) return 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5';
        if (lvl === 4) return 'grid grid-cols-1 md:grid-cols-2 gap-5';
        if (lvl >= 5) return 'grid grid-cols-1 gap-5';
        return 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4';
    }
    if (lvl <= 1) return 'grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 gap-2';
    if (lvl === 2) return 'grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8 gap-2.5';
    if (lvl === 4) return 'grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-3 gap-5';
    if (lvl >= 5) return 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-2 gap-6';
    return 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4';
}

function _compareAlbumItems(a, b, sortBy = 'date', sortOrder = 'desc') {
    const dir = sortOrder === 'asc' ? 1 : -1;
    if (sortBy === 'custom') {
        const sa = Number(a.sort_order || 0) > 0 ? Number(a.sort_order) : 999999;
        const sb = Number(b.sort_order || 0) > 0 ? Number(b.sort_order) : 999999;
        if (sa !== sb) return sa - sb;
        return (a.name || '').localeCompare(b.name || '', 'fr', { sensitivity: 'base' });
    }
    if (sortBy === 'name') {
        return dir * (a.name || '').localeCompare(b.name || '', 'fr', { sensitivity: 'base' });
    }
    const field = sortBy === 'modified' ? 'modified_ts' : 'max_ts';
    const diff = (a[field] || 0) - (b[field] || 0);
    if (diff !== 0) return dir * diff;
    return dir * (a.name || '').localeCompare(b.name || '', 'fr', { sensitivity: 'base' });
}

let _albumsOverviewReorderActive = false;
let _albumsReorderIds = [];
let _albumDragSrcId = null;

function toggleAlbumsOverviewReorderMode(forceState = null) {
    const next = typeof forceState === 'boolean' ? forceState : !_albumsOverviewReorderActive;
    _albumsOverviewReorderActive = next;
    document.getElementById('albums-reorder-banner')?.classList.toggle('hidden', !next);
    const btn = document.getElementById('alb-reorder-toggle-btn');
    if (btn) btn.classList.toggle('nav-item-active', next);
    if (next) {
        _albumsReorderIds = sortAlbumItems(rootAlbumsCache || []).map(a => Number(a.album_id));
        const sortSel = document.getElementById('alb-sort-by');
        if (sortSel) sortSel.value = 'custom';
    }
    renderAlbumsOverviewFromCache();
}

function moveAlbumCardOrder(albumId, delta) {
    const id = Number(albumId);
    const idx = _albumsReorderIds.indexOf(id);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= _albumsReorderIds.length) return;
    [_albumsReorderIds[idx], _albumsReorderIds[nextIdx]] = [_albumsReorderIds[nextIdx], _albumsReorderIds[idx]];
    _albumsReorderIds.forEach((aid, pos) => {
        const obj = (rootAlbumsCache || []).find(x => Number(x.album_id) === aid);
        if (obj) obj.sort_order = pos + 1;
    });
    renderAlbumsOverviewFromCache();
}

async function saveAlbumsOverviewOrder() {
    if (!_albumsReorderIds.length) return toggleAlbumsOverviewReorderMode(false);
    const res = await fetch('/api/albums/reorder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ordered_album_ids: _albumsReorderIds })
    });
    if (res.ok) {
        if (typeof showAppToast === 'function') showAppToast('Ordre des albums enregistré.', 'success');
        const sortSel = document.getElementById('alb-sort-by');
        if (sortSel) sortSel.value = 'custom';
        toggleAlbumsOverviewReorderMode(false);
        await loadAlbumsView();
    }
}

function sortAlbumItems(albums) {
    const sortBy = document.getElementById('alb-sort-by')?.value || 'date';
    const sortOrder = document.getElementById('alb-sort-order')?.value || 'desc';
    if (_albumsOverviewReorderActive && _albumsReorderIds.length) {
        const pos = new Map(_albumsReorderIds.map((id, i) => [id, i]));
        return [...albums].sort((a, b) => (pos.get(Number(a.album_id)) ?? 999999) - (pos.get(Number(b.album_id)) ?? 999999));
    }
    return [...albums].sort((a, b) => _compareAlbumItems(a, b, sortBy, sortOrder));
}

function _resolveAlbumThumbSrc(a) {
    if (a?.cover_url) return a.cover_url;
    if (a?.cover_path) {
        if (String(a.cover_path).startsWith('album_cover://')) {
            return `/api/albums/cover_file/${encodeURIComponent(String(a.cover_path).slice(14))}`;
        }
        return `/thumb?path=${encodeURIComponent(a.cover_path)}`;
    }
    return '';
}

function _renderAlbumListRowHTML(a, sizeOverride = null) {
    const encFull = typeof encodeSafeArg === 'function' ? encodeSafeArg(a.full_path) : encodeURIComponent(a.full_path).replace(/'/g, '%27');
    const encName = typeof encodeSafeArg === 'function' ? encodeSafeArg(a.name) : encodeURIComponent(a.name).replace(/'/g, '%27');
    const escName = _escTileText(a.name);
    const covSrc = _resolveAlbumThumbSrc(a);
    const hasCover = Boolean(covSrc);
    const coverHtml = hasCover
        ? `<img src="${covSrc}" loading="lazy" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"/>`
        : `<div class="w-full h-full flex flex-col items-center justify-center gap-1 opacity-35">
               <svg class="w-5 h-5" fill="none" stroke="currentColor" stroke-width="1.7" viewBox="0 0 24 24"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>
           </div>`;
    const moreSvg = `<svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>`;

    const isSub = sizeOverride === 'SUB';
    const effLvl = isSub ? 3 : (typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(sizeOverride || albumSize) : 3);
    const thumbCls = effLvl <= 2 ? 'w-11 h-11 rounded-xl' : (effLvl >= 4 ? 'w-24 h-24 rounded-2xl' : 'w-16 h-16 rounded-2xl');
    const padCls = effLvl <= 2 ? 'p-2 gap-3 rounded-2xl' : (effLvl >= 4 ? 'p-3.5 gap-4 rounded-3xl' : 'p-2.5 gap-3.5 rounded-2xl');
    const titleCls = isSub ? 'text-sm sm:text-base' : (effLvl <= 2 ? 'text-xs' : (effLvl >= 4 ? 'text-base' : 'text-sm'));
    const dateStr = a.max_ts ? new Date(a.max_ts * 1000).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '';
    const modStr = a.modified_ts ? new Date(a.modified_ts * 1000).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '';
    const subText = a.subalbums_count > 0 ? ` · ${a.subalbums_count} sous-album${a.subalbums_count > 1 ? 's' : ''}` : '';
    const countText = `${a.count} élément${a.count > 1 ? 's' : ''}${subText}`;
    const metaLine = isSub
        ? countText
        : [countText, dateStr ? `${dateStr}` : '', modStr && modStr !== dateStr ? `Modifié : ${modStr}` : ''].filter(Boolean).join(' · ');
    const metaCls = isSub ? 'text-xs opacity-70 font-bold truncate mt-1' : 'text-[11px] opacity-60 font-semibold truncate mt-0.5';

    return `
        <div onclick="openSingleAlbumView(decodeURIComponent('${encFull}'))"
             class="album-list-row ui-card ${padCls} flex items-center cursor-pointer group shadow-sm hover:shadow-lg transition-all duration-150">
            <div class="shrink-0 ${thumbCls} overflow-hidden ui-pill">
                ${coverHtml}
            </div>
            <div class="flex-1 min-w-0">
                <div class="font-extrabold truncate ${titleCls}">${escName}</div>
                <div class="${metaCls}">${metaLine}</div>
            </div>
            <button type="button" onclick="event.stopPropagation(); toggleAlbumCardMenu(event, ${a.album_id}, decodeURIComponent('${encName}'), decodeURIComponent('${encFull}'))" title="Actions de l'album"
                    class="w-8 h-8 rounded-full ui-pill hover:bg-[var(--bg-hover)] flex items-center justify-center shrink-0 opacity-0 group-hover:opacity-100 transition cursor-pointer">${moreSvg}</button>
        </div>
    `;
}

function _getSubalbumsSizeSpec() {
    const lvl = typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(typeof gallerySize !== 'undefined' ? gallerySize : 3) : 3;
    if (lvl <= 1) return { cls: 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5', heightPx: 104 };
    if (lvl === 2) return { cls: 'grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3', heightPx: 126 };
    if (lvl === 4) return { cls: 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4', heightPx: 176 };
    if (lvl >= 5) return { cls: 'grid grid-cols-1 sm:grid-cols-2 gap-5', heightPx: 204 };
    return { cls: 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5', heightPx: 152 };
}

function syncSubalbumsGridSize() {
    const subGrid = document.getElementById('subalbums-grid');
    if (!subGrid) return;
    const spec = _getSubalbumsSizeSpec();
    subGrid.className = spec.cls;
    subGrid.querySelectorAll('.album-banner-box').forEach(el => {
        el.style.height = `${spec.heightPx}px`;
    });
}

function _renderAlbumBannerCardHTML(a, { allowReorder = true, heightPx = 152 } = {}) {
    const encFull = typeof encodeSafeArg === 'function' ? encodeSafeArg(a.full_path) : encodeURIComponent(a.full_path).replace(/'/g, '%27');
    const encName = typeof encodeSafeArg === 'function' ? encodeSafeArg(a.name) : encodeURIComponent(a.name).replace(/'/g, '%27');
    const escName = _escTileText(a.name);
    const covSrc = _resolveAlbumThumbSrc(a);
    const hasCover = Boolean(covSrc);
    const moreSvg = `<svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>`;
    const bannerBg = hasCover
        ? `<img src="${covSrc}" loading="lazy" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;"/>`
        : `<div class="w-full h-full flex items-center justify-center gap-2 opacity-60" style="position:absolute;inset:0;background:linear-gradient(135deg,rgba(255,255,255,0.05),rgba(0,0,0,0.25));">
               <svg class="w-7 h-7 opacity-60" fill="none" stroke="currentColor" stroke-width="1.6" viewBox="0 0 24 24"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>
               <span class="text-[11px] font-bold tracking-wider uppercase opacity-70">Album vide</span>
           </div>`;
    const reorderAttrs = (allowReorder && _albumsOverviewReorderActive)
        ? `draggable="true" ondragstart="_albumDragSrcId=${a.album_id}" ondragover="event.preventDefault()" ondrop="event.preventDefault(); if(_albumDragSrcId!==null && _albumDragSrcId!==${a.album_id}){ const fi=_albumsReorderIds.indexOf(_albumDragSrcId), ti=_albumsReorderIds.indexOf(${a.album_id}); if(fi>=0&&ti>=0){ _albumsReorderIds.splice(fi,1); _albumsReorderIds.splice(ti,0,_albumDragSrcId); renderAlbumsOverviewFromCache(); } }"`
        : '';
    const reorderControls = (allowReorder && _albumsOverviewReorderActive)
        ? `<div class="absolute bottom-2.5 right-2.5 bg-black/60 backdrop-blur-md border border-white/20 rounded-full p-0.5 flex items-center gap-0.5 z-20" onclick="event.stopPropagation()">
               <button type="button" onclick="moveAlbumCardOrder(${a.album_id}, -1)" title="Déplacer avant" class="w-6 h-6 rounded-full text-white hover:bg-white/25 text-xs font-extrabold cursor-pointer">←</button>
               <button type="button" onclick="moveAlbumCardOrder(${a.album_id}, 1)" title="Déplacer après" class="w-6 h-6 rounded-full text-white hover:bg-white/25 text-xs font-extrabold cursor-pointer">→</button>
           </div>`
        : '';
    const clickAttr = (allowReorder && _albumsOverviewReorderActive)
        ? ''
        : `openSingleAlbumView(decodeURIComponent('${encFull}'))`;
    const countTxt = `${a.count} élément${a.count > 1 ? 's' : ''}`;
    return `
        <div onclick="${clickAttr}" ${reorderAttrs}
             class="album-card cursor-pointer group">
            <div class="album-banner-box ui-card w-full overflow-hidden relative shadow-md group-hover:shadow-xl transition-all duration-200"
                 style="height:${Number(heightPx) || 152}px;border-radius:22px;">
                ${bannerBg}
                <div style="position:absolute;inset:0;background:linear-gradient(to top,rgba(0,0,0,0.82) 0%,rgba(0,0,0,0.28) 52%,transparent 100%);pointer-events:none;z-index:2;"></div>
                ${reorderControls}
                <button type="button" onclick="event.stopPropagation(); toggleAlbumCardMenu(event, ${a.album_id}, decodeURIComponent('${encName}'), decodeURIComponent('${encFull}'))" title="Actions de l'album"
                        class="album-card-menu-btn absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-black/45 backdrop-blur-md border border-white/15 text-white hover:bg-black/65 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity z-10 shadow-lg cursor-pointer">${moreSvg}</button>
                <div style="position:absolute;left:16px;right:16px;bottom:12px;z-index:5;pointer-events:none;">
                    <div class="text-base font-extrabold text-white truncate" style="text-shadow:0 1px 6px rgba(0,0,0,0.55);">${escName}</div>
                    <div class="text-xs font-semibold truncate mt-0.5" style="color:rgba(255,255,255,0.82);text-shadow:0 1px 4px rgba(0,0,0,0.5);">${countTxt}</div>
                </div>
            </div>
        </div>
    `;
}

function renderAlbumCardHTML(a) {
    if (albumLayout === 'LIST') {
        return _renderAlbumListRowHTML(a);
    }
    if (albumLayout === 'POSTER') {
        return _renderAlbumBannerCardHTML(a, { allowReorder: true });
    }

    const encFull = typeof encodeSafeArg === 'function' ? encodeSafeArg(a.full_path) : encodeURIComponent(a.full_path).replace(/'/g, '%27');
    const encName = typeof encodeSafeArg === 'function' ? encodeSafeArg(a.name) : encodeURIComponent(a.name).replace(/'/g, '%27');
    const escName = _escTileText(a.name);
    const covSrc = _resolveAlbumThumbSrc(a);
    const hasCover = Boolean(covSrc);
    const coverHtml = hasCover
        ? `<img src="${covSrc}" loading="lazy" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"/>`
        : `<div class="w-full h-full flex flex-col items-center justify-center gap-1.5 opacity-35">
               <svg class="w-8 h-8" fill="none" stroke="currentColor" stroke-width="1.7" viewBox="0 0 24 24"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>
               <span class="text-[10px] font-bold tracking-wide">Vide</span>
           </div>`;

    const moreSvg = `<svg class="w-4 h-4" fill="currentColor" viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>`;
    const dateYear = a.max_ts ? new Date(a.max_ts * 1000).getFullYear() : '';
    const subtitleParts = [`${a.count} élément${a.count > 1 ? 's' : ''}`];
    if (dateYear) subtitleParts.push(String(dateYear));
    const reorderAttrs = _albumsOverviewReorderActive
        ? `draggable="true" ondragstart="_albumDragSrcId=${a.album_id}" ondragover="event.preventDefault()" ondrop="event.preventDefault(); if(_albumDragSrcId!==null && _albumDragSrcId!==${a.album_id}){ const fi=_albumsReorderIds.indexOf(_albumDragSrcId), ti=_albumsReorderIds.indexOf(${a.album_id}); if(fi>=0&&ti>=0){ _albumsReorderIds.splice(fi,1); _albumsReorderIds.splice(ti,0,_albumDragSrcId); renderAlbumsOverviewFromCache(); } }"`
        : '';
    const reorderControls = _albumsOverviewReorderActive
        ? `<div class="absolute bottom-2.5 right-2.5 bg-black/60 backdrop-blur-md border border-white/20 rounded-full p-0.5 flex items-center gap-0.5 z-20" onclick="event.stopPropagation()">
               <button type="button" onclick="moveAlbumCardOrder(${a.album_id}, -1)" title="Déplacer avant" class="w-6 h-6 rounded-full text-white hover:bg-white/25 text-xs font-extrabold cursor-pointer">←</button>
               <button type="button" onclick="moveAlbumCardOrder(${a.album_id}, 1)" title="Déplacer après" class="w-6 h-6 rounded-full text-white hover:bg-white/25 text-xs font-extrabold cursor-pointer">→</button>
           </div>`
        : '';

    return `
        <div onclick="${_albumsOverviewReorderActive ? '' : `openSingleAlbumView(decodeURIComponent('${encFull}'))`}" ${reorderAttrs}
             class="album-card cursor-pointer group flex flex-col">
            <div class="ui-card aspect-square rounded-[24px] overflow-hidden relative shadow-sm group-hover:shadow-xl transition-all duration-200">
                ${coverHtml}
                ${hasCover ? '<div class="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/55 via-black/15 to-transparent opacity-75 group-hover:opacity-95 transition-opacity"></div>' : ''}
                ${reorderControls}
                <button type="button" onclick="event.stopPropagation(); toggleAlbumCardMenu(event, ${a.album_id}, decodeURIComponent('${encName}'), decodeURIComponent('${encFull}'))" title="Actions de l'album"
                        class="album-card-menu-btn absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-black/45 backdrop-blur-md border border-white/15 text-white hover:bg-black/65 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity z-10 shadow-lg cursor-pointer">${moreSvg}</button>
            </div>
            <div class="pt-2.5 px-1">
                <div class="text-sm font-extrabold truncate leading-tight">${escName}</div>
                <div class="text-[11px] opacity-60 font-semibold mt-0.5 truncate">${subtitleParts.join(' · ')}</div>
            </div>
        </div>
    `;
}

let selectedAlbumYears = [];
let selectedAlbumMonths = [];
let selectedAlbumContents = [];
let selectedAlbumPeriods = [];

function toggleAlbumFilterMenu(forceState) {
    const pop = document.getElementById('alb-filter-popover');
    if (!pop) return;
    const willOpen = typeof forceState === 'boolean' ? forceState : pop.classList.contains('hidden');
    pop.classList.toggle('hidden', !willOpen);
}

function _getActiveAlbumPeriodsList() {
    const list = selectedAlbumPeriods.slice();
    const df = document.getElementById('alb-date-from')?.value || '';
    const dt = document.getElementById('alb-date-to')?.value || '';
    if (df || dt) {
        if (!list.some(p => p.from === df && p.to === dt)) list.push({ from: df, to: dt });
    }
    return list;
}

function populateAlbumYearFilterOptions() {
    const ySel = document.getElementById('alb-year');
    if (!ySel) return;
    const yearsSet = new Set();
    (rootAlbumsCache || []).forEach(a => {
        const ts = a.max_ts || a.modified_ts || 0;
        if (ts > 0) yearsSet.add(String(new Date(ts * 1000).getFullYear()));
    });
    const years = Array.from(yearsSet).sort((a, b) => b.localeCompare(a));
    ySel.innerHTML = `<option value="">Années</option>` + years.map(y => `<option value="${y}">${y}</option>`).join('');
}

function toggleAlbumMultiFilterValue(kind, selectEl) {
    if (!selectEl || !selectEl.value) return;
    const val = selectEl.value;
    selectEl.value = '';
    const map = { year: selectedAlbumYears, month: selectedAlbumMonths, content: selectedAlbumContents };
    const arr = map[kind];
    if (!arr) return;
    const idx = arr.indexOf(val);
    if (idx >= 0) arr.splice(idx, 1);
    else arr.push(val);
    renderAlbumsOverviewFromCache();
}

function addAlbumPeriodFromInputs() {
    const dfEl = document.getElementById('alb-date-from');
    const dtEl = document.getElementById('alb-date-to');
    const df = dfEl?.value || '';
    const dt = dtEl?.value || '';
    if (!df && !dt) return;
    if (!selectedAlbumPeriods.some(p => p.from === df && p.to === dt)) {
        selectedAlbumPeriods.push({ from: df, to: dt });
    }
    if (dfEl) dfEl.value = '';
    if (dtEl) dtEl.value = '';
    renderAlbumsOverviewFromCache();
}

function removeAlbumFilterChip(kind, idx) {
    if (kind === 'year') selectedAlbumYears.splice(idx, 1);
    else if (kind === 'month') selectedAlbumMonths.splice(idx, 1);
    else if (kind === 'content') selectedAlbumContents.splice(idx, 1);
    else if (kind === 'period') selectedAlbumPeriods.splice(idx, 1);
    renderAlbumsOverviewFromCache();
}

function resetAllAlbumFilters() {
    selectedAlbumYears = [];
    selectedAlbumMonths = [];
    selectedAlbumContents = [];
    selectedAlbumPeriods = [];
    const dfEl = document.getElementById('alb-date-from');
    const dtEl = document.getElementById('alb-date-to');
    if (dfEl) dfEl.value = '';
    if (dtEl) dtEl.value = '';
    renderAlbumsOverviewFromCache();
}

function _renderAlbumFilterChipsAndBadge() {
    const contentLabels = { WITH_SUBS: 'Avec sous-albums', NON_EMPTY: 'Non vides', EMPTY: 'Vides' };
    const chips = [];
    selectedAlbumYears.forEach((y, i) => chips.push({ kind: 'year', idx: i, label: y }));
    selectedAlbumMonths.forEach((m, i) => chips.push({ kind: 'month', idx: i, label: SHORT_MONTHS_FR[parseInt(m, 10)] || m }));
    selectedAlbumPeriods.forEach((p, i) => chips.push({ kind: 'period', idx: i, label: `${p.from || '…'} → ${p.to || '…'}` }));
    selectedAlbumContents.forEach((c, i) => chips.push({ kind: 'content', idx: i, label: contentLabels[c] || c }));

    const container = document.getElementById('alb-active-filter-chips');
    if (container) {
        if (!chips.length) {
            container.innerHTML = '';
            container.classList.add('hidden');
        } else {
            container.classList.remove('hidden');
            container.innerHTML = chips.map(c =>
                `<span class="plum-btn px-2 py-0.5 rounded-full text-[10px] font-extrabold inline-flex items-center gap-1">
                    <span>${c.label}</span>
                    <button type="button" onclick="event.stopPropagation(); removeAlbumFilterChip('${c.kind}', ${c.idx})" class="hover:text-rose-200 font-bold">✕</button>
                </span>`
            ).join('');
        }
    }

    const totalCount = chips.length + ((document.getElementById('alb-date-from')?.value || document.getElementById('alb-date-to')?.value) ? 1 : 0);
    const countBadge = document.getElementById('alb-filter-count');
    if (countBadge) {
        if (totalCount > 0) {
            countBadge.textContent = String(totalCount);
            countBadge.classList.remove('hidden');
        } else {
            countBadge.classList.add('hidden');
        }
    }
}

function _filterAlbumsList(albums) {
    const periods = _getActiveAlbumPeriodsList();
    return (albums || []).filter(a => {
        const ts = a.max_ts || a.modified_ts || 0;
        const dt = ts > 0 ? new Date(ts * 1000) : null;
        const yr = dt ? String(dt.getFullYear()) : '';
        const mo = dt ? String(dt.getMonth() + 1).padStart(2, '0') : '';

        const hasYM = selectedAlbumYears.length > 0 || selectedAlbumMonths.length > 0;
        const hasPer = periods.length > 0;
        if (hasYM || hasPer) {
            let matchYM = false;
            if (hasYM && dt) {
                const okY = !selectedAlbumYears.length || selectedAlbumYears.includes(yr);
                const okM = !selectedAlbumMonths.length || selectedAlbumMonths.includes(mo);
                matchYM = okY && okM;
            }
            let matchPer = false;
            if (hasPer && ts > 0) {
                matchPer = periods.some(p => {
                    let ok = true;
                    if (p.from) ok = ok && ts >= Math.floor(new Date(p.from + 'T00:00:00').getTime() / 1000);
                    if (p.to) ok = ok && ts <= Math.floor(new Date(p.to + 'T23:59:59').getTime() / 1000);
                    return ok;
                });
            }
            if (!(matchYM || matchPer)) return false;
        }

        if (selectedAlbumContents.length > 0) {
            const matchesContent = selectedAlbumContents.some(c => {
                if (c === 'WITH_SUBS') return (a.subalbums_count || 0) > 0;
                if (c === 'NON_EMPTY') return (a.count || 0) > 0;
                if (c === 'EMPTY') return (a.count || 0) === 0;
                return true;
            });
            if (!matchesContent) return false;
        }
        return true;
    });
}

function _albumGroupKeyAndLabel(album, groupBy, sortBy) {
    const ts = sortBy === 'modified' ? (album.modified_ts || album.max_ts || 0) : (album.max_ts || album.modified_ts || 0);
    if (!ts) return { key: '0000', label: 'Sans date' };
    const d = new Date(ts * 1000);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    if (groupBy === 'YEAR') return { key: `${y}`, label: `${y}` };
    if (groupBy === 'MONTH') return { key: `${y}-${m}`, label: `${FULL_MONTHS_FR[d.getMonth() + 1]} ${y}` };
    if (groupBy === 'WEEK') {
        const tmp = new Date(d.getTime());
        tmp.setHours(0, 0, 0, 0);
        tmp.setDate(tmp.getDate() + 3 - ((tmp.getDay() + 6) % 7));
        const w1 = new Date(tmp.getFullYear(), 0, 4);
        const wk = 1 + Math.round(((tmp.getTime() - w1.getTime()) / 86400000 - 3 + ((w1.getDay() + 6) % 7)) / 7);
        return { key: `${tmp.getFullYear()}-W${String(wk).padStart(2, '0')}`, label: `Semaine ${wk} • ${tmp.getFullYear()}` };
    }
    return { key: `${y}-${m}-${day}`, label: d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) };
}

function renderAlbumsOverviewFromCache() {
    const grid = document.getElementById('albums-grid');
    if (!grid) return;
    _renderAlbumFilterChipsAndBadge();

    const totalLbl = document.getElementById('alb-total-label');
    const filterBadge = document.getElementById('alb-active-filter-badge');
    const filterText = document.getElementById('alb-active-filter-text');

    if (!rootAlbumsCache || rootAlbumsCache.length === 0) {
        if (totalLbl) totalLbl.textContent = '0 album';
        if (filterBadge) filterBadge.classList.add('hidden');
        grid.className = getAlbumGridClass();
        grid.innerHTML = `<div class="col-span-full ui-card rounded-3xl p-8 text-center text-sm font-semibold opacity-60">Aucun album pour le moment. Cliquez sur « Nouveau » pour en créer un.</div>`;
        return;
    }

    const groupFiltered = typeof filterItemsByActiveCustomGroup === 'function'
        ? filterItemsByActiveCustomGroup('albums', rootAlbumsCache, a => a.album_id)
        : rootAlbumsCache;
    const filtered = _filterAlbumsList(groupFiltered);
    const sorted = sortAlbumItems(filtered);
    if (totalLbl) {
        totalLbl.textContent = `${sorted.length} album${sorted.length > 1 ? 's' : ''}`;
    }
    const activeChipCount = document.getElementById('alb-filter-count')?.textContent || '0';
    if (filterBadge && filterText) {
        if (Number(activeChipCount) > 0) {
            filterText.textContent = `${activeChipCount} filtre${Number(activeChipCount) > 1 ? 's' : ''}`;
            filterBadge.classList.remove('hidden');
            filterBadge.classList.add('inline-flex');
        } else {
            filterBadge.classList.add('hidden');
            filterBadge.classList.remove('inline-flex');
        }
    }
    if (sorted.length === 0) {
        grid.className = getAlbumGridClass();
        grid.innerHTML = `<div class="col-span-full ui-card rounded-3xl p-8 text-center text-sm font-semibold opacity-60">Aucun album ne correspond aux filtres sélectionnés.</div>`;
        return;
    }

    const groupBy = document.getElementById('alb-group-by')?.value || 'NONE';
    const sortBy = document.getElementById('alb-sort-by')?.value || 'date';
    if (groupBy === 'NONE') {
        grid.className = getAlbumGridClass();
        grid.innerHTML = sorted.map(renderAlbumCardHTML).join('');
        return;
    }

    const groups = [];
    const groupMap = new Map();
    sorted.forEach(a => {
        const { key, label } = _albumGroupKeyAndLabel(a, groupBy, sortBy);
        if (!groupMap.has(key)) {
            const g = { key, label, items: [] };
            groupMap.set(key, g);
            groups.push(g);
        }
        groupMap.get(key).items.push(a);
    });

    const innerGridCls = getAlbumGridClass();
    grid.className = 'space-y-6';
    grid.innerHTML = groups.map(g => `
        <section class="space-y-3 group-section">
            <div class="flex items-center justify-between">
                <h3 class="group-section-title text-sm font-extrabold tracking-tight">${g.label}</h3>
                <span class="text-[11px] font-bold opacity-55">${g.items.length} album${g.items.length > 1 ? 's' : ''}</span>
            </div>
            <div class="${innerGridCls}">
                ${g.items.map(renderAlbumCardHTML).join('')}
            </div>
        </section>
    `).join('');
    updateFloatingGroupPill();
}

async function loadAlbumsView() {
    const res = await fetch('/api/albums/list');
    const d = await res.json();
    rootAlbumsCache = d.albums || [];
    allAlbumsCache = d.all_albums || [];
    populateAlbumYearFilterOptions();
    if (typeof loadCustomGroups === 'function') await loadCustomGroups('albums');
    renderAlbumsOverviewFromCache();
}

let _albumFormState = { mode: 'create', parentId: null, albumId: null };
let _albumDeleteState = { albumId: null, albumName: '' };
let _albumPickerState = { sourcePaths: [], onSuccess: null };

function promptCreateNewAlbum(parentId = null) {
    _albumFormState = { mode: 'create', parentId: parentId, albumId: null };
    const titleEl = document.getElementById('album-form-title');
    const subEl = document.getElementById('album-form-subtitle');
    const inputEl = document.getElementById('album-form-name-input');
    const errEl = document.getElementById('album-form-error');
    const submitBtn = document.getElementById('album-form-submit-btn');

    titleEl.textContent = parentId ? 'Nouveau sous-album' : 'Nouvel album';
    if (parentId && openedAlbumObj && openedAlbumObj.album_id === parentId) {
        subEl.textContent = `Dans : ${openedAlbumObj.full_path}`;
        subEl.classList.remove('hidden');
    } else {
        subEl.textContent = '';
        subEl.classList.add('hidden');
    }
    inputEl.value = '';
    errEl.textContent = '';
    errEl.classList.add('hidden');
    submitBtn.textContent = 'Créer';

    document.getElementById('album-form-modal').classList.remove('hidden');
    setTimeout(() => inputEl.focus(), 50);
}

function renameAlbumById(albumId, currentName) {
    _albumFormState = { mode: 'rename', parentId: null, albumId: albumId, currentName: currentName };
    const titleEl = document.getElementById('album-form-title');
    const subEl = document.getElementById('album-form-subtitle');
    const inputEl = document.getElementById('album-form-name-input');
    const errEl = document.getElementById('album-form-error');
    const submitBtn = document.getElementById('album-form-submit-btn');

    titleEl.textContent = "Renommer l'album";
    subEl.textContent = `Nom actuel : ${currentName}`;
    subEl.classList.remove('hidden');
    inputEl.value = currentName;
    errEl.textContent = '';
    errEl.classList.add('hidden');
    submitBtn.textContent = 'Renommer';

    document.getElementById('album-form-modal').classList.remove('hidden');
    setTimeout(() => { inputEl.focus(); inputEl.select(); }, 50);
}

function closeAlbumFormModal() {
    document.getElementById('album-form-modal').classList.add('hidden');
}

async function submitAlbumFormModal(e) {
    if (e) e.preventDefault();
    const inputEl = document.getElementById('album-form-name-input');
    const errEl = document.getElementById('album-form-error');
    const name = inputEl.value.trim();

    if (!name) {
        errEl.textContent = "Veuillez saisir un nom d'album.";
        errEl.classList.remove('hidden');
        return;
    }

    if (_albumFormState.mode === 'create') {
        const res = await fetch('/api/albums/create', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({name: name, parent_id: _albumFormState.parentId})
        });
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            errEl.textContent = err.detail || "Impossible de créer l'album.";
            errEl.classList.remove('hidden');
            return;
        }
        closeAlbumFormModal();
        await loadGalleryFilters();
        if (openedAlbumName) {
            await openSingleAlbumView(openedAlbumName);
        } else {
            await loadAlbumsView();
        }
    } else if (_albumFormState.mode === 'rename') {
        if (name === _albumFormState.currentName) {
            closeAlbumFormModal();
            return;
        }
        const res = await fetch('/api/albums/rename', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({album_id: _albumFormState.albumId, new_name: name})
        });
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            errEl.textContent = err.detail || "Erreur lors du renommage.";
            errEl.classList.remove('hidden');
            return;
        }
        const d = await res.json();
        closeAlbumFormModal();
        await loadGalleryFilters();
        if (openedAlbumObj && openedAlbumObj.album_id === _albumFormState.albumId) {
            await openSingleAlbumView(d.full_path);
        } else if (openedAlbumName) {
            await openSingleAlbumView(openedAlbumName);
        } else {
            await loadAlbumsView();
        }
    }
}

function deleteAlbumById(albumId, albumName) {
    _albumDeleteState = { albumId: albumId, albumName: albumName };
    document.getElementById('album-delete-name').textContent = `"${albumName}"`;
    const errEl = document.getElementById('album-delete-error');
    errEl.textContent = '';
    errEl.classList.add('hidden');
    document.getElementById('album-delete-modal').classList.remove('hidden');
}

function closeAlbumDeleteModal() {
    document.getElementById('album-delete-modal').classList.add('hidden');
}

async function confirmDeleteAlbumModal() {
    const { albumId } = _albumDeleteState;
    if (!albumId) return;
    const errEl = document.getElementById('album-delete-error');
    const res = await fetch('/api/albums/delete', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({album_id: albumId, delete_subalbums: true})
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        errEl.textContent = err.detail || "Erreur lors de la suppression.";
        errEl.classList.remove('hidden');
        return;
    }
    closeAlbumDeleteModal();
    await loadGalleryFilters();
    if (openedAlbumObj && openedAlbumObj.album_id === albumId) {
        closeSingleAlbumView();
    } else if (openedAlbumName) {
        await openSingleAlbumView(openedAlbumName);
    } else {
        await loadAlbumsView();
    }
}

function renderAlbumBreadcrumbs(fullPath) {
    const bcEl = document.getElementById('album-breadcrumbs');
    if (!bcEl) return;
    const parts = fullPath.split('/');
    let acc = '';
    bcEl.innerHTML = parts.map((part, idx) => {
        acc = idx === 0 ? part : `${acc}/${part}`;
        const encAcc = typeof encodeSafeArg === 'function' ? encodeSafeArg(acc) : encodeURIComponent(acc).replace(/'/g, '%27');
        const escPart = _escTileText(part);
        const sep = idx > 0 ? `<span class="opacity-40">/</span>` : '';
        if (idx === parts.length - 1) {
            return `${sep}<span class="font-extrabold opacity-100">${escPart}</span>`;
        }
        return `${sep}<button type="button" onclick="openSingleAlbumView(decodeURIComponent('${encAcc}'))" class="hover:underline">${escPart}</button>`;
    }).join('');
}

async function openSingleAlbumView(albumName) {
    openedAlbumName = albumName;
    singleAlbumPage = 1;
    singleAlbumTotalPages = 1;
    singleAlbumTotalItems = 0;
    currentGalleryItems = [];
    selectedGalleryPaths.clear();

    const listRes = await fetch('/api/albums/list?flat=true');
    if (listRes.ok) {
        const listData = await listRes.json();
        allAlbumsCache = listData.all_albums || [];
    }
    openedAlbumObj = allAlbumsCache.find(a => a.full_path === albumName) || null;

    updateGalleryBatchBar();
    document.getElementById('albums-overview-panel').classList.add('hidden');
    document.getElementById('album-single-panel').classList.remove('hidden');
    if (typeof _syncTopbarOptionsButton === 'function') _syncTopbarOptionsButton();
    document.getElementById('single-album-title').textContent = openedAlbumObj ? openedAlbumObj.name : albumName;
    const parentAlb = getParentAlbumForOpened();
    const backBtn = document.getElementById('album-single-back-btn');
    const backLbl = document.getElementById('album-single-back-label');
    if (backLbl) backLbl.textContent = parentAlb ? parentAlb.name : 'Tous les albums';
    if (backBtn) backBtn.title = parentAlb ? `Retour à ${parentAlb.name}` : 'Retour aux albums';
    renderAlbumBreadcrumbs(albumName);

    const subSec = document.getElementById('subalbums-section');
    const subGrid = document.getElementById('subalbums-grid');
    if (subSec && subGrid && openedAlbumObj) {
        const children = allAlbumsCache.filter(a => a.parent_id === openedAlbumObj.album_id);
        subSec.classList.toggle('hidden', children.length === 0);
        const spec = _getSubalbumsSizeSpec();
        subGrid.className = spec.cls;
        subGrid.innerHTML = sortAlbumItems(children).map(c => _renderAlbumBannerCardHTML(c, { allowReorder: false, heightPx: spec.heightPx })).join('');
    } else if (subSec) {
        subSec.classList.add('hidden');
    }

    if (typeof restoreMediaTabState === 'function') restoreMediaTabState('album_single');
    if (typeof _syncTopbarOptionsButton === 'function') _syncTopbarOptionsButton();
    loadSingleAlbumItems(false);
}

function getParentAlbumForOpened() {
    if (!openedAlbumObj || !openedAlbumObj.parent_id) return null;
    return allAlbumsCache.find(a => a.album_id === openedAlbumObj.parent_id) || null;
}

function navigateBackFromSingleAlbum() {
    const parentAlb = getParentAlbumForOpened();
    if (parentAlb && parentAlb.full_path) {
        openSingleAlbumView(parentAlb.full_path);
        return;
    }
    closeSingleAlbumView();
}

function promptCreateSubalbumForCurrent() {
    if (!openedAlbumObj) return;
    promptCreateNewAlbum(openedAlbumObj.album_id);
}

function promptRenameCurrentAlbum() {
    if (!openedAlbumObj) return;
    renameAlbumById(openedAlbumObj.album_id, openedAlbumObj.name);
}

function confirmDeleteCurrentAlbum() {
    if (!openedAlbumObj) return;
    deleteAlbumById(openedAlbumObj.album_id, openedAlbumObj.name);
}

let _singleAlbumReorderActive = false;
let _singleAlbumUseCustomOrder = false;
let _singleAlbumReorderPaths = [];
let _singleAlbumDragSrcIdx = null;

function toggleAlbumMoreMenu(e) {
    if (e) e.stopPropagation();
    const pop = document.getElementById('alb-more-popover');
    const btn = document.getElementById('alb-more-menu-btn');
    const topBtn = document.getElementById('topbar-album-more-btn');
    if (!pop) return;
    const willOpen = pop.classList.contains('hidden');
    if (willOpen) {
        const triggerBtn = e?.currentTarget;
        if (triggerBtn && triggerBtn.id === 'topbar-album-more-btn') {
            if (pop.parentElement !== document.body) document.body.appendChild(pop);
            const rect = triggerBtn.getBoundingClientRect();
            pop.style.position = 'fixed';
            pop.style.top = `${Math.round(rect.bottom + 8)}px`;
            pop.style.left = `${Math.max(8, Math.round(rect.left))}px`;
            pop.style.right = 'auto';
            pop.style.marginTop = '0';
        } else {
            const wrap = document.getElementById('alb-more-menu-wrapper');
            if (wrap && pop.parentElement !== wrap) wrap.appendChild(pop);
            pop.style.position = '';
            pop.style.top = '';
            pop.style.left = '';
            pop.style.right = '';
            pop.style.marginTop = '';
        }
    }
    pop.classList.toggle('hidden', !willOpen);
    if (btn) btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    if (topBtn) topBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
}

function closeAlbumMoreMenu() {
    const pop = document.getElementById('alb-more-popover');
    const btn = document.getElementById('alb-more-menu-btn');
    const topBtn = document.getElementById('topbar-album-more-btn');
    if (pop) pop.classList.add('hidden');
    if (btn) btn.setAttribute('aria-expanded', 'false');
    if (topBtn) topBtn.setAttribute('aria-expanded', 'false');
}

document.addEventListener('click', (e) => {
    const wrap = document.getElementById('alb-more-menu-wrapper');
    const topBtn = document.getElementById('topbar-album-more-btn');
    const pop = document.getElementById('alb-more-popover');
    if (pop && !pop.classList.contains('hidden')) {
        const inWrap = wrap && wrap.contains(e.target);
        const inPop = pop.contains(e.target);
        const inTop = topBtn && topBtn.contains(e.target);
        if (!inWrap && !inPop && !inTop) {
            closeAlbumMoreMenu();
        }
    }
});

function _syncAlbumAutoPersonsBadge() {
    const cnt = Array.isArray(openedAlbumObj?.auto_person_ids) ? openedAlbumObj.auto_person_ids.length : 0;
    ['alb-auto-persons-badge', 'alb-auto-persons-menu-badge'].forEach(id => {
        const b = document.getElementById(id);
        if (b) {
            b.textContent = String(cnt);
            b.classList.toggle('hidden', cnt === 0);
        }
    });
}

async function downloadAlbumByName(albumFullPath) {
    if (!albumFullPath) return;
    const res = await fetch('/api/albums/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ album_name: albumFullPath, include_subalbums: true })
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        if (typeof showAppToast === 'function') showAppToast(err.detail || "Impossible de télécharger l'album.", 'error');
        return;
    }
    const blob = await res.blob();
    const disp = res.headers.get('Content-Disposition') || '';
    const match = disp.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i);
    const fileName = match ? decodeURIComponent(match[1]) : 'album.zip';
    const url = URL.createObjectURL(blob);
    if (typeof _triggerDownloadHref === 'function') _triggerDownloadHref(url, fileName);
    else {
        const a = document.createElement('a');
        a.href = url; a.download = fileName;
        document.body.appendChild(a); a.click(); a.remove();
    }
    setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function downloadCurrentAlbum() {
    if (!openedAlbumName) return;
    await downloadAlbumByName(openedAlbumName);
}

let _activeAlbumCardMenuId = null;
function closeAlbumCardMenu() {
    const existing = document.getElementById('album-card-action-menu');
    if (existing) existing.remove();
    _activeAlbumCardMenuId = null;
}

function toggleAlbumCardMenu(event, albumId, albumName, albumFullPath) {
    if (event) event.stopPropagation();
    const btn = event?.currentTarget;
    if (_activeAlbumCardMenuId === albumId && document.getElementById('album-card-action-menu')) {
        closeAlbumCardMenu();
        return;
    }
    closeAlbumCardMenu();
    _activeAlbumCardMenuId = albumId;

    const menu = document.createElement('div');
    menu.id = 'album-card-action-menu';
    menu.className = 'fixed z-[120] min-w-[180px] ui-card bg-[var(--bg-app)]/95 backdrop-blur-2xl rounded-2xl p-1.5 shadow-2xl border border-[var(--border-col)] flex flex-col gap-0.5';
    menu.onclick = (e) => e.stopPropagation();

    const encName = encodeURIComponent(albumName || '').replace(/'/g, '%27');
    const encFull = encodeURIComponent(albumFullPath || albumName || '').replace(/'/g, '%27');
    menu.innerHTML = `
        <button type="button" onclick="closeAlbumCardMenu(); renameAlbumById(${albumId}, decodeURIComponent('${encName}'))"
                class="w-full text-left px-3 py-2 rounded-xl text-xs font-bold hover:bg-[var(--bg-hover)] flex items-center gap-2.5 transition cursor-pointer">
            <svg class="w-3.5 h-3.5 opacity-80" fill="none" stroke="currentColor" stroke-width="2.1" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
            <span>Renommer</span>
        </button>
        <button type="button" onclick="closeAlbumCardMenu(); openMoveAlbumModal(${albumId}, decodeURIComponent('${encName}'))"
                class="w-full text-left px-3 py-2 rounded-xl text-xs font-bold hover:bg-[var(--bg-hover)] flex items-center gap-2.5 transition cursor-pointer">
            <svg class="w-3.5 h-3.5 opacity-80" fill="none" stroke="currentColor" stroke-width="2.1" viewBox="0 0 24 24"><path d="M3 7v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-6l-2-2H5a2 2 0 0 0-2 2z"/></svg>
            <span>Déplacer</span>
        </button>
        <button type="button" onclick="closeAlbumCardMenu(); downloadAlbumByName(decodeURIComponent('${encFull}'))"
                class="w-full text-left px-3 py-2 rounded-xl text-xs font-bold hover:bg-[var(--bg-hover)] flex items-center gap-2.5 transition cursor-pointer">
            <svg class="w-3.5 h-3.5 opacity-80" fill="none" stroke="currentColor" stroke-width="2.1" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            <span>Télécharger</span>
        </button>
        <div class="my-0.5 border-t border-[var(--border-col)] opacity-60"></div>
        <button type="button" onclick="closeAlbumCardMenu(); deleteAlbumById(${albumId}, decodeURIComponent('${encName}'))"
                class="w-full text-left px-3 py-2 rounded-xl text-xs font-bold text-rose-400 hover:bg-rose-500/15 flex items-center gap-2.5 transition cursor-pointer">
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2.1" viewBox="0 0 24 24"><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
            <span>Supprimer</span>
        </button>
    `;
    document.body.appendChild(menu);

    if (btn && typeof btn.getBoundingClientRect === 'function') {
        const rect = btn.getBoundingClientRect();
        const mw = menu.offsetWidth || 185;
        const mh = menu.offsetHeight || 165;
        const left = Math.max(8, Math.min(window.innerWidth - mw - 8, rect.right - mw));
        const top = (rect.bottom + 6 + mh > window.innerHeight - 8)
            ? Math.max(8, rect.top - mh - 6)
            : rect.bottom + 6;
        menu.style.left = `${left}px`;
        menu.style.top = `${top}px`;
    }
}

document.addEventListener('click', () => closeAlbumCardMenu());
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        closeAlbumCardMenu();
        closeMoveAlbumModal();
    }
});

let _moveAlbumState = { albumId: null, albumName: '' };
function closeMoveAlbumModal() {
    document.getElementById('album-move-modal')?.remove();
}

async function openMoveAlbumModal(albumId, albumName) {
    closeMoveAlbumModal();
    _moveAlbumState = { albumId, albumName };

    let list = Array.isArray(allAlbumsCache) ? allAlbumsCache : [];
    try {
        const res = await fetch('/api/albums/list?flat=true');
        if (res.ok) {
            const d = await res.json();
            list = d.albums || list;
            allAlbumsCache = list;
        }
    } catch (e) {}

    const selfObj = list.find(x => x.album_id === albumId);
    const selfPrefix = selfObj ? `${selfObj.full_path}/` : null;
    const validTargets = list.filter(x => x.album_id !== albumId && (!selfPrefix || !String(x.full_path || '').startsWith(selfPrefix)));

    const modal = document.createElement('div');
    modal.id = 'album-move-modal';
    modal.className = 'fixed inset-0 z-[130] bg-black/55 backdrop-blur-sm flex items-center justify-center p-4';
    modal.onclick = (e) => { if (e.target === modal) closeMoveAlbumModal(); };

    const escTitle = typeof escapeHtml === 'function' ? escapeHtml(albumName) : albumName;
    const optsHtml = validTargets.map(t => {
        const label = typeof escapeHtml === 'function' ? escapeHtml(t.full_path || t.name) : (t.full_path || t.name);
        const sel = selfObj && selfObj.parent_id === t.album_id ? 'selected' : '';
        return `<option value="${t.album_id}" ${sel}>${label}</option>`;
    }).join('');

    modal.innerHTML = `
        <div class="ui-card bg-[var(--bg-app)]/95 backdrop-blur-2xl rounded-3xl p-6 w-full max-w-md shadow-2xl border border-[var(--border-col)] space-y-4">
            <div>
                <h3 class="text-base font-extrabold">Déplacer l'album</h3>
                <p class="text-xs opacity-65 mt-0.5 truncate">Album : ${escTitle}</p>
            </div>
            <div>
                <label class="block text-xs font-bold opacity-75 mb-1.5">Destination</label>
                <select id="album-move-target-select" class="w-full ui-pill rounded-xl px-3.5 py-2.5 text-xs font-semibold outline-none">
                    <option value="" ${!selfObj || !selfObj.parent_id ? 'selected' : ''}>Racine (aucun album parent)</option>
                    ${optsHtml}
                </select>
                <p id="album-move-error" class="hidden text-xs text-rose-400 font-semibold mt-2"></p>
            </div>
            <div class="flex items-center justify-end gap-2 pt-1">
                <button type="button" onclick="closeMoveAlbumModal()" class="ui-pill rounded-full px-4 py-2 text-xs font-bold cursor-pointer">Annuler</button>
                <button type="button" onclick="submitMoveAlbumModal()" class="nav-item-active rounded-full px-4 py-2 text-xs font-bold cursor-pointer">Déplacer</button>
            </div>
        </div>
    `;
    document.body.appendChild(modal);
}

async function submitMoveAlbumModal() {
    const sel = document.getElementById('album-move-target-select');
    const errEl = document.getElementById('album-move-error');
    if (!sel || !_moveAlbumState.albumId) return;
    const rawVal = sel.value;
    const targetParentId = rawVal === '' ? null : Number(rawVal);
    const res = await fetch('/api/albums/move', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ album_id: _moveAlbumState.albumId, target_parent_id: targetParentId })
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        if (errEl) {
            errEl.textContent = err.detail || "Impossible de déplacer l'album.";
            errEl.classList.remove('hidden');
        }
        return;
    }
    closeMoveAlbumModal();
    if (typeof loadGalleryFilters === 'function') await loadGalleryFilters();
    if (openedAlbumName) {
        await openSingleAlbumView(openedAlbumName);
    } else if (typeof loadAlbumsOverview === 'function') {
        await loadAlbumsOverview();
    }
    if (typeof showAppToast === 'function') showAppToast("Album déplacé.", 'success');
}

async function shareCurrentAlbum() {
    if (!openedAlbumName) return;
    let items = currentGalleryItems || [];
    if (!items.length || singleAlbumTotalItems > items.length) {
        const res = await fetch(`/api/gallery/items?album=${encodeURIComponent(openedAlbumName)}&limit=500`);
        if (res.ok) {
            const d = await res.json();
            items = d.items || items;
        }
    }
    if (!items.length) {
        if (typeof showAppToast === 'function') showAppToast("Aucun média à partager dans cet album.", 'info');
        return;
    }
    if (typeof _shareMediaItems === 'function') {
        await _shareMediaItems(items.slice(0, 20));
    }
}

function openAlbumCoverModal() {
    if (!openedAlbumObj) return;
    const modal = document.getElementById('album-cover-modal');
    const grid = document.getElementById('album-cover-candidates-grid');
    if (grid) {
        const items = currentGalleryItems || [];
        if (!items.length) {
            grid.innerHTML = `<div class="col-span-full py-6 text-center text-xs opacity-60">Aucun média dans cet album. Utilisez « Importer une image extérieure ».</div>`;
        } else {
            grid.innerHTML = items.slice(0, 60).map(it => {
                const enc = encodeURIComponent(it.dest_path || '').replace(/'/g, '%27');
                return `<button type="button" onclick="selectInternalAlbumCover(decodeURIComponent('${enc}'))"
                                class="aspect-square rounded-2xl overflow-hidden ui-pill hover:ring-2 hover:ring-[var(--accent)] transition cursor-pointer">
                            <img src="/thumb?path=${encodeURIComponent(it.dest_path)}" loading="lazy" class="w-full h-full object-cover"/>
                        </button>`;
            }).join('');
        }
    }
    modal?.classList.remove('hidden');
}

function closeAlbumCoverModal() {
    document.getElementById('album-cover-modal')?.classList.add('hidden');
}

function triggerAlbumExternalCoverUpload() {
    const inp = document.getElementById('album-cover-file-input');
    if (!inp) return;
    inp.value = '';
    inp.click();
}

async function uploadExternalAlbumCover(inputEl) {
    const file = inputEl?.files?.[0];
    if (!file || !openedAlbumObj) return;
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch(`/api/albums/cover_upload/${openedAlbumObj.album_id}`, { method: 'POST', body: fd });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        if (typeof showAppToast === 'function') showAppToast(err.detail || "Impossible d'importer cette couverture.", 'error');
        return;
    }
    const d = await res.json();
    openedAlbumObj.cover_path = d.cover_path;
    openedAlbumObj.cover_url = d.cover_url;
    closeAlbumCoverModal();
    if (typeof showAppToast === 'function') showAppToast("Couverture d'album mise à jour.", 'success');
}

async function selectInternalAlbumCover(destPath) {
    if (!openedAlbumObj || !destPath) return;
    const res = await fetch('/api/albums/set_cover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ album_id: openedAlbumObj.album_id, cover_path: destPath })
    });
    if (res.ok) {
        openedAlbumObj.cover_path = destPath;
        openedAlbumObj.cover_url = `/thumb?path=${encodeURIComponent(destPath)}`;
        closeAlbumCoverModal();
        if (typeof showAppToast === 'function') showAppToast("Couverture d'album mise à jour.", 'success');
    }
}

async function resetCurrentAlbumCover() {
    if (!openedAlbumObj) return;
    await fetch(`/api/albums/cover/${openedAlbumObj.album_id}`, { method: 'DELETE' });
    openedAlbumObj.cover_path = '';
    openedAlbumObj.cover_url = '';
    closeAlbumCoverModal();
    if (typeof showAppToast === 'function') showAppToast('Couverture réinitialisée.', 'info');
}

async function openAlbumAutoPersonsModal() {
    if (!openedAlbumObj) return;
    const modal = document.getElementById('album-auto-persons-modal');
    const listEl = document.getElementById('album-auto-persons-list');
    if (!modal || !listEl) return;
    listEl.innerHTML = `<div class="py-6 text-center text-xs opacity-60">Chargement des personnes...</div>`;
    modal.classList.remove('hidden');
    const res = await fetch('/api/persons');
    if (!res.ok) return;
    const d = await res.json();
    const persons = d.persons || [];
    const selectedSet = new Set((openedAlbumObj.auto_person_ids || []).map(Number));
    if (!persons.length) {
        listEl.innerHTML = `<div class="py-6 text-center text-xs opacity-60">Aucune personne détectée pour le moment.</div>`;
        return;
    }
    listEl.innerHTML = persons.map(p => `
        <label class="ui-pill hover:bg-[var(--bg-hover)] rounded-2xl px-3 py-2 flex items-center justify-between gap-2.5 cursor-pointer select-none">
            <div class="flex items-center gap-2.5 min-w-0">
                ${p.thumb_path ? `<img src="/thumb?path=${encodeURIComponent(p.thumb_path)}" class="w-8 h-8 rounded-full object-cover shrink-0"/>` : `<div class="w-8 h-8 rounded-full ui-card shrink-0"></div>`}
                <div class="min-w-0">
                    <div class="text-xs font-extrabold truncate">${_escTileText(p.name || 'Inconnu')}</div>
                    <div class="text-[10px] opacity-60">${Number(p.face_count || 0)} photo(s)</div>
                </div>
            </div>
            <input type="checkbox" value="${p.person_id}" ${selectedSet.has(Number(p.person_id)) ? 'checked' : ''}
                   class="alb-auto-person-chk w-4 h-4 accent-[var(--accent)] shrink-0 cursor-pointer"/>
        </label>
    `).join('');
}

function closeAlbumAutoPersonsModal() {
    document.getElementById('album-auto-persons-modal')?.classList.add('hidden');
}

async function saveAlbumAutoPersons() {
    if (!openedAlbumObj) return;
    const pids = Array.from(document.querySelectorAll('#album-auto-persons-list .alb-auto-person-chk:checked'))
        .map(el => Number(el.value))
        .filter(n => n > 0);
    const res = await fetch(`/api/albums/${openedAlbumObj.album_id}/auto_persons`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ person_ids: pids })
    });
    if (!res.ok) return;
    const d = await res.json();
    openedAlbumObj.auto_person_ids = d.auto_person_ids || pids;
    _syncAlbumAutoPersonsBadge();
    closeAlbumAutoPersonsModal();
    if (typeof showAppToast === 'function') {
        const msg = d.added_count > 0
            ? `Ajout automatique activé : ${d.added_count} média(s) ajouté(s).`
            : 'Règle d\'ajout automatique enregistrée.';
        showAppToast(msg, 'success');
    }
    loadSingleAlbumItems(false);
}

function toggleSingleAlbumReorderMode(forceState = null) {
    if (!openedAlbumName) return;
    const next = typeof forceState === 'boolean' ? forceState : !_singleAlbumReorderActive;
    _singleAlbumReorderActive = next;
    _singleAlbumUseCustomOrder = next || _singleAlbumUseCustomOrder;
    document.getElementById('alb-media-reorder-banner')?.classList.toggle('hidden', !next);
    document.getElementById('alb-btn-reorder-media')?.classList.toggle('nav-item-active', next);
    if (next) {
        _singleAlbumReorderPaths = (currentGalleryItems || []).map(it => it.source_path).filter(Boolean);
        _renderSingleAlbumReorderGrid();
    } else {
        loadSingleAlbumItems(false);
    }
}

function _renderSingleAlbumReorderGrid() {
    const area = document.getElementById('album-single-content-area');
    if (!area) return;
    const bySrc = new Map((currentGalleryItems || []).map(it => [it.source_path, it]));
    const orderedItems = _singleAlbumReorderPaths.map(sp => bySrc.get(sp)).filter(Boolean);
    const total = orderedItems.length;
    const gridCls = typeof _getReorderSquareGridClass === 'function' ? _getReorderSquareGridClass() : 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4';
    area.innerHTML = `<div class="${gridCls}">` + orderedItems.map((it, idx) => _renderReorderCardHTML(it, idx, total, {
        onDragStart: `_singleAlbumDragSrcIdx=${idx}; try{ event.dataTransfer.effectAllowed='move'; event.dataTransfer.setData('text/plain', '${idx}'); }catch(_){}`,
        onDrop: `event.preventDefault(); if(_singleAlbumDragSrcIdx!==null && _singleAlbumDragSrcIdx!==${idx}){ const [m]=_singleAlbumReorderPaths.splice(_singleAlbumDragSrcIdx,1); _singleAlbumReorderPaths.splice(${idx},0,m); _renderSingleAlbumReorderGrid(); }`,
        onMoveLeft: `moveSingleAlbumItem(${idx}, -1)`,
        onMoveRight: `moveSingleAlbumItem(${idx}, 1)`,
        onJumpSubmit: `jumpSingleAlbumItem`,
    })).join('') + `</div>`;
}

function jumpSingleAlbumItem(fromIdx, toIdx) {
    if (fromIdx < 0 || toIdx < 0 || fromIdx >= _singleAlbumReorderPaths.length || toIdx >= _singleAlbumReorderPaths.length) return;
    const [m] = _singleAlbumReorderPaths.splice(fromIdx, 1);
    _singleAlbumReorderPaths.splice(toIdx, 0, m);
    _renderSingleAlbumReorderGrid();
}

function moveSingleAlbumItem(idx, delta) {
    const nxt = idx + delta;
    if (idx < 0 || nxt < 0 || nxt >= _singleAlbumReorderPaths.length) return;
    [_singleAlbumReorderPaths[idx], _singleAlbumReorderPaths[nxt]] = [_singleAlbumReorderPaths[nxt], _singleAlbumReorderPaths[idx]];
    _renderSingleAlbumReorderGrid();
}

async function saveSingleAlbumMediaOrder() {
    if (!openedAlbumName || !_singleAlbumReorderPaths.length) return;
    const res = await fetch('/api/albums/reorder_items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ album_name: openedAlbumName, ordered_source_paths: _singleAlbumReorderPaths })
    });
    if (res.ok) {
        _singleAlbumReorderActive = false;
        _singleAlbumUseCustomOrder = true;
        document.getElementById('alb-media-reorder-banner')?.classList.add('hidden');
        document.getElementById('alb-btn-reorder-media')?.classList.remove('nav-item-active');
        if (typeof showAppToast === 'function') showAppToast("Ordre personnalisé de l'album enregistré.", 'success');
        await loadSingleAlbumItems(false);
    }
}

function syncAlbumGalleryPickerBanner() {
    const banner = document.getElementById('album-gallery-picker-banner');
    if (!banner) return;
    const sess = window._albumPickerSession;
    const active = Boolean(sess && sess.albumName && currentTab === 'gallery');
    banner.classList.toggle('hidden', !active);
    if (!active) return;
    const lbl = document.getElementById('album-gallery-picker-label');
    if (lbl) lbl.textContent = sess.albumName;
    const cnt = document.getElementById('album-gallery-picker-count');
    if (cnt) cnt.textContent = `${selectedGalleryPaths.size} sélectionné(s)`;
}

async function addMediaToCurrentAlbumFromGallery() {
    if (!openedAlbumName) return;
    const targetAlbum = openedAlbumName;
    const res = await fetch(`/api/albums/membership?album_name=${encodeURIComponent(targetAlbum)}`);
    if (!res.ok) {
        if (typeof showAppToast === 'function') showAppToast("Impossible de charger la sélection de l'album.", 'error');
        return;
    }
    const d = await res.json();
    selectedGalleryPaths.clear();
    (d.source_paths || []).forEach(sp => selectedGalleryPaths.add(sp));
    const idx = Number(d.latest_gallery_index ?? -1);
    const initialSkip = idx >= 0 ? Math.max(0, Math.floor(idx / 60) * 60) : 0;
    window._albumPickerSession = {
        albumName: targetAlbum,
        initialSkip,
        scrollTargetSourcePath: d.latest_source_path || null,
    };
    switchTab('gallery');
    syncAlbumGalleryPickerBanner();
}

async function confirmAlbumGalleryPickerSession() {
    const sess = window._albumPickerSession;
    if (!sess || !sess.albumName) return;
    const targetAlb = sess.albumName;
    const res = await fetch('/api/albums/sync_membership', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            album_name: targetAlb,
            selected_paths: Array.from(selectedGalleryPaths)
        })
    });
    if (!res.ok) {
        if (typeof showAppToast === 'function') showAppToast("Impossible de mettre à jour l'album.", 'error');
        return;
    }
    const d = await res.json();
    window._albumPickerSession = null;
    selectedGalleryPaths.clear();
    syncAlbumGalleryPickerBanner();
    updateGalleryBatchBar();
    await loadGalleryFilters();
    loadStats();
    switchTab('albums');
    await openSingleAlbumView(targetAlb);
    if (typeof showAppToast === 'function') {
        showAppToast(`Album « ${targetAlb} » mis à jour (+${d.added || 0} / -${d.removed || 0}).`, 'success');
    }
}

function cancelAlbumGalleryPickerSession() {
    const targetAlb = window._albumPickerSession?.albumName || '';
    window._albumPickerSession = null;
    selectedGalleryPaths.clear();
    syncAlbumGalleryPickerBanner();
    updateGalleryBatchBar();
    if (targetAlb) {
        switchTab('albums');
        openSingleAlbumView(targetAlb);
    }
}

function closeSingleAlbumView() {
    openedAlbumName = null;
    openedAlbumObj = null;
    _singleAlbumReorderActive = false;
    _singleAlbumUseCustomOrder = false;
    document.getElementById('alb-media-reorder-banner')?.classList.add('hidden');
    document.getElementById('alb-btn-reorder-media')?.classList.remove('nav-item-active');
    selectedGalleryPaths.clear();
    updateGalleryBatchBar();
    document.getElementById('album-single-panel').classList.add('hidden');
    document.getElementById('albums-overview-panel').classList.remove('hidden');
    if (typeof _syncTopbarOptionsButton === 'function') _syncTopbarOptionsButton();
    loadAlbumsView();
}

let _singleAlbumReqSeq = 0;

async function loadSingleAlbumItems(append = false) {
    if (!openedAlbumName) return;
    if (append && singleAlbumIsLoading) return;
    if (append && singleAlbumPage >= singleAlbumTotalPages) return;

    const reqSeq = ++_singleAlbumReqSeq;
    singleAlbumIsLoading = true;
    const spinner = document.getElementById('album-loading-spinner');
    if (spinner) spinner.classList.remove('hidden');

    const targetPage = append ? singleAlbumPage + 1 : 1;
    try {
        const useCustom = (typeof galleryCustomOrder !== 'undefined' && galleryCustomOrder) || _singleAlbumUseCustomOrder;
        const p = new URLSearchParams({
            album: openedAlbumName,
            sort_by: useCustom ? 'custom' : (document.getElementById('gal-sort-by').value || 'date'),
            sort_order: useCustom ? 'asc' : (document.getElementById('gal-sort-order').value || 'desc'),
            page: targetPage,
            limit: _singleAlbumReorderActive ? 500 : 60
        });
        _syncAlbumAutoPersonsBadge();
        const res = await fetch(`/api/gallery/items?${p.toString()}`);
        if (!res.ok) {
            if (typeof showAppToast === 'function') showAppToast("Impossible de charger cet album.", 'error');
            return;
        }
        const d = await res.json();
        if (reqSeq !== _singleAlbumReqSeq || currentTab !== 'albums' || !openedAlbumName) return;
        const newItems = d.items || [];
        singleAlbumPage = d.page || targetPage;
        singleAlbumTotalPages = d.total_pages || 1;
        singleAlbumTotalItems = d.total || 0;
        lightboxIsCustomItem = false;
        document.getElementById('single-album-count').textContent = `${d.total} éléments`;

        if (!append) {
            currentGalleryItems = newItems;
            appendMediaBatchToContainer('album-single-content-area', newItems, 0, true);
        } else {
            const startIdx = currentGalleryItems.length;
            currentGalleryItems.push(...newItems);
            appendMediaBatchToContainer('album-single-content-area', newItems, startIdx, false);
        }
        const albSentinel = document.getElementById('album-scroll-sentinel');
        if (albSentinel) {
            albSentinel.classList.toggle('hidden', newItems.length === 0 || singleAlbumPage >= singleAlbumTotalPages);
        }
    } finally {
        if (reqSeq === _singleAlbumReqSeq) {
            singleAlbumIsLoading = false;
            if (spinner) spinner.classList.add('hidden');
        }
    }
}

