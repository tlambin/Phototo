// ==================== OUTILS IA & SUGGESTIONS INTELLIGENTES ====================

let _toolsThumbVersion = 0;

function getSugToolSettings() {
    const defaults = { blurThreshold: 45, largeMinMb: 10, ageDays: 90, gpsGapHours: 6 };
    try {
        const raw = localStorage.getItem('phototo_sug_settings');
        if (!raw) return defaults;
        return { ...defaults, ...JSON.parse(raw) };
    } catch (_) {
        return defaults;
    }
}

function saveSugToolSettings(patch) {
    const next = { ...getSugToolSettings(), ...(patch || {}) };
    try {
        localStorage.setItem('phototo_sug_settings', JSON.stringify(next));
    } catch (_) {}
    return next;
}

const SUG_TOOL_META = {
    albums: {
        title: 'Albums & Événements',
        unit: 'suggestion',
        analyzeLabel: 'Actualiser',
        analyzeTask: null,
        batchPrimaryLabel: 'Ajouter aux albums suggérés',
        supportsTrash: false,
    },
    rotation: {
        title: 'Rotation suggérée',
        unit: 'photo',
        analyzeLabel: 'Analyser',
        analyzeTask: 'ROTATION',
        batchPrimaryLabel: 'Appliquer les rotations',
        supportsTrash: false,
    },
    blurry: {
        title: 'Qualité : Flou & Exposition',
        unit: 'photo',
        analyzeLabel: 'Analyser',
        analyzeTask: 'BLUR',
        batchPrimaryLabel: null,
        supportsTrash: true,
    },
    missing_gps: {
        title: 'Lieux manquants (GPS)',
        unit: 'média',
        analyzeLabel: 'Actualiser',
        analyzeTask: null,
        batchPrimaryLabel: 'Appliquer les lieux suggérés',
        supportsTrash: false,
    },
    people: {
        title: 'Personnes à trier',
        unit: 'suggestion',
        analyzeLabel: 'Analyser',
        analyzeTask: 'FACES',
        batchPrimaryLabel: null,
        supportsTrash: false,
    },
    screenshots: {
        title: 'Captures & Documents',
        unit: 'fichier',
        analyzeLabel: 'Analyser OCR',
        analyzeTask: 'OCR',
        batchPrimaryLabel: 'Classer dans « Documents »',
        supportsTrash: true,
    },
    large: {
        title: 'Stockage & Courtes',
        unit: 'fichier',
        analyzeLabel: 'Actualiser',
        analyzeTask: null,
        batchPrimaryLabel: null,
        supportsTrash: true,
    },
    missing_meta: {
        title: 'Sans métadonnées',
        unit: 'fichier',
        analyzeLabel: 'Réparer les dates',
        analyzeTask: 'REPAIR_META',
        batchPrimaryLabel: null,
        supportsTrash: true,
    },
};

let _sugPageState = {
    kind: 'albums',
    items: [],
    sortedItems: [],
    newEvents: [],
    previewEventIdx: null,
    peopleData: null,
    serverMeta: {},
    selected: new Set(),
    lastIdx: null,
    layout: 'GRID',
    size: 'MD',
    renderLimit: 120,
};

function _syncToolsSuggestionsProgressCard(st) {
    const active = st && st.active_task;
    const isToolsSug = Boolean(st && st.is_running && (active === 'BLUR' || active === 'ROTATION' || active === 'SUGGESTIONS'));
    const liveMeta = (typeof _formatLiveActivityMeta === 'function')
        ? _formatLiveActivityMeta(st)
        : { etaDisplay: (st?.eta_text || '').replace('ETA: ', '') || '--:--', curItem: '' };
    const hubCard = document.getElementById('tools-sug-progress-card');
    if (hubCard) {
        hubCard.classList.toggle('hidden', !isToolsSug);
        if (isToolsSug) {
            const titleEl = document.getElementById('tools-sug-status-title');
            const metaEl = document.getElementById('tools-sug-progress-meta');
            const barEl = document.getElementById('tools-sug-progress-bar');
            const stepBase = st.current_step || 'Analyse';
            if (titleEl) titleEl.textContent = liveMeta.curItem ? `${stepBase} (${liveMeta.curItem})` : stepBase;
            const pct = Math.max(0, Math.min(100, Number(st.percent || 0)));
            if (barEl) barEl.style.width = `${pct}%`;
            if (metaEl) metaEl.textContent = `${formatCount(st.processed_items || 0)} / ${formatCount(st.total_items || 0)} • ${pct} % • ${liveMeta.etaDisplay}`;
        }
    }

    const sugCard = document.getElementById('sug-progress-card');
    if (sugCard) {
        const meta = SUG_TOOL_META[_sugPageState.kind];
        const onSugPage = String(currentTab || '').startsWith('sug-');
        const matchesPage = Boolean(
            st && st.is_running && onSugPage && meta && (
                active === meta.analyzeTask || active === 'SUGGESTIONS'
            )
        );
        sugCard.classList.toggle('hidden', !matchesPage);
        if (matchesPage) {
            const pct = Math.max(0, Math.min(100, Number(st.percent || 0)));
            const eta = liveMeta.etaDisplay;
            const titleEl = document.getElementById('sug-status-title');
            const barEl = document.getElementById('cov-bar-sug');
            const pctEl = document.getElementById('cov-pct-sug');
            const lblEl = document.getElementById('cov-label-sug');
            const etaEl = document.getElementById('sug-eta-label');
            const stepBase = st.current_step || 'Analyse';
            if (titleEl) titleEl.textContent = liveMeta.curItem ? `${stepBase} (${liveMeta.curItem})` : stepBase;
            if (barEl) barEl.style.width = `${pct}%`;
            if (pctEl) pctEl.textContent = `${pct} %`;
            if (lblEl) lblEl.innerHTML = `${formatCount(st.processed_items || 0)} / ${formatCount(st.total_items || 0)}<br><span class="font-semibold opacity-75">fichiers analysés</span>`;
            if (etaEl) etaEl.textContent = eta;
        }
    }
}

function openToolsAiModal() {
    loadStats();
    const m = document.getElementById('tools-ai-modal');
    if (m) m.classList.remove('hidden');
}

function closeToolsAiModal() {
    const m = document.getElementById('tools-ai-modal');
    if (m) m.classList.add('hidden');
}

