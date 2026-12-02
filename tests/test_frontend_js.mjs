import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const JS_DIR = path.join(ROOT_DIR, 'frontend', 'static', 'js');

const JS_FILES = [
    'app.js',
    'app_suggestions.js',
    'libraries.js',
    'import_wizard.js',
    'gallery.js',
    'gallery_albums.js',
    'gallery_trash_stats.js',
    'gallery_lightbox.js',
    'ai_views.js',
    'ai_compare.js',
    'groups.js',
    'studio_exif.js',
    'studio_layers_video.js',
];

function createClassList(initial = []) {
    const set = new Set(initial);
    return {
        add: (...cls) => cls.forEach(c => c && set.add(c)),
        remove: (...cls) => cls.forEach(c => set.delete(c)),
        contains: (c) => set.has(c),
        toggle: (c, force) => {
            if (typeof force === 'boolean') {
                if (force) set.add(c);
                else set.delete(c);
                return force;
            }
            if (set.has(c)) {
                set.delete(c);
                return false;
            }
            set.add(c);
            return true;
        },
        toArray: () => Array.from(set),
    };
}

function createMockElement(tagName = 'div', id = '', initialClasses = []) {
    const attrs = new Map();
    const childMap = new Map();
    const listeners = new Map();
    const el = {
        tagName: String(tagName || 'div').toUpperCase(),
        id,
        classList: createClassList(initialClasses),
        style: {
            props: new Map(),
            setProperty: (k, v) => el.style.props.set(k, v),
            getPropertyValue: (k) => el.style.props.get(k) || '',
        },
        innerHTML: '',
        textContent: '',
        value: '',
        src: '',
        checked: false,
        disabled: false,
        files: [],
        width: 96,
        height: 54,
        scrollHeight: 0,
        scrollTop: 0,
        clientHeight: 0,
        children: [],
        dataset: {},
        setAttribute: (k, v) => attrs.set(k, String(v)),
        getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
        removeAttribute: (k) => {
            attrs.delete(k);
            if (k === 'src') el.src = '';
        },
        appendChild: (c) => {
            el.children.push(c);
            return c;
        },
        addEventListener: (ev, fn) => {
            if (!listeners.has(ev)) listeners.set(ev, []);
            listeners.get(ev).push(fn);
        },
        dispatchEvent: (evObj) => {
            const list = listeners.get(evObj.type) || [];
            list.forEach(fn => fn(evObj));
        },
        querySelector: (sel) => childMap.get(sel) || null,
        querySelectorAll: () => [],
        _setChildSelector: (sel, child) => childMap.set(sel, child),
        pause: () => { el._paused = true; },
        load: () => { el._loaded = true; },
        play: () => Promise.resolve(),
        focus: () => {},
        select: () => {},
        click: () => {},
        closest: () => null,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100 }),
        getContext: () => ({
            drawImage: () => {},
            clearRect: () => {},
            fillRect: () => {},
            save: () => {},
            restore: () => {},
            beginPath: () => {},
            closePath: () => {},
            moveTo: () => {},
            lineTo: () => {},
            quadraticCurveTo: () => {},
            arc: () => {},
            rect: () => {},
            stroke: () => {},
            fill: () => {},
            clip: () => {},
            getImageData: () => ({ data: new Uint8ClampedArray(4) }),
            putImageData: () => {},
        }),
        toDataURL: () => 'data:image/jpeg;base64,MOCK',
    };
    return el;
}

function createFrontendRuntime() {
    const byId = new Map();
    const queryMap = new Map();
    const queryAllMap = new Map();
    const docListeners = new Map();
    const winListeners = new Map();
    const storage = new Map();
    const revokedUrls = [];
    const createdElements = [];
    const activeTimeouts = new Set();

    let nextTimerId = 1;
    let fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({}) });

    const ensureElement = (id) => {
        if (!byId.has(id)) byId.set(id, createMockElement('div', id));
        return byId.get(id);
    };

    const documentObj = {
        hidden: false,
        body: createMockElement('body', 'body'),
        documentElement: createMockElement('html', 'html'),
        fullscreenElement: null,
        getElementById: (id) => ensureElement(id),
        createElement: (tag) => {
            const el = createMockElement(tag, '');
            createdElements.push(el);
            return el;
        },
        querySelector: (sel) => queryMap.get(sel) || null,
        querySelectorAll: (sel) => queryAllMap.get(sel) || [],
        addEventListener: (ev, fn) => {
            if (!docListeners.has(ev)) docListeners.set(ev, []);
            docListeners.get(ev).push(fn);
        },
        dispatchEvent: (evObj) => {
            (docListeners.get(evObj.type) || []).forEach(fn => fn(evObj));
        },
        exitFullscreen: () => Promise.resolve(),
    };

    const windowObj = {
        addEventListener: (ev, fn) => {
            if (!winListeners.has(ev)) winListeners.set(ev, []);
            winListeners.get(ev).push(fn);
        },
        matchMedia: () => ({ matches: false, addEventListener: () => {} }),
    };

    const ctx = {
        window: windowObj,
        document: documentObj,
        console,
        navigator: { clipboard: { writeText: async () => {} } },
        localStorage: {
            getItem: (k) => (storage.has(k) ? storage.get(k) : null),
            setItem: (k, v) => storage.set(k, String(v)),
            removeItem: (k) => storage.delete(k),
        },
        URL: {
            createObjectURL: () => 'blob:http://localhost/mock-blob-1',
            revokeObjectURL: (u) => revokedUrls.push(u),
        },
        fetch: (...args) => fetchImpl(...args),
        alert: () => {},
        confirm: () => true,
        setInterval: () => nextTimerId++,
        clearInterval: () => {},
        setTimeout: (fn, ms) => {
            const handle = globalThis.setTimeout(() => {
                activeTimeouts.delete(handle);
                fn();
            }, ms);
            activeTimeouts.add(handle);
            return handle;
        },
        clearTimeout: (handle) => {
            activeTimeouts.delete(handle);
            globalThis.clearTimeout(handle);
        },
        requestAnimationFrame: (fn) => 0,
        cancelAnimationFrame: () => {},
        Event,
        URLSearchParams,
        AbortController,
        AbortSignal,
        FormData: class FormData { constructor() { this.items = []; } append(k, v) { this.items.push([k, v]); } },
        encodeURIComponent,
        decodeURIComponent,
        Math,
        Number,
        String,
        Boolean,
        Array,
        Object,
        Set,
        Map,
        Date,
        RegExp,
        JSON,
        Promise,
        Error,
        parseInt,
        parseFloat,
        isNaN,
        isFinite,
    };
    ctx.globalThis = ctx;
    windowObj.document = documentObj;
    Object.assign(windowObj, {});

    vm.createContext(ctx);
    for (const file of JS_FILES) {
        const code = fs.readFileSync(path.join(JS_DIR, file), 'utf-8');
        vm.runInContext(code, ctx, { filename: file });
    }

    return {
        ctx,
        byId,
        queryMap,
        queryAllMap,
        createdElements,
        revokedUrls,
        setFetch: (fn) => { fetchImpl = fn; },
        clearPendingTimeouts: () => {
            for (const h of activeTimeouts) globalThis.clearTimeout(h);
            activeTimeouts.clear();
        },
    };
}

