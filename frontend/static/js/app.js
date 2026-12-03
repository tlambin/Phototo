let currentTab = 'gallery';
let currentExtFilter = '';
let galleryViewMode = 'GRID';
let cachedLibrariesData = {active_library: null, libraries: {}};
let librariesConfig = cachedLibrariesData;
let libraryModalMode = 'CREATE';
let currentLightboxIndex = -1;
let clientPausedTask = '';
let lastSeenActiveTask = '';
let latestPipelineState = {};
let currentGpuMode = 'auto';
let currentPerfProfile = 'balanced';
let currentOcrEngine = 'paddleocr';
let currentFacesModel = 'buffalo_l';
let currentClipModel = 'vit-b-32';
let checkedDuplicatePaths = new Set();

let openedAlbumName = null;
let singleAlbumPage = 1;
let singleAlbumTotalPages = 1;

let pendingCreateLibFolders = [];
let pendingEditLibFolders = [];
let autoDupMode = 'KEEP_ONE';
let autoDupPriority = 'BEST_QUALITY';
let autoDupExtraPriorities = [];

const AUTO_PRIORITY_CHOICES = [
    { value: 'BEST_QUALITY', label: 'La meilleure qualité' },
    { value: 'OLDEST', label: 'Le plus ancien' },
    { value: 'NEWEST', label: 'Le plus récent' },
    { value: 'LARGEST', label: 'Le plus gros' },
];

function pickNextUnusedPriority(usedPriorities) {
    const used = new Set(usedPriorities || []);
    const next = AUTO_PRIORITY_CHOICES.find(c => !used.has(c.value));
    return next ? next.value : null;
}

function renderExtraPriorityRows(containerId, addBtnId, priorities, onChangeCallbackName, onRemoveCallbackName, argLiteral) {
    const box = document.getElementById(containerId);
    const btn = document.getElementById(addBtnId);
    if (!box) return;
    box.innerHTML = (priorities || []).map((val, idx) => `
        <div class="flex items-center gap-1.5">
            <span class="text-[10px] font-bold opacity-60 shrink-0 w-11">Puis #${idx + 2}</span>
            <select data-extra-priority-idx="${idx}" onchange="${onChangeCallbackName}(${argLiteral}${argLiteral ? ', ' : ''}this)"
                    class="ui-card flex-1 min-w-0 rounded-full px-3 py-1 text-xs font-bold outline-none cursor-pointer">
                ${AUTO_PRIORITY_CHOICES.map(c => `<option value="${c.value}"${c.value === val ? ' selected' : ''}>${c.label}</option>`).join('')}
            </select>
            <button type="button" onclick="${onRemoveCallbackName}(${argLiteral}${argLiteral ? ', ' : ''}${idx})" title="Retirer cette priorité"
                    class="w-6 h-6 rounded-full ui-card hover:bg-rose-500/20 hover:text-rose-400 flex items-center justify-center text-[10px] font-extrabold shrink-0 cursor-pointer">✕</button>
        </div>
    `).join('');
    if (btn) btn.classList.toggle('hidden', (priorities || []).length >= (AUTO_PRIORITY_CHOICES.length - 1));
}

// ==================== THÈME (CLAIR / SOMBRE / SYSTÈME) & BARRE MINIMISÉE ====================

let currentUiBlur = true;
let currentUiStyle = 'cristal';
let currentLightboxStyle = 'studio';
let currentUiThemeMode = 'light';
let currentUiOled = false;
let currentUiNoShadows = false;
let currentUiAccent = 'default';
let currentUiAccentCustom = '#6366f1';
let currentFavMatchAccent = false;
let currentTileRadius = 'rounded';
let currentGridGap = 'normal';
let currentReduceMotion = false;
let currentVideoDurationAlways = false;
const _UI_ACCENT_KEYS = ['default', 'slate', 'midnight', 'blue', 'custom'];

function _applyCustomAccentCssVars(hex) {
    const clean = /^#[0-9a-fA-F]{6}$/.test(String(hex || '').trim()) ? String(hex).trim() : '#6366f1';
    const r = parseInt(clean.slice(1, 3), 16);
    const g = parseInt(clean.slice(3, 5), 16);
    const b = parseInt(clean.slice(5, 7), 16);
    const lum = (0.299 * r) + (0.587 * g) + (0.114 * b);
    const root = document.documentElement.style;
    root.setProperty('--custom-accent', clean);
    root.setProperty('--custom-accent-rgb', `${r}, ${g}, ${b}`);
    root.setProperty('--custom-accent-text', lum > 165 ? '#18181B' : '#FFFFFF');
    const picker = document.getElementById('accent-custom-picker');
    if (picker && picker.value.toLowerCase() !== clean.toLowerCase()) picker.value = clean;
}

function setAppCustomAccentColor(hex, persist = true) {
    const clean = /^#[0-9a-fA-F]{6}$/.test(String(hex || '').trim()) ? String(hex).trim() : '#6366f1';
    currentUiAccentCustom = clean;
    localStorage.setItem('phototo_accent_custom', clean);
    _applyCustomAccentCssVars(clean);
    setAppAccent('custom', persist);
}

function setAppAccent(accent, persist = true) {
    const key = _UI_ACCENT_KEYS.includes(String(accent || '').toLowerCase()) ? String(accent).toLowerCase() : 'default';
    currentUiAccent = key;
    localStorage.setItem('phototo_accent', key);
    if (key === 'custom') _applyCustomAccentCssVars(currentUiAccentCustom);
    document.documentElement.setAttribute('data-accent', key);
    _UI_ACCENT_KEYS.forEach(k => {
        const b = document.getElementById(`accent-btn-${k}`);
        if (b) b.classList.toggle('nav-item-active', k === key);
    });
    if (persist && typeof saveAppSettingsQuiet === 'function') {
        saveAppSettingsQuiet();
    }
}

function setAppStyle(style, persist = true) {
    const raw = String(style || '').toLowerCase();
    if (raw === 'flat') {
        setAppNoShadows(true, false);
    }
    const s = (raw === 'solid') ? 'solid' : ((raw === 'glass' || raw === 'blur') ? 'glass' : 'cristal');
    currentUiStyle = s;
    currentUiBlur = (s !== 'solid');
    localStorage.setItem('phototo_ui_style', s);
    localStorage.setItem('phototo_ui_blur', currentUiBlur ? 'on' : 'off');
    document.documentElement.setAttribute('data-style', s);
    document.documentElement.setAttribute('data-blur', currentUiBlur ? 'on' : 'off');
    const bCristal = document.getElementById('style-btn-cristal');
    const bGlass = document.getElementById('style-btn-glass');
    const bSolid = document.getElementById('style-btn-solid');
    if (bCristal) bCristal.classList.toggle('nav-item-active', s === 'cristal');
    if (bGlass) bGlass.classList.toggle('nav-item-active', s === 'glass');
    if (bSolid) bSolid.classList.toggle('nav-item-active', s === 'solid');
    if (typeof _syncSettingsHubSummaries === 'function') _syncSettingsHubSummaries();
    if (persist && typeof saveAppSettingsQuiet === 'function') {
        saveAppSettingsQuiet();
    }
}

function setAppBlur(enabled, persist = true) {
    setAppStyle(enabled ? (currentUiStyle === 'glass' ? 'glass' : 'cristal') : 'solid', persist);
}

function setAppLightboxStyle(mode, persist = true) {
    const s = (String(mode || '').toLowerCase() === 'classic') ? 'classic' : 'studio';
    currentLightboxStyle = s;
    localStorage.setItem('phototo_lightbox_style', s);
    document.documentElement.setAttribute('data-lightbox-style', s);
    ['studio', 'classic'].forEach(k => {
        const b = document.getElementById(`lbstyle-btn-${k}`);
        if (b) b.classList.toggle('nav-item-active', k === s);
    });
    if (typeof syncLightboxInfoButtonState === 'function') {
        syncLightboxInfoButtonState();
    }
    if (persist && typeof saveAppSettingsQuiet === 'function') {
        saveAppSettingsQuiet();
    }
}

function setAppNoShadows(disabled, persist = true) {
    currentUiNoShadows = Boolean(disabled);
    localStorage.setItem('phototo_no_shadows', currentUiNoShadows ? 'off' : 'on');
    document.documentElement.setAttribute('data-shadows', currentUiNoShadows ? 'off' : 'on');
    const cb = document.getElementById('shadows-off-toggle');
    if (cb) cb.checked = currentUiNoShadows;
    if (persist && typeof saveAppSettingsQuiet === 'function') {
        saveAppSettingsQuiet();
    }
}

function setAppFavMatchAccent(enabled, persist = true) {
    currentFavMatchAccent = Boolean(enabled);
    localStorage.setItem('phototo_fav_match_accent', currentFavMatchAccent ? 'on' : 'off');
    document.documentElement.setAttribute('data-fav-accent', currentFavMatchAccent ? 'on' : 'off');
    const onBtn = document.getElementById('fav-accent-btn-on');
    const offBtn = document.getElementById('fav-accent-btn-off');
    if (onBtn) onBtn.classList.toggle('nav-item-active', currentFavMatchAccent);
    if (offBtn) offBtn.classList.toggle('nav-item-active', !currentFavMatchAccent);
    if (persist && typeof saveAppSettingsQuiet === 'function') {
        saveAppSettingsQuiet();
    }
}

function setAppTileRadius(mode, persist = true) {
    const r = ['rounded', 'soft', 'square'].includes(mode) ? mode : 'rounded';
    currentTileRadius = r;
    localStorage.setItem('phototo_tile_radius', r);
    document.documentElement.setAttribute('data-radius', r);
    ['rounded', 'soft', 'square'].forEach(k => {
        const b = document.getElementById(`radius-btn-${k}`);
        if (b) b.classList.toggle('nav-item-active', k === r);
        document.querySelectorAll(`.radius-sync-${k}`).forEach(el => {
            el.classList.toggle('nav-item-active', k === r);
        });
    });
    if (persist && typeof saveAppSettingsQuiet === 'function') {
        saveAppSettingsQuiet();
    }
}

const PAGE_DENSITY_META = {
    gallery: { containers: ['tab-gallery'], slider: 'gal-density-slider' },
    recent: { containers: ['tab-gallery'], slider: 'gal-density-slider' },
    favorites: { containers: ['tab-favorites'], slider: 'gal-density-slider' },
    album_single: { containers: ['album-single-panel'], slider: 'gal-density-slider' },
    person_single: { containers: ['person-single-panel'], slider: 'gal-density-slider' },
    place_single: { containers: ['place-single-panel'], slider: 'gal-density-slider' },
    category_single: { containers: ['category-single-panel'], slider: 'gal-density-slider' },
    albums: { containers: ['albums-overview-panel'], slider: 'alb-density-slider' },
    faces: { containers: ['persons-overview-panel'], slider: 'faces-density-slider' },
    places: { containers: ['places-overview-panel'], slider: 'places-density-slider' },
    types: { containers: ['types-overview-panel'], slider: 'types-density-slider' },
    sug: { containers: ['tab-suggestion-page'], slider: 'sug-density-slider' },
    dups: { containers: ['tab-dups'], slider: 'dups-density-slider' },
    similar: { containers: ['tab-similar'], slider: 'similar-density-slider' },
    trash: { containers: ['tab-trash'], slider: 'trash-density-slider' },
};

function _normalizeDensityMode(val) {
    const s = String(val ?? '').trim().toLowerCase();
    if (s === '1' || s === 'tight' || s === 'compact') return 'tight';
    if (s === '3' || s === 'airy' || s === 'spacious') return 'airy';
    return 'normal';
}

function setPageDensity(scope, val, persist = true) {
    const key = PAGE_DENSITY_META[scope] ? scope : 'gallery';
    const meta = PAGE_DENSITY_META[key];
    const g = _normalizeDensityMode(val);
    if (persist && typeof localStorage !== 'undefined') {
        localStorage.setItem(`phototo_density_${key}`, g);
    }
    meta.containers.forEach(cid => {
        const el = document.getElementById(cid);
        if (el) el.setAttribute('data-gap', g);
    });
    const densityMap = { tight: 1, normal: 2, airy: 3 };
    const sl = document.getElementById(meta.slider);
    if (sl) {
        sl.value = String(densityMap[g] || 2);
        if (typeof syncSizeSliderTrack === 'function') syncSizeSliderTrack(sl);
    }
}

function initAllPageDensities() {
    Object.keys(PAGE_DENSITY_META).forEach(scope => {
        const saved = (typeof localStorage !== 'undefined' && localStorage.getItem(`phototo_density_${scope}`)) || 'normal';
        setPageDensity(scope, saved, false);
    });
}

function setAppGridGap(mode, persist = true) {
    setPageDensity(typeof _getActiveMediaScope === 'function' ? _getActiveMediaScope() : 'gallery', mode, persist);
}

function setAppReduceMotion(enabled, persist = true) {
    currentReduceMotion = Boolean(enabled);
    localStorage.setItem('phototo_reduce_motion', currentReduceMotion ? 'off' : 'on');
    document.documentElement.setAttribute('data-motion', currentReduceMotion ? 'off' : 'on');
    const onBtn = document.getElementById('motion-btn-on');
    const offBtn = document.getElementById('motion-btn-off');
    if (onBtn) onBtn.classList.toggle('nav-item-active', !currentReduceMotion);
    if (offBtn) offBtn.classList.toggle('nav-item-active', currentReduceMotion);
    if (persist && typeof saveAppSettingsQuiet === 'function') {
        saveAppSettingsQuiet();
    }
}

function setAppVideoDurationAlways(enabled, persist = true) {
    currentVideoDurationAlways = Boolean(enabled);
    localStorage.setItem('phototo_video_duration_always', currentVideoDurationAlways ? 'always' : 'hover');
    document.documentElement.setAttribute('data-video-duration', currentVideoDurationAlways ? 'always' : 'hover');
    const hoverBtn = document.getElementById('video-dur-btn-hover');
    const alwaysBtn = document.getElementById('video-dur-btn-always');
    if (hoverBtn) hoverBtn.classList.toggle('nav-item-active', !currentVideoDurationAlways);
    if (alwaysBtn) alwaysBtn.classList.toggle('nav-item-active', currentVideoDurationAlways);
    if (persist && typeof saveAppSettingsQuiet === 'function') {
        saveAppSettingsQuiet();
    }
}