async function loadToolsSuggestionsSummary(showToast = false) {
    try {
        const cfg = getSugToolSettings();
        const url = `/api/tools/suggestions/summary?min_mb=${encodeURIComponent(cfg.largeMinMb)}`
            + `&blur_threshold=${encodeURIComponent(cfg.blurThreshold)}`
            + `&min_age_days=${encodeURIComponent(cfg.ageDays)}`
            + `&max_gap_hours=${encodeURIComponent(cfg.gpsGapHours)}`;
        const res = await fetch(url);
        if (!res.ok) return;
        const d = await res.json();

        const albEl = document.getElementById('tools-sug-albums-count');
        if (albEl) albEl.textContent = Number(d.albums_count || 0) + Number(d.new_events_count || 0);
        const albMeta = document.getElementById('tools-sug-albums-meta');
        if (albMeta) {
            const evCnt = Number(d.new_events_count || 0);
            albMeta.textContent = `${evCnt} nouvel album${evCnt > 1 ? 's' : ''}`;
        }

        const rotEl = document.getElementById('tools-sug-rotation-count');
        if (rotEl) rotEl.textContent = d.rotation_count ?? 0;
        const rotMeta = document.getElementById('tools-sug-rotation-meta');
        if (rotMeta) {
            const sc = Number(d.rotation_scanned || 0);
            const tot = Number(d.rotation_total || 0);
            rotMeta.textContent = tot === 0 ? 'Aucune photo' : (sc === 0 ? 'Non analysé' : `${sc} / ${tot} vérifiée(s)`);
        }

        const blurEl = document.getElementById('tools-sug-blurry-count');
        if (blurEl) blurEl.textContent = d.blurry_count ?? 0;
        const blurMeta = document.getElementById('tools-sug-blurry-meta');
        if (blurMeta) {
            const scanned = Number(d.blurry_scanned || 0);
            const total = Number(d.blurry_total || 0);
            blurMeta.textContent = total === 0
                ? 'Aucune photo'
                : (scanned === 0 ? 'Non analysé' : `${scanned} / ${total} analysée(s)`);
        }

        const gpsEl = document.getElementById('tools-sug-gps-count');
        if (gpsEl) gpsEl.textContent = d.missing_gps_count ?? 0;

        const pplEl = document.getElementById('tools-sug-people-count');
        if (pplEl) pplEl.textContent = d.people_count ?? 0;
        const pplMeta = document.getElementById('tools-sug-people-meta');
        if (pplMeta) {
            const mc = Number(d.people_merge_count || 0);
            const uc = Number(d.people_unnamed_count || 0);
            pplMeta.textContent = `${mc} fusion${mc > 1 ? 's' : ''} · ${uc} inconnu${uc > 1 ? 's' : ''}`;
        }

        const scrEl = document.getElementById('tools-sug-screenshots-count');
        if (scrEl) scrEl.textContent = d.screenshots_count ?? 0;

        const largeEl = document.getElementById('tools-sug-large-count');
        if (largeEl) largeEl.textContent = Number(d.large_count || 0) + Number(d.short_videos_count || 0);
        const largeMeta = document.getElementById('tools-sug-large-meta');
        if (largeMeta) {
            const mbStr = String(d.large_mb ?? 0).replace('.', ',');
            const sv = Number(d.short_videos_count || 0);
            largeMeta.textContent = `${mbStr} Mo · ${sv} micro-vidéo${sv > 1 ? 's' : ''}`;
        }

        const mmEl = document.getElementById('st-missing-meta');
        if (mmEl && d.missing_meta_count !== undefined) mmEl.textContent = d.missing_meta_count;
        const mmPill = document.getElementById('tools-missing-meta-pill');
        if (mmPill && d.missing_meta_count !== undefined) {
            mmPill.classList.toggle('text-amber-400', Number(d.missing_meta_count || 0) > 0);
        }

        if (showToast && typeof showAppToast === 'function') {
            showAppToast('Suggestions actualisées.', 'info', 2500);
        }
    } catch (_) {}
}

function scanBlurryFiles() {
    runTask('BLUR');
}

function openSuggestionAndAnalyze(kind) {
    const meta = SUG_TOOL_META[kind];
    if (meta && !meta.analyzeTask) {
        switchTab(`sug-${kind}`);
        return;
    }
    switchTab(`sug-${kind}`);
    runCurrentSugToolAnalyze(kind);
}

function openCurrentSugPageSettings() {
    const kind = _sugPageState.kind || 'albums';
    if (typeof openPageSettingsModal === 'function') openPageSettingsModal(`sug-${kind}`);
}

function syncSugPageLayoutSizeButtons() {
    const isPeople = _sugPageState.kind === 'people';
    ['GRID', 'MASONRY', 'LIST'].forEach(l => {
        const b = document.getElementById(`sug-layout-btn-${l}`);
        if (b) {
            b.className = _sugPageState.layout === l
                ? 'w-8 h-8 rounded-xl nav-item-active flex items-center justify-center transition'
                : 'w-8 h-8 rounded-xl ui-pill flex items-center justify-center transition';
            if (l === 'MASONRY') b.parentElement?.classList.toggle('hidden', isPeople);
        }
    });
    const sl = document.getElementById('sug-size-slider');
    if (sl) {
        sl.value = String(typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(_sugPageState.size) : 3);
        if (typeof syncSizeSliderTrack === 'function') syncSizeSliderTrack(sl);
    }
    if (typeof syncListColsUI === 'function' && typeof getListColsPref === 'function') {
        syncListColsUI('sug-list-cols-wrap', _sugPageState.layout === 'LIST', getListColsPref('sug', 1));
    }
}

function setSugPageLayout(layout) {
    _sugPageState.layout = layout;
    localStorage.setItem(`phototo_sug-${_sugPageState.kind}_layout`, layout);
    syncSugPageLayoutSizeButtons();
    renderSugPageFromCache();
}

function setSugPageSize(size) {
    _sugPageState.size = String(typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(size) : 3);
    localStorage.setItem(`phototo_sug-${_sugPageState.kind}_size`, _sugPageState.size);
    syncSugPageLayoutSizeButtons();
    renderSugPageFromCache();
}

function toggleSugPageSortOrder() {
    if (typeof _toggleSortOrderInput === 'function') {
        _toggleSortOrderInput('sug-sort-order', 'sug-sort-dir-btn', 'sug-sort-arrow', () => onSugPageControlsChanged());
    }
}

function onSugPageControlsChanged() {
    _sugPageState.renderLimit = 120;
    renderSugPageFromCache();
}

function onSugPageFilterChanged() {
    const kind = _sugPageState.kind;
    _sugPageState.renderLimit = 120;
    if (kind === 'blurry' || kind === 'large') {
        openSuggestionPage(kind, true);
    } else {
        renderSugPageFromCache();
    }
}

async function runCurrentSugToolAnalyze(kindOverride = null) {
    const kind = kindOverride || _sugPageState.kind;
    const meta = SUG_TOOL_META[kind];
    if (!meta) return;
    if (meta.analyzeTask === 'REPAIR_META') {
        await retryMissingMetadataNow();
        if (currentTab === `sug-${kind}`) openSuggestionPage(kind, true);
        return;
    }
    if (meta.analyzeTask) {
        await runTask(meta.analyzeTask);
        return;
    }
    await openSuggestionPage(kind, true);
    await loadToolsSuggestionsSummary();
    if (typeof showAppToast === 'function') showAppToast(`${meta.title} actualisé.`, 'info', 2200);
}

function updateSugBatchBar() {
    const bar = document.getElementById('sug-batch-bar');
    const grid = document.getElementById('sug-container');
    const onSugPage = String(currentTab || '').startsWith('sug-');
    const visible = onSugPage && _sugPageState.kind !== 'people' && _sugPageState.selected.size > 0;
    if (bar) {
        bar.classList.toggle('hidden', !visible);
        const cntEl = document.getElementById('sug-batch-count');
        if (cntEl) cntEl.textContent = `${_sugPageState.selected.size} sélectionné(s)`;
    }
    if (grid) grid.classList.toggle('selection-active', visible);
    if (typeof syncBatchBarBounds === 'function') syncBatchBarBounds();
    const trashSel = currentTab === 'trash' && typeof selectedTrashPaths !== 'undefined' && selectedTrashPaths.size > 0;
    const galSel = typeof selectedGalleryPaths !== 'undefined' && selectedGalleryPaths.size > 0 && !onSugPage && currentTab !== 'trash';
    document.body.classList.toggle('has-batch-bar', visible || trashSel || galSel);
}

function toggleSugItemSelect(sortedIdx, event) {
    if (event) event.stopPropagation();
    const list = _sugPageState.sortedItems || [];
    const target = list[sortedIdx];
    if (!target || !target.source_path) return;
    const willSel = !_sugPageState.selected.has(target.source_path);
    const isShift = Boolean(event && event.shiftKey && _sugPageState.lastIdx !== null && _sugPageState.lastIdx < list.length);
    if (isShift) {
        const start = Math.min(_sugPageState.lastIdx, sortedIdx);
        const end = Math.max(_sugPageState.lastIdx, sortedIdx);
        for (let i = start; i <= end; i++) {
            const p = list[i]?.source_path;
            if (!p) continue;
            if (willSel) _sugPageState.selected.add(p);
            else _sugPageState.selected.delete(p);
        }
        _sugPageState.lastIdx = sortedIdx;
        renderSugPageFromCache();
        return;
    }
    if (willSel) _sugPageState.selected.add(target.source_path);
    else _sugPageState.selected.delete(target.source_path);
    _sugPageState.lastIdx = sortedIdx;

    const tile = document.querySelector(`#sug-page-grid [data-sug-idx="${sortedIdx}"]`);
    if (tile) {
        const isList = _sugPageState.layout === 'LIST';
        tile.classList.toggle(isList ? 'tile-selected-list' : 'tile-selected', willSel);
        const btn = tile.querySelector('.tile-select-btn');
        if (btn) {
            btn.innerHTML = typeof getSelectIconHTML === 'function' ? getSelectIconHTML(willSel, isList) : (willSel ? '✓' : '');
        }
        if (typeof updateSugBatchBar === 'function') updateSugBatchBar();
        else renderSugPageFromCache();
    } else {
        renderSugPageFromCache();
    }
}