test('all frontend JS modules parse cleanly and load in shared browser VM scope', () => {
    const rt = createFrontendRuntime();
    try {
        assert.equal(typeof rt.ctx.escapeHtml, 'function');
        assert.equal(typeof rt.ctx.encodeSafeArg, 'function');
        assert.equal(typeof rt.ctx.formatBytes, 'function');
        assert.equal(typeof rt.ctx.thumbUrlWithVer, 'function');
        assert.equal(typeof rt.ctx.toggleSugItemSelect, 'function');
        assert.equal(typeof rt.ctx.toggleTrashItemSelect, 'function');
        assert.equal(typeof rt.ctx.closeLightbox, 'function');
        assert.equal(typeof rt.ctx.closeLibraryModal, 'function');
        assert.equal(typeof rt.ctx.closeStudioModal, 'function');
        assert.equal(typeof rt.ctx.loadWorldMap, 'function');
    } finally {
        rt.clearPendingTimeouts();
    }
});

test('XSS helpers escapeHtml, _escTileText, encodeSafeArg, and round-trip decode', () => {
    const rt = createFrontendRuntime();
    try {
        const payload = `<img src=x onerror="alert('xss')">&`;
        assert.equal(
            rt.ctx.escapeHtml(payload),
            '&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt;&amp;'
        );
        assert.equal(
            rt.ctx._escTileText(payload),
            '&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt;&amp;'
        );
        const trickyName = `O'Reilly "Album" <script> 100% 🏖️`;
        const safe = rt.ctx.encodeSafeArg(trickyName);
        assert.ok(!safe.includes("'"), 'single quotes must be percent-encoded');
        assert.ok(!safe.includes('"'), 'double quotes must be percent-encoded');
        assert.ok(!safe.includes('<'), 'angle brackets must be percent-encoded');
        assert.equal(decodeURIComponent(safe), trickyName);
    } finally {
        rt.clearPendingTimeouts();
    }
});

test('shared formatBytes, _formatBytesShort, _formatBytesWizard, and thumbUrlWithVer behave consistently', () => {
    const rt = createFrontendRuntime();
    try {
        assert.equal(rt.ctx.formatBytes(0), '');
        assert.equal(rt.ctx.formatBytes(-5, { zero: '0 Mo' }), '0 Mo');
        assert.equal(rt.ctx.formatBytes(512, { compactUnits: true }), '512 o');
        assert.equal(rt.ctx.formatBytes(2048, { compactUnits: true }), '2 Ko');
        assert.equal(rt.ctx.formatBytes(5 * 1024 * 1024), '5.0 Mo');
        assert.equal(rt.ctx.formatBytes(2 * 1024 ** 3), '2.00 Go');

        assert.equal(rt.ctx._formatBytesShort(1024 * 1024 * 3), '3.0 Mo');
        assert.equal(rt.ctx._formatBytesWizard(0), '0 Mo');
        assert.equal(rt.ctx._formatBytesWizard(2 * 1024 ** 3), '2.0 Go');

        assert.equal(
            rt.ctx.thumbUrlWithVer('D:/Photos/a\'b.jpg', { modified_ts: 42 }),
            '/thumb?path=D%3A%2FPhotos%2Fa\'b.jpg&v=42'
        );
        const previewHtml = rt.ctx.renderMediaPreview('D:/Photos/clip.mp4', 'cls', { modified_at: '100' });
        assert.ok(previewHtml.includes('/thumb?path=D%3A%2FPhotos%2Fclip.mp4&v=100'));
    } finally {
        rt.clearPendingTimeouts();
    }
});

test('toggleSugItemSelect and toggleTrashItemSelect patch DOM in O(1) without full grid re-render', () => {
    const rt = createFrontendRuntime();
    try {
        // 1. Suggestions grid O(1) toggle
        let sugGridRenders = 0;
        rt.ctx.renderSugPageFromCache = () => { sugGridRenders++; };
        const sugGrid = rt.byId.get('sug-page-grid') || createMockElement('div', 'sug-page-grid');
        rt.byId.set('sug-page-grid', sugGrid);
        sugGrid.innerHTML = 'SENTINEL_SUG_GRID';

        const sugTile = createMockElement('div', '');
        const sugBtn = createMockElement('button', '');
        sugTile._setChildSelector('.tile-select-btn', sugBtn);
        rt.queryMap.set('#sug-page-grid [data-sug-idx="0"]', sugTile);

        vm.runInContext(`
            _sugPageState.sortedItems = [{ source_path: '/p/a.jpg' }, { source_path: '/p/b.jpg' }];
            _sugPageState.selected.clear();
            _sugPageState.lastIdx = null;
            _sugPageState.layout = 'GRID';
        `, rt.ctx);

        rt.ctx.toggleSugItemSelect(0, { stopPropagation: () => {}, shiftKey: false });
        assert.equal(sugGridRenders, 0, 'single click must patch DOM without re-rendering full suggestion grid');
        assert.equal(sugGrid.innerHTML, 'SENTINEL_SUG_GRID');
        assert.ok(sugTile.classList.contains('tile-selected'));
        assert.ok(vm.runInContext(`_sugPageState.selected.has('/p/a.jpg')`, rt.ctx));

        // Shift-click range selects both suggestion items and triggers batch re-render
        rt.ctx.toggleSugItemSelect(1, { stopPropagation: () => {}, shiftKey: true });
        assert.equal(sugGridRenders, 1);
        assert.equal(vm.runInContext(`_sugPageState.selected.size`, rt.ctx), 2);

        // 2. Trash grid O(1) toggle
        let trashGridRenders = 0;
        rt.ctx.renderTrashFromCache = () => { trashGridRenders++; };
        rt.ctx.getSelectIconHTML = (sel) => (sel ? '[CHECK]' : '[EMPTY]');
        const trashGrid = createMockElement('div', 'trash-grid');
        rt.byId.set('trash-grid', trashGrid);
        trashGrid.innerHTML = 'SENTINEL_TRASH_GRID';

        const trashTile = createMockElement('div', '');
        const trashBtn = createMockElement('button', '');
        trashTile._setChildSelector('.tile-select-btn', trashBtn);
        rt.queryMap.set('#trash-grid [data-trash-idx="0"]', trashTile);

        vm.runInContext(`
            _trashLastSorted = [{ source_path: '/t/1.jpg' }, { source_path: '/t/2.jpg' }];
            selectedTrashPaths.clear();
            lastClickedTrashIdx = null;
            _trashViewState.layout = 'GRID';
        `, rt.ctx);

        rt.ctx.toggleTrashItemSelect(0, { stopPropagation: () => {}, shiftKey: false });
        assert.equal(trashGridRenders, 0, 'single click must patch DOM without re-rendering full trash grid');
        assert.equal(trashGrid.innerHTML, 'SENTINEL_TRASH_GRID');
        assert.ok(trashTile.classList.contains('tile-selected'));
        assert.equal(trashBtn.innerHTML, '[CHECK]');
        assert.ok(vm.runInContext(`selectedTrashPaths.has('/t/1.jpg')`, rt.ctx));

        // Shift-click range selects both items and triggers batch re-render
        rt.ctx.toggleTrashItemSelect(1, { stopPropagation: () => {}, shiftKey: true });
        assert.equal(trashGridRenders, 1);
        assert.equal(vm.runInContext(`selectedTrashPaths.size`, rt.ctx), 2);
    } finally {
        rt.clearPendingTimeouts();
    }
});

