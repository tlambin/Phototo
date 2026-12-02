// ==================== GALERIE : DÉFILEMENT INFINI, MINIATURES WEBP & SÉLECTION RAPIDE ====================

let galleryPage = 1, galleryTotalPages = 1, galleryTotalItems = 0;
let galleryIsLoading = false;
let _pendingGalleryCustomSkip = null;
let selectedGalleryPaths = new Set();
let currentGalleryItems = [];
let lastClickedGalleryIdx = null;
let lastRenderedGroupTitle = {};

let singleAlbumIsLoading = false;
let singleAlbumTotalItems = 0;
let lightboxIsCustomItem = false;
let currentLightboxDupGroup = null;
let _lbDupLookupSeq = 0;
let infiniteScrollObserver = null;

let currentSkipOffset = 0;
let cachedTimelineData = [];
let cachedTimelineTotalDated = 0;
let _timelineMonthSegments = [];

let galleryLayout = localStorage.getItem('phototo_gallery_layout') || 'GRID';    // 'GRID' | 'MASONRY' | 'LIST'
let gallerySize = localStorage.getItem('phototo_gallery_size') || 'MD';        // 'SM' | 'MD' | 'LG'
let galleryGroupBy = 'NONE';   // 'NONE' | 'DAY' | 'WEEK' | 'MONTH' | 'YEAR'

const SHORT_MONTHS_FR = ["", "janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const TIMELINE_MONTHS_FR = ["", "Jan", "Fév", "Mar", "Avr", "Mai", "Jun", "Jul", "Aoû", "Sep", "Oct", "Nov", "Déc"];
const FULL_MONTHS_FR = ["", "Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"];

function getSelectIconHTML(isSelected, isList = false) {
    if (isSelected) {
        return `<div class="select-badge-checked w-7 h-7 rounded-full flex items-center justify-center scale-100 transition-all duration-150">
                    <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>
                </div>`;
    }
    if (isList) {
        return `<div class="select-badge-idle w-7 h-7 rounded-full ui-pill flex items-center justify-center opacity-55 group-hover:opacity-100 hover:bg-[var(--bg-hover)] transition-all duration-150">
                    <svg class="w-3.5 h-3.5 opacity-70" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>
                </div>`;
    }
    return `<div class="select-badge-idle w-7 h-7 rounded-full border border-white/25 bg-white/15 backdrop-blur-md flex items-center justify-center text-white/90 opacity-0 group-hover:opacity-100 hover:scale-105 transition-all duration-150 shadow-md">
                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>
            </div>`;
}

function getFavHeartHTML(isFav, isList = false) {
    if (isFav) {
        const cls = isList
            ? 'fav-badge-active w-7 h-7 rounded-full bg-rose-500/20 border border-rose-400/50 text-rose-400 flex items-center justify-center transition-all duration-150'
            : 'fav-badge-active w-7 h-7 rounded-full bg-rose-500/25 backdrop-blur-md border border-rose-400/60 text-rose-400 flex items-center justify-center transition-all duration-150';
        return `<div class="${cls}">
                    <svg class="w-3.5 h-3.5 drop-shadow-[0_1px_4px_rgba(244,63,94,0.45)]" fill="currentColor" stroke="currentColor" stroke-width="1.6" viewBox="0 0 24 24">
                        <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21.3l7.8-7.8 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>
                    </svg>
                </div>`;
    }
    const idleCls = isList
        ? 'fav-badge-idle w-7 h-7 rounded-full ui-pill opacity-60 group-hover:opacity-100 hover:bg-rose-500/20 hover:border-rose-400/50 hover:text-rose-400 flex items-center justify-center transition-all duration-150'
        : 'fav-badge-idle w-7 h-7 rounded-full bg-white/15 backdrop-blur-md border border-white/25 text-white/90 hover:bg-rose-500/25 hover:border-rose-400/55 hover:text-rose-300 flex items-center justify-center shadow-md transition-all duration-150';
    return `<div class="${idleCls}">
                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24">
                    <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21.3l7.8-7.8 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>
                </svg>
            </div>`;
}

function syncGalleryLayoutSizeButtons() {
    ['GRID', 'MASONRY', 'LIST'].forEach(l => {
        const b = document.getElementById(`layout-btn-${l}`);
        if (b) {
            b.classList.toggle('gal-opt-pill-active', l === galleryLayout);
        }
    });
    const sl = document.getElementById('gal-size-slider');
    if (sl) {
        sl.value = String(typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(gallerySize) : 3);
        if (typeof syncSizeSliderTrack === 'function') syncSizeSliderTrack(sl);
    }
    if (typeof syncListColsUI === 'function' && typeof getListColsPref === 'function') {
        const scope = typeof _getActiveMediaScope === 'function' ? _getActiveMediaScope() : 'gallery';
        const showCols = galleryLayout === 'LIST' && !(typeof isLinearModeActive === 'function' && isLinearModeActive());
        syncListColsUI('gal-list-cols-wrap', showCols, getListColsPref(scope, 2));
    }
}

function stepGallerySize(delta) {
    const cur = typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(gallerySize) : 3;
    const next = Math.max(1, Math.min(5, cur + Number(delta || 0)));
    if (next !== cur) setGallerySize(next);
}

const _mediaTabStates = {};

function _getActiveMediaScope() {
    if (typeof currentTab === 'undefined') return 'gallery';
    if (currentTab === 'favorites') return 'favorites';
    if (currentTab === 'recent') return 'recent';
    if (currentTab === 'albums' && typeof openedAlbumName !== 'undefined' && openedAlbumName) return 'album_single';
    if (currentTab === 'faces' && typeof currentTimelinePersonId !== 'undefined' && currentTimelinePersonId !== null) return 'person_single';
    if (currentTab === 'map' && typeof _openedPlaceBucketIdx !== 'undefined' && _openedPlaceBucketIdx >= 0) return 'place_single';
    if (currentTab === 'types' && typeof _openedCategoryId !== 'undefined' && _openedCategoryId !== null) return 'category_single';
    return 'gallery';
}

const _INTERIOR_MEDIA_SCOPES = new Set(['album_single', 'person_single', 'place_single', 'category_single']);

function _isLinearScope(scope) {
    return scope === 'gallery' || scope === 'recent' || scope === 'favorites' || _INTERIOR_MEDIA_SCOPES.has(scope);
}

function _isCustomOrderScope(scope) {
    return _INTERIOR_MEDIA_SCOPES.has(scope) || scope === 'favorites';
}

function _defaultMediaTabState(scope) {
    const ls = (typeof localStorage !== 'undefined') ? localStorage : null;
    const canInline = _isLinearScope(scope);
    const defaultInline = (scope === 'gallery' || scope === 'recent' || scope === 'favorites');
    const savedInline = ls ? ls.getItem(`phototo_${scope}_inline_date`) : null;
    const isCustom = _isCustomOrderScope(scope) && ls ? (ls.getItem(`phototo_${scope}_custom_order`) === '1') : false;
    const isInline = isCustom ? false : (canInline ? (savedInline === null ? defaultInline : savedInline === '1') : false);
    return {
        inlineDate: isInline,
        customOrder: isCustom,
        layout: isInline
            ? (ls?.getItem(`phototo_${scope}_inline_layout`) || 'MASONRY')
            : (ls?.getItem(`phototo_${scope}_dynamic_layout`) || (canInline ? 'MASONRY' : 'GRID')),
        size: isInline
            ? (ls?.getItem(`phototo_${scope}_inline_size`) || '3')
            : (ls?.getItem(`phototo_${scope}_dynamic_size`) || (canInline ? '2' : '3')),
        groupBy: isInline
            ? (ls?.getItem(`phototo_${scope}_inline_group_by`) || 'DAY')
            : (ls?.getItem(`phototo_${scope}_dynamic_group_by`) || 'NONE'),
        sortBy: ls?.getItem(`phototo_${scope}_sort_by`) || (scope === 'recent' ? 'added' : 'date'),
        sortOrder: ls?.getItem(`phototo_${scope}_sort_order`) || 'desc',
        years: [],
        months: [],
        types: [],
        exts: [],
        periods: [],
        dateFrom: '',
        dateTo: '',
        extFilter: '',
    };
}

function saveMediaTabState(scopeOverride = null) {
    const scope = scopeOverride || _getActiveMediaScope();
    const sortByEl = document.getElementById('gal-sort-by');
    const sortOrdEl = document.getElementById('gal-sort-order');
    const groupByEl = document.getElementById('gal-group-by');
    const dfEl = document.getElementById('gal-date-from');
    const dtEl = document.getElementById('gal-date-to');
    const isCustom = _isCustomOrderScope(scope) ? Boolean(galleryCustomOrder) : false;
    const isInline = (!isCustom && _isLinearScope(scope)) ? Boolean(galleryInlineDate) : false;
    const st = {
        inlineDate: isInline,
        customOrder: isCustom,
        layout: galleryLayout,
        size: gallerySize,
        groupBy: groupByEl ? groupByEl.value : galleryGroupBy,
        sortBy: sortByEl ? sortByEl.value : (scope === 'recent' ? 'added' : 'date'),
        sortOrder: sortOrdEl ? sortOrdEl.value : 'desc',
        years: [...(selectedFilterYears || [])],
        months: [...(selectedFilterMonths || [])],
        types: [...(selectedFilterTypes || [])],
        exts: [...(selectedFilterExts || [])],
        periods: (selectedFilterPeriods || []).map(p => ({ ...p })),
        dateFrom: dfEl ? dfEl.value : '',
        dateTo: dtEl ? dtEl.value : '',
        extFilter: currentExtFilter || '',
    };
    _mediaTabStates[scope] = st;
    if (typeof localStorage !== 'undefined') {
        localStorage.setItem(`phototo_${scope}_inline_date`, st.inlineDate ? '1' : '0');
        localStorage.setItem(`phototo_${scope}_custom_order`, st.customOrder ? '1' : '0');
        localStorage.setItem(`phototo_${scope}_layout`, st.layout);
        localStorage.setItem(`phototo_${scope}_size`, st.size);
        localStorage.setItem(`phototo_${scope}_group_by`, st.groupBy);
        localStorage.setItem(`phototo_${scope}_${st.inlineDate ? 'inline' : 'dynamic'}_layout`, st.layout);
        localStorage.setItem(`phototo_${scope}_${st.inlineDate ? 'inline' : 'dynamic'}_size`, st.size);
        localStorage.setItem(`phototo_${scope}_${st.inlineDate ? 'inline' : 'dynamic'}_group_by`, st.groupBy);
        localStorage.setItem(`phototo_${scope}_sort_by`, st.sortBy);
        localStorage.setItem(`phototo_${scope}_sort_order`, st.sortOrder);
    }
}

function restoreMediaTabState(scope) {
    const targetScope = scope || _getActiveMediaScope();
    const st = _mediaTabStates[targetScope] || _defaultMediaTabState(targetScope);
    _mediaTabStates[targetScope] = st;
    galleryCustomOrder = _isCustomOrderScope(targetScope) ? Boolean(st.customOrder) : false;
    galleryInlineDate = (!galleryCustomOrder && _isLinearScope(targetScope)) ? Boolean(st.inlineDate) : false;
    galleryLayout = st.layout;
    gallerySize = st.size;
    galleryGroupBy = st.groupBy;
    selectedFilterYears = [...st.years];
    selectedFilterMonths = [...st.months];
    selectedFilterTypes = [...st.types];
    selectedFilterExts = [...st.exts];
    selectedFilterPeriods = st.periods.map(p => ({ ...p }));
    currentExtFilter = st.extFilter || '';

    const sortByEl = document.getElementById('gal-sort-by');
    const sortOrdEl = document.getElementById('gal-sort-order');
    const groupByEl = document.getElementById('gal-group-by');
    const dfEl = document.getElementById('gal-date-from');
    const dtEl = document.getElementById('gal-date-to');
    if (sortByEl) sortByEl.value = st.sortBy;
    if (sortOrdEl) sortOrdEl.value = st.sortOrder;
    if (groupByEl) groupByEl.value = st.groupBy;
    if (dfEl) dfEl.value = st.dateFrom || '';
    if (dtEl) dtEl.value = st.dateTo || '';

    if (typeof _syncSortDirButtonUI === 'function') {
        _syncSortDirButtonUI(st.sortOrder === 'asc', 'gal-sort-dir-btn', 'gal-sort-arrow');
    }
    if (typeof setPageDensity === 'function') {
        const savedGap = (typeof localStorage !== 'undefined' && localStorage.getItem(`phototo_density_${targetScope}`)) || 'normal';
        setPageDensity(targetScope, savedGap, false);
    }
    syncGalleryLayoutSizeButtons();
    syncGalleryInlineDateUI();
    if (typeof renderFilterChips === 'function') renderFilterChips();
    if (typeof updateActiveFilterBadge === 'function') updateActiveFilterBadge();
    if (typeof updateFloatingGroupPill === 'function') updateFloatingGroupPill();
}

function _getActiveMediaPrefKey(kind) {
    return `phototo_${_getActiveMediaScope()}_${kind}`;
}

function syncActiveMediaPrefsFromStorage(tabOverride = null) {
    restoreMediaTabState(tabOverride || _getActiveMediaScope());
}

function setGalleryLayout(layout) {
    const scope = _getActiveMediaScope();
    const isInline = _isLinearScope(scope) && galleryInlineDate;
    galleryLayout = layout;
    if (typeof localStorage !== 'undefined') {
        localStorage.setItem(`phototo_${scope}_layout`, layout);
        localStorage.setItem(`phototo_${scope}_${isInline ? 'inline' : 'dynamic'}_layout`, layout);
    }
    saveMediaTabState(scope);
    syncGalleryLayoutSizeButtons();
    if (typeof syncSubalbumsGridSize === 'function') syncSubalbumsGridSize();
    refreshActiveMediaView();
}

function setGallerySize(size) {
    const scope = _getActiveMediaScope();
    const isInline = _isLinearScope(scope) && galleryInlineDate;
    const lvl = typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(size) : 3;
    gallerySize = String(lvl);
    if (typeof localStorage !== 'undefined') {
        localStorage.setItem(`phototo_${scope}_size`, gallerySize);
        localStorage.setItem(`phototo_${scope}_${isInline ? 'inline' : 'dynamic'}_size`, gallerySize);
    }
    saveMediaTabState(scope);
    syncGalleryLayoutSizeButtons();
    if (typeof syncSubalbumsGridSize === 'function') syncSubalbumsGridSize();
    refreshActiveMediaView();
}

let galleryInlineDate = (typeof localStorage === 'undefined' || localStorage.getItem('phototo_gallery_inline_date') === null)
    ? true
    : (localStorage.getItem('phototo_gallery_inline_date') === '1');
let galleryCustomOrder = false;

function isLinearModeAllowedForActiveView() {
    if (typeof currentTab === 'undefined') return true;
    return _isLinearScope(_getActiveMediaScope());
}

function isLinearModeActive() {
    return Boolean(galleryInlineDate && !galleryCustomOrder && isLinearModeAllowedForActiveView());
}

function syncGalleryInlineDateUI() {
    const scope = _getActiveMediaScope();
    const allowed = isLinearModeAllowedForActiveView();
    const allowCustom = _isCustomOrderScope(scope);
    const isCustom = Boolean(allowCustom && galleryCustomOrder);
    const isInline = Boolean(!isCustom && isLinearModeActive());
    const modeSwitch = document.getElementById('gal-view-mode-switch');
    if (modeSwitch) {
        modeSwitch.classList.toggle('hidden', !allowed);
    }
    const customBtn = document.getElementById('gal-mode-custom-btn');
    if (customBtn) {
        customBtn.classList.toggle('hidden', !allowCustom);
        customBtn.classList.toggle('flex', allowCustom);
        customBtn.classList.toggle('gal-opt-pill-active', isCustom);
        customBtn.setAttribute('aria-pressed', isCustom ? 'true' : 'false');
    }
    const customOrderWrap = document.getElementById('gal-custom-order-btn-wrap');
    if (customOrderWrap) {
        customOrderWrap.classList.toggle('hidden', !isCustom);
    }
    const tlBtn = document.getElementById('gal-timeline-toggle-btn');
    if (tlBtn) {
        const showTlBtn = (typeof currentTab === 'undefined' || currentTab === 'gallery' || currentTab === 'recent');
        tlBtn.classList.toggle('hidden', !showTlBtn);
    }
    const favGrpBtn = document.getElementById('fav-create-group-btn');
    if (favGrpBtn) {
        const showFavGrpBtn = (typeof currentTab !== 'undefined' && currentTab === 'favorites');
        favGrpBtn.classList.toggle('hidden', !showFavGrpBtn);
        favGrpBtn.classList.toggle('flex', showFavGrpBtn);
    }
    const inlineBtn = document.getElementById('gal-mode-inline-btn');
    const dynamicBtn = document.getElementById('gal-mode-dynamic-btn');
    if (inlineBtn) {
        inlineBtn.classList.toggle('gal-opt-pill-active', isInline);
        inlineBtn.setAttribute('aria-pressed', isInline ? 'true' : 'false');
    }
    if (dynamicBtn) {
        const isDyn = !isInline && !isCustom;
        dynamicBtn.classList.toggle('gal-opt-pill-active', isDyn);
        dynamicBtn.setAttribute('aria-pressed', isDyn ? 'true' : 'false');
    }

    const listBtn = document.getElementById('layout-btn-LIST');
    if (listBtn) {
        listBtn.classList.toggle('hidden', isInline);
        listBtn.classList.toggle('flex', !isInline);
    }
    if (isInline && galleryLayout === 'LIST') {
        galleryLayout = 'MASONRY';
    }

    const groupByEl = document.getElementById('gal-group-by');
    if (groupByEl) {
        const noneOpt = groupByEl.querySelector ? groupByEl.querySelector('option[value="NONE"]') : null;
        if (noneOpt) {
            noneOpt.hidden = isInline;
            noneOpt.disabled = isInline;
        }
        if (isInline && galleryGroupBy === 'NONE') {
            galleryGroupBy = 'DAY';
            groupByEl.value = 'DAY';
        } else {
            groupByEl.value = galleryGroupBy;
        }
    }
    document.querySelectorAll('.gal-group-pill').forEach(btn => {
        const val = btn.getAttribute('data-group-val');
        const active = (val === galleryGroupBy);
        btn.classList.toggle('nav-item-active', active);
        btn.classList.toggle('opacity-70', !active);
        btn.classList.toggle('hover:opacity-100', !active);
        if (val === 'NONE') {
            btn.classList.toggle('hidden', isInline);
        }
    });
}

function setGalleryViewMode(mode) {
    const scope = _getActiveMediaScope();
    if (!_isLinearScope(scope)) return;
    const nextCustom = (mode === 'CUSTOM' && _isCustomOrderScope(scope));
    const nextInline = !nextCustom && (mode === 'INLINE');
    if (galleryInlineDate === nextInline && galleryCustomOrder === nextCustom) return;
    galleryInlineDate = nextInline;
    galleryCustomOrder = nextCustom;
    if (typeof localStorage !== 'undefined') {
        localStorage.setItem(`phototo_${scope}_inline_date`, nextInline ? '1' : '0');
        localStorage.setItem(`phototo_${scope}_custom_order`, nextCustom ? '1' : '0');
        if (nextInline) {
            galleryLayout = localStorage.getItem(`phototo_${scope}_inline_layout`) || 'MASONRY';
            gallerySize = localStorage.getItem(`phototo_${scope}_inline_size`) || '3';
            galleryGroupBy = localStorage.getItem(`phototo_${scope}_inline_group_by`) || 'DAY';
        } else {
            galleryLayout = localStorage.getItem(`phototo_${scope}_dynamic_layout`) || 'MASONRY';
            gallerySize = localStorage.getItem(`phototo_${scope}_dynamic_size`) || '2';
            galleryGroupBy = localStorage.getItem(`phototo_${scope}_dynamic_group_by`) || 'NONE';
        }
    } else {
        if (nextInline) {
            galleryLayout = 'MASONRY';
            gallerySize = '3';
            galleryGroupBy = 'DAY';
        } else {
            galleryLayout = 'MASONRY';
            gallerySize = '2';
            galleryGroupBy = 'NONE';
        }
    }
    saveMediaTabState(scope);
    syncGalleryLayoutSizeButtons();
    syncGalleryInlineDateUI();
    if (typeof syncGalleryTimelineVisibility === 'function') {
        syncGalleryTimelineVisibility();
    }
    if (typeof isGalleryTimelineHiddenPref === 'function' && !isGalleryTimelineHiddenPref() && typeof loadGalleryTimeline === 'function') {
        if (typeof cachedTimelineData !== 'undefined' && cachedTimelineData.length && typeof renderTimelineScrubberDOM === 'function') {
            renderTimelineScrubberDOM();
        } else {
            loadGalleryTimeline();
        }
    }
    updateFloatingGroupPill();
    refreshActiveMediaView();
}

function _getInteriorOrderStorageKey(scopeOverride = null) {
    const scope = scopeOverride || _getActiveMediaScope();
    if (scope === 'favorites') {
        const grp = (typeof activeCustomGroupId !== 'undefined' && activeCustomGroupId.favorites !== null) ? activeCustomGroupId.favorites : 'all';
        return `phototo_custom_order_favorites_${grp}`;
    }
    if (scope === 'person_single' && typeof currentTimelinePersonId !== 'undefined' && currentTimelinePersonId !== null) {
        return `phototo_custom_order_person_${currentTimelinePersonId}`;
    }
    if (scope === 'place_single' && typeof _openedPlaceBucketIdx !== 'undefined' && _openedPlaceBucketIdx >= 0) {
        return `phototo_custom_order_place_${_openedPlaceBucketIdx}`;
    }
    if (scope === 'category_single' && typeof _openedCategoryId !== 'undefined' && _openedCategoryId !== null) {
        return `phototo_custom_order_category_${_openedCategoryId}`;
    }
    return null;
}

function applyInteriorCustomOrder(items, scopeOverride = null) {
    const list = Array.isArray(items) ? items : [];
    const scope = scopeOverride || _getActiveMediaScope();
    if (!galleryCustomOrder || scope === 'album_single' || !_isCustomOrderScope(scope)) return list;
    const key = _getInteriorOrderStorageKey(scope);
    if (!key || typeof localStorage === 'undefined') return list;
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(key) || 'null'); } catch (_) { saved = null; }
    if (!Array.isArray(saved) || !saved.length) return list;
    const rank = new Map(saved.map((sp, i) => [sp, i]));
    return [...list].sort((a, b) => {
        const ra = rank.has(a.source_path) ? rank.get(a.source_path) : 9999999;
        const rb = rank.has(b.source_path) ? rank.get(b.source_path) : 9999999;
        return ra - rb;
    });
}