function toggleSelectAllSugItems(forceState) {
    const list = _sugPageState.sortedItems || [];
    if (!list.length) return;
    const willSelect = typeof forceState === 'boolean' ? forceState : (_sugPageState.selected.size < list.length);
    if (!willSelect) {
        _sugPageState.selected.clear();
    } else {
        list.forEach(it => { if (it.source_path) _sugPageState.selected.add(it.source_path); });
    }
    _sugPageState.lastIdx = null;
    renderSugPageFromCache();
}

function openLightboxForSugPageItem(sortedIdx) {
    const list = _sugPageState.sortedItems || [];
    if (!list.length || typeof openLightbox !== 'function') return;
    lightboxIsCustomItem = true;
    currentLightboxDupGroup = null;
    currentGalleryItems = list.filter(Boolean).map(it => ({ ...it }));
    openLightbox(Math.max(0, Math.min(sortedIdx, currentGalleryItems.length - 1)));
}

async function openSuggestionPage(kind, forceFetch = true) {
    const meta = SUG_TOOL_META[kind];
    if (!meta) return;

    const kindChanged = _sugPageState.kind !== kind;
    _sugPageState.kind = kind;
    if (kindChanged || forceFetch) {
        _sugPageState.previewEventIdx = null;
        _sugPageState.renderLimit = 120;
    }
    if (kindChanged) {
        _sugPageState.selected.clear();
        _sugPageState.lastIdx = null;
        _sugPageState.layout = localStorage.getItem(`phototo_sug-${kind}_layout`) || 'GRID';
        _sugPageState.size = localStorage.getItem(`phototo_sug-${kind}_size`) || 'MD';
    }

    const titleEl = document.getElementById('sug-page-title');
    if (titleEl) titleEl.textContent = meta.title;
    const anLbl = document.getElementById('sug-analyze-btn-label');
    if (anLbl) anLbl.textContent = meta.analyzeLabel || 'Analyser';

    const pageCfg = (typeof PAGE_SETTINGS_CONFIG !== 'undefined') ? PAGE_SETTINGS_CONFIG[`sug-${kind}`] : null;
    const sortSel = document.getElementById('sug-sort-by');
    const filtSel = document.getElementById('sug-filter-by');
    if (pageCfg && sortSel && (kindChanged || !sortSel.options.length)) {
        sortSel.innerHTML = pageCfg.sortOptions.map(o => `<option value="${o.value}">${o.label}</option>`).join('');
        sortSel.value = pageCfg.defaults.sortBy;
    }
    if (pageCfg && filtSel && (kindChanged || !filtSel.options.length)) {
        filtSel.innerHTML = pageCfg.groupOptions.map(o => `<option value="${o.value}">${o.label}</option>`).join('');
        filtSel.value = pageCfg.defaults.groupBy;
    }

    if (kindChanged && typeof applyPageDefaultOptions === 'function') {
        const applied = applyPageDefaultOptions(`sug-${kind}`, false);
        if (!applied && pageCfg) {
            const ordInp = document.getElementById('sug-sort-order');
            if (ordInp) ordInp.value = pageCfg.defaults.sortOrder || 'desc';
            if (typeof _syncSortDirButtonUI === 'function') {
                _syncSortDirButtonUI(pageCfg.defaults.sortOrder === 'asc', 'sug-sort-dir-btn', 'sug-sort-arrow');
            }
        }
    }
    syncSugPageLayoutSizeButtons();

    const pBtn = document.getElementById('sug-batch-primary-btn');
    const pLbl = document.getElementById('sug-batch-primary-label');
    if (pBtn) pBtn.classList.toggle('hidden', !meta.batchPrimaryLabel);
    if (pLbl && meta.batchPrimaryLabel) pLbl.textContent = meta.batchPrimaryLabel;
    document.getElementById('sug-batch-trash-btn')?.classList.toggle('hidden', !meta.supportsTrash);

    const cont = document.getElementById('sug-container');
    if (forceFetch || kindChanged) {
        if (cont) cont.innerHTML = '<div class="ui-card rounded-3xl p-10 text-center text-xs font-bold opacity-65">Chargement...</div>';
        const cfg = getSugToolSettings();
        const filterVal = filtSel ? filtSel.value : 'all';
        const apiFilterMode = (kind === 'blurry' && (filterVal === 'blur' || filterVal === 'exposure')) ? filterVal : 'all';
        const apiLargeMode = (kind === 'large' && filterVal === 'short_videos') ? 'short_videos' : 'large';

        const url = `/api/tools/suggestions/details?kind=${encodeURIComponent(kind)}`
            + `&min_mb=${encodeURIComponent(cfg.largeMinMb)}`
            + `&blur_threshold=${encodeURIComponent(cfg.blurThreshold)}`
            + `&filter_mode=${encodeURIComponent(apiFilterMode)}`
            + `&min_age_days=${encodeURIComponent(cfg.ageDays)}`
            + `&max_gap_hours=${encodeURIComponent(cfg.gpsGapHours)}`
            + `&mode=${encodeURIComponent(apiLargeMode)}`;
        const res = await fetch(url);
        if (!res.ok) {
            if (cont) cont.innerHTML = '<div class="ui-card rounded-3xl p-10 text-center text-xs font-bold text-rose-400">Impossible de charger les données.</div>';
            return;
        }
        const d = await res.json();
        _sugPageState.items = Array.isArray(d.items) ? d.items : [];
        _sugPageState.newEvents = Array.isArray(d.new_events) ? d.new_events : [];
        _sugPageState.peopleData = kind === 'people'
            ? { merge_pairs: d.merge_pairs || [], unnamed_persons: d.unnamed_persons || [] }
            : null;
        _sugPageState.serverMeta = d;
        const foundBan = document.getElementById('sug-found-banner');
        if (foundBan) foundBan.textContent = Number(d.total || _sugPageState.items.length || 0);
    }

    renderSugPageFromCache();
}

function _getSugGridColsClass() {
    const layout = _sugPageState.layout;
    const lvl = typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(_sugPageState.size) : 3;
    if (layout === 'LIST') {
        if (typeof getListGridClassForCols === 'function' && typeof getListColsPref === 'function') {
            return getListGridClassForCols(getListColsPref('sug', 1), '', 'gap-2');
        }
        return 'flex flex-col gap-2';
    }
    if (layout === 'MASONRY') {
        const gapCls = lvl <= 2 ? 'gap-2.5' : (lvl >= 4 ? 'gap-5' : 'gap-4');
        return `masonry-grid flex items-start ${gapCls}`;
    }
    if (lvl <= 1) return 'grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 gap-2';
    if (lvl === 2) return 'grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8 gap-2.5';
    if (lvl === 4) return 'grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-3 gap-5';
    if (lvl >= 5) return 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-2 gap-6';
    return 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4';
}

function _getSugMasonryColCount() {
    const w = window.innerWidth || 1280;
    const lvl = typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(_sugPageState.size) : 3;
    if (lvl <= 1) return w >= 1280 ? 10 : (w >= 768 ? 8 : 4);
    if (lvl === 2) return w >= 1280 ? 8 : (w >= 768 ? 6 : 3);
    if (lvl === 4) return w >= 1280 ? 3 : (w >= 768 ? 2 : 1);
    if (lvl >= 5) return w >= 768 ? 2 : 1;
    return w >= 1280 ? 5 : (w >= 768 ? 4 : 2);
}