test('_pollPipelineTick respects document.hidden, prevents overlap, and diffs notifications', async () => {
    const rt = createFrontendRuntime();
    try {
        let fetchCount = 0;
        let notifRenderCount = 0;
        rt.ctx.renderNotificationsLists = () => { notifRenderCount++; };
        rt.ctx.renderCurrentOrPendingActivity = () => {};
        rt.ctx._syncToolsSuggestionsProgressCard = () => {};

        // 1. Hidden tab while idle -> skips fetch completely
        rt.ctx.document.hidden = true;
        vm.runInContext(`wasPipelineRunning = false; _lastPollNotifSig = null;`, rt.ctx);
        rt.setFetch(async () => {
            fetchCount++;
            return { ok: true, json: async () => ({ is_running: false, logs: [], notifications: [{ id: 1, read: false, status: 'done', timestamp: 10 }] }) };
        });
        await rt.ctx._pollPipelineTick(false);
        assert.equal(fetchCount, 0);

        // 2. Visible tick fetches once and renders notification signature once
        rt.ctx.document.hidden = false;
        await rt.ctx._pollPipelineTick(false);
        assert.equal(fetchCount, 1);
        assert.equal(notifRenderCount, 1);

        // Identical notifications on next poll -> must not re-render notifications DOM
        await rt.ctx._pollPipelineTick(false);
        assert.equal(fetchCount, 2);
        assert.equal(notifRenderCount, 1);

        // Notification changes -> re-renders once
        rt.setFetch(async () => {
            fetchCount++;
            return { ok: true, json: async () => ({ is_running: false, logs: [], notifications: [{ id: 1, read: true, status: 'done', timestamp: 10 }] }) };
        });
        await rt.ctx._pollPipelineTick(false);
        assert.equal(fetchCount, 3);
        assert.equal(notifRenderCount, 2);

        // 3. Concurrent tick while first is still in flight -> ignored
        let resolveSlow;
        rt.setFetch(() => {
            fetchCount++;
            return new Promise(res => { resolveSlow = res; });
        });
        const firstPromise = rt.ctx._pollPipelineTick(true);
        const overlappingPromise = rt.ctx._pollPipelineTick(true);
        assert.equal(fetchCount, 4);
        resolveSlow({ ok: true, json: async () => ({ is_running: false, logs: [] }) });
        await Promise.all([firstPromise, overlappingPromise]);
        assert.equal(vm.runInContext(`_pipelinePollInFlight`, rt.ctx), false);
    } finally {
        rt.clearPendingTimeouts();
    }
});

test('lifecycle cleanup: closeLightbox, closeLibraryModal, closeStudioModal, and _extractStudioVideoFilmstrip', async () => {
    const rt = createFrontendRuntime();
    try {
        // 1. closeLightbox destroys Leaflet mini map instance
        let miniRemoved = false;
        rt.ctx.cancelLightboxDelete = () => {};
        rt.ctx.closeLightboxAnalyzeModal = () => {};
        rt.ctx.closeLightboxLocationEditor = () => {};
        rt.ctx.toggleLightboxSlideshow = () => {};
        rt.ctx.resetLightboxZoom = () => {};
        rt.ctx._renderLightboxDuplicatesBar = () => {};
        vm.runInContext(`lbMiniMap = { remove: () => {} };`, rt.ctx);
        vm.runInContext(`lbMiniMap.remove = () => { globalThis.__miniRemoved = true; };`, rt.ctx);
        rt.ctx.closeLightbox();
        assert.equal(rt.ctx.__miniRemoved, true);
        assert.equal(vm.runInContext(`lbMiniMap`, rt.ctx), null);

        // 2. closeLibraryModal revokes preview blob URL + loadLibrariesDropdown escapes XSS library name
        vm.runInContext(`_pendingCreateIconPreviewUrl = 'blob:http://localhost/icon-99';`, rt.ctx);
        rt.ctx.closeLibraryModal();
        assert.ok(rt.revokedUrls.includes('blob:http://localhost/icon-99'));
        assert.equal(vm.runInContext(`_pendingCreateIconPreviewUrl`, rt.ctx), null);

        rt.setFetch(async () => ({
            ok: true,
            json: async () => ({
                active_library: `Evil"><script>alert(1)</script>`,
                libraries: { 'Evil"><script>alert(1)</script>': { name: 'Evil"><script>alert(1)</script>' } },
            }),
        }));
        await rt.ctx.loadLibrariesDropdown();
        const selectorHtml = rt.byId.get('library-selector').innerHTML;
        assert.ok(!selectorHtml.includes('<script>'));
        assert.ok(selectorHtml.includes('&lt;script&gt;'));

        // 3. closeStudioModal bumps _studioEraserReqSeq, resets crop drag state, revokes blob URL
        const seqBefore = vm.runInContext(`_studioEraserReqSeq`, rt.ctx);
        vm.runInContext(`
            _studioCropDrag = { mode: 'move' };
            studioCropRect = { x: 1, y: 1, w: 10, h: 10 };
            _studioEraserPreviewUrl = 'blob:http://localhost/eraser-1';
        `, rt.ctx);
        rt.ctx.closeStudioModal();
        assert.equal(vm.runInContext(`_studioEraserReqSeq`, rt.ctx), seqBefore + 1);
        assert.equal(vm.runInContext(`_studioCropDrag`, rt.ctx), null);
        assert.equal(vm.runInContext(`studioCropRect`, rt.ctx), null);
        assert.ok(rt.revokedUrls.includes('blob:http://localhost/eraser-1'));

        // 4. _extractStudioVideoFilmstrip cleans up probe <video> element in finally on error
        const stripEl = createMockElement('div', 'studio-tl-filmstrip');
        rt.byId.set('studio-tl-filmstrip', stripEl);
        const filmPromise = rt.ctx._extractStudioVideoFilmstrip('/media/broken.mp4');
        const probeVid = rt.createdElements.findLast(e => e.tagName === 'VIDEO');
        assert.ok(probeVid);
        probeVid.onerror(new Error('decode error'));
        await filmPromise;
        assert.equal(probeVid._paused, true);
        assert.equal(probeVid._loaded, true);
        assert.equal(probeVid.src, '');
    } finally {
        rt.clearPendingTimeouts();
    }
});

