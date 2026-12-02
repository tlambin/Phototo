// ==================== DOUBLONS & SIMILAIRES ====================

const _cmpViewState = {
    dups: {
        layout: localStorage.getItem('phototo_dups_layout') === 'MASONRY' ? 'MASONRY' : 'GRID',
        size: localStorage.getItem('phototo_dups_size') || 'MD',
        autoMode: 'KEEP_ONE',
        extraPriorities: [],
        cache: [],
    },
    similar: {
        layout: localStorage.getItem('phototo_similar_layout') === 'MASONRY' ? 'MASONRY' : 'GRID',
        size: localStorage.getItem('phototo_similar_size') || 'MD',
        autoMode: 'KEEP_ONE',
        extraPriorities: [],
        cache: [],
    },
};

function syncComparisonLayoutSizeButtons(kind) {
    const st = _cmpViewState[kind];
    if (!st) return;
    ['GRID', 'MASONRY'].forEach(l => {
        const b = document.getElementById(`${kind}-layout-btn-${l}`);
        if (b) {
            b.classList.toggle('nav-item-active', l === st.layout);
            b.classList.toggle('ui-pill', l !== st.layout);
        }
    });
    const sl = document.getElementById(`${kind}-size-slider`);
    if (sl) {
        sl.value = String(typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(st.size) : 3);
        if (typeof syncSizeSliderTrack === 'function') syncSizeSliderTrack(sl);
    }
}

function setComparisonLayout(kind, layout) {
    if (!_cmpViewState[kind]) return;
    _cmpViewState[kind].layout = layout;
    localStorage.setItem(`phototo_${kind}_layout`, layout);
    syncComparisonLayoutSizeButtons(kind);
    renderComparisonGroupsFromCache(kind);
}

function setComparisonSize(kind, size) {
    if (!_cmpViewState[kind]) return;
    _cmpViewState[kind].size = String(typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(size) : 3);
    localStorage.setItem(`phototo_${kind}_size`, _cmpViewState[kind].size);
    syncComparisonLayoutSizeButtons(kind);
    renderComparisonGroupsFromCache(kind);
}

function toggleComparisonSortOrder(kind) {
    _toggleSortOrderInput(`${kind}-sort-order`, `${kind}-sort-dir-btn`, `${kind}-sort-arrow`, () => onComparisonControlsChanged(kind));
}

function onComparisonControlsChanged(kind) {
    renderComparisonGroupsFromCache(kind);
}

document.addEventListener('DOMContentLoaded', () => {
    syncComparisonLayoutSizeButtons('dups');
    syncComparisonLayoutSizeButtons('similar');
});

function togglePageAutoPanel(kind, forceState) {
    const panel = document.getElementById(`${kind}-auto-panel`);
    const btn = document.getElementById(`${kind}-auto-btn`);
    if (!panel) return;
    const willShow = typeof forceState === 'boolean' ? forceState : panel.classList.contains('hidden');
    panel.classList.toggle('hidden', !willShow);
    if (btn) {
        btn.classList.toggle('nav-item-active', willShow);
        btn.classList.toggle('ui-pill', !willShow);
    }
}

function setPageAutoMode(kind, mode) {
    const st = _cmpViewState[kind];
    if (!st) return;
    st.autoMode = mode === 'KEEP_BOTH' ? 'KEEP_BOTH' : 'KEEP_ONE';
    const isKeepBoth = st.autoMode === 'KEEP_BOTH';
    const prioBox = document.getElementById(`${kind}-auto-priority-box`);
    const chkBox = document.getElementById(`${kind}-auto-checks-box`);
    if (prioBox) prioBox.classList.toggle('opacity-45', isKeepBoth);
    if (chkBox) chkBox.classList.toggle('opacity-45', isKeepBoth);
}

function _getPageAutoPriorities(kind) {
    const primary = document.getElementById(`${kind}-auto-priority`)?.value || 'BEST_QUALITY';
    const extras = _cmpViewState[kind]?.extraPriorities || [];
    return [primary, ...extras].filter(Boolean);
}

function _renderPageExtraPriorities(kind) {
    const st = _cmpViewState[kind];
    if (!st) return;
    renderExtraPriorityRows(
        `${kind}-extra-priorities`,
        `${kind}-add-priority-btn`,
        st.extraPriorities || [],
        'onPageExtraPriorityChange',
        'removePageAutoPriority',
        `'${kind}'`
    );
}

function addPageAutoPriority(kind) {
    const st = _cmpViewState[kind];
    if (!st) return;
    const next = pickNextUnusedPriority(_getPageAutoPriorities(kind));
    if (!next) return;
    st.extraPriorities = [...(st.extraPriorities || []), next];
    _renderPageExtraPriorities(kind);
    onComparisonControlsChanged(kind);
}

function onPageExtraPriorityChange(kind, selectEl) {
    const st = _cmpViewState[kind];
    if (!st) return;
    const idx = Number(selectEl?.dataset?.extraPriorityIdx);
    if (Number.isInteger(idx) && idx >= 0 && idx < (st.extraPriorities || []).length) {
        st.extraPriorities[idx] = selectEl.value;
        onComparisonControlsChanged(kind);
    }
}

function removePageAutoPriority(kind, idx) {
    const st = _cmpViewState[kind];
    if (!st) return;
    st.extraPriorities = (st.extraPriorities || []).filter((_, i) => i !== idx);
    _renderPageExtraPriorities(kind);
    onComparisonControlsChanged(kind);
}

function _compareSinglePriority(a, b, prio) {
    if (prio === 'NEWEST') return (b.timestamp || 0) - (a.timestamp || 0);
    if (prio === 'OLDEST') {
        const tsA = a.timestamp || 9999999999;
        const tsB = b.timestamp || 9999999999;
        return tsA - tsB;
    }
    if (prio === 'LARGEST') return (b.file_size || 0) - (a.file_size || 0);
    const pxA = (a.width || 0) * (a.height || 0);
    const pxB = (b.width || 0) * (b.height || 0);
    return pxB - pxA;
}

function _orderComparisonItemsByPriority(items, priority = 'BEST_QUALITY') {
    const prioList = Array.isArray(priority)
        ? (priority.length ? priority : ['BEST_QUALITY'])
        : [priority || 'BEST_QUALITY'];
    return [...(items || [])].sort((a, b) => {
        for (const prio of prioList) {
            const cmp = _compareSinglePriority(a, b, prio);
            if (cmp !== 0) return cmp;
        }
        return (b.file_size || 0) - (a.file_size || 0);
    });
}

function _exactMatchItemKey(it) {
    return `${Number(it.timestamp || it.modified_at || 0)}|${Number(it.width || 0)}x${Number(it.height || 0)}|${Number(it.file_size || 0)}`;
}

function _partitionComparisonBuckets(items, exactOnly = false) {
    if (!exactOnly) return items && items.length >= 2 ? [items] : [];
    const map = new Map();
    (items || []).forEach(it => {
        const k = _exactMatchItemKey(it);
        if (!map.has(k)) map.set(k, []);
        map.get(k).push(it);
    });
    return [...map.values()].filter(b => b.length >= 2);
}

function _collectWinnersAndLosers(items, priorities, exactOnly = false) {
    const buckets = _partitionComparisonBuckets(items, exactOnly);
    const winners = [];
    const losers = [];
    buckets.forEach(bucket => {
        const ordered = _orderComparisonItemsByPriority(bucket, priorities);
        if (ordered[0]) winners.push(ordered[0]);
        losers.push(...ordered.slice(1));
    });
    return { winners, losers };
}

function _updateCheckedDeleteButtons() {
    const has = checkedDuplicatePaths.size > 0;
    const dBtn = document.getElementById('btn-delete-checked-dups');
    const sBtn = document.getElementById('btn-delete-checked-sims');
    if (dBtn) {
        dBtn.classList.toggle('hidden', !has);
        if (has) dBtn.textContent = `Supprimer la sélection (${checkedDuplicatePaths.size})`;
    }
    if (sBtn) {
        sBtn.classList.toggle('hidden', !has);
        if (has) sBtn.textContent = `Supprimer la sélection (${checkedDuplicatePaths.size})`;
    }
}