function _renderSugPeoplePage(filterVal, sortBy, dir) {
    const data = _sugPageState.peopleData || { merge_pairs: [], unnamed_persons: [] };
    let pairs = [...(data.merge_pairs || [])];
    let unnamed = [...(data.unnamed_persons || [])];

    if (filterVal === 'MERGES') unnamed = [];
    if (filterVal === 'UNNAMED') pairs = [];

    if (sortBy === 'similarity') {
        pairs.sort((a, b) => dir * ((Number(a.similarity) || 0) - (Number(b.similarity) || 0)));
    } else {
        pairs.sort((a, b) => dir * (((a.p1?.face_count || 0) + (a.p2?.face_count || 0)) - ((b.p1?.face_count || 0) + (b.p2?.face_count || 0))));
        unnamed.sort((a, b) => dir * ((Number(a.face_count) || 0) - (Number(b.face_count) || 0)));
    }

    const totalLbl = document.getElementById('sug-total-label');
    const tot = pairs.length + unnamed.length;
    if (totalLbl) totalLbl.textContent = `${tot} suggestion${tot > 1 ? 's' : ''}`;

    const isList = _sugPageState.layout === 'LIST';
    const gridCls = isList ? 'flex flex-col gap-2.5' : 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3';

    if (!tot) {
        return `<div class="ui-card rounded-3xl p-10 text-center text-xs font-bold opacity-65">Aucune fusion ni visage inconnu fréquent détecté pour le moment.</div>`;
    }

    const pairsHtml = pairs.length ? `
        <section class="space-y-3">
            <h3 class="text-xs font-extrabold uppercase tracking-wider opacity-70 px-1">Paires similaires à fusionner (${pairs.length})</h3>
            <div class="${isList ? 'flex flex-col gap-2.5' : 'grid grid-cols-1 md:grid-cols-2 gap-3'}">
                ${pairs.map(pr => {
                    const p1 = pr.p1 || {};
                    const p2 = pr.p2 || {};
                    const t1 = p1.thumb_path ? `/media?path=${encodeURIComponent(p1.thumb_path)}` : '';
                    const t2 = p2.thumb_path ? `/media?path=${encodeURIComponent(p2.thumb_path)}` : '';
                    const bestName = p1.name !== 'Inconnu' ? p1.name : (p2.name !== 'Inconnu' ? p2.name : 'Inconnu');
                    return `
                    <div class="ui-card rounded-2xl p-4 flex items-center justify-between gap-3 shadow-sm">
                        <div class="flex items-center gap-3 min-w-0">
                            <div class="flex -space-x-2 shrink-0">
                                <img src="${t1}" loading="lazy" decoding="async" class="w-12 h-12 rounded-full object-cover ring-2 ring-black/20 bg-black/20"/>
                                <img src="${t2}" loading="lazy" decoding="async" class="w-12 h-12 rounded-full object-cover ring-2 ring-black/20 bg-black/20"/>
                            </div>
                            <div class="min-w-0">
                                <div class="text-xs font-extrabold truncate">${escapeHtml(p1.name || 'Inconnu')} + ${escapeHtml(p2.name || 'Inconnu')}</div>
                                <div class="text-[11px] opacity-65">${pr.similarity} % de ressemblance · ${(Number(p1.face_count || 0) + Number(p2.face_count || 0))} apparitions</div>
                            </div>
                        </div>
                        <button type="button" onclick="mergeSuggestedPersonsPair(${Number(p1.person_id)}, ${Number(p2.person_id)}, '${encodeSafeArg(bestName)}')"
                                class="plum-btn px-4 py-1.5 rounded-full text-xs font-extrabold shrink-0 cursor-pointer">
                            Fusionner
                        </button>
                    </div>`;
                }).join('')}
            </div>
        </section>` : '';

    const unnamedHtml = unnamed.length ? `
        <section class="space-y-3">
            <h3 class="text-xs font-extrabold uppercase tracking-wider opacity-70 px-1">Visages « Inconnus » fréquents à nommer (${unnamed.length})</h3>
            <div class="${gridCls}">
                ${unnamed.map(u => {
                    const pid = Number(u.person_id);
                    const thumb = u.thumb_path ? `/media?path=${encodeURIComponent(u.thumb_path)}` : '';
                    return `
                    <div class="ui-card rounded-2xl p-4 flex ${isList ? 'flex-wrap items-center justify-between' : 'flex-col'} gap-3 shadow-sm">
                        <div class="flex items-center gap-3">
                            <img src="${thumb}" loading="lazy" decoding="async" class="w-12 h-12 rounded-full object-cover shrink-0 bg-black/20"/>
                            <div class="min-w-0">
                                <div class="text-xs font-extrabold">Personne #${pid}</div>
                                <div class="text-[11px] opacity-65">${Number(u.face_count || 0)} photo(s) détectée(s)</div>
                            </div>
                        </div>
                        <div class="flex items-center gap-2 ${isList ? 'w-full sm:w-72' : ''}">
                            <input id="sug-person-name-${pid}" type="text" placeholder="Prénom / Nom..."
                                   onkeydown="if(event.key==='Enter') renameSuggestedUnknownPerson(${pid})"
                                   class="ui-pill flex-1 min-w-0 rounded-full px-3.5 py-1.5 text-xs font-bold outline-none"/>
                            <button type="button" onclick="renameSuggestedUnknownPerson(${pid})"
                                    class="plum-btn px-4 py-1.5 rounded-full text-xs font-extrabold shrink-0 cursor-pointer">
                                Nommer
                            </button>
                        </div>
                    </div>`;
                }).join('')}
            </div>
        </section>` : '';

    return `<div class="space-y-6">${pairsHtml}${unnamedHtml}</div>`;
}