test('loadWorldMap _worldMapLoadSeq drops stale out-of-order responses', async () => {
    const rt = createFrontendRuntime();
    try {
        rt.ctx.closeSinglePlaceView = () => {};
        rt.ctx.syncPlacesLayoutSizeButtons = () => {};
        rt.ctx.syncMapHeightButtons = () => {};
        rt.ctx.syncMapBoundaryLevelButtons = () => {};
        rt.ctx.clearMapZoneSelection = () => {};
        rt.ctx._scheduleMapBoundaryRefresh = () => {};
        rt.ctx.populatePlacesYearFilterOptions = () => {};
        rt.ctx.renderPlacesOverviewFromCache = () => {};
        rt.ctx.loadCustomGroups = async () => {};
        vm.runInContext(`_worldMapExpanded = false;`, rt.ctx);

        let resolveFirst;
        let resolveSecond;
        let call = 0;
        rt.setFetch(() => {
            call++;
            if (call === 1) return new Promise(r => { resolveFirst = r; });
            return new Promise(r => { resolveSecond = r; });
        });

        const p1 = rt.ctx.loadWorldMap(false);
        const p2 = rt.ctx.loadWorldMap(false);

        // Second request finishes first with NewCity
        resolveSecond({
            ok: true,
            json: async () => ({
                points: [{ latitude: 48.85, longitude: 2.35, city: 'NewCity', country: 'France', dest_path: 'new.jpg', timestamp: 20 }],
            }),
        });
        await p2;

        // First stale request finishes late with OldCity -> must be ignored!
        resolveFirst({
            ok: true,
            json: async () => ({
                points: [{ latitude: 40.71, longitude: -74.0, city: 'OldCity', country: 'USA', dest_path: 'old.jpg', timestamp: 10 }],
            }),
        });
        await p1;

        const buckets = vm.runInContext(`_placesBucketsList.map(b => b.city)`, rt.ctx);
        assert.deepEqual(buckets, ['NewCity']);
    } finally {
        rt.clearPendingTimeouts();
    }
});

test('adaptive polling switches delay between idle (5000ms) and running (1000ms)', () => {
    const rt = createFrontendRuntime();
    try {
        const scheduledDelays = [];
        rt.ctx.setTimeout = (fn, ms) => {
            scheduledDelays.push(ms);
            return scheduledDelays.length;
        };
        rt.ctx.clearTimeout = () => {};
        rt.ctx.document.hidden = false;

        vm.runInContext(`wasPipelineRunning = false; _scheduleNextPipelinePoll();`, rt.ctx);
        vm.runInContext(`wasPipelineRunning = true; _scheduleNextPipelinePoll();`, rt.ctx);

        assert.deepEqual(scheduledDelays, [5000, 1000]);
    } finally {
        rt.clearPendingTimeouts();
    }
});

test('renderSugPageFromCache paginates large suggestion lists by chunks of 120', () => {
    const rt = createFrontendRuntime();
    try {
        const sugCont = createMockElement('div', 'sug-container');
        rt.byId.set('sug-container', sugCont);
        const generated = Array.from({ length: 250 }, (_, i) => ({
            source_path: `/s/p_${i}.jpg`,
            dest_path: `/d/p_${i}.jpg`,
            timestamp: 1710000000 + i,
            file_size: 1024,
        }));
        vm.runInContext(`
            _sugPageState.kind = 'blurry';
            _sugPageState.layout = 'GRID';
            _sugPageState.size = 'MD';
            _sugPageState.selected.clear();
            _sugPageState.renderLimit = 120;
        `, rt.ctx);
        rt.ctx._sugPageState_items = generated;
        vm.runInContext(`_sugPageState.items = globalThis._sugPageState_items;`, rt.ctx);

        rt.ctx.renderSugPageFromCache();
        assert.equal((sugCont.innerHTML.match(/data-sug-idx=/g) || []).length, 120);
        assert.ok(sugCont.innerHTML.includes('id="sug-load-more-bar"'));

        rt.ctx.showMoreSugItems(false);
        assert.equal((sugCont.innerHTML.match(/data-sug-idx=/g) || []).length, 240);

        rt.ctx.showMoreSugItems(true);
        assert.equal((sugCont.innerHTML.match(/data-sug-idx=/g) || []).length, 250);
        assert.ok(!sugCont.innerHTML.includes('id="sug-load-more-bar"'));
    } finally {
        rt.clearPendingTimeouts();
    }
});

test('renderTrashFromCache paginates large trash lists by chunks of 48', () => {
    const rt = createFrontendRuntime();
    try {
        const trashGrid = createMockElement('div', 'trash-grid');
        rt.byId.set('trash-grid', trashGrid);
        const generated = Array.from({ length: 250 }, (_, i) => ({
            source_path: `/s/trash_${i}.jpg`,
            dest_path: `/d/trash_${i}.jpg`,
            timestamp: 1710000000 + i,
            file_size: 1024,
        }));
        vm.runInContext(`
            _trashViewState.layout = 'GRID';
            _trashViewState.size = 'MD';
            selectedTrashPaths.clear();
            _trashViewState.renderLimit = 48;
        `, rt.ctx);
        rt.ctx._trash_items_tmp = generated;
        vm.runInContext(`_trashViewState.cache = globalThis._trash_items_tmp;`, rt.ctx);

        rt.ctx.renderTrashFromCache();
        assert.equal((trashGrid.innerHTML.match(/data-trash-idx=/g) || []).length, 48);
        assert.ok(trashGrid.innerHTML.includes('id="trash-load-more-bar"'));

        rt.ctx.showMoreTrashItems(false);
        assert.equal((trashGrid.innerHTML.match(/data-trash-idx=/g) || []).length, 96);

        rt.ctx.showMoreTrashItems(true);
        assert.equal((trashGrid.innerHTML.match(/data-trash-idx=/g) || []).length, 250);
        assert.ok(!trashGrid.innerHTML.includes('id="trash-load-more-bar"'));

        rt.ctx.cancelPendingTrashLoads();
        assert.equal(trashGrid.innerHTML, '');
    } finally {
        rt.clearPendingTimeouts();
    }
});