let _interiorReorderPaths = [];
let _interiorDragSrcIdx = null;

function _getReorderSquareGridClass() {
    const lvl = typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(gallerySize) : 3;
    if (lvl <= 1) return 'grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 gap-2';
    if (lvl === 2) return 'grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8 gap-2.5';
    if (lvl === 4) return 'grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-3 gap-5';
    if (lvl >= 5) return 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-2 gap-6';
    return 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4';
}

function _onReorderDragStart(e, el, onSetIdx) {
    if (typeof onSetIdx === 'function') onSetIdx();
    if (el) el.classList.add('reorder-dragging');
    try {
        if (e?.dataTransfer) {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', 'reorder');
        }
    } catch (_) {}
}

function _onReorderDragOver(e, el) {
    e.preventDefault();
    try {
        if (e?.dataTransfer) e.dataTransfer.dropEffect = 'move';
    } catch (_) {}
    if (el && !el.classList.contains('reorder-dragging')) {
        el.classList.add('reorder-drop-target');
    }
}

function _onReorderDragLeave(e, el) {
    if (!el) return;
    if (e?.relatedTarget && el.contains(e.relatedTarget)) return;
    el.classList.remove('reorder-drop-target');
}

function _onReorderDragEnd() {
    document.querySelectorAll('.reorder-card.reorder-dragging, .reorder-card.reorder-drop-target').forEach(node => {
        node.classList.remove('reorder-dragging', 'reorder-drop-target');
    });
}

function _renderReorderCardHTML(it, idx, total, handlers) {
    const {
        onDragStart,
        onDrop,
        onMoveLeft,
        onMoveRight,
        onJumpSubmit,
    } = handlers;
    const isFirst = idx <= 0;
    const isLast = idx >= total - 1;
    const leftSvg = `<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><polyline points="15 18 9 12 15 6"/></svg>`;
    const rightSvg = `<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg>`;
    return `
        <div draggable="true"
             ondragstart="_onReorderDragStart(event, this, () => { ${onDragStart} })"
             ondragover="_onReorderDragOver(event, this)"
             ondragleave="_onReorderDragLeave(event, this)"
             ondragend="_onReorderDragEnd()"
             ondrop="_onReorderDragEnd(); ${onDrop}"
             class="reorder-card ui-card rounded-[24px] overflow-hidden aspect-square relative shadow-sm hover:shadow-xl transition-all duration-150 cursor-grab active:cursor-grabbing group">
            <img src="/thumb?path=${encodeURIComponent(it.dest_path)}" draggable="false" class="w-full h-full object-cover pointer-events-none"/>
            <button type="button"
                    title="Cliquer pour choisir la position (1–${total})"
                    onmousedown="event.stopPropagation()"
                    onclick="event.stopPropagation(); _editReorderIndexPill(this, ${idx}, ${total}, ${onJumpSubmit})"
                    class="absolute top-2.5 left-2.5 z-10 h-6 min-w-[26px] px-2 rounded-full bg-black/50 hover:bg-black/75 backdrop-blur-md border border-white/20 hover:border-white/45 text-white text-[11px] font-extrabold tabular-nums flex items-center justify-center shadow-md transition cursor-pointer">
                ${idx + 1}
            </button>
            <div class="absolute bottom-2.5 right-2.5 z-10 flex items-center gap-0.5 bg-black/50 backdrop-blur-md border border-white/20 rounded-full p-0.5 shadow-md"
                 onmousedown="event.stopPropagation()" onclick="event.stopPropagation()">
                <button type="button" ${isFirst ? 'disabled' : ''} title="Déplacer avant"
                        onclick="event.stopPropagation(); ${onMoveLeft}"
                        class="w-6 h-6 rounded-full text-white flex items-center justify-center transition ${isFirst ? 'opacity-30 cursor-default' : 'hover:bg-white/20 cursor-pointer'}">${leftSvg}</button>
                <button type="button" ${isLast ? 'disabled' : ''} title="Déplacer après"
                        onclick="event.stopPropagation(); ${onMoveRight}"
                        class="w-6 h-6 rounded-full text-white flex items-center justify-center transition ${isLast ? 'opacity-30 cursor-default' : 'hover:bg-white/20 cursor-pointer'}">${rightSvg}</button>
            </div>
        </div>
    `;
}

function _editReorderIndexPill(btnEl, currentIdx, total, onSubmitFn) {
    if (!btnEl || btnEl.dataset.editing === '1') return;
    btnEl.dataset.editing = '1';
    const input = document.createElement('input');
    input.type = 'number';
    input.min = '1';
    input.max = String(total);
    input.value = String(currentIdx + 1);
    input.className = 'w-12 h-6 px-1.5 rounded-full bg-black/80 text-white text-[11px] font-extrabold tabular-nums text-center outline-none border border-white/50';
    input.onclick = (e) => e.stopPropagation();
    input.onmousedown = (e) => e.stopPropagation();

    let done = false;
    const finish = (commit) => {
        if (done) return;
        done = true;
        const raw = parseInt(input.value, 10);
        if (commit && Number.isFinite(raw)) {
            const targetIdx = Math.max(0, Math.min(total - 1, raw - 1));
            if (targetIdx !== currentIdx && typeof onSubmitFn === 'function') {
                onSubmitFn(currentIdx, targetIdx);
                return;
            }
        }
        btnEl.dataset.editing = '0';
        btnEl.textContent = String(currentIdx + 1);
    };

    input.onkeydown = (e) => {
        if (e.key === 'Enter') { e.preventDefault(); finish(true); }
        else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    };
    input.onblur = () => finish(true);

    btnEl.textContent = '';
    btnEl.appendChild(input);
    input.focus();
    input.select();
}