function setAppTheme(mode) {
    let normalized = String(mode || 'light').toLowerCase();
    if (normalized === 'oled') {
        normalized = 'dark';
        currentUiOled = true;
        localStorage.setItem('phototo_oled', 'on');
    }
    if (!['light', 'dark', 'system'].includes(normalized)) {
        normalized = 'light';
    }
    currentUiThemeMode = normalized;
    localStorage.setItem('phototo_theme', normalized);
    let effective = normalized;
    if (normalized === 'system') {
        effective = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    if (effective === 'dark' && currentUiOled) {
        effective = 'oled';
    }
    document.documentElement.setAttribute('data-theme', effective);
    ['light', 'dark', 'system'].forEach(m => {
        const b = document.getElementById(`theme-btn-${m}`);
        if (b) b.classList.toggle('nav-item-active', m === normalized);
    });
    const oledCb = document.getElementById('theme-oled-toggle');
    if (oledCb) oledCb.checked = currentUiOled;
    if (typeof _syncSettingsHubSummaries === 'function') _syncSettingsHubSummaries();
    if (typeof refreshLeafletOfflineLayers === 'function') refreshLeafletOfflineLayers();
}

function setAppOled(enabled, persist = true) {
    currentUiOled = Boolean(enabled);
    localStorage.setItem('phototo_oled', currentUiOled ? 'on' : 'off');
    setAppTheme(currentUiThemeMode);
    if (persist && typeof saveAppSettingsQuiet === 'function') {
        saveAppSettingsQuiet();
    }
}

function toggleSidebarMini() {
    const sb = document.getElementById('main-sidebar');
    if (!sb) return;
    sb.classList.toggle('sidebar-mini');
    const isMini = sb.classList.contains('sidebar-mini');
    document.body.classList.toggle('sidebar-mini', isMini);

    const lbl = document.getElementById('import-btn-label');
    const btn = document.getElementById('btn-top-import');
    if (lbl) lbl.classList.toggle('hidden', isMini);
    if (btn) btn.classList.replace(isMini ? 'px-5' : 'px-3', isMini ? 'px-3' : 'px-5');
}

function selectGpuPill(mode) {
    currentGpuMode = mode;
    ['auto', 'cuda', 'directml', 'cpu'].forEach(g => {
        const b = document.getElementById(`gpu-btn-${g}`);
        if (b) b.classList.toggle('nav-item-active', g === mode);
    });
    if (typeof _syncSettingsHubSummaries === 'function') _syncSettingsHubSummaries();
    saveAppSettingsQuiet().then(() => loadHardwareInfo(false));
}

function selectPerfProfilePill(profile) {
    currentPerfProfile = ['eco', 'balanced', 'max'].includes(profile) ? profile : 'balanced';
    ['eco', 'balanced', 'max'].forEach(p => {
        const b = document.getElementById(`perf-btn-${p}`);
        if (b) b.classList.toggle('nav-item-active', p === currentPerfProfile);
    });
    if (typeof _syncSettingsHubSummaries === 'function') _syncSettingsHubSummaries();
    saveAppSettingsQuiet().then(() => loadHardwareInfo(false));
}

// ==================== FORMATAGE DATES & DURÉES VIDÉO ====================

function formatDate(ts) {
    if (!ts || ts === 0) return 'Date inconnue';
    return new Date(ts * 1000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
}

function formatTime(ts) {
    if (!ts || ts === 0) return '';
    return new Date(ts * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatDateTime(ts) {
    if (!ts || ts === 0) return 'Date inconnue';
    return `${formatDate(ts)} · ${formatTime(ts)}`;
}

function formatDuration(sec) {
    if (!sec || sec <= 0) return 'Vidéo';
    const s = Math.max(1, Math.round(sec));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${String(rem).padStart(2, '0')}`;
}

function formatMonthGroupTitle(ts) {
    if (!ts || ts === 0) return 'Date inconnue';
    const s = new Date(ts * 1000).toLocaleString('fr-FR', { month: 'long', year: 'numeric' });
    return s.charAt(0).toUpperCase() + s.slice(1);
}

function formatDayGroupTitle(ts) {
    if (!ts || ts === 0) return 'Date inconnue';
    const s = new Date(ts * 1000).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    return s.charAt(0).toUpperCase() + s.slice(1);
}

function isVideoFile(path) {
    return /\.(mp4|mov|avi|mkv|3gp|m4v|webm)$/i.test(path || '');
}

function renderMediaPreview(destPath, css = "w-full h-40 object-cover rounded-2xl", verSource = null) {
    const url = thumbUrlWithVer(destPath, verSource);
    if (isVideoFile(destPath)) {
        return `
        <div class="relative w-full h-full">
            <img src="${url}" loading="lazy" decoding="async" class="${css}"/>
            <span class="absolute bottom-1.5 left-1.5 bg-black/30 backdrop-blur-sm text-white/95 px-1.5 py-1 rounded-full flex items-center pointer-events-none">
                <svg class="w-2.5 h-2.5" fill="currentColor" viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg>
            </span>
        </div>`;
    }
    return `<img src="${url}" loading="lazy" decoding="async" class="${css}"/>`;
}

function updateGalleryMonthDropdown() {
    const sel = document.getElementById('gal-month');
    if (!sel) return;
    const cur = sel.value;
    const mNames = ["Janvier","Février","Mars","Avril","Mai","Juin","Juillet","Août","Septembre","Octobre","Novembre","Décembre"];
    sel.innerHTML = `<option value="">Mois</option>` + mNames.map((n, i) => `<option value="${String(i+1).padStart(2,'0')}">${n}</option>`).join('');
    sel.value = cur;
}

let _galOptionsManuallyClosed = false;
let _albOptionsManuallyClosed = false;
let _facesOptionsManuallyClosed = false;
let _placesOptionsManuallyClosed = false;
let _ignoreScrollUntil = 0;
let _stickyScrollLastTop = 0;
let _stickyScrollDownDist = 0;

function isGalleryTimelineHiddenPref() {
    const isInline = (typeof galleryInlineDate !== 'undefined') ? Boolean(galleryInlineDate) : true;
    const key = isInline ? 'phototo_inline_hide_timeline' : 'phototo_dynamic_hide_timeline';
    const raw = localStorage.getItem(key);
    if (raw === null) return !isInline;
    return raw === '1';
}

function syncGalleryTimelineVisibility(tab = currentTab) {
    const tlWrap = document.getElementById('gallery-timeline-wrapper');
    const tlBox = document.getElementById('gallery-timeline-box') || document.getElementById('timeline-scrubber');
    const userHidden = isGalleryTimelineHiddenPref();
    const hideTl = userHidden || (tab !== 'gallery' && tab !== 'recent');
    document.body.classList.toggle('has-gallery-timeline', !hideTl);
    if (tlWrap) tlWrap.classList.toggle('!hidden', hideTl);
    if (tlBox) tlBox.classList.toggle('hidden', hideTl);

    const btn = document.getElementById('gal-timeline-toggle-btn');
    const iconBox = document.getElementById('gal-timeline-toggle-icon');
    if (btn) {
        btn.setAttribute('aria-pressed', userHidden ? 'false' : 'true');
        btn.title = userHidden ? 'Afficher la timeline' : 'Masquer la timeline';
    }
    if (iconBox) {
        iconBox.classList.toggle('nav-item-active', !userHidden);
        iconBox.classList.toggle('ui-pill', userHidden);
        iconBox.classList.toggle('opacity-60', userHidden);
    }
    syncTimelineWrapperBounds();
}

function toggleGalleryTimeline() {
    const nextHidden = !isGalleryTimelineHiddenPref();
    const isInline = (typeof galleryInlineDate !== 'undefined') ? Boolean(galleryInlineDate) : true;
    const key = isInline ? 'phototo_inline_hide_timeline' : 'phototo_dynamic_hide_timeline';
    localStorage.setItem(key, nextHidden ? '1' : '0');
    syncGalleryTimelineVisibility();
    if (!nextHidden && typeof loadGalleryTimeline === 'function') {
        if (typeof cachedTimelineData !== 'undefined' && cachedTimelineData.length && typeof renderTimelineScrubberDOM === 'function') {
            renderTimelineScrubberDOM();
        } else {
            loadGalleryTimeline();
        }
    }
}

function syncTimelineWrapperBounds() {
    const wrapper = document.getElementById('gallery-timeline-wrapper');
    const topbarEl = document.getElementById('floating-topbar');
    const mediaCol = document.getElementById('gallery-media-col');
    const scroller = document.getElementById('main-scroll-container');
    if (!wrapper) return;

    const hasTimeline = document.body.classList.contains('has-gallery-timeline');
    const skipOffset = (typeof currentSkipOffset !== 'undefined' ? Number(currentSkipOffset) || 0 : 0);
    const isScrolledDown = !!(hasTimeline && ((scroller && (scroller.scrollTop || 0) > 12) || skipOffset > 0));
    document.body.classList.toggle('timeline-expanded', isScrolledDown);

    const minTop = topbarEl ? Math.ceil(topbarEl.getBoundingClientRect().height + 8) : 88;
    const mediaTop = mediaCol ? Math.ceil(mediaCol.getBoundingClientRect().top) : minTop;
    const topPx = isScrolledDown
        ? 12
        : Math.max(minTop, Math.min(mediaTop, Math.max(minTop, window.innerHeight - 160)));
    wrapper.style.top = `${topPx}px`;
    wrapper.style.bottom = '12px';
    wrapper.style.height = 'auto';
    if (typeof syncBatchBarBounds === 'function') syncBatchBarBounds();
}

function _syncScrollAfterLayoutToggle() {
    _ignoreScrollUntil = Date.now() + 350;
    _stickyScrollDownDist = 0;
    const scroller = document.getElementById('main-scroll-container');
    if (scroller) _stickyScrollLastTop = scroller.scrollTop || 0;
    syncTimelineWrapperBounds();
    requestAnimationFrame(() => {
        if (scroller) _stickyScrollLastTop = scroller.scrollTop || 0;
        _stickyScrollDownDist = 0;
        syncTimelineWrapperBounds();
    });
}

function _getActiveOptionsContext() {
    const albumsOverview = document.getElementById('albums-overview-panel');
    if (currentTab === 'albums' && albumsOverview && !albumsOverview.classList.contains('hidden')) {
        return { headerId: 'albums-sticky-header', drawerId: 'albums-options-drawer', btnId: 'alb-options-btn' };
    }
    if (currentTab === 'albums' && typeof openedAlbumName !== 'undefined' && openedAlbumName) {
        return { headerId: 'album-single-sticky-header', drawerId: 'filter-drawer', btnId: 'album-single-options-btn' };
    }
    if (currentTab === 'faces' && typeof currentTimelinePersonId !== 'undefined' && currentTimelinePersonId !== null) {
        return { headerId: 'person-single-sticky-header', drawerId: 'filter-drawer', btnId: 'person-single-options-btn' };
    }
    const personsOverview = document.getElementById('persons-overview-panel');
    if (currentTab === 'faces' && personsOverview && !personsOverview.classList.contains('hidden')) {
        return { headerId: 'faces-sticky-header', drawerId: 'faces-options-drawer', btnId: 'faces-options-btn' };
    }
    if (currentTab === 'map' && typeof _openedPlaceBucketIdx !== 'undefined' && _openedPlaceBucketIdx >= 0) {
        return { headerId: 'place-single-sticky-header', drawerId: 'filter-drawer', btnId: 'place-single-options-btn' };
    }
    const mapOverview = document.getElementById('map-overview-panel');
    if (currentTab === 'map' && mapOverview && !mapOverview.classList.contains('hidden')) {
        return { headerId: 'places-sticky-header', drawerId: 'places-options-drawer', btnId: 'places-options-btn' };
    }
    if (currentTab === 'types' && typeof _openedCategoryId !== 'undefined' && _openedCategoryId !== null) {
        return { headerId: 'category-single-sticky-header', drawerId: 'filter-drawer', btnId: 'category-single-options-btn' };
    }
    const typesOverview = document.getElementById('types-overview-panel');
    if (currentTab === 'types' && typesOverview && !typesOverview.classList.contains('hidden')) {
        return { headerId: 'types-sticky-header', drawerId: 'types-options-drawer', btnId: 'types-options-btn' };
    }
    if (currentTab === 'dups') {
        return { headerId: 'dups-sticky-header', drawerId: 'dups-options-drawer', btnId: 'dups-options-btn' };
    }
    if (currentTab === 'similar') {
        return { headerId: 'similar-sticky-header', drawerId: 'similar-options-drawer', btnId: 'similar-options-btn' };
    }
    if (currentTab === 'trash') {
        return { headerId: 'trash-sticky-header', drawerId: 'trash-options-drawer', btnId: 'trash-options-btn' };
    }
    if (String(currentTab || '').startsWith('sug-')) {
        return { headerId: 'sug-sticky-header', drawerId: 'sug-options-drawer', btnId: 'sug-options-btn' };
    }
    if (currentTab === 'favorites') {
        return { headerId: 'favorites-sticky-header', drawerId: 'filter-drawer', btnId: 'fav-options-btn' };
    }
    if (currentTab === 'gallery' || currentTab === 'recent') {
        return { headerId: 'gallery-sticky-header', drawerId: 'filter-drawer', btnId: 'gal-options-btn' };
    }
    return null;
}

function _getActiveTopbarTitleContext() {
    if (currentTab === 'albums') {
        const single = document.getElementById('album-single-panel');
        if (single && !single.classList.contains('hidden')) {
            const parentAlb = typeof getParentAlbumForOpened === 'function' ? getParentAlbumForOpened() : null;
            return {
                headerId: 'album-single-sticky-header',
                titleId: 'single-album-title',
                countId: 'single-album-count',
                backTitle: parentAlb ? `Retour à ${parentAlb.name}` : 'Retour aux albums',
                onBack: () => {
                    if (typeof navigateBackFromSingleAlbum === 'function') navigateBackFromSingleAlbum();
                    else if (typeof closeSingleAlbumView === 'function') closeSingleAlbumView();
                },
            };
        }
        return {
            headerId: 'albums-sticky-header',
            scopeId: 'albums-overview-panel',
            countId: 'alb-total-label',
            fallbackTitle: 'Albums',
        };
    }
    if (currentTab === 'faces') {
        const single = document.getElementById('person-timeline-modal');
        if (single && !single.classList.contains('hidden')) {
            return {
                headerId: 'person-single-sticky-header',
                titleId: 'tl-person-name',
                countId: 'tl-person-count',
                backTitle: 'Retour aux personnes',
                onBack: () => { if (typeof closeTimeline === 'function') closeTimeline(); },
            };
        }
        return {
            headerId: 'faces-sticky-header',
            scopeId: 'persons-overview-panel',
            countId: 'faces-total-label',
            fallbackTitle: 'Personnes',
        };
    }
    if (currentTab === 'map') {
        const single = document.getElementById('place-single-panel');
        if (single && !single.classList.contains('hidden')) {
            return {
                headerId: 'place-single-sticky-header',
                titleId: 'single-place-title',
                countId: 'single-place-count',
                backTitle: 'Retour aux lieux',
                onBack: () => { if (typeof closeSinglePlaceView === 'function') closeSinglePlaceView(); },
            };
        }
        return {
            headerId: 'places-sticky-header',
            scopeId: 'map-overview-panel',
            countId: 'map-stats-label',
            fallbackTitle: 'Lieux',
        };
    }
    if (currentTab === 'types') {
        const single = document.getElementById('category-single-panel');
        if (single && !single.classList.contains('hidden')) {
            return {
                headerId: 'category-single-sticky-header',
                titleId: 'single-category-title',
                countId: 'single-category-count',
                backTitle: 'Retour aux catégories',
                onBack: () => { if (typeof closeSingleCategoryView === 'function') closeSingleCategoryView(); },
            };
        }
        return {
            headerId: 'types-sticky-header',
            scopeId: 'types-overview-panel',
            countId: 'types-total-label',
            fallbackTitle: 'Catégories',
        };
    }
    if (String(currentTab || '').startsWith('sug-')) {
        return {
            headerId: 'sug-sticky-header',
            scopeId: 'sug-sticky-header',
            backTitle: 'Retour aux outils',
            onBack: () => { if (typeof goBackFromSugPage === 'function') goBackFromSugPage(); },
        };
    }
    if (currentTab === 'gallery' || currentTab === 'recent') {
        return {
            headerId: 'gallery-sticky-header',
            titleId: 'gallery-main-title',
            countId: 'gal-total-label',
            fallbackTitle: currentTab === 'recent' ? 'Récents' : 'Galerie',
        };
    }
    if (currentTab === 'favorites') {
        return {
            headerId: 'favorites-sticky-header',
            titleId: 'favorites-main-title',
            countId: 'fav-total-label',
            fallbackTitle: 'Favoris',
        };
    }
    if (currentTab === 'stats') {
        return { headerId: 'stats-sticky-header', scopeId: 'tab-stats', countId: 'stats-summary-pill', fallbackTitle: 'Statistiques' };
    }
    if (currentTab === 'tools') {
        return { headerId: 'tools-sticky-header', scopeId: 'tab-tools', countId: 'tools-summary-pill', fallbackTitle: 'Outils' };
    }
    if (currentTab === 'dups') {
        return { headerId: 'dups-sticky-header', scopeId: 'tab-dups', countId: 'dups-total-label', fallbackTitle: 'Doublons' };
    }
    if (currentTab === 'similar') {
        return { headerId: 'similar-sticky-header', scopeId: 'tab-similar', countId: 'similar-total-label', fallbackTitle: 'Similaires' };
    }
    if (currentTab === 'trash') {
        return { headerId: 'trash-sticky-header', scopeId: 'tab-trash', countId: 'trash-summary-label', fallbackTitle: 'Corbeille' };
    }
    if (currentTab === 'search') {
        return { scopeId: 'tab-search', countId: 'search-results-count', fallbackTitle: 'Recherche' };
    }
    if (currentTab === 'activities') {
        return { scopeId: 'tab-activities', fallbackTitle: 'Activités' };
    }
    if (currentTab === 'settings') {
        const subTitles = {
            appearance: 'Apparence & Thème',
            region: 'Langue, Région & Hors-ligne',
            takeout: 'Google Takeout & Import',
            hardware: 'Performance & Matériel',
            ai: 'Intelligence Artificielle Locale',
            maintenance: 'Maintenance & Sauvegarde',
        };
        if (_settingsSubpage && _settingsSubpage !== 'hub' && subTitles[_settingsSubpage]) {
            return {
                fallbackTitle: subTitles[_settingsSubpage],
                onBack: () => openSettingsSubpage('hub'),
                backTitle: 'Retour aux paramètres',
            };
        }
        return { scopeId: 'settings-hub-view', fallbackTitle: 'Paramètres' };
    }
    return null;
}

function _syncTopbarDetailPill() {
    const topbar = document.getElementById('floating-topbar');
    const pill = document.getElementById('topbar-detail-pill');
    if (!topbar || !pill) return;

    const dCtx = _getActiveTopbarTitleContext();
    const header = dCtx?.headerId ? document.getElementById(dCtx.headerId) : null;
    const scroller = document.getElementById('main-scroll-container');
    const isScrolled = !!(scroller && scroller.scrollTop > 64 && Math.max(0, scroller.scrollHeight - scroller.clientHeight) >= 180);
    const show = !!(dCtx && (header ? header.classList.contains('is-stuck') : isScrolled));

    topbar.classList.toggle('has-detail-pill', show);
    pill.classList.toggle('hidden', !show);
    pill.classList.toggle('flex', show);
    if (!show) return;

    const hasBack = typeof dCtx.onBack === 'function';
    pill.classList.toggle('pl-1.5', hasBack);
    pill.classList.toggle('pl-3.5', !hasBack);

    const titleEl = document.getElementById('topbar-detail-title');
    if (titleEl) {
        let titleText = dCtx.titleId ? (document.getElementById(dCtx.titleId)?.textContent || '').trim() : '';
        if (!titleText && dCtx.scopeId) {
            titleText = (document.getElementById(dCtx.scopeId)?.querySelector('h1')?.textContent || '').trim();
        }
        if (!titleText && header) {
            titleText = (header.querySelector('h1')?.textContent || '').trim();
        }
        titleEl.textContent = titleText || dCtx.fallbackTitle || '';
    }

    const countEl = document.getElementById('topbar-detail-count');
    if (countEl) {
        let countTxt = dCtx.countId ? (document.getElementById(dCtx.countId)?.textContent || '').trim() : '';
        if (!countTxt && header && !dCtx.countId) {
            countTxt = (header.querySelector('.count-pill')?.textContent || '').trim();
        }
        countEl.textContent = countTxt;
        countEl.classList.toggle('hidden', !countTxt);
    }

    const albMoreBtn = document.getElementById('topbar-album-more-btn');
    if (albMoreBtn) {
        const isAlbSingle = currentTab === 'albums' && typeof openedAlbumName !== 'undefined' && Boolean(openedAlbumName);
        albMoreBtn.classList.toggle('hidden', !isAlbSingle);
        albMoreBtn.classList.toggle('flex', isAlbSingle);
    }

    const backBtn = document.getElementById('topbar-detail-back-btn');
    if (backBtn) {
        backBtn.classList.toggle('hidden', !hasBack);
        backBtn.classList.toggle('flex', hasBack);
        if (hasBack) {
            backBtn.title = dCtx.backTitle || 'Retour';
            backBtn.setAttribute('aria-label', dCtx.backTitle || 'Retour');
            backBtn.onclick = dCtx.onBack;
        } else {
            backBtn.onclick = null;
        }
    }
}

function setGalleryDensitySlider(val) {
    const scope = (typeof _getActiveMediaScope === 'function') ? _getActiveMediaScope() : 'gallery';
    setPageDensity(scope, val, true);
}

function _getPageSortFilterInfo(ctx) {
    if (!ctx) return null;
    if (ctx.drawerId === 'filter-drawer') {
        return { prefix: 'gal', sfDrawerId: 'gal-sort-filter-drawer', isGallery: true };
    }
    const map = {
        'albums-options-drawer': 'alb',
        'faces-options-drawer': 'faces',
        'places-options-drawer': 'places',
        'types-options-drawer': 'types',
        'sug-options-drawer': 'sug',
        'dups-options-drawer': 'dups',
        'similar-options-drawer': 'similar',
        'trash-options-drawer': 'trash',
    };
    const prefix = map[ctx.drawerId];
    if (!prefix) return null;
    return { prefix, sfDrawerId: `${prefix}-sort-filter-drawer`, isGallery: false };
}

function _syncTopbarOptionsButton() {
    const group = document.getElementById('topbar-options-group');
    const topBtn = document.getElementById('topbar-options-btn');
    const sfTopBtn = document.getElementById('topbar-sort-filter-btn');
    if (!topBtn) return;
    const ctx = _getActiveOptionsContext();
    const header = ctx ? document.getElementById(ctx.headerId) : null;
    const show = !!(ctx && header && header.classList.contains('is-stuck'));
    if (group) {
        group.classList.toggle('hidden', !show);
        group.classList.toggle('flex', show);
    }
    if (show) {
        const drawer = document.getElementById(ctx.drawerId);
        const open = !!(drawer && !drawer.classList.contains('hidden'));
        topBtn.classList.toggle('nav-item-active', open);
        if (sfTopBtn) {
            const sfInfo = _getPageSortFilterInfo(ctx);
            const sfDrawer = sfInfo ? document.getElementById(sfInfo.sfDrawerId) : null;
            const hasSf = Boolean(sfDrawer);
            sfTopBtn.classList.toggle('hidden', !hasSf);
            sfTopBtn.classList.toggle('flex', hasSf);
            const sfOpen = Boolean(hasSf && !sfDrawer.classList.contains('hidden'));
            sfTopBtn.classList.toggle('nav-item-active', sfOpen);
        }
    } else if (sfTopBtn) {
        sfTopBtn.classList.add('hidden');
        sfTopBtn.classList.remove('flex');
    }
    _syncTopbarDetailPill();
}

function toggleActiveSortFilterBar() {
    const ctx = _getActiveOptionsContext();
    const sfInfo = _getPageSortFilterInfo(ctx);
    if (!sfInfo) return;
    if (sfInfo.isGallery) toggleSortFilterBar();
    else togglePageSortFilterBar(sfInfo.prefix);
}

function togglePageSortFilterBar(prefix) {
    const sfDrawer = document.getElementById(`${prefix}-sort-filter-drawer`);
    if (!sfDrawer) return;
    const willShow = sfDrawer.classList.contains('hidden');
    if (willShow) {
        const ctx = _getActiveOptionsContext();
        if (ctx && ctx.drawerId && ctx.btnId) {
            _setOptionsDrawerState(ctx.drawerId, ctx.btnId, false);
        }
    }
    sfDrawer.classList.toggle('hidden', !willShow);
    const sfBtn = document.getElementById(`${prefix}-sort-filter-btn`);
    if (sfBtn) sfBtn.classList.toggle('nav-item-active', willShow);
    _syncTopbarOptionsButton();
}

function stepPageSlider(sliderId, delta, setterFn) {
    const sl = document.getElementById(sliderId);
    if (!sl) return;
    const min = Number(sl.min || 1);
    const max = Number(sl.max || 5);
    const cur = Number(sl.value || 3);
    const next = Math.max(min, Math.min(max, cur + Number(delta || 0)));
    if (next === cur) return;
    sl.value = String(next);
    if (typeof syncSizeSliderTrack === 'function') syncSizeSliderTrack(sl);
    if (typeof setterFn === 'function') setterFn(String(next));
}

function toggleActiveOptionsBar() {
    const ctx = _getActiveOptionsContext();
    if (!ctx) return;
    if (ctx.drawerId === 'albums-options-drawer') toggleAlbumsOptionsBar();
    else if (ctx.drawerId === 'faces-options-drawer') toggleFacesOptionsBar();
    else if (ctx.drawerId === 'places-options-drawer') togglePlacesOptionsBar();
    else if (ctx.drawerId === 'types-options-drawer') toggleTypesOptionsBar();
    else if (ctx.drawerId === 'dups-options-drawer') toggleDupsOptionsBar();
    else if (ctx.drawerId === 'similar-options-drawer') toggleSimilarOptionsBar();
    else if (ctx.drawerId === 'trash-options-drawer') toggleTrashOptionsBar();
    else if (ctx.drawerId === 'sug-options-drawer') toggleSugOptionsBar();
    else toggleFilterBar();
}

function _setOptionsDrawerState(drawerId, btnId, visible) {
    const drawer = document.getElementById(drawerId);
    const wasVisible = drawer ? !drawer.classList.contains('hidden') : null;
    if (drawer && wasVisible === Boolean(visible)) return;
    if (drawer) drawer.classList.toggle('hidden', !visible);
    if (visible) {
        const ctx = _getActiveOptionsContext();
        const sfInfo = _getPageSortFilterInfo(ctx);
        if (sfInfo && !sfInfo.isGallery) {
            const sfDrawer = document.getElementById(sfInfo.sfDrawerId);
            if (sfDrawer && !sfDrawer.classList.contains('hidden')) {
                sfDrawer.classList.add('hidden');
                document.getElementById(`${sfInfo.prefix}-sort-filter-btn`)?.classList.remove('nav-item-active');
            }
        }
    }
    const btn = document.getElementById(btnId);
    if (btn) {
        btn.classList.toggle('nav-item-active', visible);
        if (!btn.closest('.sticky-options-toggle')) {
            btn.classList.toggle('ui-card', !visible);
        }
    }
    _syncTopbarOptionsButton();
    syncTimelineWrapperBounds();
    if (typeof updateFloatingGroupPill === 'function') updateFloatingGroupPill();
    if (typeof renderCustomGroupsBar === 'function') {
        if (drawerId === 'albums-options-drawer') renderCustomGroupsBar('albums');
        else if (drawerId === 'faces-options-drawer') renderCustomGroupsBar('persons');
        else if (drawerId === 'places-options-drawer') renderCustomGroupsBar('places');
        else if (drawerId === 'filter-drawer' && currentTab === 'favorites') renderCustomGroupsBar('favorites');
    }
}

function _setHeaderStuckState(h, stuck, hidden) {
    if (!h) return;
    const isOpt = h.classList.contains('sticky-options-header');
    const keepVisible = isOpt || h.classList.contains('sticky-detail-header');
    h.classList.toggle('is-stuck', !!stuck);
    h.classList.toggle('is-scroll-hidden', !keepVisible && !!hidden);
    if (isOpt && h.parentElement) {
        h.parentElement.classList.toggle('has-stuck-header', !!stuck);
    }
}

function _openDrawerSafelyIfNearTop(headerId) {
    const scroller = document.getElementById('main-scroll-container');
    const header = document.getElementById(headerId);
    if (scroller && scroller.scrollTop > 0 && scroller.scrollTop <= 220) {
        scroller.scrollTop = 0;
        _setHeaderStuckState(header, false, false);
    }
}

function _mountFilterDrawerForActiveView(willShow) {
    const drawer = document.getElementById('filter-drawer');
    if (!drawer) return;
    let targetHeader = document.getElementById('gallery-sticky-header');
    if (currentTab === 'favorites') {
        targetHeader = document.getElementById('favorites-sticky-header') || targetHeader;
    } else if (willShow) {
        if (currentTab === 'albums' && typeof openedAlbumName !== 'undefined' && openedAlbumName) {
            targetHeader = document.getElementById('album-single-sticky-header') || targetHeader;
        } else if (currentTab === 'faces' && typeof currentTimelinePersonId !== 'undefined' && currentTimelinePersonId !== null) {
            targetHeader = document.getElementById('person-single-sticky-header') || targetHeader;
        } else if (currentTab === 'map' && typeof _openedPlaceBucketIdx !== 'undefined' && _openedPlaceBucketIdx >= 0) {
            targetHeader = document.getElementById('place-single-sticky-header') || targetHeader;
        } else if (currentTab === 'types' && typeof _openedCategoryId !== 'undefined' && _openedCategoryId !== null) {
            targetHeader = document.getElementById('category-single-sticky-header') || targetHeader;
        }
    }
    const sfDrawer = document.getElementById('gal-sort-filter-drawer');
    if (targetHeader && sfDrawer && sfDrawer.parentElement !== targetHeader) {
        targetHeader.appendChild(sfDrawer);
    }
    if (targetHeader && drawer.parentElement !== targetHeader) {
        targetHeader.appendChild(drawer);
    }
    if (typeof syncActiveMediaPrefsFromStorage === 'function') {
        syncActiveMediaPrefsFromStorage();
    }
}

function toggleSortFilterBar() {
    const sfDrawer = document.getElementById('gal-sort-filter-drawer');
    if (!sfDrawer) return;
    const willShow = sfDrawer.classList.contains('hidden');
    _mountFilterDrawerForActiveView(willShow);
    if (willShow) {
        const optDrawer = document.getElementById('filter-drawer');
        if (optDrawer && !optDrawer.classList.contains('hidden')) {
            const activeCtx = _getActiveOptionsContext();
            _setOptionsDrawerState('filter-drawer', (activeCtx && activeCtx.btnId) || 'gal-options-btn', false);
        }
    }
    sfDrawer.classList.toggle('hidden', !willShow);
    document.querySelectorAll('.gal-sf-toggle-btn').forEach(b => b.classList.toggle('nav-item-active', willShow));
    _syncTopbarOptionsButton();
}

function toggleFilterBar() {
    const drawer = document.getElementById('filter-drawer');
    if (!drawer) return;
    const willShow = drawer.classList.contains('hidden');
    _galOptionsManuallyClosed = !willShow;
    _mountFilterDrawerForActiveView(willShow);
    if (willShow) {
        const sfDrawer = document.getElementById('gal-sort-filter-drawer');
        if (sfDrawer && !sfDrawer.classList.contains('hidden')) {
            sfDrawer.classList.add('hidden');
            document.querySelectorAll('.gal-sf-toggle-btn').forEach(b => b.classList.remove('nav-item-active'));
        }
    }
    const activeCtx = _getActiveOptionsContext();
    _setOptionsDrawerState('filter-drawer', (activeCtx && activeCtx.btnId) || 'gal-options-btn', willShow);
    _syncScrollAfterLayoutToggle();
}

function toggleAlbumsOptionsBar() {
    const drawer = document.getElementById('albums-options-drawer');
    if (!drawer) return;
    const willShow = drawer.classList.contains('hidden');
    _albOptionsManuallyClosed = !willShow;
    _setOptionsDrawerState('albums-options-drawer', 'alb-options-btn', willShow);
    if (willShow) _openDrawerSafelyIfNearTop('albums-sticky-header');
    _syncScrollAfterLayoutToggle();
}

function toggleFacesOptionsBar() {
    const drawer = document.getElementById('faces-options-drawer');
    if (!drawer) return;
    const willShow = drawer.classList.contains('hidden');
    _facesOptionsManuallyClosed = !willShow;
    _setOptionsDrawerState('faces-options-drawer', 'faces-options-btn', willShow);
    if (willShow) _openDrawerSafelyIfNearTop('faces-sticky-header');
    _syncScrollAfterLayoutToggle();
}

function togglePlacesOptionsBar() {
    const drawer = document.getElementById('places-options-drawer');
    if (!drawer) return;
    const willShow = drawer.classList.contains('hidden');
    _placesOptionsManuallyClosed = !willShow;
    _setOptionsDrawerState('places-options-drawer', 'places-options-btn', willShow);
    if (willShow) _openDrawerSafelyIfNearTop('places-sticky-header');
    _syncScrollAfterLayoutToggle();
}

function _toggleSimpleOptionsBar(drawerId, btnId, headerId) {
    const drawer = document.getElementById(drawerId);
    if (!drawer) return;
    const willShow = drawer.classList.contains('hidden');
    _setOptionsDrawerState(drawerId, btnId, willShow);
    if (willShow) _openDrawerSafelyIfNearTop(headerId);
    _syncScrollAfterLayoutToggle();
}

function toggleDupsOptionsBar() {
    _toggleSimpleOptionsBar('dups-options-drawer', 'dups-options-btn', 'dups-sticky-header');
}

function toggleSimilarOptionsBar() {
    _toggleSimpleOptionsBar('similar-options-drawer', 'similar-options-btn', 'similar-sticky-header');
}

function toggleTrashOptionsBar() {
    _toggleSimpleOptionsBar('trash-options-drawer', 'trash-options-btn', 'trash-sticky-header');
}

function toggleSugOptionsBar() {
    _toggleSimpleOptionsBar('sug-options-drawer', 'sug-options-btn', 'sug-sticky-header');
}

function toggleTypesOptionsBar() {
    _toggleSimpleOptionsBar('types-options-drawer', 'types-options-btn', 'types-sticky-header');
}

function _syncSettingsPowerBar(scrollTop) {
    const bar = document.getElementById('settings-power-bar');
    const tabSettings = document.getElementById('tab-settings');
    const hubView = document.getElementById('settings-hub-view');
    if (!bar) return;
    const hubVisible = Boolean(hubView ? !hubView.classList.contains('hidden') : true);
    const active = Boolean(tabSettings && !tabSettings.classList.contains('hidden') && hubVisible && scrollTop > 40);
    bar.classList.toggle('is-floating', active);
}

document.addEventListener('DOMContentLoaded', () => {
    const scroller = document.getElementById('main-scroll-container');
    if (!scroller) return;
    _stickyScrollLastTop = scroller.scrollTop || 0;
    _stickyScrollDownDist = 0;

    let _stickyScrollRaf = 0;
    let _cachedStickyHeaders = null;
    const _processStickyScroll = () => {
        _stickyScrollRaf = 0;
        const curTop = scroller.scrollTop || 0;
        const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
        if (!_cachedStickyHeaders) _cachedStickyHeaders = document.querySelectorAll('.sticky-view-header');
        const headers = _cachedStickyHeaders;
        _syncSettingsPowerBar(curTop);

        if (maxScroll < 180 || curTop <= 64) {
            _stickyScrollDownDist = 0;
            headers.forEach(h => _setHeaderStuckState(h, false, false));
            _syncTopbarOptionsButton();
            _stickyScrollLastTop = curTop;
            syncTimelineWrapperBounds();
            return;
        }

        if (Date.now() < _ignoreScrollUntil) {
            _stickyScrollLastTop = curTop;
            _stickyScrollDownDist = 0;
            syncTimelineWrapperBounds();
            return;
        }
        const delta = curTop - _stickyScrollLastTop;

        if (delta < 0) {
            _stickyScrollDownDist = 0;
            headers.forEach(h => _setHeaderStuckState(h, true, false));
        } else if (delta > 0) {
            _stickyScrollDownDist += delta;
            const shouldHide = _stickyScrollDownDist > 12;
            headers.forEach(h => _setHeaderStuckState(h, true, shouldHide));
            if (curTop > 140 && _stickyScrollDownDist > 24) {
                const ctx = _getActiveOptionsContext();
                if (ctx && ctx.drawerId && ctx.btnId) {
                    _setOptionsDrawerState(ctx.drawerId, ctx.btnId, false);
                }
                document.querySelectorAll('#gal-sort-filter-drawer, .page-sf-drawer').forEach(sfD => {
                    if (!sfD.classList.contains('hidden')) sfD.classList.add('hidden');
                });
                document.querySelectorAll('.gal-sf-toggle-btn, .page-sf-toggle-btn').forEach(b => b.classList.remove('nav-item-active'));
                _syncTopbarOptionsButton();
            }
        }
        _syncTopbarOptionsButton();
        _stickyScrollLastTop = curTop;
        syncTimelineWrapperBounds();
    };
    scroller.addEventListener('scroll', () => {
        if (!_stickyScrollRaf) _stickyScrollRaf = requestAnimationFrame(_processStickyScroll);
    }, { passive: true });
    window.addEventListener('resize', () => {
        syncTimelineWrapperBounds();
        if (typeof updateFloatingGroupPill === 'function') updateFloatingGroupPill();
    }, { passive: true });
    syncTimelineWrapperBounds();
});

function hideAllTopPopovers() {
    ['lib-menu-popover', 'library-dropdown-menu', 'task-popover', 'notif-popover'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.classList.add('hidden');
    });
}

function toggleLibMenuPopover(e) {
    if (e) e.stopPropagation();
    const taskPop = document.getElementById('task-popover');
    const notifPop = document.getElementById('notif-popover');
    if (taskPop) taskPop.classList.add('hidden');
    if (notifPop) notifPop.classList.add('hidden');
    const libPop = document.getElementById('lib-menu-popover') || document.getElementById('library-dropdown-menu');
    if (libPop) libPop.classList.toggle('hidden');
}

function toggleTaskPopover(e) {
    if (e) e.stopPropagation();
    const libPop = document.getElementById('lib-menu-popover') || document.getElementById('library-dropdown-menu');
    const notifPop = document.getElementById('notif-popover');
    if (libPop) libPop.classList.add('hidden');
    if (notifPop) notifPop.classList.add('hidden');
    const taskPop = document.getElementById('task-popover');
    if (taskPop) taskPop.classList.toggle('hidden');
}

window.addEventListener('click', e => {
    const libPop = document.getElementById('lib-menu-popover');
    const taskPop = document.getElementById('task-popover');
    const notifPop = document.getElementById('notif-popover');
    if (libPop && !libPop.contains(e.target)) libPop.classList.add('hidden');
    if (taskPop && !taskPop.contains(e.target)) taskPop.classList.add('hidden');
    if (notifPop && !notifPop.contains(e.target)) notifPop.classList.add('hidden');
});

// ==================== NAVIGATION PRINCIPALE ====================

const ALL_TABS = ['gallery', 'recent', 'albums', 'favorites', 'faces', 'map', 'types', 'stats', 'tools', 'suggestion-page', 'dups', 'similar', 'trash', 'activities', 'settings', 'search'];
let _wasRecentTab = false;

function switchTab(tab) {
    if ((currentTab === 'gallery' || currentTab === 'favorites' || currentTab === 'recent') && typeof saveMediaTabState === 'function') {
        saveMediaTabState(currentTab);
    }
    if (currentTab === 'trash' && tab !== 'trash' && typeof cancelPendingTrashLoads === 'function') {
        cancelPendingTrashLoads();
    }
    currentTab = tab;
    const isSugPage = String(tab || '').startsWith('sug-');
    const isToolsChild = isSugPage || tab === 'dups' || tab === 'similar';
    ALL_TABS.forEach(t => {
        const btn = document.getElementById(`tab-btn-${t}`);
        if (btn) btn.classList.toggle('nav-item-active', t === tab || (tab === 'recent' && t === 'activities') || (isToolsChild && t === 'tools'));
        const panel = document.getElementById(`tab-${t}`);
        if (panel) panel.classList.toggle('hidden', t !== (isSugPage ? 'suggestion-page' : tab));
    });
    if (!isSugPage) {
        document.getElementById('sug-batch-bar')?.classList.add('hidden');
    }

    syncGalleryTimelineVisibility(tab);
    if (typeof syncGalleryInlineDateUI === 'function') syncGalleryInlineDateUI();

    const titleEl = document.getElementById('gallery-main-title') || document.getElementById('gallery-main-heading');
    const sortByEl = document.getElementById('gal-sort-by');
    const sortOrdEl = document.getElementById('gal-sort-order');

    if (tab === 'favorites') {
        _wasRecentTab = false;
        document.getElementById('tab-favorites')?.classList.remove('hidden');
        _mountFilterDrawerForActiveView(false);
        document.getElementById('gal-fav').checked = true;
        currentExtFilter = '';
        if (typeof syncActiveMediaPrefsFromStorage === 'function') syncActiveMediaPrefsFromStorage('favorites');
        if (typeof applyPageDefaultOptions === 'function') applyPageDefaultOptions('favorites', false);
        if (typeof loadCustomGroups === 'function') loadCustomGroups('favorites');
        resetAndLoadGallery();
    } else if (tab === 'recent') {
        _wasRecentTab = true;
        document.getElementById('tab-gallery').classList.remove('hidden');
        _mountFilterDrawerForActiveView(false);
        if (titleEl) titleEl.textContent = 'Ajoutés récemment';
        document.getElementById('gal-fav').checked = false;
        if (sortByEl) sortByEl.value = 'added';
        if (sortOrdEl) sortOrdEl.value = 'desc';
        const arrow = document.getElementById('gal-sort-arrow');
        if (arrow) arrow.style.transform = 'rotate(0deg)';
        currentExtFilter = '';
        if (typeof syncActiveMediaPrefsFromStorage === 'function') syncActiveMediaPrefsFromStorage('recent');
        if (typeof applyPageDefaultOptions === 'function') applyPageDefaultOptions('recent', false);
        resetAndLoadGallery();
    } else if (tab === 'gallery') {
        if (titleEl) titleEl.textContent = window._albumPickerSession ? `Ajouter à « ${window._albumPickerSession.albumName} »` : 'Galerie';
        _mountFilterDrawerForActiveView(false);
        document.getElementById('gal-fav').checked = false;
        if (_wasRecentTab && sortByEl && sortByEl.value === 'added') {
            sortByEl.value = 'date';
        }
        _wasRecentTab = false;
        currentExtFilter = '';
        if (typeof syncActiveMediaPrefsFromStorage === 'function') syncActiveMediaPrefsFromStorage('gallery');
        if (typeof applyPageDefaultOptions === 'function') applyPageDefaultOptions('gallery', false);
        if (window._albumPickerSession) {
            if (sortByEl) sortByEl.value = 'date';
            if (sortOrdEl) sortOrdEl.value = 'desc';
            if (typeof resetAllGalleryFiltersSilent === 'function') resetAllGalleryFiltersSilent();
            const galAlbEl = document.getElementById('gal-album');
            if (galAlbEl) galAlbEl.value = '';
            loadGalleryItems(false, Math.max(0, Number(window._albumPickerSession.initialSkip) || 0));
        } else {
            resetAndLoadGallery();
        }
    } else if (tab === 'albums') {
        _mountFilterDrawerForActiveView(false);
        if (typeof applyPageDefaultOptions === 'function') applyPageDefaultOptions('albums', false);
        closeSingleAlbumView();
    } else if (tab === 'faces') {
        _mountFilterDrawerForActiveView(false);
        if (typeof applyPageDefaultOptions === 'function') applyPageDefaultOptions('persons', false);
        if (typeof closeTimeline === 'function' && typeof currentTimelinePersonId !== 'undefined' && currentTimelinePersonId !== null) {
            closeTimeline();
        } else {
            loadPersons();
        }
    } else if (tab === 'map') {
        _mountFilterDrawerForActiveView(false);
        if (typeof applyPageDefaultOptions === 'function') applyPageDefaultOptions('places', false);
        loadWorldMap(false);
    } else if (tab === 'types') {
        if (typeof applyPageDefaultOptions === 'function') applyPageDefaultOptions('types', false);
        loadTypesSummary();
    } else if (tab === 'stats') {
        if (typeof loadStatsPage === 'function') loadStatsPage();
    } else if (tab === 'tools') {
        loadStats();
        loadToolsSuggestionsSummary();
    } else if (isSugPage) {
        if (typeof openSuggestionPage === 'function') openSuggestionPage(String(tab).slice(4), true);
    } else if (tab === 'dups') {
        if (typeof applyPageDefaultOptions === 'function') applyPageDefaultOptions('dups', false);
        loadDuplicates();
    } else if (tab === 'similar') {
        if (typeof applyPageDefaultOptions === 'function') applyPageDefaultOptions('similar', false);
        loadSimilarGroups();
    } else if (tab === 'trash') {
        if (typeof applyPageDefaultOptions === 'function') applyPageDefaultOptions('trash', false);
        loadTrashTab();
    } else if (tab === 'activities') {
        openActivitiesSubpage('hub');
        loadActivitiesHistory();
    } else if (tab === 'settings') {
        openSettingsSubpage('hub');
        loadAppSettings();
    }
    _syncTopbarOptionsButton();
    syncTimelineWrapperBounds();
    if (typeof updateFloatingGroupPill === 'function') updateFloatingGroupPill();
    if (typeof updateGalleryBatchBar === 'function') updateGalleryBatchBar();
}

function setGalleryViewMode(mode) {
    galleryViewMode = mode;
    ['GRID', 'MONTH', 'DAY', 'MASONRY'].forEach(m => {
        const b = document.getElementById(`view-btn-${m}`);
        if (b) {
            b.className = (m === mode)
                ? "px-2.5 py-1 rounded-lg plum-btn"
                : "px-2.5 py-1 rounded-lg";
        }
    });
    refreshActiveMediaView();
}

function refreshActiveMediaView() {
    if (currentTab === 'albums') {
        if (openedAlbumName) {
            singleAlbumPage = 1;
            loadSingleAlbumItems();
        } else if (typeof loadAlbumsView === 'function') {
            loadAlbumsView();
        }
    } else if (currentTab === 'faces') {
        if (typeof currentTimelinePersonId !== 'undefined' && currentTimelinePersonId !== null) {
            openTimeline(currentTimelinePersonId);
        } else if (typeof loadPersons === 'function') {
            loadPersons();
        }
    } else if (currentTab === 'map') {
        if (typeof _openedPlaceBucketIdx !== 'undefined' && _openedPlaceBucketIdx >= 0) {
            openSinglePlaceView(_openedPlaceBucketIdx);
        } else if (typeof loadWorldMap === 'function') {
            loadWorldMap(false);
        }
    } else if (currentTab === 'trash' && typeof loadTrashTab === 'function') {
        loadTrashTab();
    } else if (currentTab === 'types') {
        if (typeof _openedCategoryId !== 'undefined' && _openedCategoryId !== null && typeof openSingleCategoryView === 'function') {
            openSingleCategoryView(_openedCategoryId);
        } else {
            loadTypesSummary();
        }
    } else if (currentTab === 'stats' && typeof loadStatsPage === 'function') {
        loadStatsPage();
    } else if (currentTab === 'tools' && typeof loadToolsSuggestionsSummary === 'function') {
        loadToolsSuggestionsSummary();
    } else if (currentTab === 'dups' && typeof loadDuplicates === 'function') {
        loadDuplicates();
    } else if (currentTab === 'similar' && typeof loadSimilarGroups === 'function') {
        loadSimilarGroups();
    } else if (currentTab === 'activities' && typeof loadActivitiesHistory === 'function') {
        loadActivitiesHistory();
    } else if (String(currentTab || '').startsWith('sug-') && typeof openSuggestionPage === 'function') {
        openSuggestionPage(String(currentTab).slice(4), true);
    } else {
        if (typeof saveMediaTabState === 'function') saveMediaTabState();
        resetAndLoadGallery();
    }
}

let _searchAbortController = null;
let _searchReqSeq = 0;

async function runGlobalSearch() {
    const q = document.getElementById('global-search-input').value.trim();
    if (!q) return;
    if (_searchAbortController) {
        try { _searchAbortController.abort(); } catch (_) {}
    }
    const reqSeq = ++_searchReqSeq;
    const ctrl = (typeof AbortController === 'function') ? new AbortController() : null;
    _searchAbortController = ctrl;
    switchTab('search');
    const qLbl = document.getElementById('search-query-label');
    if (qLbl) qLbl.textContent = `« ${q} »`;
    const cntLbl = document.getElementById('search-results-count');
    if (cntLbl) cntLbl.textContent = 'Recherche en cours...';
    const grid = document.getElementById('semantic-results-grid');
    let res;
    try {
        res = await fetch(`/api/semantic/search?q=${encodeURIComponent(q)}`, ctrl ? { signal: ctrl.signal } : undefined);
    } catch (e) {
        if (e && e.name === 'AbortError') return;
        if (cntLbl) cntLbl.textContent = 'Erreur réseau';
        if (typeof showAppToast === 'function') showAppToast('Recherche impossible (erreur réseau).', 'error');
        return;
    }
    if (reqSeq !== _searchReqSeq) return;
    if (!res.ok) {
        if (cntLbl) cntLbl.textContent = 'Erreur';
        if (typeof showAppToast === 'function') showAppToast('Échec de la recherche.', 'error');
        return;
    }
    const d = await res.json();
    if (reqSeq !== _searchReqSeq || !grid) return;
    const results = d.results || [];
    if (cntLbl) cntLbl.textContent = `${results.length} résultat${results.length > 1 ? 's' : ''}`;
    if (!results.length) {
        grid.innerHTML = `<div class="col-span-full text-center text-xs font-semibold opacity-60 py-6">Aucun média trouvé pour « ${escapeHtml(q)} ».</div>`;
        return;
    }
    const _SRCH_CHUNK = 80;
    let shown = 0;
    grid.innerHTML = '';
    const renderSearchCard = r => {
        const sEnc = encodeSafeArg(r.source_path || r.dest_path);
        const dEnc = encodeSafeArg(r.dest_path);
        const badgeText = escapeHtml(r.match_label ? r.match_label : `${r.similarity}%`);
        return `
        <div onclick="openLightboxForCustomItem('${sEnc}', '${dEnc}', ${r.timestamp || 0})" class="ui-card rounded-2xl p-2 cursor-pointer">
            ${renderMediaPreview(r.dest_path, "w-full aspect-square object-cover rounded-xl mb-1", r)}
            <div class="flex justify-between text-[11px] font-bold px-1"><span>${formatDate(r.timestamp)}</span><span>${badgeText}</span></div>
        </div>`;
    };
    const appendSearchChunk = () => {
        const oldMore = document.getElementById('search-load-more-btn-wrap');
        if (oldMore) oldMore.remove();
        const nextEnd = Math.min(results.length, shown + _SRCH_CHUNK);
        if (nextEnd > shown) {
            grid.insertAdjacentHTML('beforeend', results.slice(shown, nextEnd).map(renderSearchCard).join(''));
            shown = nextEnd;
        }
        if (shown < results.length) {
            const rem = results.length - shown;
            const wrap = document.createElement('div');
            wrap.id = 'search-load-more-btn-wrap';
            wrap.className = 'col-span-full flex justify-center pt-2';
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'ui-pill hover:bg-[var(--bg-hover)] px-5 py-2 rounded-full text-xs font-extrabold cursor-pointer';
            btn.textContent = `Afficher plus (${rem} restant${rem > 1 ? 's' : ''})`;
            btn.onclick = appendSearchChunk;
            wrap.appendChild(btn);
            grid.appendChild(wrap);
        }
    };
    appendSearchChunk();
}

// ==================== CONTRÔLES DU PIPELINE IA (LANCER, PAUSE, REPRISE, STOP, LOGS) ====================

let _pendingPreflightTask = '';

function cancelPendingPreflightTask() {
    _pendingPreflightTask = '';
    const box = document.getElementById('task-preflight-warning');
    if (box) box.classList.add('hidden');
}

async function confirmPendingPreflightTask() {
    const task = _pendingPreflightTask || 'INGEST';
    cancelPendingPreflightTask();
    await runTask(task, true);
}

let _appToastTimer = null;

function showAppToast(message, tone = 'info', durationMs = 5500) {
    const host = document.getElementById('app-toast');
    if (!host || !message) return;
    if (_appToastTimer) {
        clearTimeout(_appToastTimer);
        _appToastTimer = null;
    }
    const accentCls = tone === 'error'
        ? 'border-rose-500/40 text-rose-400'
        : (tone === 'success' ? 'border-emerald-500/40 text-emerald-400' : 'border-sky-500/35 text-sky-400');
    const iconSvg = tone === 'error'
        ? '<svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>'
        : '<svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>';

    host.innerHTML = `
        <div class="ui-card border ${accentCls} rounded-full px-4 py-2.5 shadow-2xl flex items-center gap-2.5 text-xs font-extrabold">
            ${iconSvg}
            <span class="text-[var(--text-main)]">${escapeHtml(message)}</span>
            <button type="button" onclick="hideAppToast()" title="Fermer"
                    class="w-5 h-5 rounded-full hover:bg-[var(--bg-hover)] text-[var(--text-main)] opacity-70 hover:opacity-100 flex items-center justify-center text-[10px] shrink-0 cursor-pointer">✕</button>
        </div>`;
    host.classList.remove('hidden');
    if (durationMs > 0) {
        _appToastTimer = setTimeout(hideAppToast, durationMs);
    }
}

function hideAppToast() {
    const host = document.getElementById('app-toast');
    if (host) host.classList.add('hidden');
    if (_appToastTimer) {
        clearTimeout(_appToastTimer);
        _appToastTimer = null;
    }
}

function _openAppDialog({ title = 'Confirmation', message = '', mode = 'confirm', defaultValue = '', placeholder = '', confirmLabel = 'Confirmer', cancelLabel = 'Annuler', danger = false } = {}) {
    return new Promise((resolve) => {
        if (typeof document === 'undefined' || !document.body) {
            resolve(mode === 'prompt' ? defaultValue : true);
            return;
        }
        let host = document.getElementById('app-dialog-modal');
        if (!host) {
            host = document.createElement('div');
            host.id = 'app-dialog-modal';
            host.className = 'hidden fixed inset-0 z-[80] bg-black/50 backdrop-blur-md flex items-center justify-center p-4';
            document.body.appendChild(host);
        }
        const safeTitle = escapeHtml(title);
        const safeMsg = escapeHtml(message).replace(/\n/g, '<br/>');
        const safeConfirm = escapeHtml(confirmLabel);
        const safeCancel = escapeHtml(cancelLabel);
        const confirmCls = danger
            ? 'bg-rose-500 hover:bg-rose-600 text-white px-4 py-1.5 rounded-full text-xs font-extrabold shadow-sm transition cursor-pointer'
            : 'plum-btn px-4 py-1.5 rounded-full text-xs font-extrabold shadow-sm cursor-pointer';
        const inputHtml = mode === 'prompt'
            ? `<input id="app-dialog-input" type="text" value="${escapeHtml(defaultValue)}" placeholder="${escapeHtml(placeholder)}" class="ui-pill w-full px-3.5 py-2 rounded-full text-xs font-semibold outline-none focus:ring-2 focus:ring-current/25" />`
            : '';

        host.innerHTML = `
            <div class="ui-card w-full max-w-md rounded-3xl p-5 shadow-2xl space-y-4" onclick="event.stopPropagation()">
                <div class="flex items-center justify-between gap-2">
                    <h3 class="text-sm font-extrabold">${safeTitle}</h3>
                    <button id="app-dialog-close" type="button" class="ui-pill hover:bg-[var(--bg-hover)] w-7 h-7 rounded-full flex items-center justify-center text-xs cursor-pointer">✕</button>
                </div>
                <div class="text-xs opacity-85 leading-relaxed">${safeMsg}</div>
                ${inputHtml}
                <div class="flex items-center justify-end gap-2 pt-1">
                    <button id="app-dialog-cancel" type="button" class="ui-pill hover:bg-[var(--bg-hover)] px-4 py-1.5 rounded-full text-xs font-bold transition cursor-pointer">${safeCancel}</button>
                    <button id="app-dialog-ok" type="button" class="${confirmCls}">${safeConfirm}</button>
                </div>
            </div>`;
        host.classList.remove('hidden');

        const cleanup = (val) => {
            document.removeEventListener('keydown', onKey);
            host.classList.add('hidden');
            host.innerHTML = '';
            resolve(val);
        };
        const submit = () => {
            if (mode === 'prompt') {
                const inp = document.getElementById('app-dialog-input');
                cleanup(inp ? inp.value : '');
            } else {
                cleanup(true);
            }
        };
        const cancel = () => cleanup(mode === 'prompt' ? null : false);
        const onKey = (ev) => {
            if (ev.key === 'Escape') { ev.preventDefault(); cancel(); }
            else if (ev.key === 'Enter' && mode === 'prompt') { ev.preventDefault(); submit(); }
        };

        host.onclick = cancel;
        document.addEventListener('keydown', onKey);
        const btnOk = document.getElementById('app-dialog-ok');
        const btnCancel = document.getElementById('app-dialog-cancel');
        const btnClose = document.getElementById('app-dialog-close');
        if (btnOk) btnOk.onclick = submit;
        if (btnCancel) btnCancel.onclick = cancel;
        if (btnClose) btnClose.onclick = cancel;
        if (mode === 'prompt') {
            const inp = document.getElementById('app-dialog-input');
            if (inp) { inp.focus(); inp.select(); }
        } else if (btnOk) {
            btnOk.focus();
        }
    });
}

function showAppConfirm(message, options = {}) {
    return _openAppDialog({ ...options, message, mode: 'confirm' });
}

function showAppPrompt(message, defaultValue = '', options = {}) {
    return _openAppDialog({ ...options, message, defaultValue, mode: 'prompt' });
}

async function runTask(taskCode, skipPreflight = false) {
    if (taskCode === 'INGEST' && !skipPreflight) {
        try {
            const pfRes = await fetch('/api/import/preflight_active');
            if (pfRes.ok) {
                const pf = await pfRes.json();
                if (pf && pf.enough === false && Array.isArray(pf.warnings) && pf.warnings.length) {
                    _pendingPreflightTask = taskCode;
                    const warnBox = document.getElementById('task-preflight-warning');
                    const warnTxt = document.getElementById('task-preflight-warning-text');
                    if (warnTxt) warnTxt.textContent = pf.warnings.join(' ');
                    if (warnBox) warnBox.classList.remove('hidden');
                    const pop = document.getElementById('task-popover');
                    if (pop) pop.classList.remove('hidden');
                    return;
                }
            }
        } catch (e) {}
    }

    cancelPendingPreflightTask();
    clientPausedTask = '';
    const res = await fetch('/api/pipeline/run_task', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({task: taskCode})
    });
    if (!res.ok) {
        try {
            const err = await res.json();
            showAppToast(err.detail || "Impossible de démarrer la tâche.", 'error');
        } catch (e) {}
        return;
    }
    let data = {};
    try { data = await res.json(); } catch (e) {}
    if (data.status === 'nothing_to_do') {
        showAppToast(data.message || "Aucune analyse nécessaire : tous vos médias ont déjà été analysés.", 'info');
        loadStats();
        return;
    }
    if (data.status === 'already_running') {
        showAppToast(`Une analyse est déjà en cours (${data.active_task || 'tâche active'}).`, 'info');
        return;
    }
    _revealAnalysisProgressCard(taskCode);
    if (typeof triggerPipelinePollSoon === 'function') triggerPipelinePollSoon(80);
    if (ANALYSIS_PROGRESS_CARDS[taskCode]) {
        setTimeout(() => {
            if (!latestPipelineState || !latestPipelineState.is_running) loadStats();
        }, 1200);
    }
}

async function discardPausedActivity(activityId, e) {
    if (e) e.stopPropagation();
    clientPausedTask = '';
    try {
        const res = await fetch(`/api/activities/${encodeURIComponent(activityId)}/cancel_pause`, {method: 'POST'});
        if (res.ok) {
            const d = await res.json();
            renderActivitiesHistory(d.activities || []);
        }
    } catch (_) {}
}

async function handlePipeActionButton() {
    if (latestPipelineState && latestPipelineState.is_running) {
        clientPausedTask = latestPipelineState.active_task || lastSeenActiveTask || 'INGEST';
        const pauseLbl = document.getElementById('label-pause-pipe');
        if (pauseLbl) pauseLbl.textContent = 'Pause...';
        const stepTitle = document.getElementById('pop-step-title');
        if (stepTitle) stepTitle.textContent = 'Mise en pause...';
        await fetch('/api/pipeline/stop?cancel=false', {method: 'POST'});
        if (typeof triggerPipelinePollSoon === 'function') triggerPipelinePollSoon(80);
    } else {
        const pausedFromDb = _findActivePausedActivityFromHistory(_latestActivitiesCache);
        if (_resolvePipelineVisualState(latestPipelineState) === 'idle' && pausedFromDb) {
            await resumeOrRetryActivity(pausedFromDb.activity_id);
            if (typeof triggerPipelinePollSoon === 'function') triggerPipelinePollSoon(80);
            return;
        }
        const resumeCode = (latestPipelineState && latestPipelineState.last_paused_task) || clientPausedTask || lastSeenActiveTask || 'INGEST';
        await runTask(resumeCode);
    }
}

const togglePauseResumeTask = handlePipeActionButton;

async function stopPipelineCompletely() {
    clientPausedTask = '';
    const pausedFromDb = _findActivePausedActivityFromHistory(_latestActivitiesCache);
    await fetch('/api/pipeline/stop?cancel=true', {method: 'POST'});
    if (pausedFromDb) {
        await discardPausedActivity(pausedFromDb.activity_id);
    }
    if (typeof triggerPipelinePollSoon === 'function') triggerPipelinePollSoon(80);
}

const stopTaskCompletely = stopPipelineCompletely;

function toggleTaskMissingMetaSubpanel(e) {
    if (e) e.stopPropagation();
    const sub = document.getElementById('task-missing-meta-popover');
    if (sub) sub.classList.toggle('hidden');
}

async function retryMissingMetadataFromPopover() {
    const btn = document.getElementById('btn-popover-retry-meta');
    if (btn) {
        btn.disabled = true;
        btn.textContent = "Récupération...";
    }
    try {
        await fetch('/api/metadata/retry_recovery', {method: 'POST'});
        await loadStats();
        await loadGalleryFilters();
        refreshActiveMediaView();
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = "Réessayer";
        }
    }
}

// ==================== STATISTIQUES & COUVERTURE ====================

const ANALYSIS_PROGRESS_CARDS = {
    DEDUP: {cardId: 'dups-progress-card', titleId: 'dups-status-title', barId: 'cov-bar-dedup', pctId: 'cov-pct-dedup', labelId: 'cov-label-dedup', covKey: 'dedup'},
    SIMILAR: {cardId: 'similar-progress-card', titleId: 'similar-status-title', barId: 'cov-bar-similar', pctId: 'cov-pct-similar', labelId: 'cov-label-similar', covKey: 'similar'},
};

const LIVE_TASK_COVERAGE_KEY = {
    DEDUP: 'dedup',
    SIMILAR: 'similar',
    OCR: 'ocr',
    CLIP: 'clip',
    FACES: 'faces',
};

function _formatElapsedCompact(sec) {
    const sTot = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(sTot / 3600);
    const m = Math.floor((sTot % 3600) / 60);
    const s = sTot % 60;
    const pad = n => String(n).padStart(2, '0');
    return h > 0 ? `${pad(h)}h${pad(m)}m${pad(s)}s` : `${pad(m)}m${pad(s)}s`;
}

function _formatLiveActivityMeta(st) {
    const running = Boolean(st && st.is_running);
    const nowSec = Date.now() / 1000;
    const stepTs = Number(st?.step_started_at) || 0;
    const progTs = Number(st?.last_progress_at) || stepTs;
    const elapsedSec = running && stepTs > 0 ? Math.max(0, Math.floor(nowSec - stepTs)) : 0;
    const idleSec = running && progTs > 0 ? Math.max(0, Math.floor(nowSec - progTs)) : 0;
    const elapsedTxt = _formatElapsedCompact(elapsedSec);
    const rawEta = String(st?.eta_text || '').replace('ETA: ', '').trim();
    const rawSpd = String(st?.speed_text || '').trim();
    const curItem = String(st?.current_item || '').trim();

    let etaDisplay = rawEta || '--:--';
    if (running && !rawEta) {
        etaDisplay = elapsedTxt;
    } else if (running && idleSec >= 4) {
        etaDisplay = `${rawEta} (+${idleSec}s)`;
    }

    let speedDisplay = rawSpd || (running ? `Actif · ${elapsedTxt}` : '--');
    if (running && !rawSpd && idleSec >= 2) {
        speedDisplay = `Initialisation · ${elapsedTxt}`;
    }

    return { running, elapsedSec, idleSec, elapsedTxt, etaDisplay, speedDisplay, curItem };
}

let _liveUiHeartbeatTimer = null;
let _lastStatsRefreshAt = 0;
let _lastViewRefreshAt = 0;

function _refreshLiveProgressDisplays(st) {
    if (!st) return;
    const meta = _formatLiveActivityMeta(st);
    const stepTxt = st.current_step || 'Analyse';

    const stepTitle = document.getElementById('pop-step-title');
    if (stepTitle && !String(stepTitle.textContent || '').includes('Mise en pause')) {
        stepTitle.textContent = stepTxt;
    }
    const itemEl = document.getElementById('pop-current-item');
    if (itemEl) {
        const showItem = Boolean(meta.running && (meta.curItem || meta.idleSec >= 3));
        itemEl.classList.toggle('hidden', !showItem);
        if (showItem) {
            itemEl.textContent = meta.curItem
                ? (meta.idleSec >= 4 ? `${meta.curItem} (${meta.idleSec}s)` : meta.curItem)
                : `Traitement (${meta.elapsedTxt})`;
        }
    }
    const etaPill = document.getElementById('pop-eta-pill');
    if (etaPill) etaPill.innerHTML = `Temps restant<br>${escapeHtml(meta.etaDisplay)}`;
    const spdPill = document.getElementById('pop-speed-pill');
    if (spdPill) spdPill.innerHTML = `Vitesse<br>${escapeHtml(meta.speedDisplay)}`;

    const dupsEta = document.getElementById('dups-eta-label');
    if (dupsEta && st.active_task === 'DEDUP') dupsEta.textContent = meta.etaDisplay;
    const simsEta = document.getElementById('sims-eta-label');
    if (simsEta && st.active_task === 'SIMILAR') simsEta.textContent = meta.etaDisplay;

    const cfg = ANALYSIS_PROGRESS_CARDS[String(st.active_task || '').toUpperCase()];
    if (cfg && st.is_running) {
        const titleEl = document.getElementById(cfg.titleId);
        if (titleEl) {
            titleEl.textContent = meta.curItem
                ? `${stepTxt} (${meta.curItem})`
                : `${stepTxt} · ${meta.elapsedTxt}`;
        }
    }
    if (typeof _syncToolsSuggestionsProgressCard === 'function') _syncToolsSuggestionsProgressCard(st);

    const actEtaPill = document.getElementById('act-current-eta-pill');
    if (actEtaPill) actEtaPill.textContent = `Restant : ${meta.etaDisplay}`;
    const actSpdPill = document.getElementById('act-current-spd-pill');
    if (actSpdPill) actSpdPill.textContent = meta.speedDisplay;
    const actItemEl = document.getElementById('act-current-item');
    if (actItemEl) {
        const showActItem = Boolean(meta.running && (meta.curItem || meta.idleSec >= 3));
        actItemEl.classList.toggle('hidden', !showActItem);
        if (showActItem) {
            actItemEl.textContent = meta.curItem
                ? `Fichier / étape : ${meta.curItem}${meta.idleSec >= 4 ? ` (${meta.idleSec}s)` : ''}`
                : `Traitement actif (${meta.elapsedTxt})`;
        }
    }
}

function _syncLiveHeartbeatTimer(isRunning) {
    if (isRunning && !_liveUiHeartbeatTimer) {
        _liveUiHeartbeatTimer = setInterval(() => {
            if (!latestPipelineState || !latestPipelineState.is_running) {
                clearInterval(_liveUiHeartbeatTimer);
                _liveUiHeartbeatTimer = null;
                return;
            }
            _refreshLiveProgressDisplays(latestPipelineState);
        }, 1000);
    } else if (!isRunning && _liveUiHeartbeatTimer) {
        clearInterval(_liveUiHeartbeatTimer);
        _liveUiHeartbeatTimer = null;
    }
}

function _syncLiveTaskProgressCards(st) {
    const taskCode = String(st?.active_task || '').toUpperCase();
    const covKey = LIVE_TASK_COVERAGE_KEY[taskCode];
    if (!covKey) return;
    const total = Math.max(0, Number(st.total_items) || 0);
    const done = Math.max(0, Number(st.processed_items) || 0);
    const pct = Math.max(0, Math.min(100, Number(st.percent) || 0));
    const meta = _formatLiveActivityMeta(st);

    const cfg = ANALYSIS_PROGRESS_CARDS[taskCode];
    if (cfg) {
        const titleEl = document.getElementById(cfg.titleId);
        if (titleEl && st.is_running) {
            const baseStep = st.current_step || 'Analyse';
            titleEl.textContent = meta.curItem ? `${baseStep} (${meta.curItem})` : `${baseStep} · ${meta.elapsedTxt}`;
        }
        if (total > 0) {
            const barEl = document.getElementById(cfg.barId);
            if (barEl) barEl.style.width = `${pct}%`;
            const pctEl = document.getElementById(cfg.pctId);
            if (pctEl) pctEl.textContent = `${pct} %`;
            const labelEl = document.getElementById(cfg.labelId);
            if (labelEl) labelEl.innerHTML = `${formatCount(done)} / ${formatCount(total)}<br><span class="font-semibold opacity-75">fichiers analysés</span>`;
        }
    }

    if (total > 0) {
        const tBar = document.getElementById(`tools-cov-bar-${covKey}`);
        if (tBar) tBar.style.width = `${pct}%`;
        const tTxt = document.getElementById(`tools-cov-text-${covKey}`);
        if (tTxt) tTxt.textContent = `${formatCount(done)} / ${formatCount(total)} (${pct} %)`;
        const tPct = document.getElementById(`tools-cov-pct-${covKey}`);
        if (tPct) tPct.textContent = `${pct} %`;
    }
}

function _revealAnalysisProgressCard(taskCode) {
    const cfg = ANALYSIS_PROGRESS_CARDS[taskCode];
    if (!cfg) return;
    const card = document.getElementById(cfg.cardId);
    if (card) card.classList.remove('hidden');
    const titleEl = document.getElementById(cfg.titleId);
    if (titleEl) titleEl.textContent = 'Analyse';
}

function _syncAnalysisProgressCard(taskCode, cov) {
    const cfg = ANALYSIS_PROGRESS_CARDS[taskCode];
    if (!cfg || !cov) return;
    const barEl = document.getElementById(cfg.barId);
    if (!barEl) return;

    const total = Number(cov.total || 0);
    const done = Number(cov.done || 0);
    const pct = Number(cov.percent || 0);
    const isRunning = Boolean(latestPipelineState && latestPipelineState.is_running && latestPipelineState.active_task === taskCode);
    const isFinished = !isRunning && (pct >= 100 || (total > 0 && done >= total));

    barEl.style.width = `${pct}%`;
    const pctEl = document.getElementById(cfg.pctId);
    if (pctEl) pctEl.textContent = `${pct} %`;
    const labelEl = document.getElementById(cfg.labelId);
    if (labelEl) labelEl.innerHTML = `${formatCount(done)} / ${formatCount(total)}<br><span class="font-semibold opacity-75">fichiers analysés</span>`;
    const titleEl = document.getElementById(cfg.titleId);
    if (titleEl) titleEl.textContent = isFinished ? 'Analyse terminée' : ((isRunning || (total > 0 && done > 0)) ? 'Analyse' : 'Prêt pour analyse');

    const card = document.getElementById(cfg.cardId);
    if (card) card.classList.toggle('hidden', !isRunning && (isFinished || total === 0));
}

async function loadStats() {
    const res = await fetch('/api/stats');
    if (!res.ok) return;
    const d = await res.json();
    const stInd = document.getElementById('st-indexed');
    if (stInd) stInd.textContent = formatCount(d.indexed || 0);
    const gbEl = document.getElementById('st-gb');
    if (gbEl && d.total_gb !== undefined) gbEl.textContent = String(d.total_gb).replace('.', ',');

    const toolsPill = document.getElementById('tools-summary-pill');
    const nb = Number(d.indexed || 0);
    const gbStr = String(d.total_gb ?? '0,00').replace('.', ',');
    if (toolsPill) toolsPill.textContent = `${formatCount(nb)} média${nb > 1 ? 's' : ''} · ${gbStr} Go`;

    const statsPill = document.getElementById('stats-summary-pill');
    if (statsPill) statsPill.textContent = `${formatCount(nb)} média${nb > 1 ? 's' : ''} · ${gbStr} Go`;
    const kpiInd = document.getElementById('stats-kpi-indexed');
    if (kpiInd) kpiInd.textContent = formatCount(nb);
    const kpiGb = document.getElementById('stats-kpi-gb');
    if (kpiGb) kpiGb.textContent = `${gbStr} Go`;
    const kpiFav = document.getElementById('stats-kpi-favorites');
    if (kpiFav) kpiFav.textContent = formatCount(d.favorites || 0);
    const kpiPer = document.getElementById('stats-kpi-persons');
    if (kpiPer) kpiPer.textContent = formatCount(d.persons || 0);
    const kpiTr = document.getElementById('stats-kpi-trash');
    if (kpiTr) kpiTr.textContent = formatCount(d.trashed || 0);
    if (typeof renderStatsCoverage === 'function') renderStatsCoverage(d);

    const stDups = document.getElementById('st-dups');
    if (stDups) stDups.textContent = formatCount(d.duplicates || 0);
    const dupsBan = document.getElementById('dups-count-banner');
    if (dupsBan) dupsBan.textContent = formatCount(d.duplicates || 0);

    const simCount = d.similar_count !== undefined ? d.similar_count : 0;
    const stSims = document.getElementById('st-sims');
    if (stSims) stSims.textContent = formatCount(simCount);
    const simsBan = document.getElementById('sims-count-banner');
    if (simsBan) simsBan.textContent = formatCount(simCount);

    const toolsOcr = document.getElementById('tools-ocr-count');
    if (toolsOcr) toolsOcr.textContent = formatCount(d.ocr_count || 0);
    const toolsPersons = document.getElementById('tools-persons-count');
    if (toolsPersons) toolsPersons.textContent = formatCount(d.persons || 0);

    const mm = document.getElementById('st-missing-meta');
    if (mm && d.missing_meta !== undefined) mm.textContent = formatCount(d.missing_meta);
    const mmPill = document.getElementById('tools-missing-meta-pill');
    if (mmPill) mmPill.classList.toggle('text-amber-400', Number(d.missing_meta || 0) > 0);

    if (d.coverage) {
        Object.entries(ANALYSIS_PROGRESS_CARDS).forEach(([taskCode, cfg]) => {
            _syncAnalysisProgressCard(taskCode, d.coverage[cfg.covKey]);
        });
        ['dedup', 'similar', 'ocr', 'clip', 'faces'].forEach(covKey => {
            const cov = d.coverage[covKey];
            if (!cov) return;
            const done = Number(cov.done || 0);
            const total = Number(cov.total || 0);
            const pct = Number(cov.percent || 0);
            const barEl = document.getElementById(`tools-cov-bar-${covKey}`);
            if (barEl) barEl.style.width = `${pct}%`;
            const txtEl = document.getElementById(`tools-cov-text-${covKey}`);
            if (txtEl) txtEl.textContent = `${formatCount(done)} / ${formatCount(total)} (${pct} %)`;
            const pctEl = document.getElementById(`tools-cov-pct-${covKey}`);
            if (pctEl) pctEl.textContent = `${pct} %`;
        });
    }
}

async function toggleNotificationsPopover(e) {
    if (e) e.stopPropagation();
    const libPop = document.getElementById('lib-menu-popover');
    const taskPop = document.getElementById('task-popover');
    if (libPop) libPop.classList.add('hidden');
    if (taskPop) taskPop.classList.add('hidden');
    const pop = document.getElementById('notif-popover');
    if (!pop) return;
    pop.classList.toggle('hidden');
    if (!pop.classList.contains('hidden')) {
        await fetch('/api/notifications/clear', {method: 'POST'});
        const dot = document.getElementById('notif-unread-dot');
        if (dot) dot.classList.add('hidden');
    }
}

let _lastNotifTopId = null;

function _statusBadgeSvg(status) {
    if (status === 'success') {
        return '<span class="w-5 h-5 rounded-full bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0 mt-0.5"><svg class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.6" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg></span>';
    }
    if (status === 'error') {
        return '<span class="w-5 h-5 rounded-full bg-rose-500/15 text-rose-500 flex items-center justify-center shrink-0 mt-0.5"><svg class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.6" viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></span>';
    }
    if (status === 'partial') {
        return '<span class="w-5 h-5 rounded-full bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0 mt-0.5"><svg class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.4" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg></span>';
    }
    if (status === 'abandoned') {
        return '<span class="w-5 h-5 rounded-full bg-slate-500/15 text-slate-400 flex items-center justify-center shrink-0 mt-0.5"><svg class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.4" viewBox="0 0 24 24"><line x1="5" y1="12" x2="19" y2="12"/></svg></span>';
    }
    return '<span class="w-5 h-5 rounded-full bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0 mt-0.5"><svg class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.6" viewBox="0 0 24 24"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg></span>';
}

function _formatActivityDateTime(isoStr) {
    if (!isoStr) return '--';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return String(isoStr);
    return d.toLocaleDateString('fr-FR') + ' à ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function _formatActivityDuration(sec) {
    const val = Math.max(0, Number(sec) || 0);
    if (val < 60) return `${val.toFixed(1).replace('.', ',')} s`;
    const total = Math.round(val);
    if (total < 3600) {
        const m = Math.floor(total / 60);
        const s = String(total % 60).padStart(2, '0');
        return `${m} min ${s} s`;
    }
    const h = Math.floor(total / 3600);
    const m = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
    return `${h} h ${m} min`;
}

async function deleteNotification(notifId, e) {
    if (e) e.stopPropagation();
    try {
        const res = await fetch(`/api/notifications/${encodeURIComponent(notifId)}`, {method: 'DELETE'});
        if (res.ok) {
            const d = await res.json();
            renderNotificationsLists(d.notifications || []);
        }
    } catch (_) {}
}

async function clearAllNotifications(e) {
    if (e) e.stopPropagation();
    try {
        const res = await fetch('/api/notifications', {method: 'DELETE'});
        if (res.ok) {
            renderNotificationsLists([]);
        }
    } catch (_) {}
}

async function resumeActivityFromNotif(activityId, notifId, e) {
    if (e) e.stopPropagation();
    const pop = document.getElementById('notif-popover');
    if (pop) pop.classList.add('hidden');
    if (notifId) {
        await deleteNotification(notifId);
    }
    await resumeOrRetryActivity(activityId, e);
}

async function runTaskFromNotif(taskCode, notifId, e) {
    if (e) e.stopPropagation();
    const pop = document.getElementById('notif-popover');
    if (pop) pop.classList.add('hidden');
    if (notifId) {
        await deleteNotification(notifId);
    }
    await runTask(taskCode);
}

function renderNotificationsLists(notifs) {
    const list = Array.isArray(notifs) ? notifs : [];
    const unread = list.some(n => !n.read);
    const dot = document.getElementById('notif-unread-dot');
    if (dot) dot.classList.toggle('hidden', !unread);

    const btnClearAll = document.getElementById('btn-clear-all-notifs');
    if (btnClearAll) btnClearAll.classList.toggle('hidden', list.length === 0);

    const topId = list.length ? list[0].id : null;
    if (topId !== null && topId !== _lastNotifTopId) {
        _lastNotifTopId = topId;
        if (currentTab === 'activities') loadActivitiesHistory();
    }

    const popList = document.getElementById('notif-popover-list');
    if (!popList) return;
    if (!list.length) {
        popList.innerHTML = '<div class="py-4 text-center opacity-60 font-semibold">Aucune activité récente</div>';
        return;
    }

    popList.innerHTML = list.map(n => {
        const badgeSvg = _statusBadgeSvg(n.status);
        const nid = Number(n.id) || 0;
        const aid = Number(n.action_activity_id) || 0;
        const taskCode = n.action_task ? String(n.action_task) : '';
        let actionBtn = '';
        if (aid > 0) {
            actionBtn = `<div class="mt-1.5">
                   <button type="button" onclick="resumeActivityFromNotif(${aid}, ${nid}, event)"
                           class="ui-card hover:bg-[var(--bg-hover)] hover:text-emerald-500 px-3 py-1 rounded-full text-[11px] font-bold inline-flex items-center gap-1.5 transition cursor-pointer">
                       <svg class="w-3 h-3 shrink-0" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
                       <span>${escapeHtml(n.action_label || 'Reprendre')}</span>
                   </button>
               </div>`;
        } else if (taskCode) {
            actionBtn = `<div class="mt-1.5">
                   <button type="button" onclick="runTaskFromNotif(decodeURIComponent('${encodeSafeArg(taskCode)}'), ${nid}, event)"
                           class="ui-card hover:bg-[var(--bg-hover)] hover:text-sky-500 px-3 py-1 rounded-full text-[11px] font-bold inline-flex items-center gap-1.5 transition cursor-pointer">
                       <svg class="w-3 h-3 shrink-0" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                       <span>${escapeHtml(n.action_label || 'Analyser')}</span>
                   </button>
               </div>`;
        }
        return `
        <div class="ui-pill rounded-2xl p-2.5 flex items-start justify-between gap-2">
            <div class="flex items-start gap-2.5 min-w-0 flex-1">
                ${badgeSvg}
                <div class="min-w-0">
                    <div class="font-extrabold text-xs truncate">${escapeHtml(n.title)}</div>
                    <div class="text-[11px] opacity-70 mt-0.5 break-words">${escapeHtml(n.detail)}</div>
                    ${actionBtn}
                </div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
                <span class="text-[10px] font-mono opacity-60">${escapeHtml(n.time)}</span>
                <button type="button" onclick="deleteNotification(${nid}, event)" title="Effacer la notification"
                        class="w-5 h-5 rounded-full hover:bg-[var(--bg-hover)] hover:text-rose-500 flex items-center justify-center text-[11px] font-extrabold opacity-55 hover:opacity-100 transition cursor-pointer">✕</button>
            </div>
        </div>`;
    }).join('');
}

let _settingsSubpage = 'hub';
const _SETTINGS_SUBPAGES = ['hub', 'appearance', 'region', 'takeout', 'hardware', 'ai', 'maintenance'];

function _syncSettingsHubSummaries() {
    const appPill = document.getElementById('settings-hub-appearance-pill');
    if (appPill) {
        const themeMap = { light: 'Clair', dark: currentUiOled ? 'Noir OLED' : 'Sombre', system: 'Système' };
        const styleLbl = currentUiStyle === 'solid' ? 'Solide' : (currentUiStyle === 'glass' ? 'Glass' : 'Cristal');
        appPill.textContent = `${themeMap[currentUiThemeMode] || 'Clair'} · ${styleLbl}`;
    }

    const regPill = document.getElementById('settings-hub-region-pill');
    if (regPill) {
        const langEl = document.getElementById('settings-lang');
        const langLbl = langEl?.value === 'en' ? 'English' : 'Français';
        const onlineCount = [
            isOnlineMapEnabled(),
            isOnlineTranslateEnabled(),
            isOnlineUpdatesEnabled(),
        ].filter(Boolean).length;
        const netLbl = onlineCount > 0 ? `${onlineCount} opt. en ligne` : '100 % hors-ligne';
        regPill.textContent = `${langLbl} · ${netLbl}`;
    }
    const modeBadge = document.getElementById('settings-online-mode-badge');
    if (modeBadge) {
        const activeOpts = [];
        if (isOnlineMapEnabled()) activeOpts.push('Carte');
        if (isOnlineTranslateEnabled()) activeOpts.push('Traduction');
        if (isOnlineUpdatesEnabled()) activeOpts.push('MÀJ');
        modeBadge.textContent = activeOpts.length ? `En ligne : ${activeOpts.join(', ')}` : '100 % hors-ligne';
    }

    const takeoutPill = document.getElementById('settings-hub-takeout-pill');
    if (takeoutPill) {
        const exifText = (document.getElementById('settings-exiftool-badge')?.textContent || '').trim();
        takeoutPill.textContent = exifText ? `ExifTool : ${exifText}` : 'Takeout';
    }

    const hwPill = document.getElementById('settings-hub-hardware-pill');
    if (hwPill) {
        const gpuMap = { auto: 'Auto', cuda: 'CUDA', directml: 'DirectML', cpu: 'CPU' };
        const perfMap = { eco: 'Éco', balanced: 'Équilibrée', max: 'Maximale' };
        hwPill.textContent = `${gpuMap[currentGpuMode] || 'Auto'} · ${perfMap[currentPerfProfile] || 'Équilibrée'}`;
    }

    const aiPill = document.getElementById('settings-hub-ai-pill');
    if (aiPill) {
        const mods = Array.isArray(_aiModulesCache) ? _aiModulesCache : [];
        if (mods.length > 0) {
            const ready = mods.filter(m => m.status === 'ready').length;
            aiPill.textContent = `${ready}/${mods.length} prêts`;
        } else {
            aiPill.textContent = 'Modules IA';
        }
    }
}

function openSettingsSubpage(page = 'hub') {
    const valid = _SETTINGS_SUBPAGES.includes(page) ? page : 'hub';
    _settingsSubpage = valid;
    const hub = document.getElementById('settings-hub-view');
    if (hub) hub.classList.toggle('hidden', valid !== 'hub');
    _SETTINGS_SUBPAGES.filter(p => p !== 'hub').forEach(p => {
        const el = document.getElementById(`settings-subpage-${p}`);
        if (el) el.classList.toggle('hidden', valid !== p);
    });
    const scroller = document.getElementById('main-scroll-container');
    if (scroller) scroller.scrollTop = 0;
    _syncSettingsPowerBar(0);
    _syncTopbarDetailPill();
    _syncSettingsHubSummaries();
    if (valid === 'region' && typeof loadSettingsCategories === 'function') loadSettingsCategories();
    if (valid === 'takeout' && typeof loadExifToolStatus === 'function') loadExifToolStatus(false);
    if (valid === 'hardware') {
        if (typeof loadHardwareInfo === 'function') loadHardwareInfo(false);
        if (typeof loadFFmpegStatus === 'function') loadFFmpegStatus(false);
    }
    if (valid === 'ai' && typeof loadAiModulesStatus === 'function') loadAiModulesStatus();
}

let _activitiesErrorsData = null;
let _activitiesErrorFilter = 'all';
let _activitiesConsoleOpen = false;
let _activitiesSubpage = 'hub';

function openActivitiesSubpage(page = 'hub') {
    const valid = ['hub', 'corrupted', 'history', 'errors', 'takeout'].includes(page) ? page : 'hub';
    _activitiesSubpage = valid;
    const hub = document.getElementById('activities-hub-view');
    const subCorrupted = document.getElementById('activities-subpage-corrupted');
    const subHistory = document.getElementById('activities-subpage-history');
    const subErrors = document.getElementById('activities-subpage-errors');
    const subTakeout = document.getElementById('activities-subpage-takeout');
    if (hub) hub.classList.toggle('hidden', valid !== 'hub');
    if (subCorrupted) subCorrupted.classList.toggle('hidden', valid !== 'corrupted');
    if (subHistory) subHistory.classList.toggle('hidden', valid !== 'history');
    if (subErrors) subErrors.classList.toggle('hidden', valid !== 'errors');
    if (subTakeout) subTakeout.classList.toggle('hidden', valid !== 'takeout');
    const scroller = document.getElementById('main-scroll-container');
    if (scroller) scroller.scrollTop = 0;
    if (valid === 'corrupted' || valid === 'errors') loadActivitiesErrors();
    if (valid === 'history') loadActivitiesHistory();
    if (valid === 'takeout') loadActivitiesTakeout();
}

async function loadActivitiesHistory() {
    try {
        const res = await fetch('/api/activities');
        if (res.ok) {
            const d = await res.json();
            renderActivitiesHistory(d.activities || []);
        }
    } catch (_) {}
    loadActivitiesErrors();
    loadActivitiesTakeout();
}

async function loadActivitiesTakeout() {
    try {
        const res = await fetch('/api/activities/takeout');
        if (!res.ok) return;
        const d = await res.json();
        renderActivitiesTakeout(d.zips || []);
    } catch (_) {}
}

function renderActivitiesTakeout(zips) {
    const list = Array.isArray(zips) ? zips : [];
    const doneCnt = list.filter(z => z.status === 'DONE').length;
    const failedCnt = list.length - doneCnt;

    const hubCntEl = document.getElementById('act-takeout-hub-count');
    if (hubCntEl) {
        hubCntEl.textContent = failedCnt > 0 ? `${doneCnt}/${list.length} · ${failedCnt} échec${failedCnt > 1 ? 's' : ''}` : String(list.length);
        hubCntEl.className = failedCnt > 0
            ? 'ui-pill px-2.5 py-0.5 rounded-full text-[11px] font-extrabold text-amber-400'
            : 'ui-pill px-2.5 py-0.5 rounded-full text-[11px] font-extrabold';
    }
    const sumEl = document.getElementById('act-takeout-summary');
    if (sumEl) {
        sumEl.textContent = list.length ? `${doneCnt} réussie(s) · ${failedCnt} incomplète(s)` : '0';
    }
    const retryAllBtn = document.getElementById('act-takeout-retry-failed-btn');
    if (retryAllBtn) retryAllBtn.classList.toggle('hidden', failedCnt === 0);
    const clearBtn = document.getElementById('btn-clear-takeout-history');
    if (clearBtn) clearBtn.classList.toggle('hidden', list.length === 0);

    const box = document.getElementById('activities-takeout-list');
    if (!box) return;
    if (!list.length) {
        box.innerHTML = `<div class="ui-pill rounded-2xl p-4 text-center text-xs font-semibold opacity-60">Aucune archive Google Takeout enregistrée pour cette bibliothèque.</div>`;
        return;
    }

    box.innerHTML = list.map(z => {
        const isDone = z.status === 'DONE';
        const isExtracted = z.status === 'EXTRACTED';
        const badgeCls = isDone ? 'text-emerald-500' : (isExtracted ? 'text-amber-500' : 'text-rose-500');
        const badgeLbl = isDone ? 'Terminé' : (isExtracted ? 'Incomplet' : (z.status || 'Échec'));
        const sizeMb = (Number(z.extracted_bytes || 0) / (1024 * 1024)).toFixed(1);
        const dtTxt = z.updated_at ? _formatActivityDateTime(z.updated_at) : '--';
        const encodedZp = encodeURIComponent(z.zip_path || '');
        const actionBtn = z.exists
            ? `<button type="button" onclick="retryTakeoutZip(decodeURIComponent('${encodedZp}'))"
                       class="ui-card hover:bg-[var(--bg-hover)] ${isDone ? 'hover:text-sky-400' : 'hover:text-emerald-500'} px-3 py-1 rounded-full text-[11px] font-bold inline-flex items-center gap-1.5 transition cursor-pointer shrink-0">
                   <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
                   <span>${isDone ? 'Réimporter' : 'Relancer'}</span>
               </button>`
            : `<span class="text-[10px] font-semibold opacity-50 shrink-0">Introuvable sur disque</span>`;

        return `
        <div class="ui-pill rounded-2xl p-3.5 flex items-center justify-between gap-3">
            <div class="min-w-0 flex-1 space-y-0.5">
                <div class="flex flex-wrap items-center gap-2">
                    <span class="font-extrabold text-xs truncate">${escapeHtml(z.name || z.zip_path)}</span>
                    <span class="ui-card px-2 py-0.5 rounded-full text-[10px] font-extrabold ${badgeCls}">${badgeLbl}</span>
                </div>
                <div class="text-[10px] font-mono opacity-55 truncate" title="${escapeHtml(z.zip_path)}">${escapeHtml(z.zip_path)}</div>
                <div class="text-[10px] opacity-60 font-semibold">${escapeHtml(dtTxt)} · ${sizeMb} Mo extraits</div>
            </div>
            <div class="flex items-center gap-2 shrink-0">
                ${actionBtn}
                <button type="button" onclick="deleteTakeoutHistoryEntry(decodeURIComponent('${encodedZp}'))" title="Supprimer de l'historique"
                        class="w-6 h-6 rounded-full hover:bg-[var(--bg-hover)] hover:text-rose-500 flex items-center justify-center text-xs font-extrabold opacity-55 hover:opacity-100 transition cursor-pointer shrink-0">✕</button>
            </div>
        </div>`;
    }).join('');
}

async function retryTakeoutZip(zipPath) {
    try {
        const res = await fetch('/api/activities/takeout/retry', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ zip_path: zipPath || '' }),
        });
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            showAppToast(err.detail || "Impossible de relancer cette archive.", 'error');
            return;
        }
        const taskPop = document.getElementById('task-popover');
        if (taskPop) taskPop.classList.remove('hidden');
        if (typeof triggerPipelinePollSoon === 'function') triggerPipelinePollSoon(80);
    } catch (_) {}
}

async function deleteTakeoutHistoryEntry(zipPath) {
    try {
        const res = await fetch(`/api/activities/takeout?zip_path=${encodeURIComponent(zipPath || '')}`, { method: 'DELETE' });
        if (res.ok) {
            const d = await res.json();
            renderActivitiesTakeout(d.zips || []);
        }
    } catch (_) {}
}

async function clearTakeoutHistory() {
    try {
        const res = await fetch('/api/activities/takeout', { method: 'DELETE' });
        if (res.ok) renderActivitiesTakeout([]);
    } catch (_) {}
}

async function loadActivitiesErrors() {
    try {
        const res = await fetch('/api/activities/errors');
        if (!res.ok) return;
        _activitiesErrorsData = await res.json();
        renderActivitiesErrors();
    } catch (_) {}
}

function setActivitiesErrorFilter(filterKey) {
    _activitiesErrorFilter = ['all', 'failed', 'nometa', 'history'].includes(filterKey) ? filterKey : 'all';
    ['all', 'failed', 'nometa', 'history'].forEach(k => {
        const btn = document.getElementById(`act-err-tab-${k}`);
        if (!btn) return;
        btn.classList.toggle('nav-item-active', k === _activitiesErrorFilter);
        btn.classList.toggle('ui-pill', k !== _activitiesErrorFilter);
    });
    renderActivitiesErrors();
}

function _buildConsolidatedActivityErrorRows() {
    const data = _activitiesErrorsData || {};
    const resolvedSet = new Set(Array.isArray(data.resolved_keys) ? data.resolved_keys : []);
    const rows = [];
    const seen = new Set();

    const pushRow = (row) => {
        const key = `${row.kind}|${row.path || ''}|${row.reason || ''}`;
        if (seen.has(key) || resolvedSet.has(key)) return;
        seen.add(key);
        row.error_key = key;
        rows.push(row);
    };

    const live = data.live || {};
    (live.failed_files || []).forEach(f => {
        pushRow({
            kind: 'failed',
            badge: 'Erreur en direct',
            badgeCls: 'bg-rose-500/15 text-rose-400',
            name: f.name || (String(f.path || '').split(/[\\/]/).pop()) || 'Fichier',
            path: f.path || '',
            reason: f.reason || 'Erreur inconnue',
            source: live.current_step || live.active_task || 'Tâche en cours',
        });
    });

    (live.missing_meta_files || []).forEach(p => {
        const s = String(p || '');
        pushRow({
            kind: 'nometa',
            badge: 'Métadonnées manquantes',
            badgeCls: 'bg-amber-500/15 text-amber-400',
            name: s.split(/[\\/]/).pop() || s,
            path: s,
            reason: 'Aucune date trouvée (JSON / EXIF / nom de fichier)',
            source: live.current_step || 'Import Takeout',
        });
    });

    (data.db_errors || []).forEach(f => {
        pushRow({
            kind: 'failed',
            badge: 'Erreur fichier',
            badgeCls: 'bg-rose-500/15 text-rose-400',
            name: f.name || 'Fichier',
            path: f.path || f.source_path || '',
            reason: f.reason || 'Erreur lors du traitement',
            source: 'Base bibliothèque',
        });
    });

    (data.db_missing_meta || []).forEach(f => {
        pushRow({
            kind: 'nometa',
            badge: 'Métadonnées manquantes',
            badgeCls: 'bg-amber-500/15 text-amber-400',
            name: f.name || 'Fichier',
            path: f.path || f.source_path || '',
            reason: f.reason || 'Aucune métadonnée exploitable',
            source: 'Inclassables',
        });
    });

    (data.history_errors || []).forEach(h => {
        const when = h.finished_at ? _formatActivityDateTime(h.finished_at) : '';
        const srcLabel = `${h.title || 'Activité'}${when ? ' · ' + when : ''}`;
        const fList = Array.isArray(h.failed_files) ? h.failed_files : [];
        if (fList.length) {
            fList.forEach(f => {
                pushRow({
                    kind: 'history',
                    badge: h.status === 'error' ? 'Échec tâche' : 'Fichier ignoré',
                    badgeCls: h.status === 'error' ? 'bg-rose-500/15 text-rose-400' : 'bg-amber-500/15 text-amber-400',
                    name: f.name || (String(f.path || '').split(/[\\/]/).pop()) || 'Fichier',
                    path: f.path || '',
                    reason: f.reason || h.reason || 'Non traité',
                    source: srcLabel,
                });
            });
        } else if (h.reason || h.failed_count > 0) {
            pushRow({
                kind: 'history',
                badge: h.status === 'error' ? 'Tâche en erreur' : 'Tâche partielle',
                badgeCls: h.status === 'error' ? 'bg-rose-500/15 text-rose-400' : 'bg-amber-500/15 text-amber-400',
                name: h.title || 'Activité',
                path: h.library_name || '',
                reason: h.reason || `${h.failed_count} élément(s) non traité(s)`,
                source: srcLabel,
            });
        }
    });

    return rows;
}

let _renderedCorruptedRows = [];
let _corruptScanPollTimer = null;

async function startCorruptedVideosAudit() {
    const btn = document.getElementById('act-corrupted-scan-btn');
    const stEl = document.getElementById('act-corrupted-scan-status');
    if (btn) btn.disabled = true;
    try {
        const res = await fetch('/api/activities/corrupted/scan', { method: 'POST' });
        if (!res.ok) return;
        const d = await res.json();
        if (stEl) {
            stEl.classList.remove('hidden');
            stEl.textContent = 'Analyse d\'intégrité des vidéos en cours…';
        }
        if (d.status === 'ok') {
            if (stEl) stEl.textContent = `Analyse terminée : ${d.checked || 0} vidéo(s) vérifiée(s), ${d.corrupted_found || 0} problème(s) détecté(s).`;
            if (btn) btn.disabled = false;
            await loadActivitiesErrors();
            loadStats();
            return;
        }
        if (_corruptScanPollTimer) clearInterval(_corruptScanPollTimer);
        _corruptScanPollTimer = setInterval(async () => {
            try {
                const sRes = await fetch('/api/activities/corrupted/scan');
                if (!sRes.ok) return;
                const sd = await sRes.json();
                if (stEl) {
                    const tot = sd.total || 0;
                    const chk = sd.checked || 0;
                    if (sd.running) {
                        stEl.classList.remove('hidden');
                        stEl.textContent = `Vérification des vidéos : ${chk} / ${tot} (${sd.corrupted_found || 0} corrompue(s))…`;
                    } else {
                        stEl.classList.remove('hidden');
                        stEl.textContent = `Analyse terminée : ${chk} vidéo(s) vérifiée(s), ${sd.corrupted_found || 0} problème(s) détecté(s).`;
                    }
                }
                if (!sd.running) {
                    clearInterval(_corruptScanPollTimer);
                    _corruptScanPollTimer = null;
                    if (btn) btn.disabled = false;
                    await loadActivitiesErrors();
                    loadStats();
                }
            } catch (_) {}
        }, 1000);
    } catch (_) {
        if (btn) btn.disabled = false;
    }
}

async function corruptedMediaAction(action, idx = -1) {
    const body = { action };
    if (action !== 'ignore_all') {
        const row = _renderedCorruptedRows[idx];
        if (!row || !row.path) return;
        if (action === 'delete' && !(await showAppConfirm(`Supprimer définitivement ce fichier corrompu ?\n${row.name}`, { title: 'Suppression définitive', confirmLabel: 'Supprimer', danger: true }))) {
            return;
        }
        body.path = row.path;
    }
    try {
        const res = await fetch('/api/activities/corrupted/action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        if (res.ok) {
            await loadActivitiesErrors();
            loadStats();
        }
    } catch (_) {}
}

function renderActivitiesCorruptedFiles() {
    const listEl = document.getElementById('activities-corrupted-list');
    const cntEl = document.getElementById('act-corrupted-count');
    if (!listEl) return;
    const data = _activitiesErrorsData || {};
    const rows = (data.unreadable_media || []).map(f => ({
        name: f.name || (String(f.path || '').split(/[\\/]/).pop()) || 'Fichier',
        path: f.path || '',
        reason: f.reason || 'Fichier corrompu, tronqué ou incomplet',
        kindLabel: f.media_kind === 'video' ? 'Vidéo' : 'Image',
    }));
    _renderedCorruptedRows = rows.slice(0, 200);
    if (cntEl) cntEl.textContent = String(rows.length);
    const hubCntEl = document.getElementById('act-corrupted-hub-count');
    if (hubCntEl) hubCntEl.textContent = String(rows.length);
    const ignAllBtn = document.getElementById('act-corrupted-ignore-all-btn');
    if (ignAllBtn) ignAllBtn.classList.toggle('hidden', rows.length === 0);
    if (!rows.length) {
        listEl.innerHTML = `<div class="ui-pill rounded-2xl p-4 text-center text-xs font-semibold opacity-60">Aucun fichier corrompu, tronqué ou incomplet détecté.</div>`;
        return;
    }
    listEl.innerHTML = _renderedCorruptedRows.map((r, idx) => `
        <div class="ui-pill rounded-2xl px-3.5 py-2.5 flex flex-wrap items-start justify-between gap-2.5 text-xs">
            <div class="min-w-0 flex-1 space-y-0.5">
                <div class="flex flex-wrap items-center gap-2">
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-rose-500/15 text-rose-400 shrink-0">${escapeHtml(r.kindLabel)}</span>
                    <span class="font-extrabold truncate">${escapeHtml(r.name)}</span>
                </div>
                ${r.path ? `<div class="font-mono text-[10px] opacity-65 truncate select-text" title="${escapeHtml(r.path)}">${escapeHtml(r.path)}</div>` : ''}
                <div class="text-[11px] font-semibold opacity-85">${escapeHtml(r.reason)}</div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
                <button type="button" onclick="corruptedMediaAction('ignore', ${idx})" class="ui-card hover:bg-[var(--bg-hover)] hover:text-amber-400 px-2.5 py-1 rounded-full text-[10px] font-bold transition cursor-pointer">
                    Ignorer
                </button>
                <button type="button" onclick="corruptedMediaAction('delete', ${idx})" class="ui-card hover:bg-[var(--bg-hover)] hover:text-rose-400 px-2.5 py-1 rounded-full text-[10px] font-bold transition cursor-pointer">
                    Supprimer
                </button>
            </div>
        </div>
    `).join('');
}

let _renderedActivityErrorRows = [];

function renderActivitiesErrorsHistory() {
    const listEl = document.getElementById('activities-errors-history-list');
    const cntEl = document.getElementById('act-err-history-count');
    const clearBtn = document.getElementById('act-btn-clear-err-history');
    if (!listEl) return;
    const resolved = Array.isArray(_activitiesErrorsData?.resolved_errors) ? _activitiesErrorsData.resolved_errors : [];
    if (cntEl) cntEl.textContent = String(resolved.length);
    if (clearBtn) clearBtn.classList.toggle('hidden', resolved.length === 0);
    if (!resolved.length) {
        listEl.innerHTML = `<div class="ui-pill rounded-2xl p-4 text-center text-xs font-semibold opacity-60">Aucune erreur corrigée ou ignorée pour le moment.</div>`;
        return;
    }
    listEl.innerHTML = resolved.slice(0, 250).map((r, idx) => {
        const isFixed = r.resolution === 'fixed';
        const badgeCls = isFixed ? 'bg-emerald-500/15 text-emerald-400' : 'ui-card opacity-75';
        const badgeTxt = isFixed ? 'Corrigée' : 'Ignorée';
        const dtTxt = r.resolved_at ? _formatActivityDateTime(r.resolved_at) : '';
        return `
        <div class="ui-pill rounded-2xl px-3.5 py-2.5 flex flex-wrap items-start justify-between gap-2.5 text-xs">
            <div class="min-w-0 flex-1 space-y-0.5">
                <div class="flex flex-wrap items-center gap-2">
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 ${badgeCls}">${badgeTxt}</span>
                    <span class="font-extrabold truncate">${escapeHtml(r.name || 'Fichier')}</span>
                    ${dtTxt ? `<span class="text-[10px] opacity-55">${escapeHtml(dtTxt)}</span>` : ''}
                </div>
                ${r.path ? `<div class="font-mono text-[10px] opacity-65 truncate select-text" title="${escapeHtml(r.path)}">${escapeHtml(r.path)}</div>` : ''}
                ${r.reason ? `<div class="text-[11px] font-semibold opacity-75">${escapeHtml(r.reason)}</div>` : ''}
            </div>
            <button type="button" onclick="restoreResolvedActivityError(${idx})" class="ui-card hover:bg-[var(--bg-hover)] px-2.5 py-1 rounded-full text-[10px] font-bold transition cursor-pointer shrink-0">
                Rétablir
            </button>
        </div>`;
    }).join('');
}

async function resolveActivityErrorItem(idx, action) {
    const item = _renderedActivityErrorRows[idx];
    if (!item) return;
    if (action === 'fix' && item.kind === 'nometa') {
        try {
            await fetch('/api/metadata/retry_recovery', { method: 'POST' });
        } catch (_) {}
    }
    try {
        const res = await fetch('/api/activities/errors/resolve', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, items: [item] }),
        });
        if (res.ok) {
            if (typeof showAppToast === 'function') {
                showAppToast(action === 'fix' ? 'Erreur marquée comme corrigée.' : 'Erreur ignorée et archivée.', 'success');
            }
            await loadActivitiesErrors();
        }
    } catch (_) {}
}

async function ignoreAllVisibleActivityErrors() {
    if (!_renderedActivityErrorRows.length) return;
    try {
        const res = await fetch('/api/activities/errors/resolve', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'ignore', items: _renderedActivityErrorRows }),
        });
        if (res.ok) {
            if (typeof showAppToast === 'function') {
                showAppToast(`${_renderedActivityErrorRows.length} erreur(s) archivée(s) dans l'historique.`, 'success');
            }
            await loadActivitiesErrors();
        }
    } catch (_) {}
}

async function restoreResolvedActivityError(idx) {
    const resolved = Array.isArray(_activitiesErrorsData?.resolved_errors) ? _activitiesErrorsData.resolved_errors : [];
    const item = resolved[idx];
    if (!item) return;
    try {
        const res = await fetch('/api/activities/errors/resolve', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'restore', items: [item] }),
        });
        if (res.ok) await loadActivitiesErrors();
    } catch (_) {}
}