function _renderSugMediaTile(it, sortedIdx) {
    const kind = _sugPageState.kind;
    const layout = _sugPageState.layout;
    const size = _sugPageState.size;
    const isSel = Boolean(it.source_path && _sugPageState.selected.has(it.source_path));
    const fname = escapeHtml((it.dest_path || it.source_path || '').split(/[\\/]/).pop() || 'Média');
    const thumbUrl = thumbUrlWithVer(it.dest_path, it.modified_ts || it.modified_at || _toolsThumbVersion || '');
    const isVid = typeof isVideoFile === 'function' && isVideoFile(it.dest_path);
    const durText = typeof formatDuration === 'function' ? formatDuration(it.duration_sec) : '';
    const mb = typeof _formatBytesShort === 'function' ? _formatBytesShort(it.file_size) : '';
    const dim = (it.width && it.height) ? `${it.width}×${it.height}` : '';
    const dateTxt = it.timestamp ? formatDate(it.timestamp) : '';

    let badgeLbl = mb;
    let detailLine = [dateTxt, dim, mb].filter(Boolean).join(' · ');
    let extraAction = '';

    if (kind === 'albums') {
        if (_sugPageState.previewEventIdx !== null) {
            badgeLbl = isVid && durText ? durText : (dim || mb);
            detailLine = [dateTxt, dim, mb].filter(Boolean).join(' · ');
        } else {
            badgeLbl = `📁 ${it.suggested_album || ''}`;
            detailLine = it.suggestion_reason || detailLine;
        }
    } else if (kind === 'rotation') {
        const rot = Number(it.suggested_rotation || 90);
        badgeLbl = `+${rot}°`;
        detailLine = it.rotation_reason || detailLine;
        extraAction = `
            <div class="opacity-0 group-hover:opacity-100 absolute bottom-2 right-2 z-10 flex items-center gap-1 transition">
                <button type="button" onclick="event.stopPropagation(); applySingleRotationSuggestion(${sortedIdx}, ${rot})" title="Pivoter +${rot}°"
                        class="px-2.5 h-7 rounded-full bg-black/60 hover:bg-emerald-500/90 backdrop-blur-md text-white text-[10px] font-extrabold transition cursor-pointer shadow">
                    +${rot}°
                </button>
                <button type="button" onclick="event.stopPropagation(); dismissRotationSuggestion(${sortedIdx})" title="Ignorer"
                        class="w-7 h-7 rounded-full bg-black/60 hover:bg-rose-600 backdrop-blur-md text-white text-[10px] font-extrabold transition cursor-pointer shadow">
                    ✕
                </button>
            </div>`;
    } else if (kind === 'blurry') {
        badgeLbl = it.quality_issue || 'Qualité';
        if (it.has_sharper_similar) detailLine = `Meilleur cliché dispo · ${detailLine}`;
    } else if (kind === 'missing_gps') {
        badgeLbl = `📍 ${it.suggested_city || 'Lieu'}`;
        detailLine = it.suggestion_reason || detailLine;
    } else if (kind === 'screenshots') {
        badgeLbl = it.doc_kind || 'Capture';
        detailLine = it.ocr_excerpt || detailLine;
    } else if (kind === 'large') {
        badgeLbl = isVid && it.duration_sec && it.duration_sec <= 2.0 ? `${Number(it.duration_sec).toFixed(1)} s` : (mb || dim);
    } else if (kind === 'missing_meta') {
        badgeLbl = 'Date absente';
        const sEnc = encodeSafeArg(it.source_path || '');
        extraAction = `
            <div class="opacity-0 group-hover:opacity-100 absolute bottom-2 right-2 z-10 transition">
                <button type="button" onclick="event.stopPropagation(); openMetadataModalSingle('${sEnc}')" title="Éditer EXIF"
                        class="px-2.5 h-7 rounded-full bg-black/60 hover:bg-amber-500/90 backdrop-blur-md text-white text-[10px] font-extrabold transition cursor-pointer shadow">
                    EXIF
                </button>
            </div>`;
    }

    const selectIcon = typeof getSelectIconHTML === 'function' ? getSelectIconHTML(isSel, layout === 'LIST') : (isSel ? '✓' : '');
    const videoBadge = isVid
        ? `<div class="video-badge-pill absolute bottom-2.5 left-2.5 z-10 bg-black/35 backdrop-blur-sm text-white/95 text-[10px] font-semibold tabular-nums px-1.5 py-0.5 rounded-full flex items-center gap-1 pointer-events-none">
             <svg class="w-2.5 h-2.5 opacity-90 shrink-0" fill="currentColor" viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg>
             <span class="video-badge-duration">${durText}</span>
           </div>`
        : '';

    const sugSzLvl = typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(size) : 3;
    if (layout === 'LIST') {
        const thumbSizeCls = sugSzLvl <= 2 ? 'w-11 h-11 rounded-xl' : (sugSzLvl >= 4 ? 'w-24 h-24 rounded-2xl' : 'w-16 h-16 rounded-2xl');
        const padCls = sugSzLvl <= 2 ? 'p-2 gap-2.5 rounded-2xl' : (sugSzLvl >= 4 ? 'p-3.5 gap-4 rounded-3xl' : 'p-2.5 gap-3.5 rounded-2xl');
        const titleCls = sugSzLvl <= 2 ? 'text-xs' : (sugSzLvl >= 4 ? 'text-base' : 'text-sm');
        return `
        <div data-sug-idx="${sortedIdx}" onclick="openLightboxForSugPageItem(${sortedIdx})"
             class="media-tile ui-card group flex items-center ${padCls} cursor-pointer shadow-sm transition-all duration-150 ${isSel ? 'tile-selected-list' : ''}">
            <button type="button" onclick="event.stopPropagation(); toggleSugItemSelect(${sortedIdx}, event)" title="Sélectionner" class="tile-select-btn shrink-0 cursor-pointer">
                ${selectIcon}
            </button>
            <div class="relative shrink-0 ${thumbSizeCls} overflow-hidden bg-black/10">
                <img src="${thumbUrl}" loading="lazy" decoding="async" class="w-full h-full object-cover select-none pointer-events-none"/>
                ${isVid ? `<span class="absolute bottom-1 left-1 bg-black/40 text-white text-[9px] font-semibold px-1.5 rounded-full pointer-events-none">${durText}</span>` : ''}
            </div>
            <div class="flex-1 min-w-0">
                <div class="flex items-center gap-2 min-w-0">
                    <span class="font-bold truncate ${titleCls}">${fname}</span>
                    ${badgeLbl ? `<span class="ui-pill text-[10px] font-extrabold px-2.5 py-0.5 rounded-full shrink-0 max-w-[45%] truncate">${escapeHtml(badgeLbl)}</span>` : ''}
                </div>
                <div class="text-[11px] opacity-65 truncate mt-0.5">${escapeHtml(detailLine || 'Média')}</div>
            </div>
        </div>`;
    }

    const selectBtn = `
        <button type="button" onclick="event.stopPropagation(); toggleSugItemSelect(${sortedIdx}, event)" title="Sélectionner"
                class="tile-select-btn absolute top-2.5 left-2.5 z-10 cursor-pointer">
            ${selectIcon}
        </button>`;
    const topRightBadge = badgeLbl
        ? `<span title="${escapeHtml(detailLine || badgeLbl)}" class="absolute top-2.5 right-2.5 z-10 bg-black/45 backdrop-blur-sm text-white/95 text-[10px] font-bold px-2 py-0.5 rounded-full max-w-[68%] truncate pointer-events-none">${escapeHtml(badgeLbl)}</span>`
        : '';

    if (layout === 'MASONRY') {
        const aspectStyle = (it.width && it.height) ? `aspect-ratio: ${it.width} / ${it.height};` : '';
        return `
        <div data-sug-idx="${sortedIdx}" onclick="openLightboxForSugPageItem(${sortedIdx})" style="${aspectStyle}"
             class="media-tile masonry-item ui-card group relative w-full rounded-lg overflow-hidden cursor-pointer shadow-sm transition-all duration-150 ${isSel ? 'tile-selected' : ''}">
            <img src="${thumbUrl}" loading="lazy" decoding="async" class="w-full h-auto block group-hover:scale-[1.02] transition duration-300 select-none pointer-events-none"/>
            ${selectBtn}
            ${topRightBadge}
            ${videoBadge}
            ${extraAction}
        </div>`;
    }

    return `
    <div data-sug-idx="${sortedIdx}" onclick="openLightboxForSugPageItem(${sortedIdx})"
         class="media-tile ui-card group relative aspect-square rounded-[24px] overflow-hidden cursor-pointer shadow-sm transition-all duration-150 ${isSel ? 'tile-selected' : ''}">
        <img src="${thumbUrl}" loading="lazy" decoding="async" class="w-full h-full object-cover group-hover:scale-[1.03] transition duration-300 select-none pointer-events-none"/>
        ${selectBtn}
        ${topRightBadge}
        ${videoBadge}
        ${extraAction}
    </div>`;
}

function goBackFromSugPage() {
    if (_sugPageState.kind === 'albums' && _sugPageState.previewEventIdx !== null) {
        closeSuggestedNewAlbumPreview();
        return;
    }
    switchTab('tools');
}