function _renderGenericInteriorReorderGrid(gridId, scope) {
    const area = document.getElementById(gridId);
    if (!area) return;
    const bySrc = new Map((currentGalleryItems || []).map(it => [it.source_path, it]));
    const ordered = _interiorReorderPaths.map(sp => bySrc.get(sp)).filter(Boolean);
    const encGrid = encodeURIComponent(gridId);
    const encScope = encodeURIComponent(scope);
    const total = ordered.length;
    area.innerHTML = `
        <div class="ui-card rounded-full px-5 py-2.5 flex flex-wrap items-center justify-center gap-3 shadow-2xl border border-[var(--border-col)]"
             style="position:fixed;bottom:20px;left:50%;transform:translateX(-50%);z-index:60;max-width:calc(100vw - 2rem);background-color:var(--bg-card);backdrop-filter:blur(24px);">
            <span class="text-xs font-extrabold">Réorganisez les médias (glisser-déposer, flèches ou clic sur le numéro)</span>
            <div class="flex items-center gap-2 shrink-0">
                <button type="button" onclick="saveGenericInteriorOrder(decodeURIComponent('${encScope}'))" class="plum-btn px-4 py-1.5 rounded-full text-xs font-extrabold cursor-pointer">Enregistrer l'ordre</button>
                <button type="button" onclick="refreshActiveMediaView()" class="ui-pill hover:bg-[var(--bg-hover)] px-3.5 py-1.5 rounded-full text-xs font-bold cursor-pointer">Annuler</button>
            </div>
        </div>
        <div class="${_getReorderSquareGridClass()} pb-20">
            ${ordered.map((it, idx) => _renderReorderCardHTML(it, idx, total, {
                onDragStart: `_interiorDragSrcIdx=${idx}; try{ event.dataTransfer.effectAllowed='move'; event.dataTransfer.setData('text/plain', '${idx}'); }catch(_){}`,
                onDrop: `event.preventDefault(); if(_interiorDragSrcIdx!==null && _interiorDragSrcIdx!==${idx}){ const [m]=_interiorReorderPaths.splice(_interiorDragSrcIdx,1); _interiorReorderPaths.splice(${idx},0,m); _renderGenericInteriorReorderGrid(decodeURIComponent('${encGrid}'), decodeURIComponent('${encScope}')); }`,
                onMoveLeft: `moveGenericInteriorItem(${idx}, -1, decodeURIComponent('${encGrid}'), decodeURIComponent('${encScope}'))`,
                onMoveRight: `moveGenericInteriorItem(${idx}, 1, decodeURIComponent('${encGrid}'), decodeURIComponent('${encScope}'))`,
                onJumpSubmit: `(fromIdx, toIdx) => jumpGenericInteriorItem(fromIdx, toIdx, decodeURIComponent('${encGrid}'), decodeURIComponent('${encScope}'))`,
            })).join('')}
        </div>
    `;
}

function jumpGenericInteriorItem(fromIdx, toIdx, gridId, scope) {
    if (fromIdx < 0 || toIdx < 0 || fromIdx >= _interiorReorderPaths.length || toIdx >= _interiorReorderPaths.length) return;
    const [m] = _interiorReorderPaths.splice(fromIdx, 1);
    _interiorReorderPaths.splice(toIdx, 0, m);
    _renderGenericInteriorReorderGrid(gridId, scope);
}

function moveGenericInteriorItem(idx, delta, gridId, scope) {
    const nxt = idx + delta;
    if (idx < 0 || nxt < 0 || nxt >= _interiorReorderPaths.length) return;
    const [m] = _interiorReorderPaths.splice(idx, 1);
    _interiorReorderPaths.splice(nxt, 0, m);
    _renderGenericInteriorReorderGrid(gridId, scope);
}

function saveGenericInteriorOrder(scope) {
    const key = _getInteriorOrderStorageKey(scope);
    if (key && typeof localStorage !== 'undefined') {
        localStorage.setItem(key, JSON.stringify(_interiorReorderPaths));
    }
    if (typeof showAppToast === 'function') showAppToast('Ordre personnalisé enregistré.', 'success');
    if (typeof refreshActiveMediaView === 'function') refreshActiveMediaView();
}

function openActiveInteriorReorderMode() {
    const scope = _getActiveMediaScope();
    if (typeof closeAllOptionDrawers === 'function') closeAllOptionDrawers();
    if (scope === 'album_single' && typeof toggleSingleAlbumReorderMode === 'function') {
        toggleSingleAlbumReorderMode(true);
        return;
    }
    const gridMap = {
        favorites: 'favorites-content-area',
        person_single: 'tl-faces-grid',
        place_single: 'place-single-grid',
        category_single: 'category-single-grid',
    };
    const gridId = gridMap[scope];
    if (!gridId) return;
    _interiorReorderPaths = (currentGalleryItems || []).map(it => it.source_path).filter(Boolean);
    if (!_interiorReorderPaths.length) return;
    _renderGenericInteriorReorderGrid(gridId, scope);
}

function toggleGalleryInlineDate() {
    setGalleryViewMode(galleryInlineDate ? 'DYNAMIC' : 'INLINE');
}

document.addEventListener('DOMContentLoaded', () => {
    restoreMediaTabState(_getActiveMediaScope());
});

function onChangeGroupBy(groupMode) {
    const scope = _getActiveMediaScope();
    const isInline = _isLinearScope(scope) && galleryInlineDate;
    galleryGroupBy = groupMode;
    if (typeof localStorage !== 'undefined') {
        localStorage.setItem(`phototo_${scope}_${isInline ? 'inline' : 'dynamic'}_group_by`, groupMode);
    }
    saveMediaTabState(scope);
    syncGalleryInlineDateUI();
    updateFloatingGroupPill();
    refreshActiveMediaView();
}