test('_startPipelineEventStream handles SSE updates and falls back to adaptive polling on error', async () => {
    const rt = createFrontendRuntime();
    try {
        const scheduledDelays = [];
        const origSetTimeout = rt.ctx.setTimeout;
        rt.ctx.setTimeout = (fn, ms) => {
            scheduledDelays.push(ms);
            return origSetTimeout(() => {}, 60000);
        };
        const createdStreams = [];
        class FakeEventSource {
            constructor(url) {
                this.url = url;
                this.closed = false;
                this.onopen = null;
                this.onmessage = null;
                this.onerror = null;
                createdStreams.push(this);
            }
            close() {
                this.closed = true;
            }
        }
        rt.ctx.EventSource = FakeEventSource;
        rt.ctx._closePipelineEventStream();
        scheduledDelays.length = 0;

        rt.ctx._startPipelineEventStream();
        assert.equal(createdStreams.length, 1);
        assert.equal(createdStreams[0].url, '/api/pipeline/stream');

        createdStreams[0].onopen();
        assert.equal(vm.runInContext('_pipelineSseConnected', rt.ctx), true);
        rt.ctx.triggerPipelinePollSoon(50);
        assert.equal(scheduledDelays.length, 0);

        await createdStreams[0].onmessage({
            data: JSON.stringify({
                is_running: false,
                active_task: 'IDLE',
                percent: 100,
                processed_items: 2,
                total_items: 2,
                notifications: [{ id: 'sse_n1', read: false, status: 'done', title: 'Préchauffage OK' }],
                logs: ['done'],
                missing_meta_files: [],
                thumbs_prewarm: { running: false, checked: 2, generated: 1, cached: 1, total: 2 },
            }),
        });
        assert.ok(String(vm.runInContext('_lastPollNotifSig', rt.ctx)).includes('sse_n1'));

        createdStreams[0].onerror();
        assert.equal(vm.runInContext('_pipelineSseConnected', rt.ctx), false);
        assert.ok(scheduledDelays.length >= 1);

        rt.ctx._closePipelineEventStream();
        assert.equal(createdStreams[0].closed, true);
    } finally {
        rt.clearPendingTimeouts();
    }
});

test('_formatLiveActivityMeta and _syncLiveHeartbeatTimer reflect initialization and active items clearly', async () => {
    const rt = createFrontendRuntime();
    try {
        const nowSec = Date.now() / 1000;
        const initMeta = rt.ctx._formatLiveActivityMeta({
            is_running: true,
            active_task: 'CLIP',
            current_step: 'Chargement du modèle IA CLIP...',
            current_item: 'Modèle vit-b-32',
            speed_text: '',
            eta_text: '',
            step_started_at: nowSec - 12,
            last_progress_at: nowSec - 6,
        });
        assert.equal(initMeta.running, true);
        assert.ok(initMeta.etaDisplay.startsWith('00m'));
        assert.ok(initMeta.speedDisplay.startsWith('Initialisation · 00m'));
        assert.equal(initMeta.curItem, 'Modèle vit-b-32');

        const activeMeta = rt.ctx._formatLiveActivityMeta({
            is_running: true,
            active_task: 'DEDUP',
            speed_text: '142.0 fich./s',
            eta_text: 'ETA: 01m15s',
            current_item: 'video_4k.mov',
            step_started_at: nowSec - 30,
            last_progress_at: nowSec - 7,
        });
        assert.equal(activeMeta.speedDisplay, '142.0 fich./s');
        assert.ok(activeMeta.etaDisplay.includes('01m15s'));
        assert.ok(activeMeta.etaDisplay.includes('+7s') || activeMeta.etaDisplay.includes('+6s') || activeMeta.etaDisplay.includes('+8s'));

        rt.ctx.renderNotificationsLists = () => {};
        rt.ctx.renderCurrentOrPendingActivity = () => {};
        rt.ctx._syncToolsSuggestionsProgressCard = () => {};
        rt.ctx._revealAnalysisProgressCard = () => {};
        rt.ctx._syncLiveTaskProgressCards = () => {};
        rt.ctx.loadStats = async () => {};
        rt.ctx.loadGalleryFilters = async () => {};
        rt.ctx.refreshActiveMediaView = () => {};
        rt.ctx.loadActivitiesHistory = async () => {};

        await rt.ctx._applyPipelineStatusPayload({
            is_running: true,
            active_task: 'FACES',
            current_step: 'Chargement du modèle de visages...',
            current_item: 'Modèle buffalo_l',
            percent: 0,
            processed_items: 0,
            total_items: 100,
            step_started_at: nowSec - 5,
            last_progress_at: nowSec - 4,
            logs: [],
            notifications: [],
            missing_meta_files: [],
        });
        assert.ok(vm.runInContext('_liveUiHeartbeatTimer !== null', rt.ctx));

        await rt.ctx._applyPipelineStatusPayload({
            is_running: false,
            active_task: 'IDLE',
            percent: 100,
            processed_items: 100,
            total_items: 100,
            logs: [],
            notifications: [],
            missing_meta_files: [],
        });
        assert.equal(vm.runInContext('_liveUiHeartbeatTimer', rt.ctx), null);
    } finally {
        rt.clearPendingTimeouts();
    }
});

test('XSS hardening in import_wizard renderCustomSubfoldersList', () => {
    const rt = createFrontendRuntime();
    try {
        const listEl = createMockElement('div', 'wiz-subfolders-list');
        rt.byId.set('wiz-subfolders-list', listEl);
        vm.runInContext(`wizardDetectedSubfolders = [{
            display_name: '<img src=x onerror=alert(1)>',
            rel_path: 'bad',
            media_count: 3,
            include: true,
            create_album: true,
            album_name: 'x" autofocus onfocus="alert(2)',
        }];`, rt.ctx);
        rt.ctx.renderCustomSubfoldersList();
        assert.ok(!listEl.innerHTML.includes('<img src=x onerror=alert(1)>'));
        assert.ok(listEl.innerHTML.includes('&lt;img src=x onerror=alert(1)&gt;'));
        assert.ok(!listEl.innerHTML.includes('onfocus="alert(2)'));
    } finally {
        rt.clearPendingTimeouts();
    }
});