function previewPageAutoSelect(kind) {
    const st = _cmpViewState[kind];
    if (!st) return;
    const prios = _getPageAutoPriorities(kind);
    const exactOnly = Boolean(document.getElementById(`${kind}-auto-chk-exact-only`)?.checked);
    const fb = document.getElementById(`${kind}-auto-feedback`);
    if (st.autoMode === 'KEEP_BOTH') {
        st.cache.forEach(g => g.items.forEach(it => checkedDuplicatePaths.delete(it.source_path)));
        _updateCheckedDeleteButtons();
        renderComparisonGroupsFromCache(kind);
        if (fb) fb.textContent = 'Aucun fichier pré-coché (mode Garder tous les fichiers).';
        return;
    }
    let count = 0;
    st.cache.forEach(g => {
        g.items.forEach(it => checkedDuplicatePaths.delete(it.source_path));
        const { winners, losers } = _collectWinnersAndLosers(g.items, prios, exactOnly);
        winners.forEach(it => checkedDuplicatePaths.delete(it.source_path));
        losers.forEach(it => {
            if (it.source_path) {
                checkedDuplicatePaths.add(it.source_path);
                count++;
            }
        });
    });
    _updateCheckedDeleteButtons();
    renderComparisonGroupsFromCache(kind);
    if (fb) {
        fb.textContent = count > 0
            ? `${count} fichier${count > 1 ? 's' : ''} pré-coché${count > 1 ? 's' : ''} selon la priorité.`
            : (exactOnly ? 'Aucun doublon exact correspondant à pré-cocher.' : 'Aucun fichier à pré-cocher.');
    }
}

async function submitPageAutoResolve(kind) {
    const st = _cmpViewState[kind];
    if (!st) return;
    const prios = _getPageAutoPriorities(kind);
    const exactOnly = Boolean(document.getElementById(`${kind}-auto-chk-exact-only`)?.checked);
    const updateAlbums = Boolean(document.getElementById(`${kind}-auto-chk-albums`)?.checked);
    const moveToTrash = Boolean(document.getElementById(`${kind}-auto-chk-trash`)?.checked);
    const fb = document.getElementById(`${kind}-auto-feedback`);
    const url = kind === 'dups' ? '/api/duplicates/auto_resolve' : '/api/similar/auto_resolve';
    if (fb) fb.textContent = 'Traitement automatique en cours...';
    try {
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                mode: st.autoMode,
                priority: prios[0] || 'BEST_QUALITY',
                priorities: prios,
                exact_only: exactOnly,
                update_albums: updateAlbums,
                move_to_trash: moveToTrash,
            }),
        });
        if (!res.ok) {
            if (fb) fb.textContent = `Erreur (HTTP ${res.status}).`;
            return;
        }
        const d = await res.json();
        checkedDuplicatePaths.clear();
        _updateCheckedDeleteButtons();
        if (fb) {
            fb.textContent = d.status === 'kept_both'
                ? '✓ Tous les fichiers ont été conservés.'
                : `✓ ${d.resolved_count || 0} fichier${(d.resolved_count || 0) > 1 ? 's' : ''} traité${(d.resolved_count || 0) > 1 ? 's' : ''}.`;
        }
        await Promise.all([loadDuplicates(), loadSimilarGroups(), loadStats()]);
    } catch (e) {
        if (fb) fb.textContent = 'Erreur réseau lors du traitement.';
    }
}

function selectGroupLosers(kind, groupCacheIdx) {
    const st = _cmpViewState[kind];
    if (!st || !st.cache[groupCacheIdx]) return;
    const prios = _getPageAutoPriorities(kind);
    const exactOnly = Boolean(document.getElementById(`${kind}-auto-chk-exact-only`)?.checked);
    const { winners, losers } = _collectWinnersAndLosers(st.cache[groupCacheIdx].items, prios, exactOnly);
    const allAlreadyChecked = losers.length > 0 && losers.every(it => checkedDuplicatePaths.has(it.source_path));
    winners.forEach(it => checkedDuplicatePaths.delete(it.source_path));
    losers.forEach(it => {
        if (allAlreadyChecked) checkedDuplicatePaths.delete(it.source_path);
        else checkedDuplicatePaths.add(it.source_path);
    });
    _updateCheckedDeleteButtons();
    renderComparisonGroupsFromCache(kind);
}

function _getComparisonBestMetrics(items) {
    const pxList = (items || []).map(it => (it.width || 0) * (it.height || 0));
    const maxPx = Math.max(0, ...pxList);
    const hasPxDiff = new Set(pxList.filter(Boolean)).size > 1;
    const szList = (items || []).map(it => it.file_size || 0);
    const maxBytes = Math.max(0, ...szList);
    const hasSzDiff = new Set(szList.filter(Boolean)).size > 1;
    const tsList = (items || []).map(it => it.timestamp || it.modified_at || 0).filter(Boolean);
    const minTs = tsList.length ? Math.min(...tsList) : 0;
    const maxTs = tsList.length ? Math.max(...tsList) : 0;
    const hasTsDiff = new Set(tsList).size > 1;
    return { maxPx, hasPxDiff, maxBytes, hasSzDiff, minTs, maxTs, hasTsDiff };
}

function _getItemTraitBadges(item, best, darkSurface = false) {
    const badges = [];
    const px = (item.width || 0) * (item.height || 0);
    const sz = item.file_size || 0;
    const tsVal = item.timestamp || item.modified_at || 0;
    if (best?.hasPxDiff && px > 0 && px === best.maxPx) {
        badges.push({ label: 'Meilleure qualité', cls: darkSurface ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/35' : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' });
    }
    if (best?.hasSzDiff && sz > 0 && sz === best.maxBytes) {
        badges.push({ label: 'Plus gros', cls: darkSurface ? 'bg-sky-500/20 text-sky-300 border-sky-400/35' : 'bg-sky-500/15 text-sky-400 border-sky-500/30' });
    }
    if (best?.hasTsDiff && tsVal > 0) {
        if (tsVal === best.minTs) {
            badges.push({ label: 'Plus ancien', cls: darkSurface ? 'bg-amber-500/20 text-amber-300 border-amber-400/35' : 'bg-amber-500/15 text-amber-400 border-amber-500/30' });
        } else if (tsVal === best.maxTs) {
            badges.push({ label: 'Plus récent', cls: darkSurface ? 'bg-violet-500/20 text-violet-300 border-violet-400/35' : 'bg-violet-500/15 text-violet-400 border-violet-500/30' });
        }
    }
    return badges.map(b => `<span class="border px-2 py-0.5 rounded-full text-[9px] font-extrabold ${b.cls}">${b.label}</span>`).join('');
}