function formatInlineDateLabel(ts, mode) {
    if (!ts || ts === 0) return 'Date inconnue';
    const dt = new Date(ts * 1000);
    if (mode === 'DAY') {
        const sameYear = dt.getFullYear() === new Date().getFullYear();
        const opts = sameYear
            ? { weekday: 'short', day: 'numeric', month: 'short' }
            : { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' };
        return dt.toLocaleDateString('fr-FR', opts);
    }
    if (mode === 'MONTH') {
        return dt.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    }
    return formatGroupHeading(ts, mode);
}

function formatGroupHeading(ts, mode) {
    if (!ts || ts === 0) return 'Date inconnue';
    const dt = new Date(ts * 1000);
    if (mode === 'YEAR') {
        return String(dt.getFullYear());
    }
    if (mode === 'WEEK') {
        const day = dt.getDay();
        const diff = dt.getDate() - day + (day === 0 ? -6 : 1);
        const monday = new Date(dt);
        monday.setDate(diff);
        const s = monday.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
        return `Semaine du ${s}`;
    }
    if (mode === 'DAY') {
        return formatDayGroupTitle(ts);
    }
    return formatMonthGroupTitle(ts);
}

function _escTileText(str) {
    return String(str || '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}

function _formatBytesShort(bytes) {
    if (typeof formatBytes === 'function') return formatBytes(bytes, { compactUnits: true });
    if (!bytes || bytes <= 0) return '';
    if (bytes < 1024) return `${bytes} o`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} Ko`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

function getGalleryGridClass() {
    const lvl = typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(gallerySize) : 3;
    if (galleryLayout === 'LIST') {
        if (typeof getListGridClassForCols === 'function' && typeof getListColsPref === 'function') {
            const scope = typeof _getActiveMediaScope === 'function' ? _getActiveMediaScope() : 'gallery';
            return getListGridClassForCols(getListColsPref(scope, 2), 'group-grid', 'gap-2.5');
        }
        return 'group-grid grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5';
    }
    if (galleryLayout === 'MASONRY') {
        const sizeCls = lvl <= 2 ? 'masonry-sm' : (lvl >= 4 ? 'masonry-lg' : '');
        return `group-grid masonry-grid ${sizeCls}`.trim();
    }
    if (lvl <= 1) return 'group-grid grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 gap-2';
    if (lvl === 2) return 'group-grid grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-8 gap-2.5';
    if (lvl === 4) return 'group-grid grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-3 gap-5';
    if (lvl >= 5) return 'group-grid grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-2 gap-6';
    return 'group-grid grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4';
}

function renderSingleMediaTile(it, idx, layoutMode = galleryLayout) {
    const srcEnc = typeof encodeSafeArg === 'function' ? encodeSafeArg(it.source_path) : encodeURIComponent(it.source_path).replace(/'/g, '%27');
    const isSel = selectedGalleryPaths.has(it.source_path);
    const thumbUrl = typeof thumbUrlWithVer === 'function' ? thumbUrlWithVer(it.dest_path, it) : `/thumb?path=${encodeURIComponent(it.dest_path)}`;
    const isVid = isVideoFile(it.dest_path);
    const durText = formatDuration(it.duration_sec);

    const borderClass = isSel ? 'tile-selected' : '';

    const favVisibility = it.is_favorite ? 'opacity-100' : 'opacity-0 group-hover:opacity-100';

    const selectBtn = `
        <button type="button"
                onclick="event.stopPropagation(); handleGalleryTileSelect(event, ${idx})"
                title="Sélectionner"
                class="tile-select-btn absolute top-2.5 left-2.5 z-10 cursor-pointer">
            ${getSelectIconHTML(isSel, false)}
        </button>`;

    const favBtn = `
        <button type="button"
                onclick="event.stopPropagation(); toggleTileFavoriteDirect(${idx})"
                title="Favori"
                class="tile-fav-btn absolute top-2.5 right-2.5 z-10 ${favVisibility} hover:scale-105 transition cursor-pointer">
            ${getFavHeartHTML(it.is_favorite, false)}
        </button>`;

    const videoBadge = isVid
        ? `<div class="video-badge-pill absolute bottom-2.5 left-2.5 z-10 bg-black/30 backdrop-blur-sm text-white/95 text-[10px] font-semibold tabular-nums px-1.5 py-0.5 rounded-full flex items-center gap-1 pointer-events-none">
             <svg class="w-2.5 h-2.5 opacity-90 shrink-0" fill="currentColor" viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg>
             <span class="video-badge-duration">${durText}</span>
           </div>`
        : '';

    if (layoutMode === 'LIST') {
        const fileName = _escTileText((it.dest_path || it.source_path || '').split(/[\\/]/).pop());
        const dtStr = it.timestamp ? new Date(it.timestamp * 1000).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Date inconnue';
        const modTs = it.modified_ts || it.timestamp || 0;
        const modStr = modTs ? new Date(modTs * 1000).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '';
        const dimStr = (it.width && it.height) ? `${it.width}×${it.height}` : '';
        const sizeStr = _formatBytesShort(it.file_size);
        const albStr = it.album_name ? _escTileText(it.album_name) : '';

        const szLvl = typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(gallerySize) : 3;
        const thumbSizeCls = szLvl <= 1 ? 'w-9 h-9 rounded-lg' : (szLvl === 2 ? 'w-11 h-11 rounded-xl' : (szLvl === 4 ? 'w-24 h-24 rounded-2xl' : (szLvl >= 5 ? 'w-28 h-28 rounded-2xl' : 'w-16 h-16 rounded-2xl')));
        const padCls = szLvl <= 2 ? 'p-2 gap-2.5 rounded-2xl' : (szLvl >= 4 ? 'p-3.5 gap-4 rounded-3xl' : 'p-2.5 gap-3.5 rounded-2xl');
        const titleCls = szLvl <= 2 ? 'text-xs' : (szLvl >= 4 ? 'text-base' : 'text-sm');

        const listSelectBorder = isSel ? 'tile-selected-list' : '';
        const metaParts = [dtStr, dimStr, sizeStr].filter(Boolean).join(' • ');

        return `
        <div id="media-tile-${idx}" data-tile-idx="${idx}" data-ts="${it.timestamp || 0}" data-source="${srcEnc}" onclick="openLightbox(${idx})"
             class="media-tile ui-card group flex items-center ${padCls} cursor-pointer shadow-sm transition-all duration-150 ${listSelectBorder}">
            <button type="button"
                    onclick="event.stopPropagation(); handleGalleryTileSelect(event, ${idx})"
                    title="Sélectionner"
                    class="tile-select-btn shrink-0 cursor-pointer">
                ${getSelectIconHTML(isSel, true)}
            </button>
            <div class="relative shrink-0 ${thumbSizeCls} overflow-hidden bg-black/10">
                <img src="${thumbUrl}" loading="lazy" decoding="async" class="w-full h-full object-cover select-none pointer-events-none"/>
                ${isVid ? `<span class="absolute bottom-1 left-1 bg-black/35 backdrop-blur-sm text-white/95 text-[9px] font-semibold tabular-nums px-1.5 py-[1px] rounded-full pointer-events-none">${durText}</span>` : ''}
            </div>
            <div class="flex-1 min-w-0">
                <div class="font-bold truncate ${titleCls}">${fileName}</div>
                <div class="text-[11px] opacity-65 truncate mt-0.5">${metaParts}${modStr ? ` • Modifié : ${modStr}` : ''}</div>
                ${albStr ? `<div class="mt-1"><span class="ui-pill text-[10px] font-bold px-2 py-0.5 rounded-full">📁 ${albStr}</span></div>` : ''}
            </div>
            <button type="button"
                    onclick="event.stopPropagation(); toggleTileFavoriteDirect(${idx})"
                    title="Favori"
                    class="tile-fav-btn shrink-0 ${favVisibility} hover:scale-105 transition cursor-pointer">
                ${getFavHeartHTML(it.is_favorite, true)}
            </button>
        </div>`;
    }

    if (layoutMode === 'INLINE') {
        const ar = (it.width && it.height && it.height > 0)
            ? Math.max(0.45, Math.min(2.6, it.width / it.height))
            : 1.0;
        return `
        <div id="media-tile-${idx}" data-tile-idx="${idx}" data-ts="${it.timestamp || 0}" data-source="${srcEnc}" onclick="openLightbox(${idx})" style="--ar: ${ar.toFixed(4)};"
             class="media-tile gp-inline-tile ui-card group relative rounded-md overflow-hidden cursor-pointer shadow-sm transition-all duration-150 ${borderClass}">
            <img src="${thumbUrl}" loading="lazy" decoding="async" class="w-full h-full object-cover group-hover:scale-[1.03] transition duration-300 select-none pointer-events-none"/>
            ${selectBtn}
            ${favBtn}
            ${videoBadge}
        </div>`;
    }

    if (layoutMode === 'MASONRY' || layoutMode === true) {
        const aspectStyle = (it.width && it.height) ? `aspect-ratio: ${it.width} / ${it.height};` : '';
        return `
        <div id="media-tile-${idx}" data-tile-idx="${idx}" data-ts="${it.timestamp || 0}" data-source="${srcEnc}" onclick="openLightbox(${idx})" style="${aspectStyle}"
             class="media-tile masonry-item ui-card group relative w-full rounded-lg overflow-hidden cursor-pointer shadow-sm transition-all duration-150 ${borderClass}">
            <img src="${thumbUrl}" loading="lazy" decoding="async" class="w-full h-auto block group-hover:scale-[1.02] transition duration-300 select-none pointer-events-none"/>
            ${selectBtn}
            ${favBtn}
            ${videoBadge}
        </div>`;
    }

    return `
    <div id="media-tile-${idx}" data-tile-idx="${idx}" data-ts="${it.timestamp || 0}" data-source="${srcEnc}" onclick="openLightbox(${idx})"
         class="media-tile ui-card group relative aspect-square rounded-[24px] overflow-hidden cursor-pointer shadow-sm transition-all duration-150 ${borderClass}">
        <img src="${thumbUrl}" loading="lazy" decoding="async" class="w-full h-full object-cover group-hover:scale-[1.03] transition duration-300 select-none pointer-events-none"/>
        ${selectBtn}
        ${favBtn}
        ${videoBadge}
    </div>`;
}

function getMasonryColumnCount() {
    const w = window.innerWidth || 1280;
    const lvl = typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(gallerySize) : 3;
    if (lvl <= 1) return w >= 1280 ? 10 : (w >= 768 ? 8 : 4);
    if (lvl === 2) return w >= 1280 ? 8 : (w >= 768 ? 6 : 3);
    if (lvl === 4) return w >= 1280 ? 3 : (w >= 768 ? 2 : 1);
    if (lvl >= 5) return w >= 768 ? 2 : 1;
    return w >= 1280 ? 5 : (w >= 768 ? 4 : 2);
}

function _ensureMasonryColumns(gridEl) {
    const colCount = getMasonryColumnCount();
    if (!gridEl._masonryCols || gridEl._masonryCols.length !== colCount) {
        gridEl.innerHTML = '';
        gridEl._masonryCols = [];
        gridEl._colHeights = new Array(colCount).fill(0);
        for (let c = 0; c < colCount; c++) {
            const colDiv = document.createElement('div');
            colDiv.className = 'masonry-col';
            gridEl.appendChild(colDiv);
            gridEl._masonryCols.push(colDiv);
        }
    }
    return gridEl._masonryCols;
}

function _appendMasonryTilesBatch(gridEl, itemsWithIdx) {
    const cols = _ensureMasonryColumns(gridEl);
    const heights = gridEl._colHeights;
    const buffers = cols.map(() => []);
    for (let i = 0; i < itemsWithIdx.length; i++) {
        const { item, idx } = itemsWithIdx[i];
        let bestCol = 0;
        for (let c = 1; c < heights.length; c++) {
            if (heights[c] < heights[bestCol] - 1e-6) bestCol = c;
        }
        const ratio = (item.width && item.height && item.width > 0) ? (item.height / item.width) : 1.0;
        heights[bestCol] += ratio;
        buffers[bestCol].push(renderSingleMediaTile(item, idx, 'MASONRY'));
    }
    for (let c = 0; c < cols.length; c++) {
        if (buffers[c].length) cols[c].insertAdjacentHTML('beforeend', buffers[c].join(''));
    }
}

function appendMediaBatchToContainer(containerId, newItems, startIndex, reset = false) {
    const container = document.getElementById(containerId);
    if (!container) return;

    if (reset) {
        container.innerHTML = '';
        lastRenderedGroupTitle[containerId] = null;
    }

    if ((!newItems || newItems.length === 0) && startIndex === 0) {
        container.innerHTML = `<div class="ui-card rounded-3xl p-8 text-center text-sm font-semibold opacity-60">Aucun média à afficher.</div>`;
        return;
    }

    const gridClass = getGalleryGridClass();
    const isMasonry = galleryLayout === 'MASONRY';

    if (isLinearModeActive()) {
        if (galleryGroupBy === 'NONE') galleryGroupBy = 'DAY';
        const lvl = typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(gallerySize) : 3;
        const squareCls = galleryLayout === 'GRID' ? ' gp-inline-square' : '';
        let inlineRoot = container.querySelector('.gp-inline-container');
        if (!inlineRoot) {
            container.innerHTML = `<div class="gp-inline-container${squareCls}" data-size-lvl="${lvl}"></div>`;
            inlineRoot = container.querySelector('.gp-inline-container');
        }
        let currentStrip = null;
        const strips = inlineRoot.querySelectorAll('.gp-inline-strip');
        if (strips.length) currentStrip = strips[strips.length - 1];

        let pendingTilesHtml = '';
        const flushPendingTiles = () => {
            if (currentStrip && pendingTilesHtml) {
                currentStrip.insertAdjacentHTML('beforeend', pendingTilesHtml);
                pendingTilesHtml = '';
            }
        };

        newItems.forEach((it, i) => {
            const globalIdx = startIndex + i;
            const label = formatInlineDateLabel(it.timestamp, galleryGroupBy);
            if (label !== lastRenderedGroupTitle[containerId] || !currentStrip) {
                flushPendingTiles();
                lastRenderedGroupTitle[containerId] = label;
                inlineRoot.insertAdjacentHTML(
                    'beforeend',
                    `<section class="gp-inline-group">
                        <div class="gp-inline-heading-row flex items-center gap-1.5 min-w-0">
                            <button type="button" onclick="toggleGroupSectionSelection(this)" title="Tout sélectionner / désélectionner pour cette date"
                                    class="gp-inline-select-btn group-select-btn shrink-0 flex items-center justify-center cursor-pointer">
                                ${getGroupSelectIconHTML('none')}
                            </button>
                            <span class="gp-inline-heading">${_escTileText(label)}</span>
                        </div>
                        <div class="gp-inline-strip"></div>
                    </section>`
                );
                const allStrips = inlineRoot.querySelectorAll('.gp-inline-strip');
                currentStrip = allStrips[allStrips.length - 1];
            }
            pendingTilesHtml += renderSingleMediaTile(it, globalIdx, 'INLINE');
        });
        flushPendingTiles();
        return;
    }

    if (galleryGroupBy === 'NONE') {
        let grid = container.querySelector('.group-grid');
        if (!grid) {
            container.innerHTML = `<div class="${gridClass}"></div>`;
            grid = container.querySelector('.group-grid');
        }
        if (isMasonry) {
            _appendMasonryTilesBatch(grid, newItems.map((it, i) => ({ item: it, idx: startIndex + i })));
        } else {
            const html = newItems.map((it, i) => renderSingleMediaTile(it, startIndex + i, galleryLayout)).join('');
            grid.insertAdjacentHTML('beforeend', html);
        }
        return;
    }

    newItems.forEach((it, i) => {
        const globalIdx = startIndex + i;
        const title = formatGroupHeading(it.timestamp, galleryGroupBy);

        if (title !== lastRenderedGroupTitle[containerId]) {
            lastRenderedGroupTitle[containerId] = title;
            const sectionHtml = `
                <div class="space-y-3 group-section">
                    <div class="group-section-heading-row flex items-center gap-2">
                        <button type="button" onclick="toggleGroupSectionSelection(this)" title="Tout sélectionner / désélectionner dans ce groupe"
                                class="group-section-select-btn group-select-btn shrink-0 flex items-center justify-center cursor-pointer">
                            ${getGroupSelectIconHTML('none')}
                        </button>
                        <h3 class="group-section-title text-sm font-extrabold opacity-80">${title}</h3>
                    </div>
                    <div class="${gridClass}"></div>
                </div>`;
            container.insertAdjacentHTML('beforeend', sectionHtml);
            const grids = container.querySelectorAll('.group-grid');
            const lastGrid = grids[grids.length - 1];
            if (lastGrid) {
                if (isMasonry) _appendMasonryTilesBatch(lastGrid, [{ item: it, idx: globalIdx }]);
                else lastGrid.insertAdjacentHTML('beforeend', renderSingleMediaTile(it, globalIdx, galleryLayout));
            }
        } else {
            const grids = container.querySelectorAll('.group-grid');
            const lastGrid = grids[grids.length - 1];
            if (lastGrid) {
                if (isMasonry) _appendMasonryTilesBatch(lastGrid, [{ item: it, idx: globalIdx }]);
                else lastGrid.insertAdjacentHTML('beforeend', renderSingleMediaTile(it, globalIdx, galleryLayout));
            }
        }
    });
}

async function loadGalleryFilters() {
    const res = await fetch('/api/gallery/filters');
    const d = await res.json();
    const ySel = document.getElementById('gal-year');
    const curY = ySel ? ySel.value : '';
    if (ySel) {
        ySel.innerHTML = `<option value="">Années</option>` + (d.years||[]).map(y => `<option value="${_escTileText(y.year)}">${_escTileText(y.year)} (${Number(y.count) || 0})</option>`).join('');
        ySel.value = curY;
    }
    const albSel = document.getElementById('gal-album');
    if (albSel) {
        albSel.innerHTML = `<option value="">Tous les albums</option>` + (d.albums||[]).map(a => `<option value="${_escTileText(a)}">${_escTileText(a)}</option>`).join('');
    }
    const albDl = document.getElementById('albums-datalist');
    if (albDl) {
        albDl.innerHTML = (d.albums||[]).map(a => `<option value="${_escTileText(a)}">`).join('');
    }
    const extSel = document.getElementById('gal-ext-select');
    if (extSel) {
        const curExt = extSel.value;
        extSel.innerHTML = `<option value="">Type</option>` + (d.extensions||[]).map(e => `<option value="${_escTileText(e)}">${_escTileText(e)}</option>`).join('');
        extSel.value = curExt;
    }
    if (typeof updateGalleryMonthDropdown === 'function') updateGalleryMonthDropdown();
}

let selectedFilterYears = [];
let selectedFilterMonths = [];
let selectedFilterTypes = [];
let selectedFilterExts = [];
let selectedFilterPeriods = [];

function _getActivePeriodsList() {
    const list = selectedFilterPeriods.slice();
    const df = document.getElementById('gal-date-from')?.value || '';
    const dt = document.getElementById('gal-date-to')?.value || '';
    if (df || dt) {
        const exists = list.some(p => p.from === df && p.to === dt);
        if (!exists) list.push({ from: df, to: dt });
    }
    return list;
}

function _getActivePeriodsParam() {
    return _getActivePeriodsList().map(p => `${p.from || ''}:${p.to || ''}`).join(',');
}

function toggleMultiFilterValue(kind, selectEl) {
    if (!selectEl || !selectEl.value) return;
    const val = selectEl.value;
    selectEl.value = '';
    const map = {
        year: selectedFilterYears,
        month: selectedFilterMonths,
        type: selectedFilterTypes,
        ext: selectedFilterExts
    };
    const arr = map[kind];
    if (!arr) return;
    const idx = arr.indexOf(val);
    if (idx >= 0) arr.splice(idx, 1);
    else arr.push(val);
    renderFilterChips();
    updateActiveFilterBadge();
    renderTimelineScrubberDOM();
    resetAndLoadGallery();
}

function addGalleryPeriodFromInputs() {
    const dfEl = document.getElementById('gal-date-from');
    const dtEl = document.getElementById('gal-date-to');
    const df = dfEl?.value || '';
    const dt = dtEl?.value || '';
    if (!df && !dt) return;
    const exists = selectedFilterPeriods.some(p => p.from === df && p.to === dt);
    if (!exists) selectedFilterPeriods.push({ from: df, to: dt });
    if (dfEl) dfEl.value = '';
    if (dtEl) dtEl.value = '';
    renderFilterChips();
    updateActiveFilterBadge();
    resetAndLoadGallery();
}

function removeMultiFilterChip(kind, idx) {
    if (kind === 'year') selectedFilterYears.splice(idx, 1);
    else if (kind === 'month') selectedFilterMonths.splice(idx, 1);
    else if (kind === 'type') selectedFilterTypes.splice(idx, 1);
    else if (kind === 'ext') selectedFilterExts.splice(idx, 1);
    else if (kind === 'period') selectedFilterPeriods.splice(idx, 1);
    renderFilterChips();
    updateActiveFilterBadge();
    renderTimelineScrubberDOM();
    resetAndLoadGallery();
}

function renderFilterChips() {
    const container = document.getElementById('gal-active-filter-chips');
    if (!container) return;
    const chips = [];
    selectedFilterYears.forEach((y, i) => chips.push({ kind: 'year', idx: i, label: y }));
    selectedFilterMonths.forEach((m, i) => chips.push({ kind: 'month', idx: i, label: SHORT_MONTHS_FR[parseInt(m, 10)] || m }));
    selectedFilterPeriods.forEach((p, i) => chips.push({ kind: 'period', idx: i, label: `${p.from || '…'} → ${p.to || '…'}` }));
    selectedFilterTypes.forEach((t, i) => chips.push({ kind: 'type', idx: i, label: t }));
    selectedFilterExts.forEach((e, i) => chips.push({ kind: 'ext', idx: i, label: e }));

    if (!chips.length) {
        container.innerHTML = '';
        container.classList.add('hidden');
        return;
    }
    container.classList.remove('hidden');
    container.innerHTML = chips.map(c =>
        `<span class="plum-btn px-2 py-0.5 rounded-full text-[10px] font-extrabold inline-flex items-center gap-1">
            <span>${_escTileText(c.label)}</span>
            <button type="button" onclick="event.stopPropagation(); removeMultiFilterChip('${c.kind}', ${c.idx})" class="hover:text-rose-200 font-bold">✕</button>
        </span>`
    ).join('');
}

function _getActiveGalleryViewIds() {
    if (typeof currentTab !== 'undefined' && currentTab === 'favorites') {
        return {
            tabId: 'tab-favorites',
            areaId: 'favorites-content-area',
            totalId: 'fav-total-label',
            prevBarId: 'favorites-prev-bar',
            spinnerId: 'favorites-loading-spinner',
            sentinelId: 'favorites-scroll-sentinel',
            badgeId: 'favorites-active-filter-badge',
            badgeTextId: 'favorites-active-filter-text',
            headerId: 'favorites-sticky-header',
        };
    }
    return {
        tabId: 'tab-gallery',
        areaId: 'gallery-content-area',
        totalId: 'gal-total-label',
        prevBarId: 'gallery-prev-bar',
        spinnerId: 'gallery-loading-spinner',
        sentinelId: 'gallery-scroll-sentinel',
        badgeId: 'gallery-active-filter-badge',
        badgeTextId: 'gallery-active-filter-text',
        headerId: 'gallery-sticky-header',
    };
}

function updateActiveFilterBadge() {
    const viewIds = _getActiveGalleryViewIds();
    const badge = document.getElementById(viewIds.badgeId);
    const txt = document.getElementById(viewIds.badgeTextId);
    if (!badge || !txt) return;

    const parts = [];
    selectedFilterMonths.forEach(m => parts.push(SHORT_MONTHS_FR[parseInt(m, 10)] || m));
    selectedFilterYears.forEach(y => parts.push(y));
    _getActivePeriodsList().forEach(p => parts.push(`${p.from || '…'} → ${p.to || '…'}`));
    selectedFilterTypes.forEach(t => parts.push(t));
    selectedFilterExts.forEach(e => parts.push(e));
    if (currentExtFilter && !selectedFilterExts.includes(currentExtFilter)) parts.push(currentExtFilter);

    document.querySelectorAll('#gal-filter-count, #topbar-filter-count, .gal-sf-count-badge').forEach(countBadge => {
        if (parts.length > 0) {
            countBadge.textContent = String(parts.length);
            countBadge.classList.remove('hidden');
        } else {
            countBadge.classList.add('hidden');
        }
    });

    const resetBtn = document.getElementById('gal-reset-filters-btn');
    if (resetBtn) {
        resetBtn.classList.toggle('hidden', parts.length === 0);
    }

    if (parts.length > 0) {
        txt.textContent = parts.join(' · ');
        badge.classList.remove('hidden');
        badge.classList.add('inline-flex');
    } else {
        badge.classList.add('hidden');
        badge.classList.remove('inline-flex');
    }
}

function toggleGalleryFilterMenu(forceState) {
    const pop = document.getElementById('gal-filter-popover');
    if (!pop) return;
    const willOpen = typeof forceState === 'boolean' ? forceState : pop.classList.contains('hidden');
    pop.classList.toggle('hidden', !willOpen);
}

document.addEventListener('click', (e) => {
    const wrapper = document.getElementById('gal-filter-wrapper');
    const pop = document.getElementById('gal-filter-popover');
    if (wrapper && pop && !pop.classList.contains('hidden') && !wrapper.contains(e.target)) {
        pop.classList.add('hidden');
    }
    const albWrapper = document.getElementById('alb-filter-wrapper');
    const albPop = document.getElementById('alb-filter-popover');
    if (albWrapper && albPop && !albPop.classList.contains('hidden') && !albWrapper.contains(e.target)) {
        albPop.classList.add('hidden');
    }
    const facesWrapper = document.getElementById('faces-filter-wrapper');
    const facesPop = document.getElementById('faces-filter-popover');
    if (facesWrapper && facesPop && !facesPop.classList.contains('hidden') && !facesWrapper.contains(e.target)) {
        facesPop.classList.add('hidden');
    }
    const placesWrapper = document.getElementById('places-filter-wrapper');
    const placesPop = document.getElementById('places-filter-popover');
    if (placesWrapper && placesPop && !placesPop.classList.contains('hidden') && !placesWrapper.contains(e.target)) {
        placesPop.classList.add('hidden');
    }
});

function onGalleryYearOrMonthSelectChange() {
    const y = document.getElementById('gal-year')?.value || '';
    const m = document.getElementById('gal-month')?.value || '';
    if (y || m) {
        const dfEl = document.getElementById('gal-date-from');
        const dtEl = document.getElementById('gal-date-to');
        if (dfEl) dfEl.value = '';
        if (dtEl) dtEl.value = '';
    }
    updateActiveFilterBadge();
    renderTimelineScrubberDOM();
    loadGalleryItems(false);
}

function onGalleryPeriodChange() {
    const sc = document.getElementById('main-scroll-container');
    if (sc) sc.scrollTop = 0;
    updateActiveFilterBadge();
    renderTimelineScrubberDOM();
    loadGalleryItems(false);
}

function resetAllGalleryFilters() {
    selectedFilterYears = [];
    selectedFilterMonths = [];
    selectedFilterTypes = [];
    selectedFilterExts = [];
    selectedFilterPeriods = [];
    const yEl = document.getElementById('gal-year');
    const mEl = document.getElementById('gal-month');
    const tEl = document.getElementById('gal-type-filter');
    const eEl = document.getElementById('gal-ext-select');
    const aEl = document.getElementById('gal-album');
    const dfEl = document.getElementById('gal-date-from');
    const dtEl = document.getElementById('gal-date-to');
    if (yEl) yEl.value = '';
    if (mEl) mEl.value = '';
    if (tEl) tEl.value = '';
    if (eEl) eEl.value = '';
    if (aEl) aEl.value = '';
    if (dfEl) dfEl.value = '';
    if (dtEl) dtEl.value = '';
    currentExtFilter = '';
    renderFilterChips();
    updateActiveFilterBadge();
    resetAndLoadGallery();
}

function resetAndLoadGallery() {
    galleryPage = 1;
    galleryTotalPages = 1;
    galleryTotalItems = 0;
    currentSkipOffset = 0;
    currentGalleryItems = [];
    const sc = document.getElementById('main-scroll-container');
    if (sc) sc.scrollTop = 0;
    updateActiveFilterBadge();
    loadGalleryItems(false);
    loadGalleryTimeline();
}

let _galleryFetchController = null;
let _galleryReqSeq = 0;
let galleryHasMore = false;

async function loadGalleryItems(append = false, customSkip = -1) {
    if (append && (galleryIsLoading || !galleryHasMore)) return;
    if (!append && _galleryFetchController) {
        try { _galleryFetchController.abort(); } catch (_) {}
    }
    if (append && galleryTotalItems > 0 && (currentSkipOffset + currentGalleryItems.length) >= galleryTotalItems) {
        galleryHasMore = false;
        return;
    }

    const reqSeq = ++_galleryReqSeq;
    const ctrl = (typeof AbortController === 'function') ? new AbortController() : null;
    _galleryFetchController = ctrl;
    galleryIsLoading = true;
    const viewIds = _getActiveGalleryViewIds();
    const sentinel = viewIds.sentinelId ? document.getElementById(viewIds.sentinelId) : null;
    if (!append) galleryHasMore = false;
    const spinner = document.getElementById(viewIds.spinnerId);
    if (spinner) spinner.classList.remove('hidden');

    const targetPage = append ? galleryPage + 1 : 1;
    if (!append) galleryPage = 1;
    const effectiveSkip = (!append && customSkip >= 0)
        ? customSkip
        : (append ? currentSkipOffset + currentGalleryItems.length : 0);
    if (!append) currentSkipOffset = effectiveSkip;

    try {
        const p = new URLSearchParams({
            year: selectedFilterYears.join(','),
            month: selectedFilterMonths.join(','),
            periods: _getActivePeriodsParam(),
            album: document.getElementById('gal-album')?.value || '',
            media_type: selectedFilterTypes.join(','),
            ext_filter: selectedFilterExts.length ? selectedFilterExts.join(',') : (currentExtFilter || ''),
            favorites_only: document.getElementById('gal-fav')?.checked || false,
            no_faces_only: document.getElementById('gal-nofaces')?.checked || false,
            sort_by: document.getElementById('gal-sort-by')?.value || 'date',
            sort_order: document.getElementById('gal-sort-order')?.value || 'desc',
            page: targetPage,
            limit: (currentTab === 'favorites' && galleryCustomOrder) ? 500 : 60,
            skip_to: effectiveSkip
        });
        if (currentTab === 'favorites' && typeof activeCustomGroupId !== 'undefined' && activeCustomGroupId.favorites !== null) {
            p.set('group_id', String(activeCustomGroupId.favorites));
        }
        const res = await fetch(`/api/gallery/items?${p.toString()}`, ctrl ? { signal: ctrl.signal } : undefined);
        if (!res.ok) {
            galleryHasMore = false;
            if (sentinel) sentinel.classList.add('hidden');
            if (typeof showAppToast === 'function') showAppToast("Erreur lors du chargement de la galerie.", 'error');
            return;
        }
        const d = await res.json();
        if (reqSeq !== _galleryReqSeq) return;
        if (currentTab !== 'gallery' && currentTab !== 'favorites' && currentTab !== 'recent') return;
        const newItems = d.items || [];
        galleryTotalPages = d.total_pages || 1;
        galleryTotalItems = d.total || 0;
        lightboxIsCustomItem = false;
        if (append) galleryPage = targetPage;
        const totalLbl = document.getElementById(viewIds.totalId);
        if (totalLbl) totalLbl.textContent = `${typeof formatCount === 'function' ? formatCount(galleryTotalItems) : galleryTotalItems} éléments`;

        if (!append) {
            const ordered = (currentTab === 'favorites') ? applyInteriorCustomOrder(newItems, 'favorites') : newItems;
            currentGalleryItems = ordered;
            appendMediaBatchToContainer(viewIds.areaId, ordered, 0, true);
            if (window._pendingTimelineJumpScrollTop !== undefined) {
                const targetTop = window._pendingTimelineJumpScrollTop;
                window._pendingTimelineJumpScrollTop = undefined;
                const sc = document.getElementById('main-scroll-container');
                if (sc) {
                    const maxTop = Math.max(0, sc.scrollHeight - sc.clientHeight);
                    const clamped = (targetTop > 64 && maxTop >= 180) ? Math.min(targetTop, maxTop) : 0;
                    sc.scrollTop = clamped;
                    _lastUpwardScrollTop = clamped;
                }
            }
        } else {
            const startIdx = currentGalleryItems.length;
            currentGalleryItems.push(...newItems);
            appendMediaBatchToContainer(viewIds.areaId, newItems, startIdx, false);
            if (!document.getElementById('lightbox-modal')?.classList.contains('hidden')) {
                renderLightboxFilmstrip(currentLightboxIndex);
                const nextBtn = document.getElementById('lb-next-btn');
                if (nextBtn) nextBtn.classList.toggle('opacity-30', currentLightboxIndex >= currentGalleryItems.length - 1);
            }
        }
        galleryHasMore = newItems.length > 0 && (currentSkipOffset + currentGalleryItems.length) < galleryTotalItems;
        if (sentinel) sentinel.classList.toggle('hidden', !galleryHasMore);
        updateGalleryBatchBar();
        if (!append && window._albumPickerSession && window._albumPickerSession.scrollTargetSourcePath && currentTab === 'gallery') {
            const targetEnc = encodeURIComponent(window._albumPickerSession.scrollTargetSourcePath);
            window._albumPickerSession.scrollTargetSourcePath = null;
            requestAnimationFrame(() => {
                const area = document.getElementById(viewIds.areaId);
                const matchTile = Array.from(area?.querySelectorAll('.media-tile[data-source]') || [])
                    .find(el => {
                        try { return el.getAttribute('data-source') === targetEnc || decodeURIComponent(el.getAttribute('data-source') || '') === decodeURIComponent(targetEnc); }
                        catch (_) { return false; }
                    });
                if (matchTile) {
                    matchTile.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    matchTile.classList.add('ring-4', 'ring-[var(--accent)]');
                    setTimeout(() => matchTile.classList.remove('ring-4', 'ring-[var(--accent)]'), 2500);
                }
            });
        }
        requestAnimationFrame(() => {
            updateActiveTimelineFromScroll();
            updateFloatingGroupPill();
        });
    } catch (e) {
        if (e && e.name === 'AbortError') return;
        throw e;
    } finally {
        if (reqSeq === _galleryReqSeq) {
            galleryIsLoading = false;
            if (spinner) spinner.classList.add('hidden');
            if (_pendingGalleryCustomSkip !== null) {
                const nextSkip = _pendingGalleryCustomSkip;
                _pendingGalleryCustomSkip = null;
                loadGalleryItems(false, nextSkip);
            }
        }
    }
}

let _lastUpwardScrollTop = 0;

function jumpToGalleryTop() {
    const sc = document.getElementById('main-scroll-container');
    if (sc) sc.scrollTop = 0;
    loadGalleryItems(false, 0);
}

async function loadPreviousGalleryItems() {
    if (galleryIsLoading || currentSkipOffset <= 0) return;
    if (currentTab !== 'gallery' && currentTab !== 'favorites' && currentTab !== 'recent') return;
    const reqSeq = ++_galleryReqSeq;
    galleryIsLoading = true;
    const viewIds = _getActiveGalleryViewIds();
    const spinner = document.getElementById(viewIds.spinnerId);
    if (spinner) spinner.classList.remove('hidden');

    const prevLimit = Math.min(60, currentSkipOffset);
    const newSkip = currentSkipOffset - prevLimit;
    const sc = document.getElementById('main-scroll-container');
    const prevH = sc ? sc.scrollHeight : 0;
    const prevTop = sc ? sc.scrollTop : 0;

    try {
        const p = new URLSearchParams({
            year: selectedFilterYears.join(','),
            month: selectedFilterMonths.join(','),
            periods: _getActivePeriodsParam(),
            album: document.getElementById('gal-album')?.value || '',
            media_type: selectedFilterTypes.join(','),
            ext_filter: selectedFilterExts.length ? selectedFilterExts.join(',') : (currentExtFilter || ''),
            favorites_only: document.getElementById('gal-fav')?.checked || false,
            no_faces_only: document.getElementById('gal-nofaces')?.checked || false,
            sort_by: document.getElementById('gal-sort-by')?.value || 'date',
            sort_order: document.getElementById('gal-sort-order')?.value || 'desc',
            page: 1,
            limit: prevLimit,
            skip_to: newSkip
        });
        if (currentTab === 'favorites' && typeof activeCustomGroupId !== 'undefined' && activeCustomGroupId.favorites !== null) {
            p.set('group_id', String(activeCustomGroupId.favorites));
        }
        const res = await fetch(`/api/gallery/items?${p.toString()}`);
        if (!res.ok) return;
        const d = await res.json();
        if (reqSeq !== _galleryReqSeq) return;
        const prevItems = d.items || [];
        if (prevItems.length > 0) {
            currentSkipOffset = newSkip;
            currentGalleryItems = [...prevItems, ...currentGalleryItems];
            appendMediaBatchToContainer(viewIds.areaId, currentGalleryItems, 0, true);
            if (sc) {
                const deltaH = sc.scrollHeight - prevH;
                const nextTop = prevTop + Math.max(0, deltaH);
                sc.scrollTop = nextTop;
                _lastUpwardScrollTop = nextTop;
            }
        }
        updateGalleryBatchBar();
        requestAnimationFrame(() => {
            updateActiveTimelineFromScroll();
            updateFloatingGroupPill();
        });
    } catch (e) {
        if (e && e.name === 'AbortError') return;
        throw e;
    } finally {
        if (reqSeq === _galleryReqSeq) {
            galleryIsLoading = false;
            if (spinner) spinner.classList.add('hidden');
            if (_pendingGalleryCustomSkip !== null) {
                const nextSkip = _pendingGalleryCustomSkip;
                _pendingGalleryCustomSkip = null;
                loadGalleryItems(false, nextSkip);
            }
        }
    }
}

document.addEventListener('DOMContentLoaded', () => {
    const sc = document.getElementById('main-scroll-container');
    if (!sc) return;
    const _maybeLoadPrevOnUp = () => {
        if (currentTab !== 'gallery' && currentTab !== 'favorites' && currentTab !== 'recent') return;
        if (currentSkipOffset > 0 && !galleryIsLoading && sc.scrollTop <= 220) {
            loadPreviousGalleryItems();
        }
    };
    sc.addEventListener('wheel', (e) => {
        if (e.deltaY < 0) _maybeLoadPrevOnUp();
    }, { passive: true });
    sc.addEventListener('scroll', () => {
        const curTop = sc.scrollTop;
        const goingUp = curTop < _lastUpwardScrollTop;
        _lastUpwardScrollTop = curTop;
        if (goingUp) _maybeLoadPrevOnUp();
    }, { passive: true });
});

function _getActiveMediaTileEl(idx) {
    let containerId = _getActiveGalleryViewIds().areaId;
    if (currentTab === 'albums' && openedAlbumName) containerId = 'album-single-content-area';
    else if (currentTab === 'faces' && typeof currentTimelinePersonId !== 'undefined' && currentTimelinePersonId !== null) containerId = 'tl-faces-grid';
    const container = document.getElementById(containerId);
    return (container && container.querySelector(`[data-tile-idx="${idx}"]`)) || document.getElementById(`media-tile-${idx}`);
}

function updateSingleTileSelectionDOM(idx, isSelected) {
    const tile = _getActiveMediaTileEl(idx);
    if (!tile) return;
    if (galleryLayout === 'LIST') {
        tile.classList.toggle('tile-selected-list', isSelected);
    } else {
        tile.classList.toggle('tile-selected', isSelected);
    }
    const btn = tile.querySelector('.tile-select-btn');
    if (btn) btn.innerHTML = getSelectIconHTML(isSelected, galleryLayout === 'LIST');
}

function updateSingleTileFavoriteDOM(idx, isFav) {
    const tile = _getActiveMediaTileEl(idx);
    if (!tile) return;
    const btn = tile.querySelector('.tile-fav-btn');
    if (!btn) return;
    btn.classList.toggle('opacity-100', !!isFav);
    btn.classList.toggle('opacity-0', !isFav);
    btn.innerHTML = getFavHeartHTML(!!isFav, galleryLayout === 'LIST');
}

function handleGalleryTileSelect(e, idx) {
    const item = currentGalleryItems[idx];
    if (!item || !item.source_path) return;
    const src = item.source_path;
    const willSelect = !selectedGalleryPaths.has(src);
    if (e && e.shiftKey && lastClickedGalleryIdx !== null) {
        const s = Math.min(lastClickedGalleryIdx, idx), end = Math.max(lastClickedGalleryIdx, idx);
        for (let i = s; i <= end; i++) {
            const it = currentGalleryItems[i];
            if (!it) continue;
            if (willSelect) selectedGalleryPaths.add(it.source_path);
            else selectedGalleryPaths.delete(it.source_path);
            updateSingleTileSelectionDOM(i, willSelect);
        }
    } else {
        if (willSelect) selectedGalleryPaths.add(src);
        else selectedGalleryPaths.delete(src);
        updateSingleTileSelectionDOM(idx, willSelect);
    }
    lastClickedGalleryIdx = idx;
    updateGalleryBatchBar();
}

async function toggleTileFavoriteDirect(idx) {
    const item = currentGalleryItems[idx];
    if (!item) return;
    const res = await fetch('/api/media/toggle_favorite', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({source_path: item.source_path})
    });
    if (res.ok) {
        const d = await res.json();
        item.is_favorite = d.is_favorite;
        updateSingleTileFavoriteDOM(idx, d.is_favorite);
        loadStats();
    }
}

function selectAllGalleryPage(chk) {
    if (!chk) {
        selectedGalleryPaths.clear();
        currentGalleryItems.forEach((_, idx) => updateSingleTileSelectionDOM(idx, false));
    } else {
        currentGalleryItems.forEach((it, idx) => {
            selectedGalleryPaths.add(it.source_path);
            updateSingleTileSelectionDOM(idx, true);
        });
    }
    updateGalleryBatchBar();
}

function getGroupSelectIconHTML(state) {
    if (state === 'all') {
        return `<div class="select-badge-checked w-5 h-5 rounded-full flex items-center justify-center transition-transform duration-150">
                    <svg class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>
                </div>`;
    }
    if (state === 'partial') {
        return `<div class="select-badge-checked w-5 h-5 rounded-full flex items-center justify-center opacity-85 transition-transform duration-150">
                    <svg class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" viewBox="0 0 24 24"><line x1="6" y1="12" x2="18" y2="12"/></svg>
                </div>`;
    }
    return `<div class="w-5 h-5 rounded-full border border-current/15 bg-transparent opacity-35 hover:opacity-90 hover:bg-[var(--bg-pill)] hover:border-current/35 flex items-center justify-center transition-all duration-150">
                <svg class="w-2.5 h-2.5 opacity-80" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>
            </div>`;
}

function _getGroupSectionSelectionState(sectionEl) {
    if (!sectionEl) return { state: 'none', indices: [] };
    const tiles = sectionEl.querySelectorAll('.media-tile[data-tile-idx]');
    const indices = [];
    let selected = 0;
    tiles.forEach(tile => {
        const idx = parseInt(tile.getAttribute('data-tile-idx'), 10);
        const it = currentGalleryItems[idx];
        if (!it || !it.source_path) return;
        indices.push(idx);
        if (selectedGalleryPaths.has(it.source_path)) selected++;
    });
    const state = (indices.length > 0 && selected === indices.length) ? 'all' : (selected > 0 ? 'partial' : 'none');
    return { state, indices };
}

function syncGroupSectionSelectionButtons() {
    document.querySelectorAll('.group-section .group-select-btn, .gp-inline-group .group-select-btn').forEach(btn => {
        const sec = btn.closest('.group-section') || btn.closest('.gp-inline-group');
        const { state } = _getGroupSectionSelectionState(sec);
        btn.innerHTML = getGroupSelectIconHTML(state);
        btn.classList.toggle('is-selected', state !== 'none');
    });
    const floatBtn = document.getElementById('floating-group-select-btn');
    if (floatBtn) {
        if (_activeFloatingGroupSection && !_activeFloatingGroupSection.closest('#albums-grid')) {
            const { state } = _getGroupSectionSelectionState(_activeFloatingGroupSection);
            floatBtn.innerHTML = getGroupSelectIconHTML(state);
            floatBtn.classList.toggle('is-selected', state !== 'none');
            floatBtn.classList.remove('hidden');
        } else {
            floatBtn.classList.remove('is-selected');
            floatBtn.classList.add('hidden');
        }
    }
}

function toggleGroupSectionElement(sectionEl) {
    if (!sectionEl) return;
    const { state, indices } = _getGroupSectionSelectionState(sectionEl);
    if (!indices.length) return;
    const willSelect = state !== 'all';
    indices.forEach(idx => {
        const it = currentGalleryItems[idx];
        if (!it || !it.source_path) return;
        if (willSelect) selectedGalleryPaths.add(it.source_path);
        else selectedGalleryPaths.delete(it.source_path);
        updateSingleTileSelectionDOM(idx, willSelect);
    });
    lastClickedGalleryIdx = null;
    updateGalleryBatchBar();
}

function toggleGroupSectionSelection(btn) {
    toggleGroupSectionElement(btn ? (btn.closest('.group-section') || btn.closest('.gp-inline-group')) : null);
}

function toggleActiveFloatingGroupSelection() {
    toggleGroupSectionElement(_activeFloatingGroupSection);
}

function syncBatchBarBounds() {
    const ctx = typeof _getActiveOptionsContext === 'function' ? _getActiveOptionsContext() : null;
    const header = ctx && ctx.headerId ? document.getElementById(ctx.headerId) : null;
    const drawer = ctx && ctx.drawerId ? document.getElementById(ctx.drawerId) : null;
    const stuckOptionsOpen = Boolean(
        header && header.classList.contains('is-stuck') &&
        drawer && !drawer.classList.contains('hidden')
    );
    let anyVisible = false;
    [
        document.getElementById('gal-batch-bar'),
        document.getElementById('album-gallery-picker-banner'),
        document.getElementById('trash-batch-bar'),
        document.getElementById('sug-batch-bar'),
    ].forEach(bar => {
        if (!bar) return;
        bar.style.top = '';
        bar.style.bottom = '';
        if (!bar.classList.contains('hidden')) {
            anyVisible = true;
            if (stuckOptionsOpen) {
                const drawerRect = drawer.getBoundingClientRect();
                const drawerHeight = Math.ceil(drawerRect.height || 44);
                bar.style.bottom = `${20 + drawerHeight + 10}px`;
            }
        }
    });
    document.body.classList.toggle('has-stuck-options-open', anyVisible && stuckOptionsOpen);
}

function updateGalleryBatchBar() {
    if (typeof syncAlbumGalleryPickerBanner === 'function') syncAlbumGalleryPickerBanner();
    const pickerActive = Boolean(window._albumPickerSession && window._albumPickerSession.albumName && currentTab === 'gallery');
    const mediaVisible = currentTab === 'gallery' || currentTab === 'favorites' || currentTab === 'recent'
        || (currentTab === 'albums' && !!openedAlbumName)
        || (currentTab === 'faces' && typeof currentTimelinePersonId !== 'undefined' && currentTimelinePersonId !== null)
        || (currentTab === 'map' && typeof _openedPlaceBucketIdx !== 'undefined' && _openedPlaceBucketIdx >= 0);
    const hasSelection = !pickerActive && mediaVisible && selectedGalleryPaths.size > 0;
    const trashSelActive = currentTab === 'trash' && typeof selectedTrashPaths !== 'undefined' && selectedTrashPaths.size > 0;
    const sugSelActive = String(currentTab || '').startsWith('sug-') && typeof _sugPageState !== 'undefined' && _sugPageState.selected && _sugPageState.selected.size > 0;
    document.body.classList.toggle('has-batch-bar', hasSelection || pickerActive || trashSelActive || sugSelActive);
    document.getElementById('gal-batch-bar').classList.toggle('hidden', !hasSelection);
    document.getElementById('gal-batch-count').textContent = `${selectedGalleryPaths.size} sélectionné(s)`;
    const remBtn = document.getElementById('btn-batch-album-remove');
    if (remBtn) remBtn.classList.toggle('hidden', !openedAlbumName);
    const grpBtn = document.getElementById('gal-batch-group-btn');
    if (grpBtn) grpBtn.classList.toggle('hidden', currentTab !== 'favorites');
    ['gallery-content-area', 'favorites-content-area', 'album-single-content-area', 'tl-faces-grid', 'place-single-grid'].forEach(id => {
        const area = document.getElementById(id);
        if (area) area.classList.toggle('selection-active', hasSelection || (pickerActive && id === 'gallery-content-area'));
    });
    if (typeof updateTrashBatchBar === 'function') updateTrashBatchBar();
    syncGroupSectionSelectionButtons();
    syncBatchBarBounds();
    updateFloatingGroupPill();
}

async function runGalleryBatch(action, skipConfirm = false) {
    if (action === 'TRASH' && !skipConfirm) {
        openBatchTrashConfirm();
        return;
    }
    if (selectedGalleryPaths.size === 0) return;
    if (action === 'ALBUM_ADD' && selectedGalleryPaths.size > 0 && typeof openAlbumPickerModal === 'function') {
        const defaultAlb = (window._pendingTargetAlbum || openedAlbumName || '').trim();
        openAlbumPickerModal(Array.from(selectedGalleryPaths), defaultAlb, () => {
            window._pendingTargetAlbum = '';
            selectedGalleryPaths.clear();
            updateGalleryBatchBar();
            loadGalleryFilters();
            refreshActiveMediaView();
            loadStats();
        });
        return;
    }
    let alb = (window._pendingTargetAlbum || '').trim();
    if (action === 'ALBUM_REMOVE' && !alb && openedAlbumName) {
        alb = openedAlbumName;
    }
    const res = await fetch('/api/gallery/batch_action', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({source_paths: Array.from(selectedGalleryPaths), action, album_name: alb})
    });
    if (!res.ok) {
        if (typeof showAppToast === 'function') showAppToast("Échec de l'action par lot.", 'error');
        return;
    }
    selectedGalleryPaths.clear();
    updateGalleryBatchBar();
    await loadGalleryFilters();
    refreshActiveMediaView();
    loadStats();
}

function getSelectedGalleryItems() {
    const bySrc = new Map();
    (currentGalleryItems || []).forEach(it => {
        if (it && it.source_path && selectedGalleryPaths.has(it.source_path)) {
            bySrc.set(it.source_path, it);
        }
    });
    return Array.from(selectedGalleryPaths).map(src => bySrc.get(src) || { source_path: src, dest_path: src });
}

async function downloadGalleryBatch() {
    const items = getSelectedGalleryItems();
    if (!items.length) return;
    if (items.length === 1 && items[0].dest_path) {
        const destPath = items[0].dest_path;
        const fName = destPath.split(/[\\/]/).pop() || 'media';
        _triggerDownloadHref(`/media?path=${encodeURIComponent(destPath)}`, fName);
        _recordClientMediaActivity('MEDIA_DOWNLOAD', 'Fichier téléchargé', `${fName} téléchargé`, [destPath]);
        return;
    }
    const res = await fetch('/api/gallery/batch_download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source_paths: items.map(it => it.source_path) })
    });
    if (!res.ok) {
        showAppToast('Impossible de télécharger la sélection.', 'error');
        return;
    }
    const blob = await res.blob();
    const disp = res.headers.get('Content-Disposition') || '';
    const match = disp.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i);
    const fileName = match ? decodeURIComponent(match[1]) : 'phototo_selection.zip';
    const url = URL.createObjectURL(blob);
    _triggerDownloadHref(url, fileName);
    setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function shareGalleryBatch() {
    const items = getSelectedGalleryItems();
    if (!items.length) return;
    await _shareMediaItems(items);
}

// ==================== CASE TIMELINE DROITE (FILTRE AU CLIC ANNÉE / MOIS) ====================

async function loadGalleryTimeline() {
    if (typeof currentTab !== 'undefined' && currentTab === 'favorites') return;
    const scrubber = document.getElementById('gallery-timeline-box');
    const container = document.getElementById('timeline-items-container');
    if (!scrubber || !container) return;

    // Masquer aussi l'ancien timeline-scrubber flottant s'il existe encore dans index.html
    const oldFloating = document.getElementById('timeline-scrubber');
    if (oldFloating) oldFloating.classList.add('hidden');

    const p = new URLSearchParams({
        album: document.getElementById('gal-album')?.value || '',
        media_type: selectedFilterTypes.join(','),
        ext_filter: selectedFilterExts.length ? selectedFilterExts.join(',') : (currentExtFilter || ''),
        favorites_only: document.getElementById('gal-fav')?.checked || false,
        no_faces_only: document.getElementById('gal-nofaces')?.checked || false,
        sort_order: document.getElementById('gal-sort-order')?.value || 'desc'
    });

    const res = await fetch(`/api/gallery/timeline?${p.toString()}`);
    if (!res.ok) return;
    const d = await res.json();
    cachedTimelineData = d.timeline || [];
    cachedTimelineTotalDated = Number(d.total_dated || 0);
    if (typeof syncTimelineWrapperBounds === 'function') syncTimelineWrapperBounds();
    renderTimelineScrubberDOM();
}

let activeScrollTimelineYear = '';
let activeScrollTimelineMonth = '';
let activeScrollTileIdx = 0;
let _timelineScrollRaf = null;
let _isTimelineScrubbing = false;
let _timelineScrubTimer = null;
let _pendingScrubTarget = null;
let _lastScrubJumpOffset = -1;
let _timelineEventsBound = false;

function updateActiveTimelineFromScroll() {
    if (typeof currentTab !== 'undefined' && currentTab === 'favorites') return;
    const viewIds = _getActiveGalleryViewIds();
    const tabEl = document.getElementById(viewIds.tabId);
    const scroller = document.getElementById('main-scroll-container');
    const area = document.getElementById(viewIds.areaId);
    if (!tabEl || tabEl.classList.contains('hidden') || !scroller || !area) return;

    const scrollerRect = scroller.getBoundingClientRect();
    const probeTop = scrollerRect.top + 110;
    const tiles = area.querySelectorAll('.media-tile[data-ts]');
    let foundTs = 0;
    let foundTileIdx = activeScrollTileIdx;

    if (tiles.length > 0 && !area.querySelector('.masonry-col')) {
        // Binary search on grid-ordered tiles: O(log N) bounding-rect reads
        let lo = 0, hi = tiles.length - 1, firstVis = -1;
        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            const r = tiles[mid].getBoundingClientRect();
            if (r.bottom >= probeTop) {
                firstVis = mid;
                hi = mid - 1;
            } else {
                lo = mid + 1;
            }
        }
        if (firstVis >= 0) {
            for (let i = firstVis; i < Math.min(tiles.length, firstVis + 12); i++) {
                const ts = parseInt(tiles[i].getAttribute('data-ts') || '0', 10);
                if (!ts) continue;
                const rect = tiles[i].getBoundingClientRect();
                if (rect.bottom >= probeTop && rect.top <= scrollerRect.bottom) {
                    foundTs = ts;
                    foundTileIdx = parseInt(tiles[i].getAttribute('data-tile-idx') || String(i), 10) || 0;
                    break;
                }
            }
        }
    } else {
        for (let i = 0; i < tiles.length; i++) {
            const ts = parseInt(tiles[i].getAttribute('data-ts') || '0', 10);
            if (!ts) continue;
            const rect = tiles[i].getBoundingClientRect();
            if (rect.bottom >= probeTop && rect.top <= scrollerRect.bottom) {
                foundTs = ts;
                foundTileIdx = parseInt(tiles[i].getAttribute('data-tile-idx') || String(i), 10) || 0;
                break;
            }
        }
    }

    if (!foundTs) return;
    const dt = new Date(foundTs * 1000);
    const yr = String(dt.getFullYear());
    const mo = String(dt.getMonth() + 1).padStart(2, '0');

    if (yr !== activeScrollTimelineYear || mo !== activeScrollTimelineMonth || foundTileIdx !== activeScrollTileIdx) {
        activeScrollTimelineYear = yr;
        activeScrollTimelineMonth = mo;
        activeScrollTileIdx = foundTileIdx;
        _updateTimelineScrollPositionUI();
    }
}

document.addEventListener('DOMContentLoaded', () => {
    const scroller = document.getElementById('main-scroll-container');
    if (!scroller) return;
    scroller.addEventListener('scroll', () => {
        if (_timelineScrollRaf) return;
        _timelineScrollRaf = requestAnimationFrame(() => {
            _timelineScrollRaf = null;
            updateActiveTimelineFromScroll();
            updateFloatingGroupPill();
        });
    }, { passive: true });
});

let _activeFloatingGroupSection = null;

function _getActiveGroupedContainerAndMode() {
    if (currentTab === 'albums') {
        if (openedAlbumName) {
            return { container: document.getElementById('album-single-content-area'), mode: galleryGroupBy, headerId: 'album-single-sticky-header', drawerId: 'filter-drawer' };
        }
        const albMode = document.getElementById('alb-group-by')?.value || 'NONE';
        return { container: document.getElementById('albums-grid'), mode: albMode, headerId: 'albums-sticky-header', drawerId: 'albums-options-drawer' };
    }
    if (currentTab === 'faces') {
        if (typeof currentTimelinePersonId !== 'undefined' && currentTimelinePersonId !== null) {
            return { container: document.getElementById('tl-faces-grid'), mode: galleryGroupBy, headerId: 'person-single-sticky-header', drawerId: 'filter-drawer' };
        }
        const facesMode = document.getElementById('faces-group-by')?.value || 'NONE';
        return { container: document.getElementById('persons-identified-grid'), mode: facesMode, headerId: 'faces-sticky-header', drawerId: 'faces-options-drawer' };
    }
    if (currentTab === 'map') {
        if (typeof _openedPlaceBucketIdx !== 'undefined' && _openedPlaceBucketIdx >= 0) {
            return { container: document.getElementById('place-single-grid'), mode: galleryGroupBy, headerId: 'place-single-sticky-header', drawerId: 'filter-drawer' };
        }
        const placesMode = document.getElementById('places-group-by')?.value || 'NONE';
        return { container: document.getElementById('places-cards-grid'), mode: placesMode, headerId: 'places-sticky-header', drawerId: 'places-options-drawer' };
    }
    if (currentTab === 'dups') {
        const dupsMode = document.getElementById('dups-group-by')?.value || 'NONE';
        return { container: document.getElementById('dups-container'), mode: dupsMode, headerId: 'dups-sticky-header', drawerId: 'dups-options-drawer' };
    }
    if (currentTab === 'similar') {
        const simMode = document.getElementById('similar-group-by')?.value || 'NONE';
        return { container: document.getElementById('similar-container'), mode: simMode, headerId: 'similar-sticky-header', drawerId: 'similar-options-drawer' };
    }
    if (currentTab === 'gallery' || currentTab === 'favorites' || currentTab === 'recent') {
        const viewIds = _getActiveGalleryViewIds();
        return { container: document.getElementById(viewIds.areaId), mode: galleryGroupBy, headerId: viewIds.headerId, drawerId: 'filter-drawer' };
    }
    return { container: null, mode: 'NONE', headerId: '', drawerId: '' };
}

function updateFloatingGroupPill() {
    const pill = document.getElementById('floating-group-pill');
    const scroller = document.getElementById('main-scroll-container');
    if (!pill || !scroller) return;

    const { container, mode, headerId, drawerId } = _getActiveGroupedContainerAndMode();
    if (!container || mode === 'NONE' || (scroller.scrollTop || 0) <= 64) {
        _activeFloatingGroupSection = null;
        pill.classList.add('hidden');
        pill.classList.remove('flex');
        return;
    }

    const topbarEl = document.getElementById('floating-topbar');
    let topAnchor = topbarEl ? Math.ceil(topbarEl.getBoundingClientRect().bottom + 10) : 90;
    const batchBar = document.getElementById('gal-batch-bar');
    if (batchBar && !batchBar.classList.contains('hidden')) {
        const bRect = batchBar.getBoundingClientRect();
        if (bRect.top < 220) topAnchor = Math.max(topAnchor, Math.ceil(bRect.bottom + 8));
    }
    const header = headerId ? document.getElementById(headerId) : null;
    const drawer = drawerId ? document.getElementById(drawerId) : null;
    if (header && header.classList.contains('is-stuck') && drawer && !drawer.classList.contains('hidden')) {
        const dRect = drawer.getBoundingClientRect();
        if (dRect.top < 220 && dRect.right > window.innerWidth * 0.48) {
            topAnchor = Math.max(topAnchor, Math.ceil(dRect.bottom + 8));
        }
    }

    const sections = container.querySelectorAll('.group-section, .gp-inline-group');
    let matchedSection = null;
    let matchedLabel = '';
    const minInlineHeight = Math.max(260, Math.round(window.innerHeight * 0.65));
    for (let i = 0; i < sections.length; i++) {
        const sec = sections[i];
        const isInlineGrp = sec.classList.contains('gp-inline-group');
        const titleEl = sec.querySelector('.group-section-title, .gp-inline-heading');
        if (!titleEl || sec.offsetHeight < (isInlineGrp ? minInlineHeight : 260)) continue;
        const tRect = titleEl.getBoundingClientRect();
        const sRect = sec.getBoundingClientRect();
        if (tRect.top < topAnchor - 4 && sRect.bottom > topAnchor + 56) {
            matchedSection = sec;
            matchedLabel = titleEl.textContent.trim();
        }
    }

    if (!matchedSection || !matchedLabel) {
        _activeFloatingGroupSection = null;
        pill.classList.add('hidden');
        pill.classList.remove('flex');
        return;
    }

    const cRect = container.getBoundingClientRect();
    const topRect = topbarEl ? topbarEl.getBoundingClientRect() : null;
    const centerX = topRect ? (topRect.left + topRect.width / 2) : (cRect.left + cRect.width / 2);
    const changedSection = (_activeFloatingGroupSection !== matchedSection);
    _activeFloatingGroupSection = matchedSection;
    const lblBtn = document.getElementById('floating-group-label-btn');
    if (lblBtn && lblBtn.textContent !== matchedLabel) lblBtn.textContent = matchedLabel;
    pill.style.top = `${topAnchor}px`;
    pill.style.left = `${Math.round(centerX)}px`;
    pill.style.transform = 'translateX(-50%)';
    pill.classList.remove('hidden');
    pill.classList.add('flex');
    if (changedSection) syncGroupSectionSelectionButtons();
}

function scrollToActiveGroupTop() {
    const scroller = document.getElementById('main-scroll-container');
    if (!scroller || !_activeFloatingGroupSection) return;
    const titleEl = _activeFloatingGroupSection.querySelector('.group-section-title, .gp-inline-heading');
    if (!titleEl) return;
    const topbarEl = document.getElementById('floating-topbar');
    const offset = topbarEl ? Math.ceil(topbarEl.getBoundingClientRect().height + 16) : 96;
    const target = Math.max(0, scroller.scrollTop + titleEl.getBoundingClientRect().top - offset);
    scroller.scrollTo({ top: target, behavior: 'smooth' });
}

function _getTimelineMetrics(scrubber) {
    const h = (scrubber ? scrubber.clientHeight : 0) || window.innerHeight - 150;
    const padTop = 12;
    const padBottom = 12;
    const usableH = Math.max(56, h - padTop - padBottom);
    return { h, padTop, padBottom, usableH };
}

function _buildTimelineSegments() {
    const total = cachedTimelineTotalDated || cachedTimelineData.reduce((s, y) => s + Number(y.count || 0), 0);
    const segs = [];
    if (!total || !cachedTimelineData.length) return { total: 0, segs };
    cachedTimelineData.forEach(yObj => {
        const months = Array.isArray(yObj.months) && yObj.months.length
            ? yObj.months
            : [{ month: '01', count: yObj.count || 1, offset: yObj.offset || 0 }];
        months.forEach(mObj => {
            const cnt = Number(mObj.count || 0);
            const off = Number(mObj.offset || 0);
            const mPad = String(mObj.month).padStart(2, '0');
            const mNum = parseInt(mObj.month, 10);
            const mName = (typeof SHORT_MONTHS_FR !== 'undefined' && SHORT_MONTHS_FR[mNum]) ? SHORT_MONTHS_FR[mNum] : mPad;
            segs.push({
                year: String(yObj.year),
                month: mPad,
                label: `${mName} ${yObj.year}`,
                offset: off,
                count: cnt,
                startRatio: off / total,
                endRatio: (off + cnt) / total,
            });
        });
    });
    return { total, segs };
}

function _findTimelineSegmentAtClientY(clientY) {
    const scrubber = document.getElementById('gallery-timeline-box');
    const wrapper = document.getElementById('gallery-timeline-wrapper');
    if (!scrubber || !wrapper || !_timelineMonthSegments.length) return null;
    const rect = scrubber.getBoundingClientRect();
    const wrapRect = wrapper.getBoundingClientRect();
    const { padTop, usableH } = _getTimelineMetrics(scrubber);
    const relY = Math.max(padTop, Math.min(rect.height - padTop, clientY - rect.top));
    const ratio = Math.max(0, Math.min(1, (relY - padTop) / usableH));
    let matched = _timelineMonthSegments[_timelineMonthSegments.length - 1];
    for (let i = 0; i < _timelineMonthSegments.length; i++) {
        if (ratio <= _timelineMonthSegments[i].endRatio + 1e-6) {
            matched = _timelineMonthSegments[i];
            break;
        }
    }
    const indicatorY = Math.max(14, Math.min(wrapRect.height - 14, clientY - wrapRect.top));
    return { seg: matched, indicatorY, ratio };
}

function _updateTimelineHoverIndicator(info) {
    const indicator = document.getElementById('timeline-hover-indicator');
    const pill = document.getElementById('timeline-hover-pill');
    if (!indicator || !pill || !info || !info.seg) return;
    pill.textContent = info.seg.label;
    indicator.style.top = `${Math.round(info.indicatorY)}px`;
    indicator.classList.remove('hidden');
}

function _hideTimelineHoverIndicator() {
    const indicator = document.getElementById('timeline-hover-indicator');
    if (indicator) indicator.classList.add('hidden');
}

function _updateTimelineScrollPositionUI() {
    const scrubber = document.getElementById('gallery-timeline-box');
    const container = document.getElementById('timeline-items-container');
    const marker = document.getElementById('timeline-scroll-marker');
    if (!scrubber || !container) return;

    const selectedYear = document.getElementById('gal-year')?.value || '';
    const activeYear = selectedYear || activeScrollTimelineYear || (cachedTimelineData[0] ? String(cachedTimelineData[0].year) : '');

    container.querySelectorAll('.tl-gp-year').forEach(el => {
        const yVal = el.getAttribute('data-year') || '';
        const isFiltered = Boolean(selectedYear && yVal === String(selectedYear));
        const isActive = Boolean(!selectedYear && yVal === String(activeYear));
        el.classList.toggle('tl-gp-year-filtered', isFiltered);
        el.classList.toggle('tl-gp-year-active', isActive);
    });

    if (marker && _timelineMonthSegments.length) {
        const total = cachedTimelineTotalDated || cachedTimelineData.reduce((s, y) => s + Number(y.count || 0), 0);
        const matchSeg = _timelineMonthSegments.find(s => s.year === String(activeYear) && (!activeScrollTimelineMonth || s.month === String(activeScrollTimelineMonth)))
            || _timelineMonthSegments.find(s => s.year === String(activeYear));
        if (matchSeg || total > 0) {
            const { padTop, usableH } = _getTimelineMetrics(scrubber);
            let posRatio = matchSeg ? (matchSeg.startRatio + matchSeg.endRatio) * 0.5 : 0;
            if (total > 1 && !selectedYear && (document.getElementById('gal-sort-by')?.value || 'date') === 'date') {
                const liveRatio = Math.max(0, Math.min(1, (currentSkipOffset + activeScrollTileIdx) / (total - 1)));
                posRatio = liveRatio;
            }
            marker.style.top = `${Math.round(padTop + posRatio * usableH)}px`;
            marker.classList.remove('hidden');
        } else {
            marker.classList.add('hidden');
        }
    } else if (marker) {
        marker.classList.add('hidden');
    }
}

function _scheduleScrubJump(info, immediate = false) {
    if (!info || !info.seg) return;
    const total = cachedTimelineTotalDated || cachedTimelineData.reduce((s, y) => s + Number(y.count || 0), 0);
    const exactOffset = total > 1 ? Math.max(0, Math.min(total - 1, Math.round(info.ratio * (total - 1)))) : 0;
    if (exactOffset === _lastScrubJumpOffset && !immediate) return;
    _pendingScrubTarget = { year: info.seg.year, month: info.seg.month, offset: exactOffset };
    const run = () => {
        if (!_pendingScrubTarget) return;
        const tgt = _pendingScrubTarget;
        _pendingScrubTarget = null;
        _lastScrubJumpOffset = tgt.offset;
        _jumpToTimelineOffset(tgt.year, tgt.month, tgt.offset);
    };
    if (immediate) {
        clearTimeout(_timelineScrubTimer);
        _timelineScrubTimer = null;
        run();
        return;
    }
    if (!_timelineScrubTimer) {
        _timelineScrubTimer = setTimeout(() => {
            _timelineScrubTimer = null;
            run();
        }, 90);
    }
}

function _initGooglePhotosTimelineScrubber() {
    if (_timelineEventsBound) return;
    const scrubber = document.getElementById('gallery-timeline-box');
    const wrapper = document.getElementById('gallery-timeline-wrapper');
    if (!scrubber || !wrapper) return;
    _timelineEventsBound = true;

    scrubber.addEventListener('pointerdown', (e) => {
        if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
        const info = _findTimelineSegmentAtClientY(e.clientY);
        if (!info) return;
        e.preventDefault();
        if (scrubber.setPointerCapture) {
            try { scrubber.setPointerCapture(e.pointerId); } catch (err) {}
        }
        _isTimelineScrubbing = true;
        wrapper.classList.add('is-scrubbing');
        _updateTimelineHoverIndicator(info);
        _scheduleScrubJump(info, true);
    });

    scrubber.addEventListener('pointermove', (e) => {
        const info = _findTimelineSegmentAtClientY(e.clientY);
        if (!info) return;
        _updateTimelineHoverIndicator(info);
        if (_isTimelineScrubbing) {
            _scheduleScrubJump(info, false);
        }
    });

    const endScrub = (e) => {
        if (!_isTimelineScrubbing) return;
        _isTimelineScrubbing = false;
        wrapper.classList.remove('is-scrubbing');
        if (scrubber.releasePointerCapture && e && e.pointerId !== undefined) {
            try { scrubber.releasePointerCapture(e.pointerId); } catch (err) {}
        }
        if (_pendingScrubTarget) {
            const tgt = _pendingScrubTarget;
            _pendingScrubTarget = null;
            clearTimeout(_timelineScrubTimer);
            _timelineScrubTimer = null;
            _lastScrubJumpOffset = tgt.offset;
            _jumpToTimelineOffset(tgt.year, tgt.month, tgt.offset);
        }
    };
    scrubber.addEventListener('pointerup', endScrub);
    scrubber.addEventListener('pointercancel', endScrub);
    scrubber.addEventListener('pointerleave', () => {
        if (!_isTimelineScrubbing) _hideTimelineHoverIndicator();
    });

    wrapper.addEventListener('wheel', (e) => {
        const scroller = document.getElementById('main-scroll-container');
        if (!scroller || !e.deltaY) return;
        e.preventDefault();
        let dy = e.deltaY;
        if (e.deltaMode === 1) dy *= 40;
        else if (e.deltaMode === 2) dy *= scroller.clientHeight;
        scroller.scrollTop += dy;
    }, { passive: false });

    if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(() => {
            if (cachedTimelineData.length) renderTimelineScrubberDOM();
        });
        ro.observe(scrubber);
    }
}

function renderTimelineScrubberDOM() {
    _initGooglePhotosTimelineScrubber();
    const scrubber = document.getElementById('gallery-timeline-box');
    const container = document.getElementById('timeline-items-container');
    if (!scrubber || !container) return;

    const { total, segs } = _buildTimelineSegments();
    _timelineMonthSegments = segs;

    if (!cachedTimelineData.length || !total) {
        container.innerHTML = `<div class="w-full h-full flex items-center justify-center"><span class="text-[9px] opacity-40">—</span></div>`;
        _updateTimelineScrollPositionUI();
        return;
    }

    const { padTop, usableH } = _getTimelineMetrics(scrubber);
    const minGapPx = 20;
    const rawItems = cachedTimelineData.map(yObj => {
        const ratio = Math.max(0, Math.min(1, Number(yObj.offset || 0) / total));
        return { year: String(yObj.year), count: Number(yObj.count || 0), yPx: padTop + ratio * usableH };
    });

    // Répartition anti-chevauchement façon Google Photos : garde la première et la dernière année
    const placed = [];
    const totalYears = rawItems.length;
    const maxY = padTop + usableH;
    rawItems.forEach((item, i) => {
        const clampedY = Math.min(maxY, Math.max(padTop, item.yPx));
        if (i === 0) {
            placed.push({ ...item, yPx: padTop });
            return;
        }
        const isLast = i === totalYears - 1;
        if (isLast) {
            while (placed.length > 1 && (maxY - placed[placed.length - 1].yPx) < minGapPx) {
                placed.pop();
            }
            const safeLastY = Math.max(placed[placed.length - 1].yPx + 18, maxY);
            placed.push({ ...item, yPx: Math.min(maxY + 2, safeLastY) });
            return;
        }
        const prevY = placed[placed.length - 1].yPx;
        if (clampedY - prevY >= minGapPx && (maxY - clampedY) >= minGapPx) {
            placed.push({ ...item, yPx: clampedY });
        }
    });

    let html = '';
    for (let i = 0; i < placed.length; i++) {
        const cur = placed[i];
        html += `<span class="tl-gp-year" data-year="${cur.year}" style="top:${Math.round(cur.yPx)}px;" title="${cur.year} (${cur.count} médias)">${cur.year}</span>`;
        if (i < placed.length - 1) {
            const next = placed[i + 1];
            const gap = next.yPx - cur.yPx;
            if (gap >= 30) {
                const dots = Math.min(4, Math.floor((gap - 18) / 11));
                for (let d = 1; d <= dots; d++) {
                    const dy = cur.yPx + (gap * d) / (dots + 1);
                    html += `<span class="tl-gp-dot" style="top:${Math.round(dy)}px;"></span>`;
                }
            }
        }
    }

    container.innerHTML = html;
    _updateTimelineScrollPositionUI();
}

function _jumpToTimelineOffset(yearStr, monthCode = '', overrideOffset = null) {
    const yObj = cachedTimelineData.find(y => String(y.year) === String(yearStr));
    if (!yObj) return;
    let targetOffset = Number(yObj.offset || 0);
    let targetMonth = '';
    if (monthCode && Array.isArray(yObj.months)) {
        const mPad = String(monthCode).padStart(2, '0');
        const mObj = yObj.months.find(m => String(m.month).padStart(2, '0') === mPad);
        if (mObj) {
            targetOffset = Number(mObj.offset || 0);
            targetMonth = mPad;
        }
    }
    if (overrideOffset !== null && overrideOffset >= 0) {
        targetOffset = overrideOffset;
    }

    // La timeline navigue dans la galerie sans appliquer de filtre année/mois
    const ySel = document.getElementById('gal-year');
    const mSel = document.getElementById('gal-month');
    if (ySel && ySel.value) ySel.value = '';
    if (mSel && mSel.value) mSel.value = '';
    updateActiveFilterBadge();

    activeScrollTimelineYear = String(yearStr);
    activeScrollTimelineMonth = targetMonth || (yObj.months && yObj.months[0] ? String(yObj.months[0].month).padStart(2, '0') : '');
    currentSkipOffset = targetOffset;
    _updateTimelineScrollPositionUI();

    const sc = document.getElementById('main-scroll-container');
    const keepSticky = Boolean(sc && sc.scrollTop > 64);
    window._pendingTimelineJumpScrollTop = keepSticky ? 80 : 0;
    if (!keepSticky && sc) sc.scrollTop = 0;
    if (typeof syncTimelineWrapperBounds === 'function') syncTimelineWrapperBounds();
    loadGalleryItems(false, targetOffset);
}

function selectTimelineYear(yearStr) {
    _jumpToTimelineOffset(yearStr, '');
}

function selectTimelineMonth(yearStr, monthCode) {
    _jumpToTimelineOffset(yearStr, monthCode);
}

// ==================== OBSERVATEUR DE DÉFILEMENT INFINI ====================

function initInfiniteScrollObserver() {
    const scrollRoot = document.getElementById('main-scroll-container');
    if (!scrollRoot || infiniteScrollObserver) return;

    infiniteScrollObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
            if (!entry.isIntersecting) return;
            if (entry.target.id === 'gallery-scroll-sentinel' && (currentTab === 'gallery' || currentTab === 'recent')) {
                if (!galleryIsLoading && galleryHasMore) loadGalleryItems(true);
            } else if (entry.target.id === 'favorites-scroll-sentinel' && currentTab === 'favorites') {
                if (!galleryIsLoading && galleryHasMore) loadGalleryItems(true);
            } else if (entry.target.id === 'album-scroll-sentinel' && currentTab === 'albums' && openedAlbumName) {
                if (!singleAlbumIsLoading && singleAlbumPage < singleAlbumTotalPages) loadSingleAlbumItems(true);
            }
        });
    }, {
        root: scrollRoot,
        rootMargin: '0px 0px 700px 0px'
    });

    const galSentinel = document.getElementById('gallery-scroll-sentinel');
    const favSentinel = document.getElementById('favorites-scroll-sentinel');
    const albSentinel = document.getElementById('album-scroll-sentinel');
    if (galSentinel) infiniteScrollObserver.observe(galSentinel);
    if (favSentinel) infiniteScrollObserver.observe(favSentinel);
    if (albSentinel) infiniteScrollObserver.observe(albSentinel);
}

window.addEventListener('DOMContentLoaded', initInfiniteScrollObserver);