async function clearResolvedActivityErrorsHistory() {
    try {
        const res = await fetch('/api/activities/errors/resolve', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'clear_history', items: [] }),
        });
        if (res.ok) await loadActivitiesErrors();
    } catch (_) {}
}

function renderActivitiesErrors() {
    renderActivitiesCorruptedFiles();
    renderActivitiesErrorsHistory();
    const listEl = document.getElementById('activities-errors-list');
    if (!listEl) return;
    const data = _activitiesErrorsData || {};
    const rows = _buildConsolidatedActivityErrorRows();

    const failedCount = rows.filter(r => r.kind === 'failed').length;
    const noMetaCount = rows.filter(r => r.kind === 'nometa').length;

    const cntFailEl = document.getElementById('act-err-count-failed');
    if (cntFailEl) cntFailEl.textContent = `${failedCount} erreur${failedCount > 1 ? 's' : ''}`;
    const cntNoMetaEl = document.getElementById('act-err-count-nometa');
    if (cntNoMetaEl) cntNoMetaEl.textContent = `${noMetaCount} sans métadonnée${noMetaCount > 1 ? 's' : ''}`;
    const hubErrCntEl = document.getElementById('act-errors-hub-count');
    if (hubErrCntEl) hubErrCntEl.textContent = String(rows.length);
    const retryBtn = document.getElementById('act-btn-retry-nometa');
    if (retryBtn) retryBtn.classList.toggle('hidden', noMetaCount === 0);

    const q = (document.getElementById('act-errors-search')?.value || '').trim().toLowerCase();
    const filtered = rows.filter(r => {
        if (_activitiesErrorFilter !== 'all' && r.kind !== _activitiesErrorFilter) return false;
        if (q) {
            const hay = `${r.name} ${r.path} ${r.reason} ${r.source}`.toLowerCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });

    _renderedActivityErrorRows = filtered.slice(0, 250);
    const ignoreAllBtn = document.getElementById('act-btn-ignore-all');
    if (ignoreAllBtn) ignoreAllBtn.classList.toggle('hidden', _renderedActivityErrorRows.length === 0);

    if (!_renderedActivityErrorRows.length) {
        listEl.innerHTML = `<div class="ui-pill rounded-2xl p-5 text-center text-xs font-semibold opacity-60">${
            rows.length ? 'Aucun résultat pour ce filtre.' : 'Aucune erreur ou fichier non traité détecté.'
        }</div>`;
        return;
    }

    listEl.innerHTML = _renderedActivityErrorRows.map((r, idx) => `
        <div class="ui-pill rounded-2xl px-3.5 py-2.5 flex flex-wrap items-start justify-between gap-2.5 text-xs">
            <div class="min-w-0 flex-1 space-y-0.5">
                <div class="flex flex-wrap items-center gap-2">
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 ${r.badgeCls}">${escapeHtml(r.badge)}</span>
                    <span class="font-extrabold truncate">${escapeHtml(r.name)}</span>
                </div>
                ${r.path ? `<div class="font-mono text-[10px] opacity-65 truncate select-text" title="${escapeHtml(r.path)}">${escapeHtml(r.path)}</div>` : ''}
                <div class="text-[11px] font-semibold opacity-85">${escapeHtml(r.reason)}</div>
                ${r.source ? `<div class="text-[10px] font-bold opacity-55">${escapeHtml(r.source)}</div>` : ''}
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
                <button type="button" onclick="resolveActivityErrorItem(${idx}, 'fix')" class="ui-card hover:bg-[var(--bg-hover)] hover:text-emerald-400 px-2.5 py-1 rounded-full text-[10px] font-bold transition cursor-pointer">
                    Corriger
                </button>
                <button type="button" onclick="resolveActivityErrorItem(${idx}, 'ignore')" class="ui-card hover:bg-[var(--bg-hover)] hover:text-amber-400 px-2.5 py-1 rounded-full text-[10px] font-bold transition cursor-pointer">
                    Ignorer
                </button>
            </div>
        </div>
    `).join('');
}

async function copyActivitiesConsole() {
    const logs = Array.isArray(latestPipelineState?.logs) ? latestPipelineState.logs : [];
    if (!logs.length) return;
    try {
        await navigator.clipboard.writeText(logs.join('\n'));
        if (typeof showAppToast === 'function') showAppToast('Logs de la console copiés.', 'success');
    } catch (_) {}
}

async function copyActivitiesErrorsReport() {
    const rows = _buildConsolidatedActivityErrorRows();
    if (!rows.length) {
        if (typeof showAppToast === 'function') showAppToast('Aucune erreur à copier.', 'info');
        return;
    }
    const text = rows.map(r => `[${r.badge}] ${r.name} | ${r.path} | ${r.reason} (${r.source})`).join('\n');
    try {
        await navigator.clipboard.writeText(text);
        if (typeof showAppToast === 'function') showAppToast(`${rows.length} entrée(s) d'erreur copiées.`, 'success');
    } catch (_) {}
}

async function retryMissingMetadataFromActivities() {
    const btn = document.getElementById('act-btn-retry-nometa');
    if (btn) btn.disabled = true;
    try {
        const res = await fetch('/api/metadata/retry_recovery', { method: 'POST' });
        if (res.ok) {
            const d = await res.json();
            if (typeof showAppToast === 'function') {
                showAppToast(`Récupération : ${d.repaired || 0} corrigé(s), ${d.still_missing || 0} restant(s).`, 'success');
            }
            await loadActivitiesErrors();
            loadStats();
        }
    } catch (_) {} finally {
        if (btn) btn.disabled = false;
    }
}

function toggleActivitiesLiveConsole(forceOpen = null) {
    _activitiesConsoleOpen = typeof forceOpen === 'boolean' ? forceOpen : !_activitiesConsoleOpen;
    const panel = document.getElementById('activities-live-console-panel');
    if (panel) panel.classList.toggle('hidden', !_activitiesConsoleOpen);
    const btn = document.getElementById('act-current-console-btn');
    if (btn) {
        btn.classList.toggle('nav-item-active', _activitiesConsoleOpen);
        btn.classList.toggle('ui-pill', !_activitiesConsoleOpen);
    }
    if (_activitiesConsoleOpen) {
        renderActivitiesLivePanels(latestPipelineState);
    }
}

function onActivitiesConsoleFilterChanged() {
    renderActivitiesLivePanels(latestPipelineState);
}

function renderActivitiesLivePanels(st) {
    const consolePanel = document.getElementById('activities-live-console-panel');
    const consoleBox = document.getElementById('activities-console-box');
    const consoleCount = document.getElementById('act-console-count');
    const logs = Array.isArray(st?.logs) ? st.logs : [];
    const hasActive = Boolean(st && _resolvePipelineVisualState(st) !== 'idle');
    if (consolePanel) consolePanel.classList.toggle('hidden', !(hasActive && _activitiesConsoleOpen));
    if (consoleCount) consoleCount.textContent = String(logs.length);
    if (consoleBox && hasActive && _activitiesConsoleOpen) {
        const q = (document.getElementById('act-console-filter')?.value || '').trim().toLowerCase();
        const filteredLogs = q ? logs.filter(l => String(l).toLowerCase().includes(q)) : logs;
        const wasAtBottom = (consoleBox.scrollHeight - consoleBox.scrollTop - consoleBox.clientHeight) < 36;
        consoleBox.innerHTML = filteredLogs.length
            ? filteredLogs.map(l => `<div class="truncate" title="${escapeHtml(l)}">${escapeHtml(l)}</div>`).join('')
            : `<div class="opacity-55 italic">Aucune ligne de log ne correspond au filtre.</div>`;
        if (wasAtBottom) consoleBox.scrollTop = consoleBox.scrollHeight;
    }
}

function _toggleActivityListBox(prefix, activityId, closedPrefix) {
    const box = document.getElementById(`act-${prefix}-list-${activityId}`);
    const lbl = document.getElementById(`act-${prefix}-lbl-${activityId}`);
    if (!box) return;
    const willOpen = box.classList.contains('hidden');
    box.classList.toggle('hidden', !willOpen);
    if (lbl && lbl.dataset.count) {
        lbl.textContent = willOpen
            ? `Masquer la liste (${lbl.dataset.count})`
            : `${closedPrefix} (${lbl.dataset.count})`;
    }
}

function toggleActivityFailedFiles(activityId) {
    _toggleActivityListBox('failed', activityId, 'Voir les fichiers non traités');
}

function toggleActivityFiles(activityId) {
    _toggleActivityListBox('files', activityId, 'Voir les fichiers');
}

async function deleteActivityEntry(activityId, e) {
    if (e) e.stopPropagation();
    try {
        const res = await fetch(`/api/activities/${encodeURIComponent(activityId)}`, {method: 'DELETE'});
        if (res.ok) {
            const d = await res.json();
            renderActivitiesHistory(d.activities || []);
        }
    } catch (_) {}
}

function openClearActivitiesConfirm() {
    const m = document.getElementById('activities-confirm-clear-modal');
    if (m) m.classList.remove('hidden');
}

function closeClearActivitiesConfirm() {
    const m = document.getElementById('activities-confirm-clear-modal');
    if (m) m.classList.add('hidden');
}

async function confirmClearAllActivities() {
    closeClearActivitiesConfirm();
    try {
        const res = await fetch('/api/activities', {method: 'DELETE'});
        if (res.ok) renderActivitiesHistory([]);
    } catch (_) {}
}

async function exportActivitiesHistory() {
    try {
        const res = await fetch('/api/activities/export');
        if (!res.ok) return;
        const blob = await res.blob();
        const disp = res.headers.get('Content-Disposition') || '';
        const m = disp.match(/filename\*?=(?:UTF-8'')?["']?([^"';]+)["']?/i);
        const fileName = m ? decodeURIComponent(m[1]) : 'phototo_activites.json';
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (_) {}
}

async function resumeOrRetryActivity(activityId, e) {
    if (e) e.stopPropagation();
    clientPausedTask = '';
    try {
        const res = await fetch(`/api/activities/${encodeURIComponent(activityId)}/resume`, {method: 'POST'});
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            showAppToast(err.detail || "Impossible de relancer cette opération.", 'error');
            return;
        }
        const taskPop = document.getElementById('task-popover');
        if (taskPop) taskPop.classList.remove('hidden');
    } catch (_) {}
}

async function abandonActivityEntry(activityId, e) {
    if (e) e.stopPropagation();
    clientPausedTask = '';
    try {
        const res = await fetch(`/api/activities/${encodeURIComponent(activityId)}/abandon`, {method: 'POST'});
        if (res.ok) {
            const d = await res.json();
            renderActivitiesHistory(d.activities || []);
        }
    } catch (_) {}
}

async function abandonCurrentActivity(e) {
    if (e) e.stopPropagation();
    clientPausedTask = '';
    lastSeenActiveTask = '';
    try {
        const pausedFromDb = _findActivePausedActivityFromHistory(_latestActivitiesCache);
        if (pausedFromDb) {
            await abandonActivityEntry(pausedFromDb.activity_id);
        }
        await fetch('/api/pipeline/dismiss', {method: 'POST'});
        if (typeof triggerPipelinePollSoon === 'function') triggerPipelinePollSoon(50);
    } catch (_) {}
}

const ACTIVITY_GROUP_OPS = new Set(['INGEST', 'UNZIP', 'IMPORT', 'METADATA', 'MEDIA_ROTATE', 'MEDIA_GPS', 'LOCATIONS']);
const ACTIVITY_GROUP_AI = new Set(['FACES', 'OCR', 'DEDUP', 'SIMILAR', 'CLIP', 'AI_REINDEX', 'BLUR', 'ROTATION', 'SUGGESTIONS']);
const RESUMABLE_ACTIVITY_TYPES = new Set(['INGEST', 'UNZIP', 'IMPORT', 'METADATA', 'LOCATIONS', 'FACES', 'OCR', 'DEDUP', 'SIMILAR', 'CLIP', 'BLUR', 'ROTATION', 'SUGGESTIONS']);

const _expandedActivityGroups = new Set();

function toggleActivityGroup(leadId, e) {
    if (e) e.stopPropagation();
    const key = Number(leadId) || 0;
    if (_expandedActivityGroups.has(key)) {
        _expandedActivityGroups.delete(key);
    } else {
        _expandedActivityGroups.add(key);
    }
    renderActivitiesHistory(_latestActivitiesCache);
}

function _groupConsecutiveActivities(items) {
    const groups = [];
    for (const a of items) {
        const actType = String(a.action_type || '').toUpperCase();
        const key = `${actType}||${String(a.title || '')}||${String(a.library_name || '')}`;
        const last = groups.length ? groups[groups.length - 1] : null;
        const isResumable = RESUMABLE_ACTIVITY_TYPES.has(actType);
        const olderEndedRun = isResumable && (
            a.status === 'success' || String(a.reason || '').toLowerCase().includes('arrêtée')
        );
        if (last && last.key === key && !olderEndedRun) {
            last.items.push(a);
        } else {
            groups.push({ key, items: [a] });
        }
    }
    return groups;
}

function _buildSingleActivityCardHtml(a, opts = {}) {
    const statusMeta = {
        success: { label: 'Succès', cls: 'text-emerald-500' },
        partial: { label: 'Partiel', cls: 'text-amber-500' },
        error: { label: 'Échec', cls: 'text-rose-500' },
        paused: { label: 'Interrompu', cls: 'text-amber-500' },
        abandoned: { label: 'Abandonnée', cls: 'text-slate-400' },
    };
    const olderItems = Array.isArray(opts.olderItems) ? opts.olderItems : [];
    const isNested = Boolean(opts.isNested);
    const aid = Number(a.activity_id) || 0;
    const stInfo = statusMeta[a.status] || statusMeta.paused;
    const badgeSvg = _statusBadgeSvg(a.status);
    const dtTxt = _formatActivityDateTime(a.finished_at || a.started_at);
    const durVal = Number(a.duration_sec) || 0;
    const durTxt = _formatActivityDuration(durVal);
    const cumDurVal = olderItems.length
        ? durVal + olderItems.reduce((acc, x) => acc + (Number(x.duration_sec) || 0), 0)
        : durVal;
    const cumDurHtml = olderItems.length && cumDurVal > durVal
        ? `<span class="mx-1.5">•</span><span>Cumulée (${olderItems.length + 1}×) : ${escapeHtml(_formatActivityDuration(cumDurVal))}</span>`
        : '';

    const failedFiles = Array.isArray(a.failed_files) ? a.failed_files : [];
    const failedTotal = Math.max(Number(a.failed_count) || 0, failedFiles.length);
    const okFiles = Array.isArray(a.files) ? a.files : [];
    const actType = String(a.action_type || '').toUpperCase();
    const canResume = RESUMABLE_ACTIVITY_TYPES.has(actType) && (a.status === 'paused' || a.status === 'error' || a.status === 'partial');
    const resumeLbl = a.status === 'paused' ? 'Reprendre' : 'Réessayer';
    const resumeHoverCls = a.status === 'paused' ? 'hover:text-emerald-500' : 'hover:text-amber-500';
    const resumeBtnHtml = canResume
        ? `<button type="button" onclick="resumeOrRetryActivity(${aid}, event)"
                   class="mt-2 ui-card hover:bg-[var(--bg-hover)] ${resumeHoverCls} px-3 py-1 rounded-full text-[11px] font-bold inline-flex items-center gap-1.5 transition cursor-pointer">
               <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
               <span>${resumeLbl}</span>
           </button>
           <button type="button" onclick="abandonActivityEntry(${aid}, event)"
                   class="mt-2 ui-card hover:bg-[var(--bg-hover)] hover:text-rose-500 px-3 py-1 rounded-full text-[11px] font-bold inline-flex items-center gap-1.5 transition cursor-pointer">
               <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
               <span>Abandonner</span>
           </button>`
        : '';

    const isGrpExpanded = olderItems.length > 0 && _expandedActivityGroups.has(aid);
    const grpBtnHtml = olderItems.length > 0
        ? `<button type="button" id="act-grp-btn-${aid}" onclick="toggleActivityGroup(${aid}, event)"
                   class="mt-2 ui-card hover:bg-[var(--bg-hover)] px-3 py-1 rounded-full text-[11px] font-bold inline-flex items-center gap-1.5 transition cursor-pointer">
               <span>${olderItems.length} autre${olderItems.length > 1 ? 's' : ''} identique${olderItems.length > 1 ? 's' : ''}</span>
               <svg class="w-3.5 h-3.5 shrink-0 transition-transform duration-150" style="transform:${isGrpExpanded ? 'rotate(180deg)' : 'rotate(0deg)'}" fill="none" stroke="currentColor" stroke-width="2.4" viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"/></svg>
           </button>`
        : '';

    const reasonHtml = a.reason
        ? `<div class="text-[11px] font-semibold text-rose-500/90 mt-1">Raison : ${escapeHtml(a.reason)}</div>`
        : '';
    const okFilesBtnHtml = okFiles.length > 0
        ? `<button type="button" onclick="toggleActivityFiles(${aid})"
                   class="mt-2 ui-card hover:bg-[var(--bg-hover)] hover:text-sky-500 px-3 py-1 rounded-full text-[11px] font-bold inline-flex items-center gap-1.5 transition cursor-pointer">
               <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
               <span id="act-files-lbl-${aid}" data-count="${okFiles.length}">Voir les fichiers (${okFiles.length})</span>
           </button>`
        : '';
    const failedBtnHtml = failedFiles.length > 0
        ? `<button type="button" onclick="toggleActivityFailedFiles(${aid})"
                   class="mt-2 ui-card hover:bg-[var(--bg-hover)] hover:text-amber-500 px-3 py-1 rounded-full text-[11px] font-bold inline-flex items-center gap-1.5 transition cursor-pointer">
               <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
               <span id="act-failed-lbl-${aid}" data-count="${failedTotal}">Voir les fichiers non traités (${failedTotal})</span>
           </button>`
        : '';
    const actionButtonsRow = (resumeBtnHtml || grpBtnHtml || okFilesBtnHtml || failedBtnHtml)
        ? `<div class="flex flex-wrap items-center gap-2">${resumeBtnHtml}${grpBtnHtml}${okFilesBtnHtml}${failedBtnHtml}</div>`
        : '';
    const okFilesBoxHtml = okFiles.length > 0
        ? `<div id="act-files-list-${aid}" class="hidden mt-2.5 ui-card rounded-2xl p-3 space-y-1.5 max-h-56 overflow-y-auto">
               ${okFiles.map(f => `
                   <div class="text-[11px] border-b border-[var(--border-subtle)] last:border-b-0 pb-1.5 last:pb-0">
                       <div class="font-bold truncate" title="${escapeHtml(f.path || f.name || '')}">${escapeHtml(f.name || f.path || 'Fichier')}</div>
                       ${f.path ? `<div class="text-[10px] font-mono opacity-55 truncate" title="${escapeHtml(f.path)}">${escapeHtml(f.path)}</div>` : ''}
                       ${f.info ? `<div class="text-[10px] opacity-75 font-semibold">${escapeHtml(f.info)}</div>` : ''}
                   </div>
               `).join('')}
           </div>`
        : '';
    const failedBoxHtml = failedFiles.length > 0
        ? `<div id="act-failed-list-${aid}" class="hidden mt-2.5 ui-card rounded-2xl p-3 space-y-1.5 max-h-56 overflow-y-auto">
               ${failedFiles.map(f => `
                   <div class="text-[11px] border-b border-[var(--border-subtle)] last:border-b-0 pb-1.5 last:pb-0">
                       <div class="font-bold truncate" title="${escapeHtml(f.path || f.name || '')}">${escapeHtml(f.name || f.path || 'Fichier')}</div>
                       <div class="text-[10px] font-mono opacity-55 truncate" title="${escapeHtml(f.path || '')}">${escapeHtml(f.path || '')}</div>
                       <div class="text-[10px] text-rose-500 font-semibold">${escapeHtml(f.reason || 'Erreur inconnue')}</div>
                   </div>
               `).join('')}
           </div>`
        : '';
    const nestedChildrenHtml = (olderItems.length > 0 && isGrpExpanded)
        ? `<div id="act-grp-body-${aid}" class="mt-2.5 pl-3 ml-2 border-l-2 border-[var(--border-subtle)] space-y-2">
               ${olderItems.map(child => _buildSingleActivityCardHtml(child, { isNested: true })).join('')}
           </div>`
        : '';

    const cardCls = isNested ? 'ui-card rounded-2xl p-3 space-y-1' : 'ui-pill rounded-2xl p-3.5 space-y-1';
    return `
    <div class="${cardCls}">
        <div class="flex items-start justify-between gap-3">
            <div class="flex items-start gap-2.5 min-w-0 flex-1">
                ${badgeSvg}
                <div class="min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-2">
                        <span class="font-extrabold text-xs">${escapeHtml(a.title)}</span>
                        <span class="ui-card px-2 py-0.5 rounded-full text-[10px] font-extrabold ${stInfo.cls}">${stInfo.label}</span>
                        ${olderItems.length > 0 ? `<span class="ui-card px-2 py-0.5 rounded-full text-[10px] font-extrabold opacity-75">${olderItems.length + 1}×</span>` : ''}
                        ${a.library_name ? `<span class="text-[10px] font-bold opacity-55">· ${escapeHtml(a.library_name)}</span>` : ''}
                    </div>
                    <div class="text-[11px] opacity-75 mt-0.5">${escapeHtml(a.detail)}</div>
                    <div class="text-[10px] opacity-60 font-semibold mt-1">
                        <span>${escapeHtml(dtTxt)}</span>
                        <span class="mx-1.5">•</span>
                        <span>Durée : ${escapeHtml(durTxt)}</span>
                        ${cumDurHtml}
                    </div>
                    ${reasonHtml}
                    ${actionButtonsRow}
                </div>
            </div>
            <button type="button" onclick="deleteActivityEntry(${aid}, event)" title="Supprimer cette activité"
                    class="w-6 h-6 rounded-full hover:bg-[var(--bg-hover)] hover:text-rose-500 flex items-center justify-center text-xs font-extrabold opacity-55 hover:opacity-100 transition cursor-pointer shrink-0">✕</button>
        </div>
        ${okFilesBoxHtml}
        ${failedBoxHtml}
        ${nestedChildrenHtml}
    </div>`;
}

function _renderActivityGroupsHtml(groups) {
    return groups.map(grp => _buildSingleActivityCardHtml(grp.items[0], { olderItems: grp.items.slice(1) })).join('');
}

let _latestActivitiesCache = [];
const _expandedActivitySections = new Set();

function _resolvePipelineVisualState(st) {
    if (!st) return 'idle';
    const effectivePausedTask = st.last_paused_task || clientPausedTask;
    if (st.is_running) return 'running';
    if (st.status_level === 'error' || (st.current_step && st.current_step.startsWith('Erreur'))) return 'error';
    if (st.status_level === 'stopped' || (st.current_step && st.current_step.startsWith('Tâche arrêtée'))) return 'stopped';
    if (st.status_level === 'paused' || Boolean(effectivePausedTask) || (st.current_step && st.current_step.includes('En pause'))) return 'paused';
    return 'idle';
}

function _statusDotClassesForState(visualState) {
    if (visualState === 'running') return 'bg-emerald-400 animate-pulse';
    if (visualState === 'paused') return 'bg-amber-400';
    if (visualState === 'error' || visualState === 'stopped') return 'bg-rose-500';
    return 'bg-emerald-400';
}

function _findActivePausedActivityFromHistory(activities) {
    const list = Array.isArray(activities) ? activities : [];
    const seenEnded = new Set();
    for (const a of list) {
        const actType = String(a.action_type || '').toUpperCase();
        if (!RESUMABLE_ACTIVITY_TYPES.has(actType)) continue;
        const sig = `${actType}||${String(a.title || '')}||${String(a.library_name || '')}`;
        if (seenEnded.has(sig)) continue;
        const reasonLower = String(a.reason || '').toLowerCase();
        const isPausedOnly = (a.status === 'paused') && !reasonLower.includes('arrêtée');
        if (isPausedOnly) {
            return a;
        }
        seenEnded.add(sig);
    }
    return null;
}

function renderCurrentOrPendingActivity(st, activities) {
    const sec = document.getElementById('activities-current-section');
    const cardEl = document.getElementById('activities-current-card');
    if (!sec || !cardEl) return;

    const visualState = _resolvePipelineVisualState(st);
    if (visualState !== 'idle' && st) {
        sec.classList.remove('hidden');
        const dotCls = _statusDotClassesForState(visualState);
        const stateMeta = {
            running: { badge: 'En cours', badgeCls: 'text-emerald-500', barCls: 'bg-emerald-500' },
            paused: { badge: 'En pause', badgeCls: 'text-amber-500', barCls: 'bg-amber-400' },
            error: { badge: 'Erreur', badgeCls: 'text-rose-500', barCls: 'bg-rose-500' },
            stopped: { badge: 'Arrêtée', badgeCls: 'text-rose-500', barCls: 'bg-rose-500' },
        }[visualState] || { badge: 'En cours', badgeCls: 'text-emerald-500', barCls: 'bg-emerald-500' };

        const liveMeta = _formatLiveActivityMeta(st);
        const pct = Math.max(0, Math.min(100, Number(st.percent) || 0));
        const etaClean = liveMeta.etaDisplay;
        const spdClean = liveMeta.speedDisplay;
        const proc = Number(st.processed_items) || 0;
        const tot = Number(st.total_items) || 0;
        const curItemHtml = (liveMeta.running && (liveMeta.curItem || liveMeta.idleSec >= 3))
            ? `<div id="act-current-item" class="text-[11px] font-semibold opacity-70 truncate">${escapeHtml(liveMeta.curItem ? `Fichier / étape : ${liveMeta.curItem}` : `Traitement actif (${liveMeta.elapsedTxt})`)}</div>`
            : `<div id="act-current-item" class="hidden text-[11px] font-semibold opacity-70 truncate"></div>`;
        const consoleBtnCls = _activitiesConsoleOpen ? 'nav-item-active' : 'ui-pill hover:bg-[var(--bg-hover)]';
        const consoleBtnHtml = `<button id="act-current-console-btn" type="button" onclick="toggleActivitiesLiveConsole()" class="${consoleBtnCls} px-3.5 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"><span>Console</span></button>`;

        let actionBtnHtml = consoleBtnHtml;
        if (st.is_running) {
            actionBtnHtml += `
                <button type="button" onclick="handlePipeActionButton()" class="ui-pill hover:bg-[var(--bg-hover)] hover:text-amber-500 px-3.5 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"><span>Pause</span></button>
                <button type="button" onclick="stopPipelineCompletely()" class="ui-pill hover:bg-[var(--bg-hover)] hover:text-rose-500 px-3.5 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"><span>Arrêter</span></button>`;
        } else if (visualState === 'paused') {
            actionBtnHtml += `
                <button type="button" onclick="handlePipeActionButton()" class="ui-pill hover:bg-[var(--bg-hover)] hover:text-emerald-500 px-3.5 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer">
                    <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
                    <span>Reprendre</span>
                </button>
                <button type="button" onclick="stopPipelineCompletely()" class="ui-pill hover:bg-[var(--bg-hover)] hover:text-rose-500 px-3.5 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer"><span>Arrêter</span></button>`;
        } else {
            actionBtnHtml += `
                <button type="button" onclick="handlePipeActionButton()" class="ui-pill hover:bg-[var(--bg-hover)] hover:text-emerald-500 px-3.5 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer">
                    <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
                    <span>Reprendre</span>
                </button>
                <button type="button" onclick="abandonCurrentActivity(event)" class="ui-pill hover:bg-[var(--bg-hover)] hover:text-rose-500 px-3.5 py-1.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer">
                    <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                    <span>Abandonner</span>
                </button>`;
        }

        cardEl.innerHTML = `
            <div class="space-y-3">
                <div class="flex flex-wrap items-center justify-between gap-3">
                    <div class="flex items-center gap-2.5 min-w-0 flex-1">
                        <span class="w-2.5 h-2.5 rounded-full shrink-0 ${dotCls}"></span>
                        <div class="text-sm font-extrabold truncate" title="${escapeHtml(st.current_step || '')}">${escapeHtml(st.current_step || 'Activité')}</div>
                        <span class="ui-pill px-2.5 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 ${stateMeta.badgeCls}">${stateMeta.badge}</span>
                    </div>
                    <div class="text-xs font-extrabold tabular-nums opacity-85 shrink-0">${pct} %</div>
                </div>
                <div class="w-full ui-pill rounded-full h-2 overflow-hidden">
                    <div class="h-full ${stateMeta.barCls} rounded-full transition-all duration-300" style="width:${pct}%;"></div>
                </div>
                ${curItemHtml}
                <div class="flex flex-wrap items-center justify-between gap-3">
                    <div class="flex flex-wrap items-center gap-2 text-[11px] font-bold">
                        <span class="ui-pill rounded-full px-3 py-1 tabular-nums">Fichiers : ${formatCount(proc)} / ${formatCount(tot)}</span>
                        <span id="act-current-eta-pill" class="ui-pill rounded-full px-3 py-1 tabular-nums">Restant : ${escapeHtml(etaClean)}</span>
                        <span id="act-current-spd-pill" class="ui-pill rounded-full px-3 py-1 tabular-nums">${escapeHtml(spdClean)}</span>
                    </div>
                    <div class="flex items-center gap-2 shrink-0">${actionBtnHtml}</div>
                </div>
            </div>`;
        renderActivitiesLivePanels(st);
        return;
    }

    _activitiesConsoleOpen = false;
    sec.classList.add('hidden');
    renderActivitiesLivePanels(st);
}

function toggleActivitySection(sectionKey) {
    if (_expandedActivitySections.has(sectionKey)) {
        _expandedActivitySections.delete(sectionKey);
    } else {
        _expandedActivitySections.add(sectionKey);
    }
    renderActivitiesHistory(_latestActivitiesCache);
}

function renderActivitiesHistory(activities) {
    const list = Array.isArray(activities) ? activities : [];
    _latestActivitiesCache = list;
    const hubHistCntEl = document.getElementById('act-history-hub-count');
    if (hubHistCntEl) hubHistCntEl.textContent = String(list.length);
    renderCurrentOrPendingActivity(latestPipelineState, list);
    const btnClear = document.getElementById('btn-clear-all-activities');
    if (btnClear) btnClear.classList.toggle('hidden', list.length === 0);

    const ops = [];
    const analyses = [];
    const actions = [];
    list.forEach(a => {
        const t = String(a.action_type || '').toUpperCase();
        if (ACTIVITY_GROUP_OPS.has(t)) ops.push(a);
        else if (ACTIVITY_GROUP_AI.has(t)) analyses.push(a);
        else actions.push(a);
    });

    const buckets = [
        { key: 'operations', items: ops, empty: "Aucune opération d'import ou de métadonnées enregistrée." },
        { key: 'analyses', items: analyses, empty: "Aucune analyse IA enregistrée pour le moment." },
        { key: 'actions', items: actions, empty: "Aucune action utilisateur enregistrée pour le moment." },
    ];
    buckets.forEach(b => {
        const cntEl = document.getElementById(`act-count-${b.key}`);
        if (cntEl) cntEl.textContent = String(b.items.length);

        const groups = _groupConsecutiveActivities(b.items);
        const isExpanded = _expandedActivitySections.has(b.key);
        const toggleBtn = document.getElementById(`act-toggle-${b.key}`);
        const toggleLbl = document.getElementById(`act-toggle-lbl-${b.key}`);
        const toggleChev = document.getElementById(`act-toggle-chevron-${b.key}`);
        if (toggleBtn) toggleBtn.classList.toggle('hidden', groups.length <= 1);
        if (toggleLbl) toggleLbl.textContent = isExpanded ? 'Réduire' : 'Tout voir';
        if (toggleChev) toggleChev.style.transform = isExpanded ? 'rotate(180deg)' : 'rotate(0deg)';

        const boxEl = document.getElementById(`activities-list-${b.key}`);
        if (!boxEl) return;
        const visibleGroups = isExpanded ? groups : groups.slice(0, 1);
        boxEl.innerHTML = visibleGroups.length
            ? _renderActivityGroupsHtml(visibleGroups)
            : `<div class="ui-pill rounded-2xl p-5 text-center text-xs font-semibold opacity-60">${b.empty}</div>`;
    });
}

// ==================== PARAMÈTRES & MAINTENANCE ====================

async function loadAppSettings() {
    const res = await fetch('/api/settings');
    if (!res.ok) return;
    const d = await res.json();
    window.appSettings = d;
    document.getElementById('settings-scanned-folders').value = (d.scanned_folders||[]).join('\n');
    document.getElementById('settings-takeout-dir').value = d.takeout_extract_dir || '';
    const tArch = document.getElementById('settings-takeout-arch');
    if (tArch) tArch.value = d.takeout_default_architecture || 'KEEP_ORIGINAL';
    const tCopyMode = document.getElementById('settings-takeout-album-copy-mode');
    if (tCopyMode) tCopyMode.value = d.takeout_default_album_copy_mode || 'ALBUMS_ONLY';
    const tGps = document.getElementById('settings-takeout-gps-tz');
    if (tGps) {
        const tzMode = d.takeout_timezone_mode || (d.takeout_use_gps_timezone === false ? 'SETTINGS_ONLY' : 'GPS_OR_SETTINGS');
        tGps.value = ['GPS_OR_SETTINGS', 'SETTINGS_ONLY', 'UTC'].includes(tzMode) ? tzMode : 'GPS_OR_SETTINGS';
    }
    const tFix = document.getElementById('settings-takeout-fix-meta');
    if (tFix) tFix.checked = (d.takeout_default_fix_metadata !== false);
    const tAutoMerge = document.getElementById('settings-takeout-auto-merge');
    if (tAutoMerge) tAutoMerge.checked = (d.takeout_auto_merge_duplicates !== false);
    const tDel = document.getElementById('settings-takeout-del-zips');
    if (tDel) tDel.checked = Boolean(d.takeout_default_delete_zips);
    document.getElementById('settings-timezone').value = d.timezone || 'Europe/Paris';
    document.getElementById('settings-lang').value = d.language || 'fr';
    const homeCountryEl = document.getElementById('settings-home-country');
    if (homeCountryEl) homeCountryEl.value = (d.home_country !== undefined && d.home_country !== null) ? d.home_country : 'France';
    const onMapEl = document.getElementById('settings-online-map');
    if (onMapEl) onMapEl.checked = Boolean(d.online_map_enabled);
    const onTrEl = document.getElementById('settings-online-translate');
    if (onTrEl) onTrEl.checked = Boolean(d.online_translate_enabled);
    const onUpdEl = document.getElementById('settings-online-updates');
    if (onUpdEl) onUpdEl.checked = Boolean(d.online_updates_enabled);
    if (typeof refreshLeafletOfflineLayers === 'function') refreshLeafletOfflineLayers();
    currentGpuMode = d.gpu_mode || 'auto';
    currentPerfProfile = ['eco', 'balanced', 'max'].includes(d.performance_profile) ? d.performance_profile : 'balanced';
    currentOcrEngine = d.ocr_engine || 'paddleocr';
    currentFacesModel = d.faces_model || 'buffalo_l';
    currentClipModel = d.clip_model || 'vit-b-32';
    if (d.ui_oled !== undefined) {
        setAppOled(Boolean(d.ui_oled), false);
    }
    if (d.ui_no_shadows !== undefined) {
        setAppNoShadows(Boolean(d.ui_no_shadows), false);
    }
    if (d.ui_style !== undefined) {
        setAppStyle(d.ui_style || 'cristal', false);
    } else if (d.ui_blur !== undefined) {
        setAppBlur(d.ui_blur !== false, false);
    }
    if (d.ui_lightbox_style !== undefined) {
        setAppLightboxStyle(d.ui_lightbox_style || 'studio', false);
    }
    if (d.ui_accent_custom !== undefined) {
        currentUiAccentCustom = d.ui_accent_custom || '#6366f1';
        _applyCustomAccentCssVars(currentUiAccentCustom);
    }
    if (d.ui_accent !== undefined) {
        setAppAccent(d.ui_accent || 'default', false);
    }
    if (d.ui_fav_match_accent !== undefined) {
        setAppFavMatchAccent(Boolean(d.ui_fav_match_accent), false);
    }
    if (d.ui_tile_radius !== undefined) {
        setAppTileRadius(d.ui_tile_radius || 'rounded', false);
    }
    if (d.ui_reduce_motion !== undefined) {
        setAppReduceMotion(Boolean(d.ui_reduce_motion), false);
    }
    if (d.ui_video_duration_always !== undefined) {
        setAppVideoDurationAlways(Boolean(d.ui_video_duration_always), false);
    }
    ['auto', 'cuda', 'directml', 'cpu'].forEach(g => {
        const b = document.getElementById(`gpu-btn-${g}`);
        if (b) b.classList.toggle('nav-item-active', g === currentGpuMode);
    });
    ['eco', 'balanced', 'max'].forEach(p => {
        const b = document.getElementById(`perf-btn-${p}`);
        if (b) b.classList.toggle('nav-item-active', p === currentPerfProfile);
    });
    loadHardwareInfo(false);
    loadAiModulesStatus();
    loadExifToolStatus(false);
    loadFFmpegStatus(false);
    if (typeof loadCustomLexicon === 'function') loadCustomLexicon();
    if (typeof _syncSettingsHubSummaries === 'function') _syncSettingsHubSummaries();
}

function normalizeSizeLevel(val) {
    const s = String(val ?? '').trim().toUpperCase();
    if (s === 'SM') return 2;
    if (s === 'MD') return 3;
    if (s === 'LG') return 4;
    const n = parseInt(s, 10);
    if (Number.isFinite(n) && n >= 1 && n <= 5) return n;
    return 3;
}

function syncSizeSliderTrack(sliderEl, levelOverride = null) {
    if (!sliderEl || !sliderEl.style) return;
    const min = Number(sliderEl.min || 1);
    const max = Number(sliderEl.max || 5);
    const cur = levelOverride !== null ? Number(levelOverride) : Number(sliderEl.value || 3);
    const pct = max > min ? Math.max(0, Math.min(100, ((cur - min) / (max - min)) * 100)) : 50;
    sliderEl.style.setProperty('--slider-pct', `${pct.toFixed(0)}%`);
}

function sizeLevelToTier(val) {
    const lvl = normalizeSizeLevel(val);
    if (lvl <= 2) return 'SM';
    if (lvl >= 4) return 'LG';
    return 'MD';
}

function formatCount(n) {
    const v = Math.round(Number(n) || 0);
    return String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

function escapeHtml(str) {
    return String(str ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function encodeSafeArg(str) {
    return encodeURIComponent(String(str ?? '')).replace(/'/g, '%27');
}

function thumbUrlWithVer(destPath, verSource = null) {
    const base = `/thumb?path=${encodeURIComponent(destPath || '')}`;
    let ver = '';
    if (verSource && typeof verSource === 'object') {
        ver = verSource.modified_ts || verSource.modified_at || '';
    } else if (verSource !== null && verSource !== undefined) {
        ver = verSource;
    }
    return ver ? `${base}&v=${encodeURIComponent(String(ver))}` : base;
}

function formatBytes(bytes, opts = {}) {
    const num = Number(bytes || 0);
    const zeroText = opts.zero !== undefined ? opts.zero : '';
    if (!Number.isFinite(num) || num <= 0) return zeroText;
    if (opts.compactUnits) {
        if (num < 1024) return `${num} o`;
        if (num < 1024 * 1024) return `${(num / 1024).toFixed(0)} Ko`;
        if (num < 1024 ** 3) return `${(num / (1024 * 1024)).toFixed(1)} Mo`;
        return `${(num / (1024 ** 3)).toFixed(2)} Go`;
    }
    const gb = num / (1024 ** 3);
    if (gb >= 1.0) return `${gb.toFixed(gb >= 10 ? 1 : (opts.gbDecimals ?? 2))} Go`;
    const mb = num / (1024 ** 2);
    if (mb >= 1.0) return `${mb.toFixed(mb >= 10 ? 0 : 1)} Mo`;
    const kb = Math.max(1, Math.round(num / 1024));
    return `${kb} Ko`;
}

async function loadHardwareInfo(refresh = false) {
    const box = document.getElementById('hardware-specs-box');
    if (!box) return;
    try {
        const res = await fetch(`/api/hardware?refresh=${refresh ? 'true' : 'false'}`);
        if (!res.ok) {
            box.textContent = `Détection indisponible (HTTP ${res.status}).`;
            return;
        }
        const d = await res.json();
        const hw = d.hardware || {};
        const rt = d.runtime || {};
        const tuning = rt.tuning || hw.tuning || {};
        const vramTxt = hw.vram_gb ? ` · ${hw.vram_gb} Go VRAM` : '';
        const tierBadge = hw.power_tier === 'Élevée'
            ? 'bg-emerald-500/20 text-emerald-300'
            : (hw.power_tier === 'Moyenne' ? 'bg-amber-500/20 text-amber-300' : 'bg-white/10 opacity-85');
        const cacheMb = tuning.sqlite_cache_kb ? Math.round(Number(tuning.sqlite_cache_kb) / 1024) : 64;
        const zipBufMb = tuning.zip_buffer_bytes ? Math.round(Number(tuning.zip_buffer_bytes) / (1024 * 1024) * 10) / 10 : 1;
        const tuningLine = tuning.io_workers
            ? ` · Réglage auto : ${tuning.zip_workers} ZIP (tampon ${zipBufMb} Mo) · ${tuning.io_workers} I/O · ${tuning.hash_workers} hash · CLIP ${tuning.clip_chunk_size}/${tuning.clip_encode_batch} · Cache DB ${cacheMb} Mo`
            : '';
        box.innerHTML = `
            <div class="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
                <div>
                    <div class="opacity-60 text-[11px] font-bold">Processeur</div>
                    <div class="font-extrabold mt-0.5">${hw.cpu_cores || '?'} cœurs · ${escapeHtml(hw.os || '')}</div>
                </div>
                <div>
                    <div class="opacity-60 text-[11px] font-bold">Mémoire RAM</div>
                    <div class="font-extrabold mt-0.5">${hw.ram_total_gb ? hw.ram_total_gb + ' Go' : 'Inconnue'}</div>
                </div>
                <div>
                    <div class="opacity-60 text-[11px] font-bold">Carte Graphique</div>
                    <div class="font-extrabold mt-0.5 leading-snug" title="${escapeHtml(hw.gpu_name || '')}">${escapeHtml(hw.gpu_name || 'Inconnue')}${vramTxt}</div>
                </div>
                <div>
                    <div class="opacity-60 text-[11px] font-bold">Profil détecté</div>
                    <div class="flex flex-wrap items-center gap-1.5 mt-0.5">
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-extrabold ${tierBadge}">Puissance ${escapeHtml(hw.power_tier || 'Standard')}</span>
                        <span class="font-extrabold">${escapeHtml(hw.accel_label || 'CPU')} · ${hw.recommended_workers || 1} workers</span>
                    </div>
                </div>
            </div>
            <div class="mt-2 pt-2 border-t border-white/10 text-[11px] opacity-70">
                Moteur actif : <b>${escapeHtml((rt.mode || 'cpu').toUpperCase())}</b>${rt.requested_mode === 'auto' ? ' (sélectionné automatiquement)' : ' (forcé manuellement)'}${escapeHtml(tuningLine)}
            </div>
        `;
    } catch (e) {
        box.textContent = 'Impossible de détecter le matériel.';
    }
}

let _aiTaskPollTimer = null;
let _aiModulesCache = [];
let _aiUpdatesCache = null;
let _aiUpdatesSummary = null;

async function loadAiModulesStatus() {
    const listEl = document.getElementById('ai-modules-list');
    if (!listEl) return;
    try {
        const res = await fetch('/api/ai/status');
        if (!res.ok) return;
        const d = await res.json();
        _aiModulesCache = d.modules || [];
        renderAiModulesList(_aiModulesCache, d.task || {});
        if (d.task && d.task.running) {
            updateAiLogBox(d.task);
            startAiTaskPolling();
        }
    } catch (e) {
        listEl.innerHTML = `<div class="ui-pill rounded-2xl p-4 text-xs text-rose-400">Impossible de vérifier l'état de l'IA locale.</div>`;
    }
}

async function checkAiUpdates() {
    const btn = document.getElementById('ai-check-updates-btn');
    if (btn) {
        btn.disabled = true;
        btn.textContent = '⏳ Recherche...';
    }
    try {
        const res = await fetch('/api/ai/check_updates');
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const d = await res.json();
        _aiUpdatesCache = d.updates || {};
        _aiUpdatesSummary = {
            network_ok: !!d.network_ok,
            offline_mode: !!d.offline_mode,
            total_updates: d.total_updates || 0,
            checked_at: d.checked_at || '',
        };
        renderAiModulesList(_aiModulesCache, {});
    } catch (e) {
        _aiUpdatesSummary = { network_ok: false, total_updates: 0, checked_at: '', error: true };
        renderAiModulesList(_aiModulesCache, {});
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = 'Vérifier MÀJ';
        }
    }
}

function renderAiSummaryBar(modules) {
    const bar = document.getElementById('ai-summary-bar');
    if (!bar) return;
    if (!modules || !modules.length) {
        bar.classList.add('hidden');
        return;
    }
    bar.classList.remove('hidden');
    const readyCount = modules.filter(m => m.status === 'ready').length;
    const totalMb = modules.reduce((acc, m) => acc + (Number(m.cache_size_mb) || 0), 0);
    const cacheTxt = totalMb >= 1024 ? `${(totalMb / 1024).toFixed(2)} Go` : `${totalMb.toFixed(1)} Mo`;

    let updHtml = `<span class="opacity-65">Mises à jour non vérifiées</span>`;
    if (_aiUpdatesSummary) {
        if (_aiUpdatesSummary.offline_mode) {
            updHtml = `<span class="text-amber-400 font-bold">100 % hors-ligne (MÀJ en ligne désactivées)</span>`;
        } else if (_aiUpdatesSummary.error || !_aiUpdatesSummary.network_ok) {
            updHtml = `<span class="text-rose-400 font-bold">PyPI inaccessible (hors-ligne)</span>`;
        } else if (_aiUpdatesSummary.total_updates === 0) {
            updHtml = `<span class="text-emerald-400 font-bold">✓ Tout est à jour (${escapeHtml(_aiUpdatesSummary.checked_at)})</span>`;
        } else {
            updHtml = `<span class="text-sky-400 font-bold">⬆ ${_aiUpdatesSummary.total_updates} module(s) à mettre à jour (${escapeHtml(_aiUpdatesSummary.checked_at)})</span>`;
        }
    }

    bar.innerHTML = `
        <div class="flex flex-wrap items-center gap-4">
            <span class="font-extrabold">${readyCount}/${modules.length} modules prêts</span>
            <span class="opacity-40">|</span>
            <span>Stockage modèles : <b>${cacheTxt}</b></span>
            <span class="opacity-40">|</span>
            ${updHtml}
        </div>
        ${(_aiUpdatesSummary && _aiUpdatesSummary.total_updates > 0)
            ? `<button type="button" onclick="runAiModuleAction('all', 'update')" class="plum-btn px-3.5 py-1.5 rounded-full text-[11px] font-bold shadow-sm transition">Tout mettre à jour</button>`
            : ''}
    `;
}

function renderAiModulesList(modules, task) {
    const listEl = document.getElementById('ai-modules-list');
    if (!listEl) return;
    const isBusy = !!(task && task.running);
    renderAiSummaryBar(modules);
    if (typeof _syncSettingsHubSummaries === 'function') _syncSettingsHubSummaries();

    const icons = { faces: '👤', clip: '✨', ocr: '📝' };

    listEl.innerHTML = modules.map(m => {
        let badgeCls = 'bg-zinc-500/20 text-zinc-400';
        let badgeTxt = 'Non installé';
        if (m.status === 'ready') {
            badgeCls = 'bg-emerald-500/20 text-emerald-400';
            badgeTxt = 'Installé & prêt';
        } else if (m.status === 'partial') {
            badgeCls = 'bg-amber-500/20 text-amber-400';
            badgeTxt = 'Modèle à télécharger';
        }

        const modUpd = (_aiUpdatesCache && _aiUpdatesCache[m.id]) || null;
        const updBadge = (modUpd && modUpd.has_update)
            ? `<span class="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-sky-500/20 text-sky-400">⬆ MÀJ dispo</span>`
            : '';

        const devLabel = m.device_label || 'CPU';
        const isGpu = devLabel.toUpperCase().includes('GPU');
        const devBadge = `<span class="px-2.5 py-0.5 rounded-full text-[10px] font-bold ${isGpu ? 'bg-violet-500/20 text-violet-300' : 'bg-white/10 opacity-75'}">${isGpu ? '⚡' : '🖥'} ${escapeHtml(devLabel)}</span>`;
        const cacheBadge = `<span class="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-white/10 opacity-80">💾 ${m.model_cached ? m.cache_size_mb + ' Mo' : '0 Mo'}</span>`;

        const pkgPills = Object.entries(m.packages || {}).map(([pkg, ver]) => {
            const ok = !!ver;
            const pUpd = modUpd && modUpd.packages && modUpd.packages[pkg];
            const latestTxt = (pUpd && pUpd.update_available && pUpd.latest) ? ` → v${pUpd.latest}` : '';
            return `<span class="px-2.5 py-1 rounded-xl text-[10px] font-mono ${ok ? 'bg-black/15 dark:bg-white/5 border border-white/10' : 'bg-rose-500/15 text-rose-400'}">${pkg}${ver ? ' v' + ver : ' (absent)'}${latestTxt ? `<b class="text-sky-400">${latestTxt}</b>` : ''}</span>`;
        }).join('');

        const disAttr = isBusy ? 'disabled opacity-50 pointer-events-none' : '';
        const modelOptions = Array.isArray(m.model_options) ? m.model_options : [];
        const modelSelector = modelOptions.length > 0
            ? `<div class="flex flex-wrap items-center gap-2 pt-1">
                <span class="text-[11px] font-bold opacity-60">${m.id === 'ocr' ? 'Moteur :' : 'Modèle :'}</span>
                ${modelOptions.map(opt => {
                    const active = opt.id === m.selected_model;
                    const cachedDot = opt.cached ? '<span class="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 mr-1.5" title="Présent en local"></span>' : '';
                    return `<button type="button" onclick="selectAiModuleModel(decodeURIComponent('${encodeSafeArg(m.id)}'), decodeURIComponent('${encodeSafeArg(opt.id)}'))" title="${escapeHtml(opt.description || '')}"
                        class="px-3 py-1.5 rounded-xl text-[11px] font-bold transition flex items-center ${active ? 'nav-item-active shadow-sm' : 'ui-card opacity-80 hover:opacity-100'} ${disAttr}">${cachedDot}${escapeHtml(opt.label)}</button>`;
                }).join('')}
               </div>`
            : '';

        const staleBanner = (m.stale_media_count && m.stale_media_count > 0)
            ? `<div class="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-400/30 text-[11px] text-amber-200">
                   <span>⚠ ${m.stale_media_count} média(s) avaient été analysé(s) avec un autre modèle.</span>
                   <button type="button" onclick="reindexStaleAiModel('${m.id}', false)"
                           class="px-2.5 py-1 rounded-full bg-amber-400 text-[#1E1E1E] font-bold hover:bg-amber-300 transition">
                       Ré-analyser maintenant
                   </button>
               </div>`
            : '';

        return `
        <div class="ui-pill rounded-2xl p-5 space-y-3">
            <div class="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                <div class="space-y-1 min-w-0">
                    <div class="flex flex-wrap items-center gap-2">
                        <span class="text-base">${icons[m.id] || '🤖'}</span>
                        <span class="text-sm font-extrabold">${escapeHtml(m.name)}</span>
                        <span class="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold ${badgeCls}">${badgeTxt}</span>
                        ${devBadge}
                        ${cacheBadge}
                        ${updBadge}
                    </div>
                    <p class="text-xs opacity-70 pl-6">${escapeHtml(m.description)}</p>
                </div>
                <div class="flex flex-wrap items-center gap-2 shrink-0 pl-6 lg:pl-0">
                    <button type="button" onclick="runAiModuleAction('${m.id}', 'verify')"
                            class="ui-card px-3.5 py-1.5 rounded-full text-xs font-bold hover:opacity-85 transition ${disAttr}">Vérifier</button>
                    ${m.status === 'not_installed'
                        ? `<button type="button" onclick="runAiModuleAction('${m.id}', 'install')" title="Installe les packages et télécharge le modèle sélectionné"
                                   class="plum-btn px-4 py-1.5 rounded-full text-xs font-bold shadow-sm transition ${disAttr}">Installer</button>`
                        : m.status === 'partial'
                        ? `<button type="button" onclick="runAiModuleAction('${m.id}', 'install')" title="Télécharge le modèle sélectionné en local"
                                   class="plum-btn px-4 py-1.5 rounded-full text-xs font-bold shadow-sm transition ${disAttr}">Télécharger le modèle</button>
                           <button type="button" onclick="confirmUninstallAiModule(this, '${m.id}')"
                                   class="bg-rose-600/85 hover:bg-rose-600 text-white px-3.5 py-1.5 rounded-full text-xs font-bold transition ${disAttr}">Désinstaller</button>`
                        : `${(modUpd && modUpd.has_update)
                            ? `<button type="button" onclick="runAiModuleAction('${m.id}', 'update')" title="Met à jour les packages Python du module vers la dernière version"
                                       class="plum-btn px-4 py-1.5 rounded-full text-xs font-bold shadow-sm transition ${disAttr}">⬆ Mettre à jour</button>`
                            : ''}
                           <button type="button" onclick="confirmUninstallAiModule(this, '${m.id}')"
                                   class="bg-rose-600/85 hover:bg-rose-600 text-white px-3.5 py-1.5 rounded-full text-xs font-bold transition ${disAttr}">Désinstaller</button>`
                    }
                </div>
            </div>
            <div class="pl-6 space-y-2.5 pt-1 border-t border-white/10">
                ${modelSelector}
                ${staleBanner}
                <div class="flex flex-wrap items-center gap-1.5">
                    <span class="text-[10px] font-bold uppercase tracking-wider opacity-45 mr-1">Packages</span>
                    ${pkgPills}
                </div>
            </div>
        </div>`;
    }).join('');
}

function confirmUninstallAiModule(btn, moduleId) {
    if (btn.dataset.armed === '1') {
        btn.dataset.armed = '';
        runAiModuleAction(moduleId, 'uninstall');
        return;
    }
    btn.dataset.armed = '1';
    const orig = btn.textContent;
    btn.textContent = 'Confirmer ?';
    setTimeout(() => {
        if (btn && btn.dataset.armed === '1') {
            btn.dataset.armed = '';
            btn.textContent = orig;
        }
    }, 4000);
}

function updateAiLogBox(task) {
    const box = document.getElementById('ai-task-log-box');
    const lbl = document.getElementById('ai-task-status-label');
    const pre = document.getElementById('ai-task-log-content');
    if (!box || !lbl || !pre) return;
    box.classList.remove('hidden');
    if (task.running) {
        lbl.textContent = `⏳ Opération '${task.action}' sur '${task.module}' en cours...`;
    } else if (task.success === true) {
        lbl.textContent = `✓ Opération '${task.action}' sur '${task.module}' réussie`;
    } else if (task.success === false) {
        lbl.textContent = `⚠ Opération '${task.action}' sur '${task.module}' terminée avec avertissements`;
    }
    pre.textContent = (task.logs || []).join('\n');
    pre.scrollTop = pre.scrollHeight;
}

function startAiTaskPolling() {
    if (_aiTaskPollTimer) return;
    _aiTaskPollTimer = setInterval(async () => {
        try {
            const res = await fetch('/api/ai/task_status');
            if (!res.ok) return;
            const t = await res.json();
            updateAiLogBox(t);
            if (!t.running) {
                clearInterval(_aiTaskPollTimer);
                _aiTaskPollTimer = null;
                await loadAiModulesStatus();
            }
        } catch (e) {}
    }, 1000);
}

async function runAiModuleAction(moduleId, action) {
    const res = await fetch('/api/ai/action', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({module: moduleId, action: action})
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        updateAiLogBox({ running: false, action, module: moduleId, success: false, logs: [err.detail || "Erreur lors du lancement de l'opération."] });
        return;
    }
    updateAiLogBox({ running: true, action, module: moduleId, logs: [`Démarrage de '${action}' sur '${moduleId}'...`] });
    startAiTaskPolling();
}

async function reindexStaleAiModel(moduleId, includeUnknown = true) {
    const res = await fetch('/api/ai/reindex_model', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ module_id: moduleId, include_unknown: includeUnknown })
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        showAppToast(err.detail || "Impossible de relancer l'analyse.", 'error');
        return;
    }
    await loadAiModulesStatus();
}

async function selectAiModuleModel(moduleId, modelId) {
    const prevModel = moduleId === 'ocr' ? currentOcrEngine : (moduleId === 'faces' ? currentFacesModel : currentClipModel);
    if (moduleId === 'ocr') currentOcrEngine = modelId;
    else if (moduleId === 'faces') currentFacesModel = modelId;
    else if (moduleId === 'clip') currentClipModel = modelId;
    await saveAppSettingsQuiet();
    await loadAiModulesStatus();

    if ((moduleId === 'faces' || moduleId === 'clip') && prevModel && prevModel !== modelId) {
        try {
            const res = await fetch(`/api/ai/model_mismatch?module_id=${encodeURIComponent(moduleId)}&target_model=${encodeURIComponent(modelId)}&prev_model=${encodeURIComponent(prevModel)}`);
            if (res.ok) {
                const info = await res.json();
                if (info.stale_count > 0) {
                    const label = moduleId === 'faces' ? 'Visages' : 'CLIP';
                    const preserveNote = moduleId === 'faces'
                        ? '\nVos noms de personnes déjà attribués seront conservés et ré-associés automatiquement.'
                        : '';
                    const ok = confirm(
                        `Modèle ${label} changé vers « ${modelId} ».\n` +
                        `${info.stale_count} média(s) déjà analysé(s) utilisaient un autre modèle.${preserveNote}\n\n` +
                        `Voulez-vous relancer automatiquement leur ré-analyse avec « ${modelId} » maintenant ?`
                    );
                    if (ok) {
                        await reindexStaleAiModel(moduleId, true);
                    }
                }
            }
        } catch (e) {}
    }
}

const _toolPollTimers = {};

function _renderExternalToolStatus(cfg, d) {
    const badge = document.getElementById(cfg.badgeId);
    const detail = document.getElementById(cfg.detailId);
    const btn = document.getElementById(cfg.btnId);
    if (!badge) return;

    badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0';
    if (d.installing) {
        badge.classList.add('bg-sky-500/20', 'text-sky-400');
        badge.textContent = 'Installation…';
        if (detail) {
            const logs = d.logs || [];
            detail.textContent = logs.length ? logs[logs.length - 1] : 'Téléchargement en cours…';
        }
        if (btn) btn.classList.add('hidden');
        return;
    }

    const pyReady = (cfg.requirePyExifTool ? Boolean(d.pyexiftool_installed) : true);
    const fullyReady = Boolean(d.installed && pyReady);
    if (fullyReady) {
        if (d.update_available && d.latest_version) {
            badge.classList.add('bg-sky-500/20', 'text-sky-400');
            badge.textContent = `v${d.version} → MÀJ v${d.latest_version}`;
            if (detail) detail.textContent = d.path || '';
            if (btn) {
                btn.classList.remove('hidden');
                btn.textContent = `Mettre à jour (v${d.latest_version})`;
                btn.setAttribute('onclick', `${cfg.installFn}(true)`);
            }
        } else {
            badge.classList.add('bg-emerald-500/20', 'text-emerald-400');
            const upToDateTag = (d.update_checked && d.latest_version) ? ' · À jour' : '';
            badge.textContent = `✓ Installé${d.version ? ' (v' + d.version + ')' : ''}${upToDateTag}`;
            if (detail) {
                detail.textContent = (d.update_checked && d.network_ok === false)
                    ? `${d.path || ''} · Hors-ligne`
                    : (d.path || '');
            }
            if (btn) btn.classList.add('hidden');
        }
        return;
    }

    badge.classList.add('bg-rose-500/20', 'text-rose-400');
    if (d.installed && cfg.requirePyExifTool && !d.pyexiftool_installed) {
        badge.textContent = 'PyExifTool manquant';
    } else if (d.binary_present && d.broken_reason) {
        badge.textContent = 'Installation corrompue';
    } else {
        badge.textContent = 'Non installé';
    }
    if (detail) {
        detail.textContent = d.last_error
            ? `Erreur : ${d.last_error}`
            : (d.broken_reason || cfg.missingHint);
    }
    if (btn) {
        btn.classList.remove('hidden');
        btn.textContent = !d.installed
            ? (d.binary_present ? 'Réparer / Installer' : `Installer ${cfg.label}`)
            : 'Installer PyExifTool';
        btn.setAttribute('onclick', `${cfg.installFn}(false)`);
    }
}

async function _loadExternalToolStatus(cfg, checkUpdate = false) {
    try {
        const res = await fetch(`${cfg.statusUrl}?check_update=${checkUpdate ? 'true' : 'false'}`);
        if (!res.ok) return;
        const d = await res.json();
        _renderExternalToolStatus(cfg, d);
        if (d.installing) {
            if (!_toolPollTimers[cfg.key]) {
                _toolPollTimers[cfg.key] = setInterval(() => _loadExternalToolStatus(cfg, false), 1500);
            }
        } else if (_toolPollTimers[cfg.key]) {
            clearInterval(_toolPollTimers[cfg.key]);
            delete _toolPollTimers[cfg.key];
        }
    } catch (e) {}
}

async function _installExternalToolNow(cfg, forceUpdate = false) {
    const btn = document.getElementById(cfg.btnId);
    if (btn) btn.classList.add('hidden');
    try {
        const res = await fetch(`${cfg.installUrl}?force=${forceUpdate ? 'true' : 'false'}`, { method: 'POST' });
        if (!res.ok && res.status !== 409) {
            const err = await res.json().catch(() => ({}));
            showAppToast(err.detail || `Impossible de lancer l'installation de ${cfg.label}.`, 'error');
            await _loadExternalToolStatus(cfg, false);
            return;
        }
        await _loadExternalToolStatus(cfg, false);
    } catch (e) {
        await _loadExternalToolStatus(cfg, false);
    }
}

const _EXIFTOOL_CFG = {
    key: 'exiftool',
    label: 'ExifTool',
    badgeId: 'settings-exiftool-badge',
    detailId: 'settings-exiftool-detail',
    btnId: 'settings-exiftool-install-btn',
    statusUrl: '/api/tools/exiftool/status',
    installUrl: '/api/tools/exiftool/install',
    installFn: 'installExifToolNow',
    requirePyExifTool: true,
    missingHint: 'Requis pour corriger les dates EXIF/GPS Google Takeout.'
};

const _FFMPEG_CFG = {
    key: 'ffmpeg',
    label: 'FFmpeg',
    badgeId: 'settings-ffmpeg-badge',
    detailId: 'settings-ffmpeg-detail',
    btnId: 'settings-ffmpeg-install-btn',
    statusUrl: '/api/tools/ffmpeg/status',
    installUrl: '/api/tools/ffmpeg/install',
    installFn: 'installFFmpegNow',
    requirePyExifTool: false,
    missingHint: 'Requis pour découper et exporter les vidéos dans le Studio.'
};

function renderExifToolStatus(d) { _renderExternalToolStatus(_EXIFTOOL_CFG, d); }
async function loadExifToolStatus(checkUpdate = false) { return _loadExternalToolStatus(_EXIFTOOL_CFG, checkUpdate); }
async function installExifToolNow(forceUpdate = false) { return _installExternalToolNow(_EXIFTOOL_CFG, forceUpdate); }

function renderFFmpegStatus(d) { _renderExternalToolStatus(_FFMPEG_CFG, d); }
async function loadFFmpegStatus(checkUpdate = false) { return _loadExternalToolStatus(_FFMPEG_CFG, checkUpdate); }
async function installFFmpegNow(forceUpdate = false) { return _installExternalToolNow(_FFMPEG_CFG, forceUpdate); }

async function browseTakeoutExtractDir() {
    const res = await fetch('/api/dialog/browse?mode=folder', { method: 'POST' });
    if (!res.ok) return;
    const d = await res.json();
    if (!d.paths || !d.paths.length) return;
    const inp = document.getElementById('settings-takeout-dir');
    if (inp) {
        inp.value = d.paths[0];
        await saveAppSettingsQuiet();
    }
}

async function clearTakeoutExtractDir() {
    const inp = document.getElementById('settings-takeout-dir');
    if (inp) {
        inp.value = '';
        await saveAppSettingsQuiet();
    }
}

async function saveAppSettingsQuiet() {
    const payload = {
        scanned_folders: document.getElementById('settings-scanned-folders').value.split('\n'),
        takeout_extract_dir: document.getElementById('settings-takeout-dir').value,
        takeout_default_architecture: document.getElementById('settings-takeout-arch')?.value || 'KEEP_ORIGINAL',
        takeout_default_album_copy_mode: document.getElementById('settings-takeout-album-copy-mode')?.value || 'ALBUMS_ONLY',
        takeout_default_fix_metadata: document.getElementById('settings-takeout-fix-meta')?.checked !== false,
        takeout_auto_merge_duplicates: document.getElementById('settings-takeout-auto-merge')?.checked !== false,
        takeout_default_delete_zips: Boolean(document.getElementById('settings-takeout-del-zips')?.checked),
        takeout_timezone_mode: document.getElementById('settings-takeout-gps-tz')?.value || 'GPS_OR_SETTINGS',
        takeout_use_gps_timezone: (document.getElementById('settings-takeout-gps-tz')?.value || 'GPS_OR_SETTINGS') === 'GPS_OR_SETTINGS',
        timezone: document.getElementById('settings-timezone').value,
        language: document.getElementById('settings-lang').value || 'fr',
        home_country: document.getElementById('settings-home-country')?.value ?? 'France',
        online_map_enabled: Boolean(document.getElementById('settings-online-map')?.checked),
        online_translate_enabled: Boolean(document.getElementById('settings-online-translate')?.checked),
        online_updates_enabled: Boolean(document.getElementById('settings-online-updates')?.checked),
        gpu_mode: currentGpuMode,
        performance_profile: currentPerfProfile,
        ocr_engine: currentOcrEngine,
        faces_model: currentFacesModel,
        clip_model: currentClipModel,
        ui_blur: currentUiBlur,
        ui_style: currentUiStyle,
        ui_lightbox_style: currentLightboxStyle,
        ui_oled: currentUiOled,
        ui_no_shadows: currentUiNoShadows,
        ui_accent: currentUiAccent,
        ui_accent_custom: currentUiAccentCustom,
        ui_fav_match_accent: currentFavMatchAccent,
        ui_tile_radius: currentTileRadius,
        ui_reduce_motion: currentReduceMotion,
        ui_video_duration_always: currentVideoDurationAlways
    };
    window.appSettings = { ...(window.appSettings || {}), ...payload };
    await fetch('/api/settings/save', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify(payload)
    });
}

async function onHomeCountryChanged() {
    await saveAppSettingsQuiet();
    if (currentTab === 'map' && typeof loadWorldMap === 'function') {
        loadWorldMap(false);
    }
}

const _PHOTOTO_TRANSPARENT_TILE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const _phototoLeafletMaps = [];
let _worldCountriesGeoPromise = null;

function isOnlineMapEnabled() {
    const el = document.getElementById('settings-online-map');
    if (el) return Boolean(el.checked);
    return Boolean(window.appSettings && window.appSettings.online_map_enabled);
}

function isOnlineTranslateEnabled() {
    const el = document.getElementById('settings-online-translate');
    if (el) return Boolean(el.checked);
    return Boolean(window.appSettings && window.appSettings.online_translate_enabled);
}

function isOnlineUpdatesEnabled() {
    const el = document.getElementById('settings-online-updates');
    if (el) return Boolean(el.checked);
    return Boolean(window.appSettings && window.appSettings.online_updates_enabled);
}

function isOfflineModeEnabled() {
    return !isOnlineMapEnabled();
}

function _getWorldCountriesGeoJson() {
    if (!_worldCountriesGeoPromise) {
        _worldCountriesGeoPromise = fetch('/static/vendor/map/world_countries.geojson')
            .then(r => (r.ok ? r.json() : null))
            .catch(() => null);
    }
    return _worldCountriesGeoPromise;
}

function _getOfflineVectorStyle(offline) {
    const theme = document.documentElement.getAttribute('data-theme') || 'light';
    const isDark = theme === 'dark' || theme === 'oled';
    if (offline) {
        return {
            color: isDark ? '#334155' : '#94a3b8',
            weight: 0.9,
            fillColor: isDark ? '#1e293b' : '#f1f5f9',
            fillOpacity: 1,
        };
    }
    return {
        color: isDark ? '#334155' : '#cbd5e1',
        weight: 0.6,
        fillColor: 'transparent',
        fillOpacity: 0,
    };
}

let _phototoOfflineCityTimers = new WeakMap();

async function _refreshOfflineCityLabels(entry) {
    if (!entry || !entry.map || !entry.interactive || !entry.offlineCitiesLayer) return;
    const offline = isOfflineModeEnabled();
    const map = entry.map;
    const zoom = map.getZoom ? map.getZoom() : 0;
    if (!offline || zoom < 5) {
        entry.offlineCitiesLayer.clearLayers();
        return;
    }
    const b = map.getBounds ? map.getBounds() : null;
    if (!b || !b.isValid || !b.isValid()) return;
    const bboxStr = `${b.getWest().toFixed(3)},${b.getSouth().toFixed(3)},${b.getEast().toFixed(3)},${b.getNorth().toFixed(3)}`;
    if (entry._lastCityBbox === bboxStr) return;
    entry._lastCityBbox = bboxStr;
    const seq = (entry._cityReqSeq = (entry._cityReqSeq || 0) + 1);
    try {
        const res = await fetch(`/api/map/cities?limit=35&bbox=${encodeURIComponent(bboxStr)}`);
        if (!res.ok || seq !== entry._cityReqSeq) return;
        const d = await res.json();
        const cities = Array.isArray(d.cities) ? d.cities : [];
        entry.offlineCitiesLayer.clearLayers();
        if (!isOfflineModeEnabled()) return;
        const theme = document.documentElement.getAttribute('data-theme') || 'light';
        const isDark = theme === 'dark' || theme === 'oled';
        cities.forEach(c => {
            const dot = new L.CircleMarker([c.lat, c.lon], {
                radius: 2.5,
                interactive: false,
                color: isDark ? '#94a3b8' : '#475569',
                weight: 1,
                fillColor: isDark ? '#e2e8f0' : '#334155',
                fillOpacity: 0.85,
            });
            dot.bindTooltip(escapeHtml(c.name), {
                permanent: true,
                direction: 'top',
                offset: [0, -2],
                interactive: false,
                className: 'phototo-offline-city-label',
            });
            dot.addTo(entry.offlineCitiesLayer);
        });
    } catch (e) {}
}

function _scheduleOfflineCityLabels(entry) {
    if (!entry || !entry.map || !entry.interactive) return;
    const prev = _phototoOfflineCityTimers.get(entry);
    if (prev) clearTimeout(prev);
    _phototoOfflineCityTimers.set(entry, setTimeout(() => _refreshOfflineCityLabels(entry), 180));
}

function _syncSingleMapLayers(entry) {
    if (!entry || !entry.map) return;
    const offline = isOfflineModeEnabled();
    const container = entry.map.getContainer ? entry.map.getContainer() : null;
    if (container) {
        container.classList.toggle('phototo-map-offline', offline);
    }
    if (entry.vectorLayer) {
        entry.vectorLayer.setStyle(_getOfflineVectorStyle(offline));
    }
    if (entry.tileLayer) {
        const targetUrl = `/api/map/tiles/{z}/{x}/{y}.png?offline=${offline ? 1 : 0}`;
        if (entry.tileLayer._url !== targetUrl) {
            entry.tileLayer.setUrl(targetUrl);
        }
    }
    if (entry.interactive && entry.offlineCitiesLayer) {
        entry._lastCityBbox = '';
        _scheduleOfflineCityLabels(entry);
    }
}

function _syncMapOnlineBtnUI(offline) {
    const onlineBtn = document.getElementById('map-online-tiles-btn');
    if (!onlineBtn) return;
    const isOnline = !offline;
    onlineBtn.classList.toggle('nav-item-active', isOnline);
    onlineBtn.classList.toggle('ui-pill', !isOnline);
    onlineBtn.title = isOnline
        ? 'Carte détaillée en ligne active (cliquer pour revenir à la carte locale)'
        : 'Activer la carte détaillée en ligne (OpenStreetMap)';
}

async function toggleMapOnlineTiles() {
    const nextOnline = !isOnlineMapEnabled();
    const chk = document.getElementById('settings-online-map');
    if (chk) chk.checked = nextOnline;
    if (window.appSettings) window.appSettings.online_map_enabled = nextOnline;
    _syncMapOnlineBtnUI(!nextOnline);
    await onOnlineOptionsChanged();
}

function refreshLeafletOfflineLayers() {
    const offline = isOfflineModeEnabled();
    const badge = document.getElementById('map-offline-badge');
    if (badge) badge.classList.toggle('hidden', !offline);
    _syncMapOnlineBtnUI(offline);
    _syncMapOnlineBtnUI(offline);

    for (let i = _phototoLeafletMaps.length - 1; i >= 0; i--) {
        const entry = _phototoLeafletMaps[i];
        const container = entry.map && entry.map.getContainer ? entry.map.getContainer() : null;
        if (!container || !document.body.contains(container)) {
            _phototoLeafletMaps.splice(i, 1);
            continue;
        }
        _syncSingleMapLayers(entry);
    }
    if (typeof refreshMapAdminBoundaryStyles === 'function') {
        refreshMapAdminBoundaryStyles();
    }
}

function phototoCreateModernMarkerIcon() {
    if (typeof L === 'undefined') return undefined;
    return new L.DivIcon({
        className: 'phototo-modern-marker-wrap',
        html: '<div class="phototo-modern-marker"></div>',
        iconSize: [18, 18],
        iconAnchor: [9, 9],
        popupAnchor: [0, -11],
    });
}

function phototoDetachMap(mapInstance) {
    if (!mapInstance) return null;
    if (typeof _phototoLeafletMaps !== 'undefined' && Array.isArray(_phototoLeafletMaps)) {
        for (let i = _phototoLeafletMaps.length - 1; i >= 0; i--) {
            if (_phototoLeafletMaps[i]?.map === mapInstance) {
                _phototoLeafletMaps.splice(i, 1);
            }
        }
    }
    try { if (typeof mapInstance.off === 'function') mapInstance.off(); } catch (_) {}
    try { if (typeof mapInstance.remove === 'function') mapInstance.remove(); } catch (_) {}
    return null;
}

function phototoAttachMapBaseLayers(mapInstance, options = {}) {
    if (!mapInstance || typeof L === 'undefined') return null;
    const offline = isOfflineModeEnabled();
    const interactive = Boolean(options.interactive);
    const skipVector = Boolean(options.skipVector);
    const tileUrl = `/api/map/tiles/{z}/{x}/{y}.png?offline=${offline ? 1 : 0}`;
    const tileLayer = new L.TileLayer(tileUrl, {
        maxZoom: 19,
        errorTileUrl: _PHOTOTO_TRANSPARENT_TILE,
    }).addTo(mapInstance);

    const offlineCitiesLayer = interactive ? new L.LayerGroup().addTo(mapInstance) : null;
    const entry = {
        map: mapInstance,
        tileLayer,
        vectorLayer: null,
        offlineCitiesLayer,
        interactive,
        _lastCityBbox: '',
        _cityReqSeq: 0,
    };
    _phototoLeafletMaps.push(entry);

    if (interactive && offlineCitiesLayer) {
        mapInstance.on('moveend zoomend', () => _scheduleOfflineCityLabels(entry));
        setTimeout(() => _scheduleOfflineCityLabels(entry), 120);
    }

    const container = mapInstance.getContainer ? mapInstance.getContainer() : null;
    if (container) container.classList.toggle('phototo-map-offline', offline);

    const badge = document.getElementById('map-offline-badge');
    if (badge) badge.classList.toggle('hidden', !offline);
    _syncMapOnlineBtnUI(offline);

    if (!skipVector) {
        _getWorldCountriesGeoJson().then(geo => {
            if (!geo) return;
            const c = mapInstance.getContainer ? mapInstance.getContainer() : null;
            if (!c || !document.body.contains(c)) return;
            entry.vectorLayer = new L.GeoJSON(geo, {
                style: () => _getOfflineVectorStyle(isOfflineModeEnabled()),
                onEachFeature: interactive
                    ? (feat, layer) => {
                        const cname = feat?.properties?.name;
                        if (cname) {
                            layer.bindTooltip(escapeHtml(cname), { sticky: true, direction: 'top', className: 'phototo-offline-country-tip' });
                        }
                    }
                    : undefined,
            }).addTo(mapInstance);
            if (entry.vectorLayer.bringToBack) {
                entry.vectorLayer.bringToBack();
            }
        });
    }

    return entry;
}

async function onOnlineOptionsChanged() {
    if (typeof _syncSettingsHubSummaries === 'function') _syncSettingsHubSummaries();
    await saveAppSettingsQuiet();
    refreshLeafletOfflineLayers();
    if (currentTab === 'map' && typeof loadWorldMap === 'function') {
        loadWorldMap(false);
    }
    loadAiModulesStatus();
    loadExifToolStatus(false);
    loadFFmpegStatus(false);
}

const onOfflineModeChanged = onOnlineOptionsChanged;

// ==================== CATÉGORIES IA & TRADUCTIONS (FR -> EN) ====================

let _settingsCategoriesCache = [];
let _settingsCategoriesSearchQuery = '';

function _normCatStr(str) {
    return String(str ?? '')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/['-]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function setSettingsCategoriesSearchQuery(q) {
    _settingsCategoriesSearchQuery = String(q || '');
    const inp = document.getElementById('cat-settings-search-input');
    if (inp && inp.value !== _settingsCategoriesSearchQuery) inp.value = _settingsCategoriesSearchQuery;
    const clearBtn = document.getElementById('cat-settings-search-clear');
    if (clearBtn) clearBtn.classList.toggle('hidden', !_settingsCategoriesSearchQuery.trim());
    renderSettingsCategoriesList();
}

function _renderSettingsCategoryRow(cat, isSub = false) {
    const cid = Number(cat.category_id);
    const isDefault = String(cat.source || '').toUpperCase() === 'DEFAULT';
    const badgeHtml = isDefault
        ? '<span class="px-1.5 py-0.5 rounded-full text-[9px] font-extrabold ui-pill opacity-75 shrink-0">Défaut</span>'
        : '<span class="px-1.5 py-0.5 rounded-full text-[9px] font-extrabold bg-[var(--accent)]/20 text-[var(--accent)] shrink-0">Perso</span>';
    const delBtn = !isDefault
        ? `<button type="button" onclick="deleteCategoryFromSettings(${cid})" title="Supprimer cette catégorie"
                   class="w-6 h-6 rounded-full ui-pill hover:bg-rose-500/20 hover:text-rose-400 text-[11px] font-extrabold flex items-center justify-center shrink-0 cursor-pointer transition">✕</button>`
        : '';
    return `
        <div class="flex flex-wrap sm:flex-nowrap items-center gap-2 ${isSub ? 'pl-5 py-1 border-l-2 border-current/15' : 'py-1'}">
            <div class="flex items-center gap-1.5 min-w-[155px] sm:w-52 shrink-0">
                ${badgeHtml}
                <span class="text-xs ${isSub ? 'font-bold opacity-85' : 'font-extrabold'} truncate" title="${escapeHtml(cat.name)}">${escapeHtml(cat.name)}</span>
            </div>
            <span class="text-[11px] opacity-40 font-bold hidden sm:inline">→</span>
            <input id="cat-en-edit-${cid}" type="text" value="${escapeHtml(cat.prompt_en || '')}"
                   placeholder="Traduction anglaise (IA)…"
                   onkeydown="if(event.key==='Enter'){event.preventDefault();updateCategoryPromptEnFromSettings(${cid});}"
                   class="ui-pill flex-1 min-w-[160px] rounded-full px-3 py-1 text-[11px] font-semibold outline-none"/>
            <button type="button" onclick="updateCategoryPromptEnFromSettings(${cid})" title="Enregistrer la traduction anglaise"
                    class="ui-pill hover:bg-[var(--bg-hover)] rounded-full px-2.5 py-1 text-[10px] font-bold shrink-0 cursor-pointer transition">
                Enregistrer
            </button>
            ${delBtn}
        </div>`;
}

function renderSettingsCategoriesList(categories = _settingsCategoriesCache) {
    _settingsCategoriesCache = Array.isArray(categories) ? categories : [];
    const badge = document.getElementById('settings-categories-count-badge');
    const parents = _settingsCategoriesCache.filter(c => !c.parent_id);
    const childrenByPid = new Map();
    _settingsCategoriesCache.forEach(c => {
        if (c.parent_id) {
            const pid = Number(c.parent_id);
            if (!childrenByPid.has(pid)) childrenByPid.set(pid, []);
            childrenByPid.get(pid).push(c);
        }
    });
    if (badge) {
        badge.textContent = `${parents.length} principale${parents.length > 1 ? 's' : ''} · ${_settingsCategoriesCache.length} total`;
    }

    const parentSel = document.getElementById('cat-settings-parent');
    if (parentSel) {
        const curVal = parentSel.value;
        parentSel.innerHTML = '<option value="">Catégorie principale</option>' + parents.map(p =>
            `<option value="${Number(p.category_id)}">${escapeHtml(p.name)}</option>`
        ).join('');
        if (curVal) parentSel.value = curVal;
    }

    const listEl = document.getElementById('settings-categories-list');
    if (!listEl) return;

    const qNorm = _normCatStr(_settingsCategoriesSearchQuery);
    const matches = c => !qNorm || _normCatStr(c.name).includes(qNorm) || _normCatStr(c.prompt_en).includes(qNorm);

    const blocks = [];
    parents.forEach(p => {
        const subs = childrenByPid.get(Number(p.category_id)) || [];
        const pMatch = matches(p);
        const matchingSubs = subs.filter(matches);
        if (!pMatch && !matchingSubs.length) return;
        const visibleSubs = pMatch ? subs : matchingSubs;
        blocks.push(`
            <div class="ui-card rounded-2xl p-3 space-y-1.5 shadow-sm">
                ${_renderSettingsCategoryRow(p, false)}
                ${visibleSubs.length ? `<div class="space-y-1 pt-1">${visibleSubs.map(s => _renderSettingsCategoryRow(s, true)).join('')}</div>` : ''}
            </div>`);
    });

    if (!blocks.length) {
        listEl.innerHTML = `<div class="text-xs opacity-60 font-semibold py-2">${qNorm ? 'Aucune catégorie ne correspond à cette recherche.' : 'Aucune catégorie configurée.'}</div>`;
        return;
    }
    listEl.innerHTML = blocks.join('');
}

async function loadSettingsCategories() {
    try {
        const res = await fetch('/api/categories/list');
        if (!res.ok) return;
        const d = await res.json();
        renderSettingsCategoriesList(d.categories || []);
    } catch (_) {}
}

async function translateNewCategoryOnline() {
    const nameInp = document.getElementById('cat-settings-name');
    const enInp = document.getElementById('cat-settings-prompt-en');
    const btn = document.getElementById('cat-settings-translate-btn');
    const text = (nameInp?.value || '').trim();
    if (!text) {
        nameInp?.focus();
        return;
    }
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Traduction…';
    }
    try {
        const res = await fetch('/api/categories/translate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) {
            if (typeof showAppToast === 'function') showAppToast(d.detail || 'Traduction en ligne indisponible.', 'warning');
            return;
        }
        if (enInp && d.en) {
            enInp.value = d.en;
            enInp.focus();
        }
        if (typeof showAppToast === 'function') showAppToast(`Traduction trouvée : ${d.en}`, 'success');
    } catch (_) {
        if (typeof showAppToast === 'function') showAppToast('Erreur réseau lors de la traduction en ligne.', 'error');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = 'En ligne';
        }
    }
}