test('resetAllLibraryClientCaches and refreshActiveMediaView keep cross-library views clean', () => {
    const rt = createFrontendRuntime();
    try {
        vm.runInContext(`
            openedAlbumName = 'Vacances';
            currentTimelinePersonId = 12;
            _openedPlaceBucketIdx = 3;
            allPersonsCache = [{ person_id: 1 }];
            allAlbumsCache = [{ name: 'Vacances' }];
            _statsDetailedCache = { total: 42 };
            selectedGalleryPaths.add('a.jpg');
            selectedTrashPaths.add('b.jpg');
            checkedDuplicatePaths.add('c.jpg');
            _sugPageState.items = [{ source_path: 'd.jpg' }];
            _sugPageState.sortedItems = [{ source_path: 'd.jpg' }];
            _sugPageState.newEvents = [{ suggested_name: 'Ev' }];
            _sugPageState.selected.add('d.jpg');
            _cmpViewState.dups.cache = [{ items: [1, 2] }];
            _trashViewState.cache = [{ source_path: 't.jpg' }];
        `, rt.ctx);
        rt.ctx.syncSelectionToolbar = () => {};
        rt.ctx.resetAllLibraryClientCaches();
        assert.equal(vm.runInContext('openedAlbumName', rt.ctx), null);
        assert.equal(vm.runInContext('currentTimelinePersonId', rt.ctx), null);
        assert.equal(vm.runInContext('_openedPlaceBucketIdx', rt.ctx), -1);
        assert.equal(vm.runInContext('allPersonsCache.length', rt.ctx), 0);
        assert.equal(vm.runInContext('allAlbumsCache.length', rt.ctx), 0);
        assert.equal(vm.runInContext('_statsDetailedCache', rt.ctx), null);
        assert.equal(vm.runInContext('selectedGalleryPaths.size', rt.ctx), 0);
        assert.equal(vm.runInContext('selectedTrashPaths.size', rt.ctx), 0);
        assert.equal(vm.runInContext('checkedDuplicatePaths.size', rt.ctx), 0);
        assert.equal(vm.runInContext('_sugPageState.items.length', rt.ctx), 0);
        assert.equal(vm.runInContext('_sugPageState.newEvents.length', rt.ctx), 0);
        assert.equal(vm.runInContext('_cmpViewState.dups.cache.length', rt.ctx), 0);
        assert.equal(vm.runInContext('_trashViewState.cache.length', rt.ctx), 0);

        const called = [];
        rt.ctx.loadAlbumsView = () => called.push('albums');
        rt.ctx.loadPersons = () => called.push('faces');
        rt.ctx.loadWorldMap = () => called.push('map');
        rt.ctx.loadToolsSuggestionsSummary = () => called.push('tools');
        rt.ctx.loadDuplicates = () => called.push('dups');
        rt.ctx.loadSimilarGroups = () => called.push('similar');
        rt.ctx.loadActivitiesHistory = () => called.push('activities');
        for (const tab of ['albums', 'faces', 'map', 'tools', 'dups', 'similar', 'activities']) {
            vm.runInContext(`currentTab = ${JSON.stringify(tab)}`, rt.ctx);
            rt.ctx.refreshActiveMediaView();
        }
        assert.deepEqual(called, ['albums', 'faces', 'map', 'tools', 'dups', 'similar', 'activities']);

        // Audit Lot A checks: _buildNormalizedComparisonGroups re-indexes after filter, no auto-crop on transform, /media?path & ALBUM_ADD
        const normGroups = rt.ctx._buildNormalizedComparisonGroups([
            [{ source_path: 'single.jpg', dest_path: 'single.jpg', file_size: 100 }],
            [{ source_path: 'a.jpg', dest_path: 'a.jpg', file_size: 200 }, { source_path: 'b.jpg', dest_path: 'b.jpg', file_size: 100 }],
        ], false);
        assert.equal(normGroups.length, 1);
        assert.equal(normGroups[0]._cacheIdx, 0);

        vm.runInContext("studioCropRect = null; selectStudioSidebarTab('transform');", rt.ctx);
        assert.equal(vm.runInContext('studioCropRect', rt.ctx), null);

        const sugSrc = fs.readFileSync(path.join(JS_DIR, 'app_suggestions.js'), 'utf8');
        assert.equal(sugSrc.includes('ADD_TO_ALBUM'), false);
        assert.equal(sugSrc.includes('/face_thumb'), false);
    } finally {
        rt.clearPendingTimeouts();
    }
});