function renderComparisonCard(item, opts = {}) {
    const sEnc = typeof encodeSafeArg === 'function' ? encodeSafeArg(item.source_path || '') : encodeURIComponent(item.source_path || '').replace(/'/g, '%27');
    const dEnc = typeof encodeSafeArg === 'function' ? encodeSafeArg(item.dest_path || '') : encodeURIComponent(item.dest_path || '').replace(/'/g, '%27');
    const fname = escapeHtml((item.dest_path || '').split(/[\\/]/).pop() || 'Fichier');
    const folder = escapeHtml((item.dest_path || '').split(/[\\/]/).slice(0, -1).join('/'));
    const mb = item.file_size ? _formatBytesReadable(item.file_size) : '—';
    const dim = (item.width && item.height) ? `${item.width}×${item.height}` : '—';
    const isChk = checkedDuplicatePaths.has(item.source_path);
    const isWinner = Boolean(opts.isWinner);
    const layout = opts.layout || 'GRID';
    const size = opts.size || 'MD';
    const best = opts.best || {};
    const px = (item.width || 0) * (item.height || 0);
    const isBestPx = Boolean(best.hasPxDiff && px > 0 && px === best.maxPx);
    const isBestSz = Boolean(best.hasSzDiff && (item.file_size || 0) > 0 && item.file_size === best.maxBytes);
    const albumsTxt = (item.album_name || '').trim();

    const chkVisual = isChk
        ? 'select-badge-checked opacity-100'
        : 'bg-black/45 backdrop-blur-md text-white/90 border border-white/25 opacity-85 hover:opacity-100 hover:bg-black/65';
    const roleBadge = isChk
        ? `<span class="bg-rose-500/20 text-rose-400 border border-rose-500/35 px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0">À supprimer</span>`
        : (isWinner
            ? `<span class="bg-emerald-500/20 text-emerald-400 border border-emerald-500/35 px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0">★ Conservé</span>`
            : `<span class="ui-card px-2 py-0.5 rounded-full text-[10px] font-bold opacity-65 shrink-0">Copie</span>`);
    const cardStateCls = isChk
        ? 'border border-rose-500/55 bg-rose-500/[0.06]'
        : (isWinner
            ? 'border border-emerald-500/45 bg-emerald-500/[0.05]'
            : 'border border-white/10 hover:border-white/25');
    const clickHandler = (opts.kind && opts.groupCacheIdx !== undefined)
        ? `openComparisonItemLightbox('${opts.kind}', ${opts.groupCacheIdx}, '${sEnc}')`
        : `openLightboxForCustomItem('${sEnc}', '${dEnc}', ${item.timestamp || 0})`;
    const tsVal = item.timestamp || item.modified_at || 0;
    const dateStr = formatDate(tsVal);
    const timeStr = formatTime(tsVal);
    const dateTimeStr = formatDateTime(tsVal);
    const traitBadgesHtml = _getItemTraitBadges(item, best, false);

    const cmpLvl = typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(size) : 3;
    if (layout === 'MASONRY') {
        const mediaMaxH = cmpLvl <= 1 ? 'max-h-32' : (cmpLvl === 2 ? 'max-h-40' : (cmpLvl === 4 ? 'max-h-80' : (cmpLvl >= 5 ? 'max-h-96' : 'max-h-56')));
        const padCls = cmpLvl <= 2 ? 'p-2.5 rounded-2xl' : (cmpLvl >= 4 ? 'p-4 rounded-3xl' : 'p-3 rounded-2xl');

        return `
        <div data-dup-card="${sEnc}" data-is-winner="${isWinner ? '1' : '0'}" class="ui-pill ${padCls} ${cardStateCls} flex flex-col gap-2.5 transition-all">
            <div class="ui-card relative w-full rounded-2xl bg-black/30 overflow-hidden shadow-sm group">
                <label class="${chkVisual} absolute top-2 left-2 w-6 h-6 rounded-full flex items-center justify-center cursor-pointer z-10 transition shadow-md" title="Sélectionner pour supprimer">
                    <input type="checkbox" ${isChk ? 'checked' : ''} onchange="toggleDuplicateCheck('${sEnc}', this.checked)" class="sr-only"/>
                    <svg class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.6" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>
                </label>
                <div class="absolute top-2 right-2 z-10 pointer-events-none" data-dup-role>${roleBadge}</div>
                <div onclick="${clickHandler}" class="w-full flex items-center justify-center cursor-pointer">
                    ${renderMediaPreview(item.dest_path, `w-full ${mediaMaxH} object-contain group-hover:scale-[1.02] transition-transform duration-300`)}
                </div>
            </div>
            <div class="space-y-1.5 min-w-0">
                <div class="flex items-center justify-between gap-2 min-w-0">
                    <span class="font-extrabold text-xs truncate" title="${fname}">${fname}</span>
                    ${albumsTxt ? `<span class="ui-card px-2 py-0.5 rounded-full text-[9px] font-bold opacity-80 truncate max-w-[110px]" title="${escapeHtml(albumsTxt)}">${escapeHtml(albumsTxt)}</span>` : ''}
                </div>
                ${traitBadgesHtml ? `<div class="flex flex-wrap items-center gap-1">${traitBadgesHtml}</div>` : ''}
                <div class="grid grid-cols-2 gap-1.5 text-[10px]">
                    <div class="ui-card rounded-xl px-2 py-1">
                        <span class="opacity-55 block text-[9px] uppercase font-bold">Qualité</span>
                        <span class="font-extrabold ${isBestPx ? 'text-emerald-400' : ''}">${dim}</span>
                    </div>
                    <div class="ui-card rounded-xl px-2 py-1">
                        <span class="opacity-55 block text-[9px] uppercase font-bold">Poids</span>
                        <span class="font-extrabold ${isBestSz ? 'text-emerald-400' : ''}">${mb}</span>
                    </div>
                </div>
                <div class="text-[11px] font-bold opacity-80 flex items-center justify-between gap-2">
                    <span class="truncate">${dateStr}</span>
                    ${timeStr ? `<span class="opacity-75 tabular-nums shrink-0">${timeStr}</span>` : ''}
                </div>
                <div class="text-[10px] opacity-55 truncate" title="${folder}">${folder}</div>
            </div>
        </div>`;
    }

    const thumbSize = cmpLvl <= 1 ? 'w-16 h-16 rounded-xl' : (cmpLvl === 2 ? 'w-20 h-20 rounded-xl' : (cmpLvl === 4 ? 'w-36 h-36 rounded-2xl' : (cmpLvl >= 5 ? 'w-44 h-44 rounded-2xl' : 'w-28 h-28 rounded-2xl')));
    return `
    <div data-dup-card="${sEnc}" data-is-winner="${isWinner ? '1' : '0'}" class="ui-pill rounded-2xl p-3 ${cardStateCls} flex items-start gap-3 transition-all">
        <div class="ui-card relative ${thumbSize} overflow-hidden shrink-0 shadow-sm group">
            <label class="${chkVisual} absolute top-1.5 left-1.5 w-6 h-6 rounded-full flex items-center justify-center cursor-pointer z-10 transition shadow-md" title="Sélectionner pour supprimer">
                <input type="checkbox" ${isChk ? 'checked' : ''} onchange="toggleDuplicateCheck('${sEnc}', this.checked)" class="sr-only"/>
                <svg class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.6" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>
            </label>
            <div onclick="${clickHandler}" class="w-full h-full cursor-pointer">
                ${renderMediaPreview(item.dest_path, "w-full h-full object-cover group-hover:scale-105 transition-transform duration-300")}
            </div>
        </div>
        <div class="text-xs space-y-1.5 min-w-0 flex-1">
            <div class="flex items-center justify-between gap-1.5 min-w-0">
                <span class="font-extrabold text-xs truncate" title="${fname}">${fname}</span>
                <span data-dup-role>${roleBadge}</span>
            </div>
            ${traitBadgesHtml ? `<div class="flex flex-wrap items-center gap-1">${traitBadgesHtml}</div>` : ''}
            <div class="flex flex-wrap items-center gap-1.5 text-[10px] font-extrabold">
                <span class="ui-card px-2 py-0.5 rounded-full ${isBestPx ? 'text-emerald-400' : ''}">${dim}</span>
                <span class="ui-card px-2 py-0.5 rounded-full ${isBestSz ? 'text-emerald-400' : ''}">${mb}</span>
                ${albumsTxt ? `<span class="ui-card px-2 py-0.5 rounded-full opacity-80 truncate max-w-[110px]" title="${escapeHtml(albumsTxt)}">${escapeHtml(albumsTxt)}</span>` : ''}
            </div>
            <div class="text-[11px] font-bold opacity-80 truncate">${dateTimeStr}</div>
            <div class="text-[10px] opacity-55 truncate" title="${folder}">${folder}</div>
        </div>
    </div>`;
}

function _patchDuplicateCardDOM(encSrc, isChk) {
    const cards = document.querySelectorAll('[data-dup-card]');
    cards.forEach(card => {
        if (card.dataset?.dupCard !== encSrc) return;
        const isWinner = card.dataset?.isWinner === '1';
        const cb = card.querySelector('input[type="checkbox"]');
        if (cb) cb.checked = isChk;
        const lbl = card.querySelector('label');
        if (lbl) {
            lbl.classList.remove('select-badge-checked', 'opacity-100', 'bg-black/45', 'backdrop-blur-md', 'text-white/90', 'border', 'border-white/25', 'opacity-85', 'hover:opacity-100', 'hover:bg-black/65');
            if (isChk) {
                lbl.classList.add('select-badge-checked', 'opacity-100');
            } else {
                lbl.classList.add('bg-black/45', 'backdrop-blur-md', 'text-white/90', 'border', 'border-white/25', 'opacity-85', 'hover:opacity-100', 'hover:bg-black/65');
            }
        }
        card.classList.remove('border-rose-500/55', 'bg-rose-500/[0.06]', 'border-emerald-500/45', 'bg-emerald-500/[0.05]', 'border-white/10', 'hover:border-white/25');
        if (isChk) {
            card.classList.add('border-rose-500/55', 'bg-rose-500/[0.06]');
        } else if (isWinner) {
            card.classList.add('border-emerald-500/45', 'bg-emerald-500/[0.05]');
        } else {
            card.classList.add('border-white/10', 'hover:border-white/25');
        }
        const roleEl = card.querySelector('[data-dup-role]');
        if (roleEl) {
            roleEl.innerHTML = isChk
                ? `<span class="bg-rose-500/20 text-rose-400 border border-rose-500/35 px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0">À supprimer</span>`
                : (isWinner
                    ? `<span class="bg-emerald-500/20 text-emerald-400 border border-emerald-500/35 px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0">★ Conservé</span>`
                    : `<span class="ui-card px-2 py-0.5 rounded-full text-[10px] font-bold opacity-65 shrink-0">Copie</span>`);
        }
    });
}

function toggleDuplicateCheck(encSrc, checked) {
    const src = decodeURIComponent(encSrc);
    if (checked) checkedDuplicatePaths.add(src);
    else checkedDuplicatePaths.delete(src);
    _updateCheckedDeleteButtons();
    _patchDuplicateCardDOM(encSrc, Boolean(checked));
    const kind = (currentTab === 'dups' || currentTab === 'similar') ? currentTab : null;
    if (kind && _cmpViewState[kind]) {
        const st = _cmpViewState[kind];
        const filterBy = document.getElementById(`${kind}-filter-by`)?.value || 'ALL';
        const filtered = _filterComparisonGroups(st.cache || [], filterBy);
        _renderComparisonSummaryBar(kind, st.cache || [], filtered);
    }
}

async function deleteCheckedDuplicates() {
    if (!checkedDuplicatePaths.size) return;
    const res = await fetch('/api/trash/action', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({source_paths: Array.from(checkedDuplicatePaths), action: 'MOVE_TO_TRASH'})
    });
    if (!res.ok) {
        if (typeof showAppToast === 'function') showAppToast("Impossible de déplacer la sélection vers la corbeille.", 'error');
        return;
    }
    checkedDuplicatePaths.clear();
    _updateCheckedDeleteButtons();
    loadDuplicates(); loadSimilarGroups(); loadStats();
}

function _formatBytesReadable(bytes) {
    if (!bytes || bytes <= 0) return '0 Mo';
    if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2).replace('.', ',')} Go`;
    return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} Mo`;
}