async function createCategoryFromSettings() {
    const parentSel = document.getElementById('cat-settings-parent');
    const nameInp = document.getElementById('cat-settings-name');
    const enInp = document.getElementById('cat-settings-prompt-en');
    const name = (nameInp?.value || '').trim();
    const promptEn = (enInp?.value || '').trim();
    const parentIdRaw = (parentSel?.value || '').trim();
    const parentId = parentIdRaw ? Number(parentIdRaw) : null;
    if (!name) {
        nameInp?.focus();
        return;
    }
    try {
        const res = await fetch('/api/categories/create', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, prompt: name, prompt_en: promptEn, parent_id: parentId }),
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) {
            if (typeof showAppToast === 'function') showAppToast(d.detail || "Impossible d'ajouter cette catégorie.", 'error');
            return;
        }
        if (nameInp) nameInp.value = '';
        if (enInp) enInp.value = '';
        await loadSettingsCategories();
        if (typeof showAppToast === 'function') showAppToast(`Catégorie ajoutée : ${name}`, 'success');
    } catch (_) {}
}

async function updateCategoryPromptEnFromSettings(catId) {
    const inp = document.getElementById(`cat-en-edit-${catId}`);
    const promptEn = (inp?.value || '').trim();
    try {
        const res = await fetch('/api/categories/update', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ category_id: catId, prompt_en: promptEn }),
        });
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            if (typeof showAppToast === 'function') showAppToast(err.detail || 'Échec de la mise à jour.', 'error');
            return;
        }
        await loadSettingsCategories();
        if (typeof showAppToast === 'function') showAppToast('Traduction IA enregistrée.', 'success');
    } catch (_) {}
}