test('Lot 4 Studio live straighten, brush canvas reuse, O(1) duplicate patch, chunked persons, and batch res.ok guard', async () => {
    const rt = createFrontendRuntime();
    try {
        // 1. Live straighten drag applies CSS transform without calling refreshStudioPhotoStageSource
        const stInput = createMockElement('input', 'st-straighten');
        stInput.value = '6.5';
        const stLbl = createMockElement('span', 'st-straighten-val');
        const stImg = createMockElement('img', 'studio-img');
        stImg.naturalWidth = 800;
        stImg.naturalHeight = 600;
        stImg.complete = true;
        stImg.src = '/media?path=test.jpg';
        const stVid = createMockElement('video', 'studio-video');
        stVid.src = '/media?path=vid.mp4';
        const stModal = createMockElement('div', 'studio-modal');
        rt.byId.set('st-straighten', stInput);
        rt.byId.set('st-straighten-val', stLbl);
        rt.byId.set('studio-img', stImg);
        rt.byId.set('studio-video', stVid);
        rt.byId.set('studio-modal', stModal);

        let refreshCalls = 0;
        rt.ctx.refreshStudioPhotoStageSource = () => { refreshCalls += 1; };
        rt.ctx.onStudioStraightenInput();
        assert.equal(refreshCalls, 0);
        assert.ok(String(stImg.style.transform || '').includes('rotate(6.50deg)'));
        rt.ctx.commitStudioStraightenChange();
        assert.equal(refreshCalls, 1);
        assert.equal(stImg.style.transform, 'none');

        // 2. Cached scratch canvases reused across calls & cleared on closeStudioModal
        const sc1 = rt.ctx._getStudioBrushScratchCanvases(640, 480);
        const sc2 = rt.ctx._getStudioBrushScratchCanvases(640, 480);
        assert.equal(sc1.mask, sc2.mask);
        assert.equal(sc1.pixelMask, sc2.pixelMask);
        rt.ctx.closeStudioModal();
        assert.equal(vm.runInContext('_studioBrushScratch', rt.ctx), null);
        assert.equal(stImg.src, '');
        assert.equal(stVid.src, '');

        // 3. O(1) duplicate toggle patches card DOM without re-rendering all groups
        const card = createMockElement('div', '');
        card.dataset = { dupCard: encodeURIComponent('dup/a.jpg'), isWinner: '0' };
        const cb = createMockElement('input', '');
        const lbl = createMockElement('label', '');
        const roleEl = createMockElement('span', '');
        card._setChildSelector('input[type="checkbox"]', cb);
        card._setChildSelector('label', lbl);
        card._setChildSelector('[data-dup-role]', roleEl);
        rt.queryAllMap.set('[data-dup-card]', [card]);

        let reRenderCalled = false;
        rt.ctx.renderComparisonGroupsFromCache = () => { reRenderCalled = true; };
        rt.ctx.toggleDuplicateCheck(encodeURIComponent('dup/a.jpg'), true);
        assert.equal(reRenderCalled, false);
        assert.equal(cb.checked, true);
        assert.ok(lbl.classList.contains('select-badge-checked'));
        assert.ok(roleEl.innerHTML.includes('À supprimer'));

        // 4. res.ok guards keep selections on API failure
        rt.setFetch(async () => ({ ok: false, status: 500, json: async () => ({ detail: 'boom' }) }));
        vm.runInContext("selectedGalleryPaths.add('fail.jpg');", rt.ctx);
        await rt.ctx.runGalleryBatch('FAVORITE_ADD', true);
        assert.equal(vm.runInContext('selectedGalleryPaths.size', rt.ctx), 1);

        vm.runInContext("checkedDuplicatePaths.clear(); checkedDuplicatePaths.add('dup_fail.jpg');", rt.ctx);
        await rt.ctx.deleteCheckedDuplicates();
        assert.equal(vm.runInContext('checkedDuplicatePaths.size', rt.ctx), 1);

        // 5. Recent tab supported in _getActiveGroupedContainerAndMode + no showToast left
        vm.runInContext("currentTab = 'recent';", rt.ctx);
        const grpInfo = rt.ctx._getActiveGroupedContainerAndMode();
        assert.equal(grpInfo.drawerId, 'filter-drawer');
        const lightboxSrc = fs.readFileSync(path.join(JS_DIR, 'gallery_lightbox.js'), 'utf8');
        assert.equal(/\bshowToast\s*\(/.test(lightboxSrc), false);
    } finally {
        rt.clearPendingTimeouts();
    }
});

test('Lot C Studio template XSS escaping, border frame isolation, rotation coords, lightbox state restore & batch album picker', async () => {
    const rt = createFrontendRuntime();
    try {
        // 1. Studio applied template escapes HTML and sanitizes CSS color/fontFamily
        const tplLayer = createMockElement('div', 'studio-applied-templates-layer');
        rt.byId.set('studio-applied-templates-layer', tplLayer);
        vm.runInContext(`
            studioAppliedTemplates = [{
                name: '<img src=x onerror=alert(1)>',
                hidden: false,
                text_layers: [{ text: '<b>XSS</b>', nx: 0.2, ny: 0.3, color: 'red;background:url(x)', font_family: "Bad';alert(1)", size: 40 }],
                image_overlays: []
            }];
            _renderStudioAppliedTemplatesStage();
        `, rt.ctx);
        assert.ok(tplLayer.innerHTML.includes('&lt;b&gt;XSS&lt;/b&gt;'));
        assert.equal(tplLayer.innerHTML.includes('<b>XSS</b>'), false);
        assert.equal(tplLayer.innerHTML.includes('background:url(x)'), false);
        assert.ok(tplLayer.innerHTML.includes('color:#ffffff'));

        // 2. Studio border renders on #studio-border-frame, keeping #studio-stage padding empty
        const frameEl = createMockElement('div', 'studio-border-frame');
        const stageEl = createMockElement('div', 'studio-stage');
        rt.byId.set('studio-border-frame', frameEl);
        rt.byId.set('studio-stage', stageEl);
        vm.runInContext(`
            _studioCompareOrig = false;
            studioBorder = { style: 'polaroid', color: '#112233', thickness: 4 };
            _syncStudioBorderUI();
        `, rt.ctx);
        assert.ok(frameEl.style.padding.length > 0);
        assert.equal(frameEl.style.backgroundColor, '#112233');
        assert.equal(stageEl.style.padding, '');

        // 3. studioRotate(90) transforms normalized crop & stroke coords CW
        vm.runInContext(`
            studioRotation = 0;
            studioCropRect = { nx: 0.1, ny: 0.2, nw: 0.3, nh: 0.4 };
            studioDrawStrokes = [{ mode: 'brush', points: [{ nx: 0.2, ny: 0.3 }] }];
            studioRotate(90);
        `, rt.ctx);
        const cropAfter = JSON.parse(vm.runInContext('JSON.stringify(studioCropRect)', rt.ctx));
        const ptAfter = JSON.parse(vm.runInContext('JSON.stringify(studioDrawStrokes[0].points[0])', rt.ctx));
        assert.ok(Math.abs(cropAfter.nx - 0.4) < 1e-6);
        assert.ok(Math.abs(cropAfter.ny - 0.1) < 1e-6);
        assert.ok(Math.abs(cropAfter.nw - 0.4) < 1e-6);
        assert.ok(Math.abs(ptAfter.nx - 0.7) < 1e-6);
        assert.ok(Math.abs(ptAfter.ny - 0.2) < 1e-6);

        // 4. openLightboxForCustomItem / closeLightbox restores gallery state
        const lbModal = createMockElement('div', 'lightbox-modal');
        const lbImg = createMockElement('img', 'lb-img');
        const lbVid = createMockElement('video', 'lb-video');
        const lbVidWrap = createMockElement('div', 'lb-video-wrapper');
        const lbInfo = createMockElement('div', 'lb-info-drawer');
        lbInfo.classList.add('hidden');
        rt.byId.set('lightbox-modal', lbModal);
        rt.byId.set('lb-img', lbImg);
        rt.byId.set('lb-video', lbVid);
        rt.byId.set('lb-video-wrapper', lbVidWrap);
        rt.byId.set('lb-info-drawer', lbInfo);
        rt.ctx.checkLightboxDuplicateMatch = async () => {};
        vm.runInContext(`
            currentTab = 'gallery';
            currentGalleryItems = [{ source_path: 'g1.jpg', dest_path: 'g1.jpg', timestamp: 10 }, { source_path: 'g2.jpg', dest_path: 'g2.jpg', timestamp: 20 }];
            currentSkipOffset = 120;
            galleryTotalItems = 500;
            openLightboxForCustomItem(encodeURIComponent('c.jpg'), encodeURIComponent('c.jpg'), 99, 0);
        `, rt.ctx);
        assert.equal(vm.runInContext('currentGalleryItems.length', rt.ctx), 1);
        rt.ctx.closeLightbox();
        assert.equal(vm.runInContext('currentGalleryItems.length', rt.ctx), 2);
        assert.equal(vm.runInContext('currentSkipOffset', rt.ctx), 120);
        assert.equal(vm.runInContext('galleryTotalItems', rt.ctx), 500);

        // 4b. _isTrashContext hides edit/fav/album buttons in Lightbox and restores on close
        const lbEditBtn = createMockElement('button', 'lb-btn-edit');
        const lbFavBtn = createMockElement('button', 'lb-btn-fav');
        const lbAlbBtn = createMockElement('button', 'lb-btn-add-album');
        const lbInfoDrawer = createMockElement('aside', 'lb-info-drawer', ['hidden']);
        rt.byId.set('lb-btn-edit', lbEditBtn);
        rt.byId.set('lb-btn-fav', lbFavBtn);
        rt.byId.set('lb-btn-add-album', lbAlbBtn);
        rt.byId.set('lb-info-drawer', lbInfoDrawer);
        vm.runInContext(`lightboxIsCustomItem = true; currentGalleryItems = [{ source_path: '/s/t1.jpg', dest_path: '/d/t1.jpg', _isTrashContext: true }];`, rt.ctx);
        await rt.ctx.openLightbox(0);
        assert.equal(lbEditBtn.classList.contains('hidden'), true);
        assert.equal(lbFavBtn.classList.contains('hidden'), true);
        assert.equal(lbAlbBtn.classList.contains('hidden'), true);
        rt.ctx.closeLightbox();
        assert.equal(lbEditBtn.classList.contains('hidden'), false);

        // 5. addMediaToCurrentAlbumFromGallery enters pre-selected full gallery picker session and syncs membership
        const pickerBanner = createMockElement('div', 'album-gallery-picker-banner');
        pickerBanner.classList.add('hidden');
        const pickerLabel = createMockElement('span', 'album-gallery-picker-label');
        const pickerCount = createMockElement('span', 'album-gallery-picker-count');
        const galArea = createMockElement('div', 'gallery-content-area');
        rt.byId.set('album-gallery-picker-banner', pickerBanner);
        rt.byId.set('album-gallery-picker-label', pickerLabel);
        rt.byId.set('album-gallery-picker-count', pickerCount);
        rt.byId.set('gallery-content-area', galArea);
        let syncBody = null;
        rt.setFetch(async (url, opts) => {
            if (String(url).startsWith('/api/albums/membership')) {
                return { ok: true, json: async () => ({ album_name: 'Voyages/Japon', source_paths: ['p_existing.jpg'], latest_source_path: 'p_existing.jpg', latest_gallery_index: 65 }) };
            }
            if (String(url) === '/api/albums/sync_membership') {
                syncBody = JSON.parse(opts.body);
                return { ok: true, json: async () => ({ status: 'ok', added: 1, removed: 0, total: syncBody.selected_paths.length }) };
            }
            return { ok: true, json: async () => ({ all_albums: [], items: [], years: [], albums: [] }) };
        });
        rt.ctx.switchTab = (t) => { vm.runInContext(`currentTab = '${t}';`, rt.ctx); };
        rt.ctx.openSingleAlbumView = async () => {};
        rt.ctx.loadGalleryFilters = async () => {};
        rt.ctx.loadStats = async () => {};
        vm.runInContext(`openedAlbumName = 'Voyages/Japon';`, rt.ctx);
        await rt.ctx.addMediaToCurrentAlbumFromGallery();
        assert.equal(vm.runInContext(`selectedGalleryPaths.has('p_existing.jpg')`, rt.ctx), true);
        assert.equal(vm.runInContext(`window._albumPickerSession.initialSkip`, rt.ctx), 60);
        assert.equal(pickerBanner.classList.contains('hidden'), false);
        assert.equal(pickerLabel.textContent, 'Voyages/Japon');
        assert.equal(pickerLabel.textContent.includes('coch'), false);

        // 5a-bis. toggleAlbumMoreMenu / syncSizeSliderTrack
        const morePop = createMockElement('div', 'alb-more-popover');
        morePop.classList.add('hidden');
        const moreBtn = createMockElement('button', 'alb-more-menu-btn');
        rt.byId.set('alb-more-popover', morePop);
        rt.byId.set('alb-more-menu-btn', moreBtn);
        rt.ctx.toggleAlbumMoreMenu();
        assert.equal(morePop.classList.contains('hidden'), false);
        rt.ctx.closeAlbumMoreMenu();
        assert.equal(morePop.classList.contains('hidden'), true);
        const mockSlider = createMockElement('input', 'gal-size-slider');
        mockSlider.min = '1'; mockSlider.max = '5'; mockSlider.value = '4';
        rt.ctx.syncSizeSliderTrack(mockSlider);
        assert.equal(mockSlider.style.getPropertyValue('--slider-pct'), '75%');
        vm.runInContext(`selectedGalleryPaths.add('p_new.jpg');`, rt.ctx);
        await rt.ctx.confirmAlbumGalleryPickerSession();
        assert.deepEqual(syncBody, { album_name: 'Voyages/Japon', selected_paths: ['p_existing.jpg', 'p_new.jpg'] });
        assert.equal(vm.runInContext(`window._albumPickerSession`, rt.ctx), null);

        // 5b. openStudioEmptyLauncher opens Studio with chooser buttons instead of preloading a gallery photo
        const stModal = createMockElement('div', 'studio-modal');
        stModal.classList.add('hidden');
        const stLauncher = createMockElement('div', 'studio-empty-launcher');
        stLauncher.classList.add('hidden');
        const stPickerModal = createMockElement('div', 'studio-gallery-picker-modal');
        stPickerModal.classList.add('hidden');
        const stTitle = createMockElement('h3', 'studio-launcher-title');
        rt.byId.set('studio-modal', stModal);
        rt.byId.set('studio-empty-launcher', stLauncher);
        rt.byId.set('studio-gallery-picker-modal', stPickerModal);
        rt.byId.set('studio-launcher-title', stTitle);
        rt.ctx.openEditorFromTools('PHOTO');
        assert.equal(stModal.classList.contains('hidden'), false);
        assert.equal(stLauncher.classList.contains('hidden'), false);
        assert.equal(stTitle.textContent, 'Éditeur Photo');
        assert.equal(vm.runInContext('studioDestPath', rt.ctx), '');

        // 5c. normalizeSizeLevel + slider grid density steps
        assert.equal(rt.ctx.normalizeSizeLevel('SM'), 2);
        assert.equal(rt.ctx.normalizeSizeLevel('MD'), 3);
        assert.equal(rt.ctx.normalizeSizeLevel('LG'), 4);
        assert.equal(rt.ctx.normalizeSizeLevel('5'), 5);
        assert.equal(rt.ctx.normalizeSizeLevel(1), 1);

        // 6. _startPipelineEventStream recovers when previous EventSource is CLOSED
        let esCreated = 0;
        rt.ctx.EventSource = class MockES {
            constructor() { esCreated += 1; this.readyState = 2; }
            close() {}
        };
        rt.ctx.EventSource.CLOSED = 2;
        vm.runInContext(`_pipelineEventSource = { readyState: 2, close() {} }; _startPipelineEventStream();`, rt.ctx);
        assert.equal(esCreated, 1);

        // 7. No remaining #batch-album-input or legacy size-btn triples in JS/HTML files
        const galAlbumsSrc = fs.readFileSync(path.join(JS_DIR, 'gallery_albums.js'), 'utf8');
        const galSrc = fs.readFileSync(path.join(JS_DIR, 'gallery.js'), 'utf8');
        assert.equal(galAlbumsSrc.includes('batch-album-input'), false);
        assert.equal(galSrc.includes('batch-album-input'), false);
    } finally {
        rt.clearPendingTimeouts();
    }
});