function _filterComparisonGroups(groups, filterBy) {
    if (!filterBy || filterBy === 'ALL') return groups;
    return groups.filter(g => {
        const items = g.items || [];
        if (filterBy === 'EXACT_ONLY') {
            return _collectWinnersAndLosers(items, [], true).winners.length > 0;
        }
        if (filterBy === 'DIFF_QUALITY') {
            const dims = new Set(items.map(it => `${it.width || 0}x${it.height || 0}`).filter(d => d !== '0x0'));
            return dims.size > 1;
        }
        if (filterBy === 'PHOTOS') {
            return items.every(it => !(typeof isVideoFile === 'function' && isVideoFile(it.dest_path)));
        }
        if (filterBy === 'VIDEOS') {
            return items.some(it => typeof isVideoFile === 'function' && isVideoFile(it.dest_path));
        }
        if (filterBy === 'MULTI') {
            return items.length > 2;
        }
        if (filterBy === 'CHECKED') {
            return items.some(it => it.source_path && checkedDuplicatePaths.has(it.source_path));
        }
        return true;
    });
}

function clearCheckedComparisonSelection(kind) {
    checkedDuplicatePaths.clear();
    _updateCheckedDeleteButtons();
    renderComparisonGroupsFromCache(kind);
}

function resetComparisonFilter(kind) {
    const sel = document.getElementById(`${kind}-filter-by`);
    if (sel) sel.value = 'ALL';
    renderComparisonGroupsFromCache(kind);
}

function _renderComparisonSummaryBar(kind, groups, filtered) {
    const bar = document.getElementById(`${kind}-summary-bar`);
    if (!bar) return;
    if (!groups || !groups.length) {
        bar.classList.add('hidden');
        bar.innerHTML = '';
        return;
    }
    const visibleExtra = filtered.reduce((s, g) => s + Math.max(0, g.items.length - 1), 0);
    const visibleRecover = filtered.reduce((s, g) => s + (g.recoverableBytes || 0), 0);
    let checkedBytes = 0;
    const seenPaths = new Set();
    groups.forEach(g => (g.items || []).forEach(it => {
        if (it.source_path && checkedDuplicatePaths.has(it.source_path) && !seenPaths.has(it.source_path)) {
            seenPaths.add(it.source_path);
            checkedBytes += Number(it.file_size || 0);
        }
    }));
    const checkedCount = seenPaths.size;
    const groupLabel = filtered.length !== groups.length
        ? `${filtered.length} / ${groups.length}`
        : `${groups.length}`;

    bar.innerHTML = `
    <div class="ui-card rounded-3xl p-3.5 sm:px-5 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div class="flex flex-wrap items-center gap-2.5 sm:gap-4">
            <div class="ui-pill rounded-2xl px-3.5 py-2 flex items-center gap-2.5">
                <div class="w-8 h-8 rounded-xl ui-card flex items-center justify-center opacity-80">
                    <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                        <rect x="3" y="3" width="13" height="13" rx="2"/><path d="M8 21h11a2 2 0 0 0 2-2V8"/>
                    </svg>
                </div>
                <div class="leading-tight">
                    <div class="text-[10px] font-bold uppercase tracking-wider opacity-60">Groupes détectés</div>
                    <div class="text-xs sm:text-sm font-extrabold">${groupLabel} <span class="font-semibold opacity-65 text-[11px]">· ${visibleExtra} en trop</span></div>
                </div>
            </div>
            <div class="ui-pill rounded-2xl px-3.5 py-2 flex items-center gap-2.5">
                <div class="w-8 h-8 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center">
                    <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>
                    </svg>
                </div>
                <div class="leading-tight">
                    <div class="text-[10px] font-bold uppercase tracking-wider opacity-60">Espace récupérable</div>
                    <div class="text-xs sm:text-sm font-extrabold text-emerald-400">${_formatBytesReadable(visibleRecover)}</div>
                </div>
            </div>
            <div class="ui-pill rounded-2xl px-3.5 py-2 flex items-center gap-2.5">
                <div class="w-8 h-8 rounded-xl ${checkedCount > 0 ? 'bg-rose-500/20 text-rose-400' : 'ui-card opacity-70'} flex items-center justify-center">
                    <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24">
                        <polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>
                    </svg>
                </div>
                <div class="leading-tight">
                    <div class="text-[10px] font-bold uppercase tracking-wider opacity-60">Sélection</div>
                    <div class="text-xs sm:text-sm font-extrabold ${checkedCount > 0 ? 'text-rose-400' : ''}">${checkedCount} coché${checkedCount > 1 ? 's' : ''}${checkedCount > 0 ? ` <span class="font-semibold opacity-75 text-[11px]">(${_formatBytesReadable(checkedBytes)})</span>` : ''}</div>
                </div>
            </div>
        </div>
        <div class="flex flex-wrap items-center gap-2 ml-auto">
            <button id="${kind}-auto-btn" type="button" onclick="togglePageAutoPanel('${kind}')"
                    title="Ouvrir le guide de sélection automatique"
                    class="${!document.getElementById(`${kind}-auto-panel`)?.classList.contains('hidden') ? 'nav-item-active' : 'ui-pill hover:bg-[var(--bg-hover)]'} px-3.5 py-2 rounded-full text-xs font-extrabold transition cursor-pointer flex items-center gap-1.5">
                <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>
                <span>Guide de sélection</span>
            </button>
            <button type="button" onclick="previewPageAutoSelect('${kind}')"
                    class="ui-pill hover:bg-[var(--bg-hover)] px-3.5 py-2 rounded-full text-xs font-extrabold transition cursor-pointer">
                Pré-cocher tout
            </button>
            ${checkedCount > 0 ? `
            <button type="button" onclick="clearCheckedComparisonSelection('${kind}')"
                    class="ui-pill hover:bg-[var(--bg-hover)] px-3.5 py-2 rounded-full text-xs font-bold opacity-80 hover:opacity-100 transition cursor-pointer">
                Tout décocher
            </button>
            <button type="button" onclick="deleteCheckedDuplicates()"
                    class="bg-rose-600 hover:bg-rose-500 text-white px-4 py-2 rounded-full text-xs font-extrabold shadow-md transition cursor-pointer">
                Corbeille (${checkedCount})
            </button>` : ''}
        </div>
    </div>`;
    bar.classList.remove('hidden');
}