async function deleteCategoryFromSettings(catId) {
    try {
        const res = await fetch('/api/categories/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ category_id: catId }),
        });
        if (!res.ok) return;
        await loadSettingsCategories();
        if (typeof showAppToast === 'function') showAppToast('Catégorie supprimée.', 'info');
    } catch (_) {}
}

async function backupDatabaseNow() {
    const res = await fetch('/api/database/backup', {method: 'POST'});
    const msgBox = document.getElementById('backup-result-msg');
    if (res.ok) {
        const d = await res.json();
        msgBox.textContent = `✓ Sauvegarde créée (${d.size_mb} Mo) : ${d.backup_path}`;
        msgBox.classList.remove('hidden');
    }
}

async function pruneMissingFiles() {
    const btn = document.getElementById('btn-prune-missing');
    if (btn) {
        btn.disabled = true;
        btn.textContent = "Nettoyage...";
    }
    try {
        const res = await fetch('/api/database/prune_missing', {method: 'POST'});
        if (res.ok) {
            const d = await res.json();
            await loadStats(); await loadGalleryFilters(); refreshActiveMediaView();
            const msg = `Nettoyage terminé : ${d.removed_count} entrée(s) obsolète(s) supprimée(s).`;
            if (typeof showAppToast === 'function') showAppToast(msg, 'success');
            else alert(msg);
        }
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = "Nettoyer les fichiers introuvables";
        }
    }
}