function openSuggestedNewAlbumPreview(eventIdx) {
    const ev = (_sugPageState.newEvents || [])[eventIdx];
    if (!ev) return;
    _sugPageState.previewEventIdx = eventIdx;
    _sugPageState.selected.clear();
    _sugPageState.lastIdx = null;
    renderSugPageFromCache();
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function closeSuggestedNewAlbumPreview() {
    _sugPageState.previewEventIdx = null;
    _sugPageState.selected.clear();
    _sugPageState.lastIdx = null;
    renderSugPageFromCache();
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function createSuggestedNewAlbumFromPreview() {
    const idx = _sugPageState.previewEventIdx;
    if (idx === null || idx === undefined) return;
    const ev = (_sugPageState.newEvents || [])[idx];
    if (!ev) return;
    const inp = document.getElementById('sug-event-preview-name');
    const customName = inp ? inp.value.trim() : '';
    const selectedPaths = (_sugPageState.selected && _sugPageState.selected.size > 0)
        ? Array.from(_sugPageState.selected)
        : null;
    return createSuggestedNewAlbum(idx, customName || ev.suggested_name, selectedPaths);
}

function showMoreSugItems(showAll = false) {
    const total = (_sugPageState.sortedItems || []).length;
    _sugPageState.renderLimit = showAll
        ? Math.max(120, total)
        : Number(_sugPageState.renderLimit || 120) + 120;
    renderSugPageFromCache();
}

function renderSugPageFromCache() {
    const kind = _sugPageState.kind;
    const meta = SUG_TOOL_META[kind] || { unit: 'élément' };
    const cont = document.getElementById('sug-container');
    const totalLbl = document.getElementById('sug-total-label');
    const sumBar = document.getElementById('sug-summary-bar');
    if (!cont) return;

    let previewEv = (kind === 'albums' && _sugPageState.previewEventIdx !== null)
        ? ((_sugPageState.newEvents || [])[_sugPageState.previewEventIdx] || null)
        : null;
    if (kind !== 'albums' || !previewEv) {
        _sugPageState.previewEventIdx = null;
        previewEv = null;
    }

    const titleEl = document.getElementById('sug-page-title');
    const analyzeBtn = document.getElementById('sug-analyze-btn');
    const headerActBtn = document.getElementById('sug-header-action-btn');
    const batchPrimaryBtn = document.getElementById('sug-batch-primary-btn');
    const batchPrimaryLbl = document.getElementById('sug-batch-primary-label');

    if (previewEv) {
        if (titleEl) titleEl.textContent = `✨ ${previewEv.suggested_name}`;
        if (analyzeBtn) analyzeBtn.classList.add('hidden');
        if (headerActBtn) {
            const createCnt = _sugPageState.selected.size > 0
                ? _sugPageState.selected.size
                : Number(previewEv.item_count || (previewEv.items || []).length || 0);
            headerActBtn.textContent = _sugPageState.selected.size > 0
                ? `Créer avec sélection (${createCnt})`
                : `Créer l'album (${createCnt})`;
            headerActBtn.className = 'sticky-hide-on-stuck plum-btn px-5 py-2.5 rounded-full text-xs font-extrabold shadow-md transition cursor-pointer';
            headerActBtn.classList.remove('hidden');
        }
        if (batchPrimaryBtn) batchPrimaryBtn.classList.remove('hidden');
        if (batchPrimaryLbl) batchPrimaryLbl.textContent = `Créer l'album (${_sugPageState.selected.size})`;
    } else {
        if (titleEl) titleEl.textContent = meta.title || 'Suggestions';
        if (analyzeBtn) analyzeBtn.classList.remove('hidden');
        if (headerActBtn) {
            headerActBtn.classList.add('hidden');
            headerActBtn.className = 'hidden sticky-hide-on-stuck ui-card hover:bg-[var(--bg-hover)] px-5 py-2.5 rounded-full text-xs font-extrabold shadow-sm transition cursor-pointer';
        }
        if (batchPrimaryBtn) batchPrimaryBtn.classList.toggle('hidden', !meta.batchPrimaryLabel);
        if (batchPrimaryLbl && meta.batchPrimaryLabel) batchPrimaryLbl.textContent = meta.batchPrimaryLabel;
    }

    const sortBy = document.getElementById('sug-sort-by')?.value || 'date';
    const sortOrder = document.getElementById('sug-sort-order')?.value || 'desc';
    const filterBy = document.getElementById('sug-filter-by')?.value || 'ALL';
    const dir = sortOrder === 'asc' ? 1 : -1;

    if (kind === 'people') {
        if (sumBar) sumBar.classList.add('hidden');
        cont.className = 'space-y-6 pb-10';
        cont.innerHTML = _renderSugPeoplePage(filterBy, sortBy, dir);
        updateSugBatchBar();
        return;
    }

    let items = previewEv ? [...(previewEv.items || [])] : [...(_sugPageState.items || [])];
    let newEvents = (kind === 'albums' && !previewEv) ? [...(_sugPageState.newEvents || [])] : [];

    if (kind === 'albums' && !previewEv) {
        if (filterBy === 'NEW_ONLY') items = [];
        if (filterBy === 'EXISTING_ONLY') newEvents = [];
    } else if (kind === 'rotation' && ['90', '180', '270'].includes(filterBy)) {
        items = items.filter(it => String(it.suggested_rotation) === filterBy);
    } else if (kind === 'blurry' && filterBy === 'sharper') {
        items = items.filter(it => Boolean(it.has_sharper_similar));
    } else if (kind === 'missing_gps') {
        if (filterBy === 'NEAR_30M') items = items.filter(it => Number(it.time_diff_sec || 999999) <= 1800);
        if (filterBy === 'NEAR_2H') items = items.filter(it => Number(it.time_diff_sec || 999999) <= 7200);
    } else if (kind === 'screenshots') {
        if (filterBy === 'SCREEN') items = items.filter(it => String(it.doc_kind || '').includes('Capture'));
        if (filterBy === 'OCR') items = items.filter(it => String(it.doc_kind || '').includes('Document'));
    } else if (kind === 'large') {
        if (filterBy === 'videos_only') items = items.filter(it => typeof isVideoFile === 'function' && isVideoFile(it.dest_path));
        if (filterBy === 'photos_only') items = items.filter(it => !(typeof isVideoFile === 'function' && isVideoFile(it.dest_path)));
    } else if (kind === 'missing_meta') {
        if (filterBy === 'NO_META') items = items.filter(it => it.status === 'no_metadata' || !it.timestamp);
        if (filterBy === 'MTIME') items = items.filter(it => it.status === 'mtime_fallback');
    }

    items.sort((a, b) => {
        if (sortBy === 'name') {
            const na = (a.dest_path || a.source_path || '').split(/[\\/]/).pop() || '';
            const nb = (b.dest_path || b.source_path || '').split(/[\\/]/).pop() || '';
            return dir * na.localeCompare(nb, 'fr', { sensitivity: 'base' });
        }
        if (sortBy === 'size') return dir * (Number(a.file_size || 0) - Number(b.file_size || 0));
        if (sortBy === 'score') return dir * (Number(a._match_score || 0) - Number(b._match_score || 0));
        if (sortBy === 'blur_score') return dir * (Number(a.blur_score ?? 9999) - Number(b.blur_score ?? 9999));
        if (sortBy === 'angle') return dir * (Number(a.suggested_rotation || 0) - Number(b.suggested_rotation || 0));
        if (sortBy === 'time_diff') return dir * (Number(a.time_diff_sec || 999999) - Number(b.time_diff_sec || 999999));
        if (sortBy === 'age') return dir * (Number(a.age_days || 0) - Number(b.age_days || 0));
        if (sortBy === 'duration') return dir * (Number(a.duration_sec || 0) - Number(b.duration_sec || 0));
        if (sortBy === 'modified') return dir * (Number(a.modified_at || 0) - Number(b.modified_at || 0));
        return dir * (Number(a.timestamp || 0) - Number(b.timestamp || 0));
    });
    _sugPageState.sortedItems = items;

    const totalCount = items.length + newEvents.length;
    if (totalLbl) {
        if (previewEv) {
            totalLbl.textContent = `${items.length} média${items.length > 1 ? 's' : ''}`;
        } else {
            totalLbl.textContent = `${totalCount} ${meta.unit}${totalCount > 1 ? 's' : ''}`;
        }
    }

    if (sumBar) {
        if (items.length > 0) {
            const totalBytes = items.reduce((acc, it) => acc + Number(it.file_size || 0), 0);
            const mbTxt = (totalBytes / (1024 * 1024)).toFixed(1).replace('.', ',');
            sumBar.classList.remove('hidden');
            sumBar.innerHTML = `
                <div class="flex flex-wrap items-center gap-2">
                    <span>${items.length} média${items.length > 1 ? 's' : ''}</span>
                    <span class="opacity-45">•</span>
                    <span class="opacity-75">${mbTxt} Mo</span>
                </div>
                <button type="button" onclick="toggleSelectAllSugItems()" class="ui-pill hover:bg-[var(--bg-hover)] px-3.5 py-1.5 rounded-full text-xs font-extrabold transition cursor-pointer">
                    ${_sugPageState.selected.size === items.length ? 'Tout désélectionner' : 'Tout sélectionner'}
                </button>`;
        } else {
            sumBar.classList.add('hidden');
        }
    }

    const sMeta = _sugPageState.serverMeta || {};
    if (!items.length && !newEvents.length) {
        let ctaHtml = '';
        if ((kind === 'blurry' || kind === 'rotation') && Number(sMeta.scanned || 0) === 0 && Number(sMeta.total_photos || 0) > 0) {
            ctaHtml = `
                <button type="button" onclick="runCurrentSugToolAnalyze()" class="plum-btn px-5 py-2 rounded-full text-xs font-extrabold shadow-sm cursor-pointer">
                    Lancer l'analyse (${sMeta.total_photos} photos)
                </button>`;
        }
        cont.className = 'pb-10';
        cont.innerHTML = `
            <div class="ui-card rounded-3xl p-10 text-center space-y-3 shadow-sm">
                <div class="text-base font-extrabold">Aucune suggestion pour le moment</div>
                <p class="text-xs opacity-65 max-w-md mx-auto">Tout est en ordre ou aucune correspondance ne correspond aux filtres et réglages actuels.</p>
                ${ctaHtml}
            </div>`;
        updateSugBatchBar();
        return;
    }

    let previewBannerHtml = '';
    if (previewEv) {
        const startTxt = previewEv.start_ts && typeof formatDate === 'function' ? formatDate(previewEv.start_ts) : '';
        const endTxt = previewEv.end_ts && typeof formatDate === 'function' ? formatDate(previewEv.end_ts) : '';
        const spanTxt = (startTxt && endTxt && startTxt !== endTxt) ? `${startTxt} → ${endTxt}` : (startTxt || '');
        const selCount = _sugPageState.selected.size;
        const targetCount = selCount > 0 ? selCount : items.length;
        previewBannerHtml = `
            <div id="sug-event-preview-banner" class="ui-card rounded-3xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 shadow-sm">
                <div class="flex flex-col gap-1.5 min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-2">
                        <button type="button" onclick="closeSuggestedNewAlbumPreview()"
                                class="ui-pill hover:bg-[var(--bg-hover)] px-3 py-1 rounded-full text-xs font-extrabold transition cursor-pointer shrink-0">
                            ← Tous les albums suggérés
                        </button>
                        ${spanTxt ? `<span class="text-[11px] font-bold opacity-65">${escapeHtml(spanTxt)}</span>` : ''}
                    </div>
                    <div class="flex flex-wrap items-center gap-2 mt-1">
                        <span class="text-xs font-extrabold opacity-70 shrink-0">Nom de l'album :</span>
                        <input id="sug-event-preview-name" type="text" value="${escapeHtml(_sugPageState.previewCustomName !== undefined && _sugPageState.previewCustomName !== null ? _sugPageState.previewCustomName : previewEv.suggested_name)}"
                               oninput="_sugPageState.previewCustomName = this.value"
                               onkeydown="if(event.key==='Enter') createSuggestedNewAlbumFromPreview()"
                               class="ui-pill rounded-full px-3.5 py-1.5 text-xs font-extrabold outline-none min-w-[210px] max-w-full flex-1 sm:flex-initial sm:w-80"/>
                    </div>
                    <p class="text-[11px] opacity-65">${escapeHtml(previewEv.reason || '')}${selCount > 0 ? ` · ${selCount} média(s) sélectionné(s)` : ' · Cliquez sur un média pour l\'inspecter ou sélectionnez-en une partie.'}</p>
                </div>
                <button type="button" onclick="createSuggestedNewAlbumFromPreview()"
                        class="plum-btn px-5 py-2 rounded-full text-xs font-extrabold shadow-md shrink-0 cursor-pointer">
                    ${selCount > 0 ? `Créer avec sélection (${targetCount})` : `Créer cet album (${targetCount})`}
                </button>
            </div>`;
    }

    let eventsHtml = '';
    if (kind === 'albums' && newEvents.length) {
        eventsHtml = `
            <section class="space-y-3">
                <h3 class="text-xs font-extrabold uppercase tracking-wider opacity-70 px-1">Nouveaux albums suggérés (${newEvents.length})</h3>
                <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                    ${newEvents.map((ev, eIdx) => {
                        const thumbs = (ev.preview_dest_paths || []).slice(0, 4).map(dp =>
                            `<img src="/thumb?path=${encodeURIComponent(dp)}" loading="lazy" class="w-11 h-11 rounded-xl object-cover bg-black/20 shrink-0"/>`
                        ).join('');
                        return `
                        <div class="ui-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 shadow-sm">
                            <div onclick="openSuggestedNewAlbumPreview(${eIdx})" class="flex items-center gap-3 min-w-0 flex-1 cursor-pointer group">
                                <div class="flex items-center -space-x-2 shrink-0">${thumbs}</div>
                                <div class="min-w-0">
                                    <div class="text-xs font-extrabold truncate group-hover:underline">✨ ${escapeHtml(ev.suggested_name)}</div>
                                    <div class="text-[11px] opacity-65 truncate">${escapeHtml(ev.reason || '')}</div>
                                </div>
                            </div>
                            <div class="flex items-center gap-1.5 shrink-0">
                                <button type="button" onclick="openSuggestedNewAlbumPreview(${eIdx})"
                                        class="ui-pill hover:bg-[var(--bg-hover)] px-3.5 py-1.5 rounded-full text-xs font-extrabold transition cursor-pointer">
                                    Ouvrir
                                </button>
                                <button type="button" onclick="createSuggestedNewAlbum(${eIdx})"
                                        class="plum-btn px-4 py-1.5 rounded-full text-xs font-extrabold cursor-pointer">
                                    Créer (${ev.item_count})
                                </button>
                            </div>
                        </div>`;
                    }).join('')}
                </div>
            </section>`;
    }

    let mediaHtml = '';
    if (items.length) {
        const limit = Math.max(1, Number(_sugPageState.renderLimit || 120));
        const visibleItems = items.slice(0, limit);
        const remainingCount = items.length - visibleItems.length;
        const colsCls = _getSugGridColsClass();
        let innerMedia = '';
        if (_sugPageState.layout === 'MASONRY') {
            const colCount = _getSugMasonryColCount();
            const cols = Array.from({ length: colCount }, () => []);
            const heights = new Array(colCount).fill(0);
            visibleItems.forEach((it, idx) => {
                let bestC = 0;
                for (let c = 1; c < colCount; c++) {
                    if (heights[c] < heights[bestC] - 1e-6) bestC = c;
                }
                heights[bestC] += (it.width && it.height && it.width > 0) ? (it.height / it.width) : 1.0;
                cols[bestC].push(_renderSugMediaTile(it, idx));
            });
            innerMedia = cols.map(buf => `<div class="masonry-col">${buf.join('')}</div>`).join('');
        } else {
            innerMedia = visibleItems.map((it, idx) => _renderSugMediaTile(it, idx)).join('');
        }
        const heading = (kind === 'albums' && newEvents.length)
            ? `<h3 class="text-xs font-extrabold uppercase tracking-wider opacity-70 px-1">Ajouts à vos albums existants (${items.length})</h3>`
            : '';
        const loadMoreHtml = remainingCount > 0 ? `
            <div id="sug-load-more-bar" class="flex flex-wrap items-center justify-center gap-2 pt-2">
                <button type="button" onclick="showMoreSugItems(false)"
                        class="ui-card hover:bg-[var(--bg-hover)] px-4 py-2 rounded-full text-xs font-extrabold shadow-sm transition cursor-pointer">
                    Afficher ${Math.min(120, remainingCount)} de plus (${remainingCount} restant${remainingCount > 1 ? 's' : ''})
                </button>
                <button type="button" onclick="showMoreSugItems(true)"
                        class="ui-pill hover:bg-[var(--bg-hover)] px-3.5 py-2 rounded-full text-xs font-bold transition cursor-pointer">
                    Tout afficher (${items.length})
                </button>
            </div>` : '';
        mediaHtml = `<section class="space-y-3">${heading}<div id="sug-page-grid" class="${colsCls}">${innerMedia}</div>${loadMoreHtml}</section>`;
    }

    const hasSel = _sugPageState.selected.size > 0;
    cont.className = `space-y-6 pb-10 ${hasSel ? 'selection-active' : ''}`.trim();
    cont.innerHTML = `${previewBannerHtml}${eventsHtml}${mediaHtml}`;
    updateSugBatchBar();
}

async function createSuggestedNewAlbum(eventIdx, customName = null, overrideSourcePaths = null) {
    const ev = (_sugPageState.newEvents || [])[eventIdx];
    const targetName = (customName || ev?.suggested_name || '').trim();
    const targetPaths = (Array.isArray(overrideSourcePaths) && overrideSourcePaths.length)
        ? overrideSourcePaths
        : (Array.isArray(ev?.source_paths) ? ev.source_paths : []);
    if (!ev || !targetName || !targetPaths.length) return;
    await fetch('/api/albums/create', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({name: targetName}),
    }).catch(() => {});
    const res = await fetch('/api/gallery/batch_action', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({source_paths: targetPaths, action: 'ALBUM_ADD', album_name: targetName}),
    });
    if (res.ok) {
        _sugPageState.previewEventIdx = null;
        _sugPageState.previewCustomName = null;
        _sugPageState.selected.clear();
        if (typeof showAppToast === 'function') showAppToast(`Album « ${targetName} » créé (${targetPaths.length} médias).`, 'success');
        await loadStats();
        await loadGalleryFilters();
        await loadToolsSuggestionsSummary();
        await openSuggestionPage('albums', true);
    } else if (typeof showAppToast === 'function') {
        showAppToast("Impossible d'ajouter les médias à l'album.", 'error');
    }
}