function _renderComparisonEmptyState(kind, isFiltered) {
    if (isFiltered) {
        return `
        <div class="ui-card rounded-3xl p-10 text-center space-y-3 shadow-sm">
            <div class="w-12 h-12 rounded-2xl ui-pill mx-auto flex items-center justify-center opacity-75">
                <svg class="w-6 h-6" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                    <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>
                </svg>
            </div>
            <div class="text-base font-extrabold">Aucun groupe pour ce filtre</div>
            <p class="text-xs opacity-65 max-w-md mx-auto">Modifiez le critère de filtre ou réaffichez tous les groupes détectés.</p>
            <button type="button" onclick="resetComparisonFilter('${kind}')" class="plum-btn px-5 py-2 rounded-full text-xs font-extrabold shadow-md cursor-pointer">
                Afficher tous les groupes
            </button>
        </div>`;
    }
    const isDups = kind === 'dups';
    const title = isDups ? 'Aucun doublon dans votre bibliothèque' : 'Aucune série similaire détectée';
    const desc = isDups
        ? 'Tous vos fichiers sont uniques bit à bit, ou l’analyse n’a pas encore été lancée sur vos derniers médias.'
        : 'Aucune photo ou vidéo visuellement proche n’a été trouvée pour le moment.';
    const taskCode = isDups ? 'DEDUP' : 'SIMILAR';
    return `
    <div class="ui-card rounded-3xl p-10 text-center space-y-3.5 shadow-sm">
        <div class="w-14 h-14 rounded-2xl ui-pill mx-auto flex items-center justify-center text-emerald-400">
            <svg class="w-7 h-7" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/>
            </svg>
        </div>
        <div class="text-base font-extrabold">${title}</div>
        <p class="text-xs opacity-65 max-w-md mx-auto leading-relaxed">${desc}</p>
        <div class="pt-1">
            <button type="button" onclick="runTask('${taskCode}')" class="plum-btn px-6 py-2.5 rounded-full text-xs font-extrabold shadow-md inline-flex items-center gap-2 cursor-pointer">
                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                <span>Lancer l'analyse</span>
            </button>
        </div>
    </div>`;
}