async function retryMissingMetadataNow() {
    const btn = document.getElementById('btn-retry-meta');
    const origBtnLbl = btn ? btn.textContent : 'Analyser';
    if (btn) {
        btn.disabled = true;
        btn.textContent = "Récupération en cours...";
    }
    try {
        const res = await fetch('/api/metadata/retry_recovery', {method: 'POST'});
        if (res.ok) {
            const d = await res.json();
            await loadStats(); await loadGalleryFilters(); refreshActiveMediaView();
            if (typeof loadToolsSuggestionsSummary === 'function') loadToolsSuggestionsSummary();
            const msg = `Récupération terminée : ${d.repaired} fichier(s) reclassé(s), ${d.still_missing} restant(s).`;
            if (typeof showAppToast === 'function') showAppToast(msg, 'success');
            else alert(msg);
        }
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = origBtnLbl;
        }
    }
}

let _pendingPowerMode = ''; // 'restart' | 'shutdown'

function closePowerActivityModal() {
    _pendingPowerMode = '';
    const m = document.getElementById('power-activity-modal');
    if (m) m.classList.add('hidden');
}

function _openPowerActivityModal(mode) {
    _pendingPowerMode = mode;
    const isRestart = (mode === 'restart');
    const isRunning = Boolean(latestPipelineState && latestPipelineState.is_running);

    const modal = document.getElementById('power-activity-modal');
    const titleEl = document.getElementById('power-modal-title');
    const badgeEl = document.getElementById('power-modal-running-badge');
    const stepEl = document.getElementById('power-modal-running-step');
    const msgEl = document.getElementById('power-modal-msg');
    const activeChoices = document.getElementById('power-modal-active-choices');
    const idleChoices = document.getElementById('power-modal-idle-choices');
    const idleBtn = document.getElementById('power-modal-idle-confirm-btn');

    if (!modal) return;
    if (titleEl) titleEl.textContent = isRestart ? 'Redémarrer Phototo' : 'Arrêter Phototo';

    if (isRunning) {
        if (badgeEl) badgeEl.classList.remove('hidden');
        if (stepEl) stepEl.textContent = latestPipelineState.current_step || 'Activité en cours...';
        if (msgEl) {
            msgEl.textContent = isRestart
                ? "Une activité est en cours. Choisissez si vous souhaitez la mettre en pause, l'arrêter ou l'ignorer avant de redémarrer le programme :"
                : "Une activité est en cours. Choisissez si vous souhaitez la mettre en pause, l'arrêter ou l'ignorer avant d'arrêter le programme :";
        }
        if (activeChoices) activeChoices.classList.remove('hidden');
        if (idleChoices) idleChoices.classList.add('hidden');
    } else {
        if (badgeEl) badgeEl.classList.add('hidden');
        if (msgEl) {
            msgEl.textContent = isRestart
                ? 'Voulez-vous redémarrer Phototo maintenant ?'
                : 'Voulez-vous arrêter complètement Phototo ?';
        }
        if (activeChoices) activeChoices.classList.add('hidden');
        if (idleChoices) idleChoices.classList.remove('hidden');
        if (idleBtn) idleBtn.textContent = isRestart ? 'Redémarrer' : 'Arrêter';
    }

    modal.classList.remove('hidden');
}