async function runSugBatchPrimaryAction() {
    const kind = _sugPageState.kind;
    if (kind === 'albums') {
        if (_sugPageState.previewEventIdx !== null) return createSuggestedNewAlbumFromPreview();
        return applySelectedAlbumSuggestions();
    }
    if (kind === 'rotation') return applySelectedRotationSuggestions();
    if (kind === 'missing_gps') return applySelectedGpsSuggestions();
    if (kind === 'screenshots') return archiveSelectedScreenshotsToDocs();
}

function runSugPagePrimaryAction() {
    return runSugBatchPrimaryAction();
}

async function applySelectedAlbumSuggestions() {
    const selected = (_sugPageState.items || []).filter(it => it.source_path && _sugPageState.selected.has(it.source_path) && it.suggested_album);
    if (!selected.length) return;
    const grouped = new Map();
    selected.forEach(it => {
        if (!grouped.has(it.suggested_album)) grouped.set(it.suggested_album, []);
        grouped.get(it.suggested_album).push(it.source_path);
    });
    let allOk = true;
    for (const [albumName, paths] of grouped.entries()) {
        const res = await fetch('/api/gallery/batch_action', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({source_paths: paths, action: 'ALBUM_ADD', album_name: albumName}),
        });
        if (!res.ok) allOk = false;
    }
    if (!allOk) {
        if (typeof showAppToast === 'function') showAppToast("Certains médias n'ont pas pu être ajoutés.", 'error');
        return;
    }
    _sugPageState.selected.clear();
    if (typeof showAppToast === 'function') showAppToast(`${selected.length} fichier(s) ajouté(s) aux albums suggérés.`, 'success');
    await loadStats();
    await loadToolsSuggestionsSummary();
    await openSuggestionPage('albums', true);
}