function renderComparisonGroupsFromCache(kind) {
    const st = _cmpViewState[kind];
    const container = document.getElementById(kind === 'dups' ? 'dups-container' : 'similar-container');
    const totalLbl = document.getElementById(`${kind}-total-label`);
    if (!st || !container) return;

    const groups = st.cache || [];
    const filterBy = document.getElementById(`${kind}-filter-by`)?.value || 'ALL';
    const filtered = _filterComparisonGroups(groups, filterBy);
    const totalExtra = filtered.reduce((s, g) => s + Math.max(0, g.items.length - 1), 0);
    const totalRecover = filtered.reduce((s, g) => s + (g.recoverableBytes || 0), 0);
    if (totalLbl) {
        if (!groups.length) {
            totalLbl.textContent = '0 groupe';
        } else if (filterBy !== 'ALL') {
            totalLbl.textContent = `${filtered.length} / ${groups.length} groupe${groups.length > 1 ? 's' : ''} · ${_formatBytesReadable(totalRecover)} récupérable${totalExtra > 1 ? 's' : ''}`;
        } else {
            totalLbl.textContent = `${groups.length} groupe${groups.length > 1 ? 's' : ''} · ${_formatBytesReadable(totalRecover)} récupérable${totalExtra > 1 ? 's' : ''}`;
        }
    }

    _renderComparisonSummaryBar(kind, groups, filtered);

    if (!groups.length) {
        container.innerHTML = _renderComparisonEmptyState(kind, false);
        if (typeof updateFloatingGroupPill === 'function') updateFloatingGroupPill();
        return;
    }

    if (!filtered.length) {
        container.innerHTML = _renderComparisonEmptyState(kind, true);
        if (typeof updateFloatingGroupPill === 'function') updateFloatingGroupPill();
        return;
    }

    const sortBy = document.getElementById(`${kind}-sort-by`)?.value || 'date';
    const sortOrder = document.getElementById(`${kind}-sort-order`)?.value || 'desc';
    const autoPrios = _getPageAutoPriorities(kind);
    const exactOnly = Boolean(document.getElementById(`${kind}-auto-chk-exact-only`)?.checked);
    const dir = sortOrder === 'asc' ? 1 : -1;

    const sorted = [...filtered].sort((a, b) => {
        if (sortBy === 'size') {
            const diff = (a.recoverableBytes || 0) - (b.recoverableBytes || 0);
            if (diff !== 0) return dir * diff;
        } else if (sortBy === 'count') {
            const diff = a.items.length - b.items.length;
            if (diff !== 0) return dir * diff;
        } else if (sortBy === 'name') {
            const diff = (a.title || '').localeCompare(b.title || '', 'fr', { sensitivity: 'base' });
            if (diff !== 0) return dir * diff;
        } else {
            const diff = (a.recentTs || 0) - (b.recentTs || 0);
            if (diff !== 0) return dir * diff;
        }
        return (a.title || '').localeCompare(b.title || '', 'fr', { sensitivity: 'base' });
    });

    const cmpLvlGrid = typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(st.size) : 3;
    const cardsGridCls = cmpLvlGrid <= 1
        ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2'
        : (cmpLvlGrid === 2 ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5'
            : (cmpLvlGrid === 4 ? 'grid grid-cols-1 md:grid-cols-2 gap-4'
                : (cmpLvlGrid >= 5 ? 'grid grid-cols-1 gap-5' : 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3')));

    const renderGroupCard = (g, idxInList) => {
        const ordered = _orderComparisonItemsByPriority(g.items, autoPrios);
        const { winners, losers } = _collectWinnersAndLosers(g.items, autoPrios, exactOnly);
        const winnerPaths = new Set(winners.map(w => w.source_path).filter(Boolean));
        const best = _getComparisonBestMetrics(ordered);
        const allLosersChecked = losers.length > 0 && losers.every(l => l.source_path && checkedDuplicatePaths.has(l.source_path));
        const hasVideo = ordered.some(it => typeof isVideoFile === 'function' && isVideoFile(it.dest_path));
        const typeIcon = hasVideo
            ? '<svg class="w-3.5 h-3.5 shrink-0 opacity-75" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><rect x="2" y="5" width="15" height="14" rx="2"/><polygon points="23 7 17 12 23 17 23 7"/></svg>'
            : '<svg class="w-3.5 h-3.5 shrink-0 opacity-75" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>';
        const kindBadge = kind === 'dups' ? 'Copies exactes' : 'Série proche';
        return `
        <div class="ui-card rounded-3xl p-4 sm:p-5 space-y-3.5 shadow-sm border border-white/10">
            <div class="flex flex-wrap items-center justify-between gap-2.5 pb-1 border-b border-white/10">
                <div class="flex flex-wrap items-center gap-2 min-w-0">
                    <span class="ui-pill w-7 h-7 rounded-xl flex items-center justify-center shrink-0">${typeIcon}</span>
                    <span class="text-sm font-extrabold truncate">${escapeHtml(g.title || `${kind === 'dups' ? 'Doublon' : 'Série'} ${idxInList + 1}`)}</span>
                    <span class="ui-pill px-2.5 py-0.5 rounded-full text-[10px] font-extrabold">${kindBadge} · ${g.items.length} fichiers</span>
                    ${exactOnly && winnerPaths.size === 0 ? '<span class="ui-pill px-2.5 py-0.5 rounded-full text-[10px] font-bold opacity-65">Non exact (ignoré)</span>' : ''}
                    ${g.recoverableBytes > 0 ? `<span class="bg-emerald-500/15 text-emerald-400 border border-emerald-500/25 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold">+${_formatBytesReadable(g.recoverableBytes)} libérables</span>` : ''}
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                    <button type="button" onclick="openCompareModal('${kind}', ${g._cacheIdx})"
                            class="ui-pill hover:bg-[var(--bg-hover)] px-3 py-1.5 rounded-full text-[11px] font-extrabold transition cursor-pointer flex items-center gap-1.5">
                        <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24">
                            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>
                        </svg>
                        Comparer
                    </button>
                    <button type="button" onclick="selectGroupLosers('${kind}', ${g._cacheIdx})"
                            class="${allLosersChecked ? 'bg-rose-500/20 text-rose-400 border border-rose-500/35' : 'ui-pill hover:bg-[var(--bg-hover)]'} px-3 py-1.5 rounded-full text-[11px] font-extrabold transition cursor-pointer">
                        ${allLosersChecked ? '✓ Doublons cochés' : 'Cocher les doublons'}
                    </button>
                </div>
            </div>
            <div class="${cardsGridCls}">
                ${ordered.map((item) => renderComparisonCard(item, { isWinner: Boolean(item.source_path && winnerPaths.has(item.source_path)), layout: st.layout, size: st.size, kind, groupCacheIdx: g._cacheIdx, best })).join('')}
            </div>
        </div>`;
    };

    container.innerHTML = '';
    const _CMP_CHUNK = 25;
    let cmpShown = 0;
    const appendCmpChunk = () => {
        const oldMore = document.getElementById(`${kind}-load-more-groups`);
        if (oldMore) oldMore.remove();
        const nextEnd = Math.min(sorted.length, cmpShown + _CMP_CHUNK);
        if (nextEnd > cmpShown) {
            container.insertAdjacentHTML('beforeend', sorted.slice(cmpShown, nextEnd).map((g, idx) => renderGroupCard(g, cmpShown + idx)).join(''));
            cmpShown = nextEnd;
        }
        const rem = sorted.length - cmpShown;
        if (rem > 0) {
            container.insertAdjacentHTML('beforeend', `
                <div id="${kind}-load-more-groups" class="flex justify-center pt-2 pb-4">
                    <button type="button" data-cmp-more="${kind}"
                            class="ui-pill hover:bg-[var(--bg-hover)] px-6 py-2.5 rounded-full text-xs font-extrabold transition cursor-pointer">
                        Afficher ${Math.min(_CMP_CHUNK, rem)} groupe(s) supplémentaire(s) (${rem} restant(s))
                    </button>
                </div>
            `);
            const btn = container.querySelector(`[data-cmp-more="${kind}"]`);
            if (btn) btn.onclick = appendCmpChunk;
        }
    };
    appendCmpChunk();
    if (typeof updateFloatingGroupPill === 'function') updateFloatingGroupPill();
}

function _buildNormalizedComparisonGroups(rawGroups, isDups) {
    return (rawGroups || [])
        .map((raw, i) => {
            const items = isDups ? [raw.master, ...(raw.duplicates || [])].filter(Boolean) : (raw || []).filter(Boolean);
            const recentTs = items.reduce((mx, it) => Math.max(mx, Number(it.timestamp || 0)), 0);
            const sizes = items.map(it => Number(it.file_size || 0)).sort((a, b) => b - a);
            const recoverableBytes = sizes.slice(1).reduce((s, v) => s + v, 0);
            const leadName = (items[0]?.dest_path || items[0]?.source_path || '').split(/[\\/]/).pop() || `${isDups ? 'Doublon' : 'Similarité'} ${i + 1}`;
            return {
                _cacheIdx: i,
                title: leadName,
                items,
                recentTs,
                recoverableBytes,
            };
        })
        .filter(g => g.items.length > 1)
        .map((g, idx) => ({ ...g, _cacheIdx: idx }));
}

let _dupsLoadSeq = 0;
let _similarLoadSeq = 0;

async function loadDuplicates() {
    const seq = ++_dupsLoadSeq;
    const res = await fetch('/api/duplicates');
    if (!res.ok) {
        if (typeof showAppToast === 'function') showAppToast("Impossible de charger les doublons.", 'error');
        return;
    }
    const d = await res.json();
    if (seq !== _dupsLoadSeq) return;
    _cmpViewState.dups.cache = _buildNormalizedComparisonGroups(d.groups || [], true);
    syncComparisonLayoutSizeButtons('dups');
    renderComparisonGroupsFromCache('dups');
}

async function loadSimilarGroups() {
    const seq = ++_similarLoadSeq;
    const res = await fetch('/api/similar/groups');
    if (!res.ok) {
        if (typeof showAppToast === 'function') showAppToast("Impossible de charger les médias similaires.", 'error');
        return;
    }
    const d = await res.json();
    if (seq !== _similarLoadSeq) return;
    _cmpViewState.similar.cache = _buildNormalizedComparisonGroups(d.groups || [], false);
    syncComparisonLayoutSizeButtons('similar');
    renderComparisonGroupsFromCache('similar');
}

// ==================== COMPARAISON CÔTÉ À CÔTE & VISIONNEUSE DOUBLONS ====================

let _compareModalState = {
    items: [],
    kind: null,
    title: '',
    leftIdx: 0,
    rightIdx: 1,
    showAll: false,
    zoomed: false,
};

function openComparisonItemLightbox(kind, groupCacheIdx, encSrc) {
    const grp = _cmpViewState[kind]?.cache?.[groupCacheIdx];
    if (!grp || !grp.items || !grp.items.length) return;
    const ordered = _orderComparisonItemsByPriority(grp.items, _getPageAutoPriorities(kind));
    const src = decodeURIComponent(encSrc || '');
    const idx = Math.max(0, ordered.findIndex(it => it.source_path === src));
    openLightboxForComparisonGroup(ordered, idx, { kind, groupCacheIdx, title: grp.title || '' });
}

function openCompareModal(kind, groupCacheIdx) {
    const grp = _cmpViewState[kind]?.cache?.[groupCacheIdx];
    if (!grp || !grp.items || grp.items.length < 2) return;
    const ordered = _orderComparisonItemsByPriority(grp.items, _getPageAutoPriorities(kind));
    openCompareModalWithItems(ordered, { kind, title: grp.title || '' });
}

function openCompareModalFromLightbox() {
    const items = (typeof currentLightboxDupGroup !== 'undefined' && currentLightboxDupGroup?.items?.length >= 2)
        ? currentLightboxDupGroup.items
        : (Array.isArray(window._lbDetectedDupItems) ? window._lbDetectedDupItems : []);
    if (!items || items.length < 2) return;
    const kind = currentLightboxDupGroup?.kind || 'dups';
    const ordered = _orderComparisonItemsByPriority(items, _getPageAutoPriorities(kind));
    openCompareModalWithItems(ordered, { kind, title: currentLightboxDupGroup?.title || '' });
}

function openCompareModalWithItems(items, opts = {}) {
    const clean = (items || []).filter(Boolean).map(it => ({ ...it }));
    if (clean.length < 2) return;
    _compareModalState = {
        items: clean,
        kind: opts.kind || 'dups',
        title: opts.title || '',
        leftIdx: 0,
        rightIdx: Math.min(1, clean.length - 1),
        showAll: false,
        zoomed: false,
    };
    const modal = document.getElementById('compare-modal');
    if (modal) modal.classList.remove('hidden');
    renderCompareModal();
}

function closeCompareModal() {
    const modal = document.getElementById('compare-modal');
    if (modal) modal.classList.add('hidden');
}

function toggleCompareZoom() {
    _compareModalState.zoomed = !_compareModalState.zoomed;
    renderCompareModal();
}

function toggleCompareShowAll() {
    _compareModalState.showAll = !_compareModalState.showAll;
    renderCompareModal();
}

function setComparePaneSlot(side, idx) {
    const total = _compareModalState.items.length;
    if (idx < 0 || idx >= total) return;
    if (side === 'left') _compareModalState.leftIdx = idx;
    else _compareModalState.rightIdx = idx;
    renderCompareModal();
}

function toggleCompareItemCheck(idx) {
    const item = _compareModalState.items[idx];
    if (!item || !item.source_path) return;
    if (checkedDuplicatePaths.has(item.source_path)) checkedDuplicatePaths.delete(item.source_path);
    else checkedDuplicatePaths.add(item.source_path);
    _updateCheckedDeleteButtons();
    if (currentTab === 'dups' || currentTab === 'similar') renderComparisonGroupsFromCache(currentTab);
    renderCompareModal();
}

function keepOnlyCompareItem(idx) {
    const items = _compareModalState.items;
    if (!items[idx]) return;
    items.forEach((it, i) => {
        if (!it.source_path) return;
        if (i === idx) checkedDuplicatePaths.delete(it.source_path);
        else checkedDuplicatePaths.add(it.source_path);
    });
    _updateCheckedDeleteButtons();
    if (currentTab === 'dups' || currentTab === 'similar') renderComparisonGroupsFromCache(currentTab);
    renderCompareModal();
}

function openCompareItemInLightbox(idx) {
    const items = _compareModalState.items;
    if (!items[idx]) return;
    closeCompareModal();
    openLightboxForComparisonGroup(items, idx, { kind: _compareModalState.kind || 'dups', title: _compareModalState.title });
}

async function deleteCheckedInCompareModal() {
    const targets = _compareModalState.items.filter(it => it.source_path && checkedDuplicatePaths.has(it.source_path));
    if (!targets.length) return;
    const paths = targets.map(it => it.source_path);
    const res = await fetch('/api/trash/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source_paths: paths, action: 'MOVE_TO_TRASH' }),
    });
    if (!res.ok) return;
    const removed = new Set(paths);
    paths.forEach(p => checkedDuplicatePaths.delete(p));
    _updateCheckedDeleteButtons();
    _compareModalState.items = _compareModalState.items.filter(it => !removed.has(it.source_path));
    loadDuplicates();
    loadSimilarGroups();
    loadStats();
    if (_compareModalState.items.length < 2) {
        closeCompareModal();
        if (typeof currentLightboxDupGroup !== 'undefined' && currentLightboxDupGroup) closeLightbox();
        return;
    }
    if (typeof currentLightboxDupGroup !== 'undefined' && currentLightboxDupGroup && Array.isArray(currentLightboxDupGroup.items)) {
        currentLightboxDupGroup.items = _compareModalState.items.map(it => ({ ...it }));
        currentGalleryItems = currentLightboxDupGroup.items.map(it => ({ ...it }));
        if (typeof _renderLightboxDuplicatesBar === 'function') {
            _renderLightboxDuplicatesBar(currentLightboxDupGroup.items, currentGalleryItems[0]?.source_path || '', true);
        }
    }
    _compareModalState.leftIdx = Math.min(_compareModalState.leftIdx, _compareModalState.items.length - 1);
    _compareModalState.rightIdx = Math.min(_compareModalState.rightIdx, _compareModalState.items.length - 1);
    if (_compareModalState.leftIdx === _compareModalState.rightIdx) {
        _compareModalState.rightIdx = (_compareModalState.leftIdx + 1) % _compareModalState.items.length;
    }
    renderCompareModal();
}

function onCompareMediaDimensionsLoaded(idx, w, h) {
    const item = _compareModalState.items?.[idx];
    if (!item || !w || !h) return;
    if (Number(item.width || 0) > 0 && Number(item.height || 0) > 0) return;
    item.width = Number(w);
    item.height = Number(h);
    const dimEl = document.getElementById(`compare-pane-dim-${idx}`);
    if (dimEl) dimEl.textContent = `${item.width} × ${item.height}`;
}

function renderCompareModal() {
    const grid = document.getElementById('compare-modal-grid');
    if (!grid) return;
    const { items, kind, title, leftIdx, rightIdx, showAll, zoomed } = _compareModalState;
    const kindLabel = kind === 'similar' ? 'Similaires' : 'Doublons';

    const titleEl = document.getElementById('compare-modal-title');
    if (titleEl) titleEl.textContent = title ? `Comparaison · ${title}` : 'Comparaison côte à côte';
    const badgeEl = document.getElementById('compare-modal-badge');
    if (badgeEl) badgeEl.textContent = `${kindLabel} · ${items.length} fichiers`;
    const zoomBtn = document.getElementById('compare-zoom-btn');
    if (zoomBtn) {
        zoomBtn.textContent = zoomed ? 'Zoom 2× (actif)' : 'Zoom 100%';
        zoomBtn.classList.toggle('bg-white/25', zoomed);
    }
    const showAllBtn = document.getElementById('compare-showall-btn');
    if (showAllBtn) {
        showAllBtn.classList.toggle('hidden', items.length <= 2);
        showAllBtn.textContent = showAll ? 'Côte à côte (2)' : `Tout afficher (${items.length})`;
    }

    const bestMetrics = _getComparisonBestMetrics(items);
    const { maxPx, hasPxDiff, maxBytes, hasSzDiff, minTs, hasTsDiff } = bestMetrics;

    const prios = _getPageAutoPriorities(kind || 'dups');
    const { winners } = _collectWinnersAndLosers(items, prios, false);
    const winnerPaths = new Set(winners.map(w => w.source_path).filter(Boolean));

    const paneIndices = showAll ? items.map((_, i) => i) : (items.length >= 2 ? [leftIdx, rightIdx] : [0]);
    grid.className = showAll
        ? `flex-1 min-h-0 grid grid-cols-1 md:grid-cols-2 ${items.length >= 3 ? 'xl:grid-cols-3' : ''} gap-3 overflow-y-auto no-scrollbar`
        : 'flex-1 min-h-0 grid grid-cols-1 md:grid-cols-2 gap-3 overflow-y-auto no-scrollbar';

    grid.innerHTML = paneIndices.map((idx, panePos) => {
        const item = items[idx];
        const fname = escapeHtml((item.dest_path || item.source_path || '').split(/[\\/]/).pop() || `Fichier ${idx + 1}`);
        const folder = escapeHtml((item.dest_path || item.source_path || '').split(/[\\/]/).slice(0, -1).join('/'));
        const px = (item.width || 0) * (item.height || 0);
        const dimTxt = (item.width && item.height) ? `${item.width} × ${item.height}` : 'Inconnue';
        const mbTxt = item.file_size ? _formatBytesReadable(item.file_size) : 'Inconnue';
        const tsVal = item.timestamp || item.modified_at || 0;
        const isBestPx = hasPxDiff && px > 0 && px === maxPx;
        const isBestSz = hasSzDiff && (item.file_size || 0) > 0 && item.file_size === maxBytes;
        const isOldestTs = hasTsDiff && tsVal > 0 && tsVal === minTs;
        const isWinner = Boolean(item.source_path && winnerPaths.has(item.source_path));
        const isChk = Boolean(item.source_path && checkedDuplicatePaths.has(item.source_path));
        const isVid = typeof isVideoFile === 'function' && isVideoFile(item.dest_path);
        const mediaUrl = `/media?path=${encodeURIComponent(item.dest_path)}`;
        const side = panePos === 0 ? 'left' : 'right';
        const albumsTxt = (item.album_name || '').trim();
        const modalTraitBadges = _getItemTraitBadges(item, bestMetrics, true);

        const switcherHtml = (!showAll && items.length > 2)
            ? `<div class="flex flex-wrap items-center gap-1 pb-1">
                ${items.map((optIt, optIdx) => {
                    const active = optIdx === idx;
                    const optName = escapeHtml((optIt.dest_path || '').split(/[\\/]/).pop() || `#${optIdx + 1}`);
                    return `<button type="button" onclick="setComparePaneSlot('${side}', ${optIdx})" title="${optName}"
                                    class="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold transition cursor-pointer ${active ? 'bg-white text-[#1E1E1E]' : 'bg-white/10 hover:bg-white/20 text-white/80'}">#${optIdx + 1}</button>`;
                }).join('')}
               </div>`
            : '';

        return `
        <div class="bg-white/10 backdrop-blur-md border ${isChk ? 'border-rose-400/75 ring-1 ring-rose-400/40' : (isWinner ? 'border-emerald-400/55 ring-1 ring-emerald-400/25' : 'border-white/15')} rounded-3xl p-3 sm:p-4 flex flex-col gap-2.5 min-h-[340px]">
            ${switcherHtml}
            <div class="flex items-center justify-between gap-2 min-w-0">
                <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-2 min-w-0">
                        <span class="text-xs sm:text-sm font-extrabold truncate">${fname}</span>
                        ${isWinner ? '<span class="bg-emerald-500/25 text-emerald-300 border border-emerald-400/40 px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0">★ Conservé</span>' : ''}
                        ${isChk ? '<span class="bg-rose-500/25 text-rose-200 border border-rose-400/40 px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0">À supprimer</span>' : ''}
                    </div>
                    <div class="flex items-center gap-2 text-[10px] text-white/60 truncate">
                        <span class="truncate" title="${folder}">${folder}</span>
                        ${albumsTxt ? `<span class="bg-white/15 text-white px-2 py-0.5 rounded-full font-bold shrink-0">${escapeHtml(albumsTxt)}</span>` : ''}
                    </div>
                    ${modalTraitBadges ? `<div class="flex flex-wrap items-center gap-1 pt-1">${modalTraitBadges}</div>` : ''}
                </div>
                <button type="button" onclick="openCompareItemInLightbox(${idx})"
                        class="bg-white/10 hover:bg-white/20 px-2.5 py-1 rounded-full text-[10px] font-extrabold transition cursor-pointer shrink-0">
                    Plein écran
                </button>
            </div>

            <div class="flex-1 min-h-[180px] rounded-2xl bg-black/45 overflow-hidden flex items-center justify-center relative">
                ${isVid
                    ? `<video src="${mediaUrl}" onloadedmetadata="onCompareMediaDimensionsLoaded(${idx}, this.videoWidth, this.videoHeight)" controls class="max-h-full max-w-full w-auto h-auto object-contain"></video>`
                    : `<img src="${mediaUrl}" onload="onCompareMediaDimensionsLoaded(${idx}, this.naturalWidth, this.naturalHeight)" onclick="toggleCompareZoom()" alt="${fname}"
                           class="max-h-full max-w-full w-auto h-auto object-contain transition-transform duration-200 ${zoomed ? 'scale-150 cursor-zoom-out' : 'cursor-zoom-in'}"/>`}
            </div>

            <div class="grid grid-cols-3 gap-2 text-[11px]">
                <div class="bg-black/30 rounded-xl px-2.5 py-1.5">
                    <div class="flex items-center justify-between gap-1">
                        <span class="text-[9px] uppercase tracking-wider text-white/50 font-bold">Qualité</span>
                        ${isBestPx ? '<span class="text-[9px] font-extrabold text-emerald-300">Max</span>' : ''}
                    </div>
                    <div id="compare-pane-dim-${idx}" class="font-extrabold truncate ${isBestPx ? 'text-emerald-300' : 'text-white'}">${dimTxt}</div>
                </div>
                <div class="bg-black/30 rounded-xl px-2.5 py-1.5">
                    <div class="flex items-center justify-between gap-1">
                        <span class="text-[9px] uppercase tracking-wider text-white/50 font-bold">Taille</span>
                        ${isBestSz ? '<span class="text-[9px] font-extrabold text-emerald-300">Max</span>' : ''}
                    </div>
                    <div class="font-extrabold truncate ${isBestSz ? 'text-emerald-300' : 'text-white'}">${mbTxt}</div>
                </div>
                <div class="bg-black/30 rounded-xl px-2.5 py-1.5" title="${formatDateTime(tsVal)}">
                    <div class="flex items-center justify-between gap-1">
                        <span class="text-[9px] uppercase tracking-wider text-white/50 font-bold">Date et heure</span>
                        ${isOldestTs ? '<span class="text-[9px] font-extrabold text-emerald-300">Original</span>' : ''}
                    </div>
                    <div class="font-extrabold truncate ${isOldestTs ? 'text-emerald-300' : 'text-white'}">${formatDate(tsVal)}</div>
                    ${formatTime(tsVal) ? `<div class="text-[10px] font-bold text-white/80 tabular-nums">${formatTime(tsVal)}</div>` : ''}
                </div>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <button type="button" onclick="toggleCompareItemCheck(${idx})"
                        class="px-3 py-1.5 rounded-full text-[11px] font-extrabold transition cursor-pointer ${isChk ? 'bg-rose-500 text-white' : 'bg-white/10 hover:bg-white/20 text-white'}">
                    ${isChk ? '✓ Coché pour suppression' : 'Cocher pour supprimer'}
                </button>
                <button type="button" onclick="keepOnlyCompareItem(${idx})"
                        class="bg-emerald-500/20 hover:bg-emerald-500/35 text-emerald-200 border border-emerald-400/35 px-3 py-1.5 rounded-full text-[11px] font-extrabold transition cursor-pointer">
                    Conserver celui-ci
                </button>
            </div>
        </div>`;
    }).join('');

    const checkedInGroup = items.filter(it => it.source_path && checkedDuplicatePaths.has(it.source_path)).length;
    const statusEl = document.getElementById('compare-modal-status');
    if (statusEl) {
        statusEl.textContent = checkedInGroup > 0
            ? `${checkedInGroup} fichier${checkedInGroup > 1 ? 's' : ''} sélectionné${checkedInGroup > 1 ? 's' : ''} pour la corbeille.`
            : 'Comparez la qualité, la taille et la date pour choisir lequel conserver.';
    }
    const delBtn = document.getElementById('compare-modal-delete-btn');
    if (delBtn) {
        delBtn.classList.toggle('hidden', checkedInGroup === 0);
        if (checkedInGroup > 0) delBtn.textContent = `Supprimer la sélection (${checkedInGroup})`;
    }
}