async function executePowerAction(activityAction = 'pause') {
    const mode = _pendingPowerMode;
    closePowerActivityModal();
    if (!mode) return;

    const act = encodeURIComponent(activityAction || 'pause');
    if (mode === 'restart') {
        await fetch(`/api/system/restart?activity_action=${act}`, {method: 'POST'});
        setTimeout(() => window.location.reload(), 2000);
    } else if (mode === 'shutdown') {
        await fetch(`/api/system/shutdown?activity_action=${act}`, {method: 'POST'});
        document.body.innerHTML = `<div class="h-screen flex items-center justify-center text-xl font-extrabold">🛑 Phototo est arrêté.</div>`;
    }
}

function restartApplication() {
    _openPowerActivityModal('restart');
}

function shutdownApplication() {
    _openPowerActivityModal('shutdown');
}

window.addEventListener('beforeunload', (e) => {
    if (latestPipelineState && latestPipelineState.is_running) {
        e.preventDefault();
        e.returnValue = '';
    }
});

// ==================== BOUCLE DE STATUT EN DIRECT ====================

let wasPipelineRunning = false;
let pipelineRefreshTicks = 0;
let _pipelinePollInFlight = false;
let _lastPollNotifSig = null;
let _pipelinePollTimer = null;
let _pipelineEventSource = null;
let _pipelineSseConnected = false;
const _PIPELINE_POLL_ACTIVE_MS = 1000;
const _PIPELINE_POLL_IDLE_MS = 5000;