async function _postRotationApply(payloadItems, successLabel) {
    const res = await fetch('/api/tools/suggestions/apply_rotation', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({items: payloadItems}),
    });
    if (res.ok) {
        _toolsThumbVersion = Date.now();
        _sugPageState.selected.clear();
        if (typeof showAppToast === 'function') showAppToast(successLabel, 'success');
        await loadStats();
        await loadToolsSuggestionsSummary();
        await openSuggestionPage('rotation', true);
    }
}

async function applySingleRotationSuggestion(sortedIdx, angleDeg) {
    const it = (_sugPageState.sortedItems || [])[sortedIdx];
    if (!it || !it.source_path) return;
    await _postRotationApply([{source_path: it.source_path, rotate: angleDeg}], `Photo pivotée de +${angleDeg}°.`);
}

async function dismissRotationSuggestion(sortedIdx) {
    const it = (_sugPageState.sortedItems || [])[sortedIdx];
    if (!it || !it.source_path) return;
    await _postRotationApply([{source_path: it.source_path, rotate: 0}], 'Suggestion ignorée.');
}

async function applySelectedRotationSuggestions() {
    const selected = (_sugPageState.items || []).filter(it => it.source_path && _sugPageState.selected.has(it.source_path));
    if (!selected.length) return;
    const payload = selected.map(it => ({source_path: it.source_path, rotate: Number(it.suggested_rotation || 90)}));
    await _postRotationApply(payload, `${selected.length} photo(s) pivotée(s).`);
}

async function applySelectedGpsSuggestions() {
    const selected = (_sugPageState.items || []).filter(
        it => it.source_path && _sugPageState.selected.has(it.source_path) && it.suggested_lat !== undefined && it.suggested_lon !== undefined
    );
    if (!selected.length) return;
    const res = await fetch('/api/tools/suggestions/apply_gps', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
            items: selected.map(it => ({
                source_path: it.source_path,
                latitude: Number(it.suggested_lat),
                longitude: Number(it.suggested_lon),
            })),
        }),
    });
    if (res.ok) {
        _sugPageState.selected.clear();
        if (typeof showAppToast === 'function') showAppToast(`Localisation appliquée à ${selected.length} média(s).`, 'success');
        await loadStats();
        await loadToolsSuggestionsSummary();
        await openSuggestionPage('missing_gps', true);
    }
}

async function archiveSelectedScreenshotsToDocs() {
    const paths = Array.from(_sugPageState.selected || []);
    if (!paths.length) return;
    await fetch('/api/albums/create', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({name: 'Documents'}),
    }).catch(() => {});
    const res = await fetch('/api/gallery/batch_action', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({source_paths: paths, action: 'ALBUM_ADD', album_name: 'Documents'}),
    });
    if (res.ok) {
        _sugPageState.selected.clear();
        if (typeof showAppToast === 'function') showAppToast(`${paths.length} fichier(s) classé(s) dans « Documents ».`, 'success');
        await loadStats();
        await loadGalleryFilters();
        await loadToolsSuggestionsSummary();
        await openSuggestionPage('screenshots', true);
    } else if (typeof showAppToast === 'function') {
        showAppToast("Impossible de classer les captures dans « Documents ».", 'error');
    }
}

async function mergeSuggestedPersonsPair(pid1, pid2, encodedBestName) {
    const targetName = decodeURIComponent(encodedBestName || '');
    const res = await fetch('/api/persons/merge', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({person_ids: [pid1, pid2], target_name: targetName !== 'Inconnu' ? targetName : ''}),
    });
    if (res.ok) {
        if (typeof showAppToast === 'function') showAppToast('Personnes fusionnées.', 'success');
        await loadStats();
        await loadToolsSuggestionsSummary();
        await openSuggestionPage('people', true);
    }
}

async function renameSuggestedUnknownPerson(personId) {
    const inp = document.getElementById(`sug-person-name-${personId}`);
    const newName = (inp?.value || '').trim();
    if (!newName) {
        if (typeof showAppToast === 'function') showAppToast('Saisissez un prénom ou nom.', 'info');
        return;
    }
    const res = await fetch('/api/person/rename', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({person_id: Number(personId), new_name: newName}),
    });
    if (res.ok) {
        if (typeof showAppToast === 'function') showAppToast(`Personne nommée « ${newName} ».`, 'success');
        await loadStats();
        await loadToolsSuggestionsSummary();
        await openSuggestionPage('people', true);
    }
}

async function trashSelectedSugItems() {
    const paths = Array.from(_sugPageState.selected || []);
    if (!paths.length) return;
    if (!(await showAppConfirm(`Déplacer ${paths.length} média(s) sélectionné(s) vers la corbeille ?`, { title: 'Déplacer vers la corbeille', confirmLabel: 'Corbeille' }))) return;
    const res = await fetch('/api/trash/action', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({source_paths: paths, action: 'MOVE_TO_TRASH'}),
    });
    if (res.ok) {
        _sugPageState.selected.clear();
        if (typeof showAppToast === 'function') showAppToast(`${paths.length} fichier(s) déplacé(s) vers la corbeille.`, 'info');
        await loadStats();
        await loadToolsSuggestionsSummary();
        await openSuggestionPage(_sugPageState.kind, true);
    }
}