function _scheduleNextPipelinePoll(delayMs = null) {
    if (_pipelinePollTimer) {
        clearTimeout(_pipelinePollTimer);
        _pipelinePollTimer = null;
    }
    if (_pipelineSseConnected) return;
    if (document.hidden && !wasPipelineRunning) return;
    const ms = Number.isFinite(delayMs)
        ? Math.max(50, delayMs)
        : (wasPipelineRunning ? _PIPELINE_POLL_ACTIVE_MS : _PIPELINE_POLL_IDLE_MS);
    _pipelinePollTimer = setTimeout(() => { _pollPipelineTick(false); }, ms);
}

function triggerPipelinePollSoon(delayMs = 50) {
    if (_pipelineSseConnected) return;
    _scheduleNextPipelinePoll(delayMs);
}

function _closePipelineEventStream() {
    if (_pipelineEventSource) {
        try { _pipelineEventSource.close(); } catch (_) {}
        _pipelineEventSource = null;
    }
    _pipelineSseConnected = false;
}

function _startPipelineEventStream() {
    if (typeof EventSource !== 'function') return;
    if (_pipelineEventSource) {
        if (_pipelineEventSource.readyState !== EventSource.CLOSED) return;
        try { _pipelineEventSource.close(); } catch (_) {}
        _pipelineEventSource = null;
    }
    try {
        const es = new EventSource('/api/pipeline/stream');
        _pipelineEventSource = es;
        es.onopen = () => {
            _pipelineSseConnected = true;
            if (_pipelinePollTimer) {
                clearTimeout(_pipelinePollTimer);
                _pipelinePollTimer = null;
            }
        };
        es.onmessage = async (ev) => {
            try {
                const st = JSON.parse(ev.data || '{}');
                await _applyPipelineStatusPayload(st);
            } catch (_) {}
        };
        es.onerror = () => {
            _pipelineSseConnected = false;
            _scheduleNextPipelinePoll();
        };
    } catch (_) {
        _pipelineSseConnected = false;
        _scheduleNextPipelinePoll();
    }
}

async function _applyPipelineStatusPayload(st) {
    if (!st || typeof st !== 'object') return;
    const notifSig = Array.isArray(st.notifications)
        ? st.notifications.map(n => `${n.id}:${n.read ? 1 : 0}:${n.status || ''}:${n.timestamp || ''}`).join('|')
        : '';
    if (st.notifications && notifSig !== _lastPollNotifSig) {
        _lastPollNotifSig = notifSig;
        renderNotificationsLists(st.notifications);
    }
    latestPipelineState = st;

    if (st.is_running && st.active_task && st.active_task !== 'IDLE') {
        lastSeenActiveTask = st.active_task;
    }
    if (!st.is_running && st.current_step && st.current_step.includes('En pause') && !clientPausedTask) {
        clientPausedTask = lastSeenActiveTask || 'INGEST';
    }
    const hasMissing = (st.missing_meta_files && st.missing_meta_files.length > 0);
    const liveVisualState = _resolvePipelineVisualState(st);
    const pausedFromDb = (liveVisualState === 'idle') ? _findActivePausedActivityFromHistory(_latestActivitiesCache) : null;
    const visualState = pausedFromDb ? 'paused' : liveVisualState;
    const uiState = pausedFromDb ? {
        ...st,
        current_step: `En pause : ${pausedFromDb.title || 'Opération'}`,
        processed_items: Number(pausedFromDb.success_count) || 0,
        total_items: Number(pausedFromDb.total_items) || 0,
        percent: (Number(pausedFromDb.total_items) > 0)
            ? Math.min(100, Math.round((Number(pausedFromDb.success_count || 0) / Number(pausedFromDb.total_items)) * 100))
            : 0,
        eta_text: '--:--',
        speed_text: '--',
    } : st;

    const applyDotStyle = (dotEl) => {
        if (!dotEl) return;
        dotEl.classList.remove('bg-emerald-400', 'bg-amber-400', 'bg-rose-500', 'animate-pulse');
        _statusDotClassesForState(visualState).split(' ').forEach(cls => {
            if (cls) dotEl.classList.add(cls);
        });
    };

    renderCurrentOrPendingActivity(st, _latestActivitiesCache);

    const hasActivityBanner = (visualState !== 'idle');
    const showActivePanel = hasActivityBanner || hasMissing;

    const pulseBadge = document.getElementById('pulse-badge');
    if (pulseBadge) {
        pulseBadge.classList.toggle('hidden', !hasActivityBanner);
        applyDotStyle(pulseBadge);
    }
    applyDotStyle(document.getElementById('pop-status-dot'));
    const actBtn = document.getElementById('activity-status-btn');
    const actPill = document.getElementById('activity-notif-pill');
    const actTextEl = document.getElementById('activity-status-text');
    if (actBtn) {
        actBtn.classList.toggle('hidden', !hasActivityBanner);
        actBtn.classList.toggle('flex', hasActivityBanner);
    }
    if (actPill) {
        actPill.classList.toggle('pl-2.5', hasActivityBanner);
        actPill.classList.toggle('pr-0.5', hasActivityBanner);
        actPill.classList.toggle('py-0.5', hasActivityBanner);
        actPill.classList.toggle('gap-1.5', hasActivityBanner);
        actPill.classList.toggle('p-0.5', !hasActivityBanner);
    }
    if (actTextEl) {
        actTextEl.textContent = hasActivityBanner
            ? (uiState.is_running ? (uiState.current_step || 'Activité') : (uiState.current_step || 'En pause'))
            : '';
    }
    const emptySt = document.getElementById('task-empty-state');
    if (emptySt) emptySt.classList.toggle('hidden', showActivePanel);
    const activeSt = document.getElementById('task-active-state');
    if (activeSt) activeSt.classList.toggle('hidden', !showActivePanel);

    if (showActivePanel) {
        const uiMeta = _formatLiveActivityMeta(uiState);
        document.getElementById('pop-step-title').textContent = uiState.current_step || 'Analyse';
        document.getElementById('pipe-bar').style.width = `${uiState.percent}%`;
        document.getElementById('pop-percent-text').textContent = `${uiState.percent} %`;

        document.getElementById('pop-files-pill').innerHTML = `<span class="opacity-70 truncate">Fichiers traités</span><span class="font-extrabold tabular-nums shrink-0">${formatCount(uiState.processed_items)} / ${formatCount(uiState.total_items)}</span>`;
        const curItemEl = document.getElementById('pop-current-item');
        if (curItemEl) {
            const showCur = Boolean(uiMeta.running && (uiMeta.curItem || uiMeta.idleSec >= 3));
            curItemEl.classList.toggle('hidden', !showCur);
            if (showCur) {
                curItemEl.textContent = uiMeta.curItem
                    ? (uiMeta.idleSec >= 4 ? `En cours : ${uiMeta.curItem} (${uiMeta.idleSec}s)` : `En cours : ${uiMeta.curItem}`)
                    : `Traitement en cours… (${uiMeta.elapsedTxt})`;
            }
        }
        document.getElementById('pop-eta-pill').innerHTML = `Temps restant<br>${escapeHtml(uiMeta.etaDisplay)}`;
        document.getElementById('pop-speed-pill').innerHTML = `Vitesse<br>${escapeHtml(uiMeta.speedDisplay)}`;

        const dupsEta = document.getElementById('dups-eta-label');
        if (dupsEta) dupsEta.textContent = uiMeta.etaDisplay;
        const simsEta = document.getElementById('sims-eta-label');
        if (simsEta) simsEta.textContent = uiMeta.etaDisplay;

        document.getElementById('icon-pause-bars').classList.toggle('hidden', !st.is_running);
        document.getElementById('icon-play-triangle').classList.toggle('hidden', st.is_running);
        const pauseLbl = document.getElementById('label-pause-pipe');
        if (pauseLbl) pauseLbl.textContent = st.is_running ? 'Pause' : 'Reprendre';
        const pauseBtn = document.getElementById('btn-pause-pipe');
        if (pauseBtn) {
            pauseBtn.classList.toggle('hover:text-amber-500', st.is_running);
            pauseBtn.classList.toggle('hover:text-emerald-500', !st.is_running);
        }

        const warnBtn = document.getElementById('btn-task-warning');
        if (warnBtn) warnBtn.classList.toggle('hidden', !hasMissing);
        if (hasMissing) {
            document.getElementById('task-missing-meta-list').innerHTML = st.missing_meta_files
                .slice(0, 30)
                .map(p => `<div class="truncate">${escapeHtml(p)}</div>`)
                .join('');
        }
    }

    const box = document.getElementById('pipe-logs-box');
    if (box) {
        if (st.logs && st.logs.length) {
            const wasAtBottom = (box.scrollHeight - box.scrollTop - box.clientHeight) < 36;
            box.innerHTML = st.logs.map(l => `<div class="whitespace-normal break-words leading-snug" title="${escapeHtml(l)}">${escapeHtml(l)}</div>`).join('');
            if (wasAtBottom) box.scrollTop = box.scrollHeight;
        } else {
            box.innerHTML = '';
        }
    }

    _syncLiveHeartbeatTimer(Boolean(st.is_running));

    if (st.is_running) {
        _revealAnalysisProgressCard(st.active_task);
        _syncLiveTaskProgressCards(st);
        _syncToolsSuggestionsProgressCard(st);
        pipelineRefreshTicks++;
        const nowMs = Date.now();
        if (nowMs - _lastStatsRefreshAt >= 4500) {
            _lastStatsRefreshAt = nowMs;
            loadStats();
            if (currentTab === 'tools') loadToolsSuggestionsSummary();
        }
        if (nowMs - _lastViewRefreshAt >= 12000) {
            _lastViewRefreshAt = nowMs;
            const isLightboxOpen = !document.getElementById('lightbox-modal').classList.contains('hidden');
            if (!isLightboxOpen && selectedGalleryPaths.size === 0) {
                if ((currentTab === 'gallery' || currentTab === 'favorites' || currentTab === 'recent') && galleryPage === 1 && currentSkipOffset === 0) loadGalleryItems(false);
                else if (currentTab === 'faces' && currentTimelinePersonId === null && typeof selectedPersonIds !== 'undefined' && selectedPersonIds.size === 0) loadPersons();
                else if (currentTab === 'dups') loadDuplicates();
                else if (currentTab === 'similar') loadSimilarGroups();
            }
        }
    } else {
        _syncToolsSuggestionsProgressCard(st);
        pipelineRefreshTicks = 0;
        _lastStatsRefreshAt = 0;
        _lastViewRefreshAt = 0;
    }

    if (wasPipelineRunning && !st.is_running) {
        await loadStats();
        await loadToolsSuggestionsSummary();
        await loadGalleryFilters();
        if (currentTab === 'map') {
            if (typeof _mapBoundaryGeoCache !== 'undefined') _mapBoundaryGeoCache.clear();
            if (typeof loadWorldMap === 'function') await loadWorldMap(true);
            if (typeof _refreshMapAdminBoundaries === 'function') _refreshMapAdminBoundaries(true);
        }
        refreshActiveMediaView();
        loadActivitiesHistory();
    }
    wasPipelineRunning = st.is_running;
}

async function _pollPipelineTick(forceVisible = false) {
    if (_pipelinePollInFlight) return;
    if (!forceVisible && document.hidden && !wasPipelineRunning) return;
    _pipelinePollInFlight = true;
    try {
        const res = await fetch('/api/pipeline/status');
        if (!res.ok) return;
        const st = await res.json();
        await _applyPipelineStatusPayload(st);
    } catch (e) {} finally {
        _pipelinePollInFlight = false;
        _scheduleNextPipelinePoll();
    }
}

if (typeof EventSource === 'function') {
    _startPipelineEventStream();
    window.addEventListener('pagehide', _closePipelineEventStream);
} else {
    _scheduleNextPipelinePoll(_PIPELINE_POLL_IDLE_MS);
}
document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !_pipelineSseConnected) _pollPipelineTick(true);
});

window.addEventListener('DOMContentLoaded', async () => {
    currentUiOled = localStorage.getItem('phototo_oled') === 'on';
    const savedTheme = localStorage.getItem('phototo_theme') || 'light';
    setAppTheme(savedTheme);
    if (window.matchMedia) {
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
            if (currentUiThemeMode === 'system') setAppTheme('system');
        });
    }
    setAppNoShadows(localStorage.getItem('phototo_no_shadows') === 'off', false);
    const savedStyle = localStorage.getItem('phototo_ui_style') || (localStorage.getItem('phototo_ui_blur') === 'off' ? 'solid' : 'cristal');
    setAppStyle(savedStyle, false);
    setAppLightboxStyle(localStorage.getItem('phototo_lightbox_style') || 'studio', false);
    currentUiAccentCustom = localStorage.getItem('phototo_accent_custom') || '#6366f1';
    _applyCustomAccentCssVars(currentUiAccentCustom);
    const savedAccent = localStorage.getItem('phototo_accent') || 'default';
    setAppAccent(savedAccent, false);
    setAppFavMatchAccent(localStorage.getItem('phototo_fav_match_accent') === 'on', false);
    setAppTileRadius(localStorage.getItem('phototo_tile_radius') || 'rounded', false);
    initAllPageDensities();
    setAppReduceMotion(localStorage.getItem('phototo_reduce_motion') === 'off', false);
    setAppVideoDurationAlways(localStorage.getItem('phototo_video_duration_always') === 'always', false);
    await loadAppSettings();
    await loadLibrariesDropdown();
    await loadActivitiesHistory();
    await loadStats();
    await loadGalleryFilters();
    await loadGalleryItems();
    syncGalleryTimelineVisibility(currentTab);
    if (!isGalleryTimelineHiddenPref()) await loadGalleryTimeline();
    _initGlassSelectPopovers();
    _initGlassDatePopovers();
});

let _activeSelectPopoverEl = null;
let _activeSelectTarget = null;

function closeGlassSelectPopover() {
    if (_activeSelectPopoverEl) {
        _activeSelectPopoverEl.remove();
        _activeSelectPopoverEl = null;
    }
    _activeSelectTarget = null;
}

function _openGlassSelectPopover(selectEl) {
    if (!selectEl) return;
    if (_activeSelectTarget === selectEl && _activeSelectPopoverEl) {
        closeGlassSelectPopover();
        return;
    }
    closeGlassSelectPopover();
    _activeSelectTarget = selectEl;

    const pop = document.createElement('div');
    pop.id = 'phototo-select-popover';
    pop.className = 'fixed ui-card rounded-2xl p-1.5 shadow-2xl border border-[var(--border-col)] flex flex-col gap-0.5 overflow-y-auto';
    pop.style.zIndex = '9999';
    pop.style.maxHeight = '260px';
    pop.style.backdropFilter = 'blur(24px) saturate(150%)';
    pop.style.webkitBackdropFilter = 'blur(24px) saturate(150%)';
    pop.onclick = (e) => e.stopPropagation();

    const curVal = selectEl.value;
    const opts = Array.from(selectEl.options || []).filter(o => !o.hidden && !o.disabled);
    opts.forEach(opt => {
        const isSel = opt.value === curVal;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `w-full text-left px-3 py-1.5 rounded-xl text-xs font-bold flex items-center justify-between gap-2 transition cursor-pointer ${isSel ? 'nav-item-active' : 'hover:bg-[var(--bg-hover)]'}`;
        const lbl = document.createElement('span');
        lbl.className = 'truncate';
        lbl.textContent = opt.textContent || opt.label || opt.value;
        btn.appendChild(lbl);
        if (isSel) {
            btn.insertAdjacentHTML('beforeend', '<svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>');
        }
        btn.onclick = (e) => {
            e.stopPropagation();
            selectEl.value = opt.value;
            closeGlassSelectPopover();
            selectEl.dispatchEvent(new Event('change', { bubbles: true }));
        };
        pop.appendChild(btn);
    });

    document.body.appendChild(pop);
    _activeSelectPopoverEl = pop;

    const rect = selectEl.getBoundingClientRect();
    const minW = Math.max(Math.round(rect.width), 148);
    pop.style.minWidth = `${minW}px`;
    const pw = pop.offsetWidth || minW;
    const ph = pop.offsetHeight || 180;
    const left = Math.max(8, Math.min(window.innerWidth - pw - 8, rect.left));
    const top = (rect.bottom + 6 + ph > window.innerHeight - 8)
        ? Math.max(8, rect.top - ph - 6)
        : rect.bottom + 6;
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
}

function getListColsPref(pageKey, defaultCols = 2) {
    const raw = (typeof localStorage !== 'undefined') ? localStorage.getItem(`phototo_${pageKey}_list_cols`) : null;
    const n = parseInt(raw || '', 10);
    return (n >= 1 && n <= 4) ? n : defaultCols;
}

function getListGridClassForCols(cols, extraPrefix = '', gapCls = 'gap-2.5') {
    const c = Math.max(1, Math.min(4, parseInt(cols, 10) || 2));
    const base = c === 1
        ? `grid grid-cols-1 ${gapCls}`
        : (c === 2
            ? `grid grid-cols-1 sm:grid-cols-2 ${gapCls}`
            : (c === 3
                ? `grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 ${gapCls}`
                : `grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 ${gapCls}`));
    return extraPrefix ? `${extraPrefix} ${base}` : base;
}

function syncListColsUI(wrapId, isList, cols) {
    const wrap = document.getElementById(wrapId);
    if (!wrap) return;
    wrap.classList.toggle('hidden', !isList);
    wrap.classList.toggle('flex', isList);
    const activeCols = Math.max(1, Math.min(4, parseInt(cols, 10) || 2));
    wrap.querySelectorAll('[data-list-col]').forEach(btn => {
        const active = parseInt(btn.getAttribute('data-list-col') || '0', 10) === activeCols;
        btn.classList.toggle('nav-item-active', active);
        btn.classList.toggle('opacity-70', !active);
        btn.classList.toggle('hover:opacity-100', !active);
    });
}

function setPageListCols(pageKey, cols) {
    const c = Math.max(1, Math.min(4, parseInt(cols, 10) || 2));
    if (pageKey === 'gal') {
        const scope = typeof _getActiveMediaScope === 'function' ? _getActiveMediaScope() : 'gallery';
        if (typeof localStorage !== 'undefined') localStorage.setItem(`phototo_${scope}_list_cols`, String(c));
        syncListColsUI('gal-list-cols-wrap', typeof galleryLayout !== 'undefined' && galleryLayout === 'LIST', c);
        if (typeof refreshActiveMediaView === 'function') refreshActiveMediaView();
        return;
    }
    if (typeof localStorage !== 'undefined') localStorage.setItem(`phototo_${pageKey}_list_cols`, String(c));
    syncListColsUI(`${pageKey}-list-cols-wrap`, true, c);
    if (pageKey === 'alb' && typeof renderAlbumsOverviewFromCache === 'function') renderAlbumsOverviewFromCache();
    else if (pageKey === 'faces' && typeof renderPersonsOverviewFromCache === 'function') renderPersonsOverviewFromCache();
    else if (pageKey === 'places' && typeof renderPlacesOverviewFromCache === 'function') renderPlacesOverviewFromCache();
    else if (pageKey === 'types' && typeof renderSmartCategoriesFromCache === 'function') renderSmartCategoriesFromCache();
    else if (pageKey === 'sug' && typeof renderSugPageFromCache === 'function') renderSugPageFromCache();
    else if (pageKey === 'trash' && typeof renderTrashFromCache === 'function') renderTrashFromCache();
}

function setSegmentedGroupBy(inputId, val, onChangeFn) {
    const inp = document.getElementById(inputId);
    if (inp) inp.value = val;
    const pillsWrap = document.getElementById(`${inputId}-pills`);
    if (pillsWrap) {
        pillsWrap.querySelectorAll('[data-group-val]').forEach(btn => {
            const active = btn.getAttribute('data-group-val') === val;
            btn.classList.toggle('nav-item-active', active);
            btn.classList.toggle('opacity-70', !active);
            btn.classList.toggle('hover:opacity-100', !active);
        });
    }
    if (typeof onChangeFn === 'function') onChangeFn();
}

function _initGlassSelectPopovers() {
    if (window._glassSelectPopoversBound) return;
    window._glassSelectPopoversBound = true;
    document.addEventListener('mousedown', (e) => {
        const sel = e.target?.closest?.('select:not([multiple]):not([data-native-select])');
        if (sel && !sel.disabled) {
            e.preventDefault();
            e.stopPropagation();
            _openGlassSelectPopover(sel);
            return;
        }
        if (_activeSelectPopoverEl && !_activeSelectPopoverEl.contains(e.target)) {
            closeGlassSelectPopover();
        }
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeGlassSelectPopover();
    });
}

let _activeDatePopoverEl = null;
let _activeDateTarget = null;
let _datePopViewYear = new Date().getFullYear();
let _datePopViewMonth = new Date().getMonth();

function closeGlassDatePopover() {
    if (_activeDatePopoverEl) {
        _activeDatePopoverEl.remove();
        _activeDatePopoverEl = null;
    }
    _activeDateTarget = null;
}

function _renderGlassDatePopoverBody() {
    const pop = _activeDatePopoverEl;
    const inp = _activeDateTarget;
    if (!pop || !inp) return;

    const monthsFr = ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'];
    const daysFr = ['lu', 'ma', 'me', 'je', 've', 'sa', 'di'];
    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const selStr = String(inp.value || '');

    const firstDay = new Date(_datePopViewYear, _datePopViewMonth, 1);
    const startOffset = (firstDay.getDay() + 6) % 7; // Monday = 0
    const daysInMonth = new Date(_datePopViewYear, _datePopViewMonth + 1, 0).getDate();
    const prevMonthDays = new Date(_datePopViewYear, _datePopViewMonth, 0).getDate();

    const cells = [];
    for (let i = 0; i < 42; i++) {
        let y = _datePopViewYear;
        let m = _datePopViewMonth;
        let d;
        let outside = false;
        if (i < startOffset) {
            d = prevMonthDays - startOffset + i + 1;
            m -= 1;
            if (m < 0) { m = 11; y -= 1; }
            outside = true;
        } else if (i >= startOffset + daysInMonth) {
            d = i - (startOffset + daysInMonth) + 1;
            m += 1;
            if (m > 11) { m = 0; y += 1; }
            outside = true;
        } else {
            d = i - startOffset + 1;
        }
        const iso = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const isSel = iso === selStr;
        const isToday = iso === todayStr;
        cells.push({ d, iso, outside, isSel, isToday });
    }

    pop.innerHTML = `
        <div class="flex items-center justify-between gap-1 mb-2.5">
            <div class="flex items-center gap-0.5">
                <button type="button" data-cal-nav="prev-year" title="Année précédente"
                        class="w-7 h-7 rounded-full hover:bg-[var(--bg-hover)] flex items-center justify-center text-xs font-bold opacity-70 hover:opacity-100 transition cursor-pointer">«</button>
                <button type="button" data-cal-nav="prev-month" title="Mois précédent"
                        class="w-7 h-7 rounded-full hover:bg-[var(--bg-hover)] flex items-center justify-center text-xs font-bold opacity-70 hover:opacity-100 transition cursor-pointer">‹</button>
            </div>
            <div class="text-xs font-extrabold tracking-tight select-none">${monthsFr[_datePopViewMonth]} ${_datePopViewYear}</div>
            <div class="flex items-center gap-0.5">
                <button type="button" data-cal-nav="next-month" title="Mois suivant"
                        class="w-7 h-7 rounded-full hover:bg-[var(--bg-hover)] flex items-center justify-center text-xs font-bold opacity-70 hover:opacity-100 transition cursor-pointer">›</button>
                <button type="button" data-cal-nav="next-year" title="Année suivante"
                        class="w-7 h-7 rounded-full hover:bg-[var(--bg-hover)] flex items-center justify-center text-xs font-bold opacity-70 hover:opacity-100 transition cursor-pointer">»</button>
            </div>
        </div>
        <div class="grid grid-cols-7 gap-0.5 text-center mb-1">
            ${daysFr.map(dw => `<span class="text-[10px] font-bold opacity-50 py-1">${dw}</span>`).join('')}
        </div>
        <div class="grid grid-cols-7 gap-0.5 text-center">
            ${cells.map(c => {
                const cls = c.isSel
                    ? 'nav-item-active font-extrabold'
                    : (c.isToday ? 'ui-pill ring-1 ring-[var(--accent)] font-extrabold' : 'hover:bg-[var(--bg-hover)] font-semibold');
                const dim = c.outside && !c.isSel ? 'opacity-35' : '';
                return `<button type="button" data-cal-iso="${c.iso}" class="w-8 h-8 mx-auto rounded-full text-[11px] tabular-nums flex items-center justify-center transition cursor-pointer ${cls} ${dim}">${c.d}</button>`;
            }).join('')}
        </div>
        <div class="flex items-center justify-between gap-2 pt-2.5 mt-2 border-t border-[var(--border-subtle)]">
            <button type="button" data-cal-action="clear" class="ui-pill hover:bg-[var(--bg-hover)] px-3 py-1 rounded-full text-[11px] font-bold opacity-80 hover:opacity-100 transition cursor-pointer">Effacer</button>
            <button type="button" data-cal-action="today" data-cal-today="${todayStr}" class="nav-item-active px-3 py-1 rounded-full text-[11px] font-bold transition cursor-pointer">Aujourd'hui</button>
        </div>
    `;

    pop.querySelectorAll('[data-cal-nav]').forEach(btn => {
        btn.onclick = (e) => {
            e.stopPropagation();
            const nav = btn.getAttribute('data-cal-nav');
            if (nav === 'prev-month') {
                _datePopViewMonth -= 1;
                if (_datePopViewMonth < 0) { _datePopViewMonth = 11; _datePopViewYear -= 1; }
            } else if (nav === 'next-month') {
                _datePopViewMonth += 1;
                if (_datePopViewMonth > 11) { _datePopViewMonth = 0; _datePopViewYear += 1; }
            } else if (nav === 'prev-year') {
                _datePopViewYear -= 1;
            } else if (nav === 'next-year') {
                _datePopViewYear += 1;
            }
            _renderGlassDatePopoverBody();
        };
    });
    pop.querySelectorAll('[data-cal-iso]').forEach(btn => {
        btn.onclick = (e) => {
            e.stopPropagation();
            inp.value = btn.getAttribute('data-cal-iso') || '';
            closeGlassDatePopover();
            inp.dispatchEvent(new Event('change', { bubbles: true }));
        };
    });
    const clearBtn = pop.querySelector('[data-cal-action="clear"]');
    if (clearBtn) {
        clearBtn.onclick = (e) => {
            e.stopPropagation();
            inp.value = '';
            closeGlassDatePopover();
            inp.dispatchEvent(new Event('change', { bubbles: true }));
        };
    }
    const todayBtn = pop.querySelector('[data-cal-action="today"]');
    if (todayBtn) {
        todayBtn.onclick = (e) => {
            e.stopPropagation();
            inp.value = todayBtn.getAttribute('data-cal-today') || todayStr;
            closeGlassDatePopover();
            inp.dispatchEvent(new Event('change', { bubbles: true }));
        };
    }
}

function _openGlassDatePopover(inputEl) {
    if (!inputEl) return;
    if (_activeDateTarget === inputEl && _activeDatePopoverEl) {
        closeGlassDatePopover();
        return;
    }
    closeGlassDatePopover();
    closeGlassSelectPopover();
    _activeDateTarget = inputEl;

    const m = String(inputEl.value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) {
        _datePopViewYear = parseInt(m[1], 10);
        _datePopViewMonth = Math.max(0, Math.min(11, parseInt(m[2], 10) - 1));
    } else {
        const now = new Date();
        _datePopViewYear = now.getFullYear();
        _datePopViewMonth = now.getMonth();
    }

    const pop = document.createElement('div');
    pop.id = 'phototo-date-popover';
    pop.className = 'fixed ui-card rounded-3xl p-3.5 shadow-2xl border border-[var(--border-col)]';
    pop.style.zIndex = '9999';
    pop.style.width = '264px';
    pop.style.backdropFilter = 'blur(24px) saturate(150%)';
    pop.style.webkitBackdropFilter = 'blur(24px) saturate(150%)';
    pop.onclick = (e) => e.stopPropagation();

    document.body.appendChild(pop);
    _activeDatePopoverEl = pop;
    _renderGlassDatePopoverBody();

    const anchor = inputEl.closest('label') || inputEl;
    const rect = anchor.getBoundingClientRect();
    const pw = pop.offsetWidth || 264;
    const ph = pop.offsetHeight || 300;
    const left = Math.max(8, Math.min(window.innerWidth - pw - 8, rect.left));
    const top = (rect.bottom + 8 + ph > window.innerHeight - 8)
        ? Math.max(8, rect.top - ph - 8)
        : rect.bottom + 8;
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
}

function _initGlassDatePopovers() {
    if (window._glassDatePopoversBound) return;
    window._glassDatePopoversBound = true;
    document.addEventListener('mousedown', (e) => {
        const inp = e.target?.closest?.('input[type="date"]:not([data-native-date])');
        if (inp && !inp.disabled) {
            e.preventDefault();
            e.stopPropagation();
            _openGlassDatePopover(inp);
            return;
        }
        if (_activeDatePopoverEl && !_activeDatePopoverEl.contains(e.target)) {
            closeGlassDatePopover();
        }
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeGlassDatePopover();
    });
}

