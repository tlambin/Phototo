// ==================== MODALES : VISAGE, EXIF, STUDIO, PARAMÈTRES ====================

let taggerCurrentPath = "", isDrawingBox = false, startX = 0, startY = 0, currentNormBox = null;
async function openManualFaceModal(encDest) {
    taggerCurrentPath = decodeURIComponent(encDest);
    currentNormBox = null;
    document.getElementById('btn-save-manual-face').disabled = true;
    document.getElementById('tagger-draw-box').classList.add('hidden');
    const pRes = await fetch('/api/persons');
    if (!pRes.ok) {
        if (typeof showAppToast === 'function') showAppToast("Impossible de charger la liste des personnes.", 'error');
        return;
    }
    const pData = await pRes.json();
    document.getElementById('manual-person-select').innerHTML = '<option value="">-- Nouvelle personne --</option>' +
        (pData.persons||[]).map(p => `<option value="${p.person_id}">${escapeHtml(p.name)}</option>`).join('');
    document.getElementById('tagger-img').src = `/media?path=${encodeURIComponent(taggerCurrentPath)}`;
    document.getElementById('manual-face-modal').classList.remove('hidden');
}
function closeManualFaceModal() { document.getElementById('manual-face-modal').classList.add('hidden'); }

const tagStage = document.getElementById('tagger-stage');
tagStage.addEventListener('mousedown', e => {
    const r = tagStage.getBoundingClientRect();
    isDrawingBox = true; startX = e.clientX - r.left; startY = e.clientY - r.top;
    const b = document.getElementById('tagger-draw-box');
    b.style.left = startX+'px'; b.style.top = startY+'px'; b.style.width = '0px'; b.style.height = '0px';
    b.classList.remove('hidden');
});
window.addEventListener('mousemove', e => {
    if (!isDrawingBox) return;
    const r = tagStage.getBoundingClientRect();
    const cx = Math.max(0, Math.min(e.clientX - r.left, r.width)), cy = Math.max(0, Math.min(e.clientY - r.top, r.height));
    const x = Math.min(startX, cx), y = Math.min(startY, cy), w = Math.abs(cx - startX), h = Math.abs(cy - startY);
    const b = document.getElementById('tagger-draw-box');
    b.style.left = x+'px'; b.style.top = y+'px'; b.style.width = w+'px'; b.style.height = h+'px';
    if (w > 10 && h > 10) {
        currentNormBox = {nx1: x/r.width, ny1: y/r.height, nx2: (x+w)/r.width, ny2: (y+h)/r.height};
        document.getElementById('btn-save-manual-face').disabled = false;
    }
});
window.addEventListener('mouseup', () => { isDrawingBox = false; });

async function saveManualFaceBox() {
    if (!currentNormBox) return;
    const pid = document.getElementById('manual-person-select').value;
    await fetch('/api/faces/manual_add', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({
            dest_path: taggerCurrentPath,
            norm_x1: currentNormBox.nx1, norm_y1: currentNormBox.ny1, norm_x2: currentNormBox.nx2, norm_y2: currentNormBox.ny2,
            target_person_id: pid ? parseInt(pid,10) : null,
            new_person_name: document.getElementById('manual-new-name').value
        })
    });
    closeManualFaceModal(); refreshActiveMediaView(); loadStats();
}

let metaTargetSourcePaths = [], metaTargetOriginalTimestamps = [], metaPickerMap = null, metaPickerMarker = null;
function initOrUpdateMetaPickerMap(lat = null, lon = null) {
    if (!metaPickerMap) {
        metaPickerMap = new L.Map('meta-picker-map').setView([46.6, 1.88], 5);
        phototoAttachMapBaseLayers(metaPickerMap, { interactive: true });
        metaPickerMap.on('click', e => setMetaPickerPin(e.latlng.lat, e.latlng.lng));
    } else if (typeof refreshLeafletOfflineLayers === 'function') {
        refreshLeafletOfflineLayers();
    }
    setTimeout(() => { metaPickerMap.invalidateSize(); if (lat && lon) setMetaPickerPin(lat, lon); }, 150);
}
function setMetaPickerPin(lat, lon) {
    document.getElementById('meta-lat').value = Number(lat).toFixed(6);
    document.getElementById('meta-lon').value = Number(lon).toFixed(6);
    if (!metaPickerMarker) metaPickerMarker = new L.Marker([lat, lon]).addTo(metaPickerMap);
    else metaPickerMarker.setLatLng([lat, lon]);
    metaPickerMap.setView([lat, lon], 12);
}
async function searchPlaceForMetaMap() {
    const q = document.getElementById('meta-place-search').value.trim();
    if (!q) return;
    const res = await fetch(`/api/map/search?limit=1&q=${encodeURIComponent(q)}`);
    if (!res.ok) return;
    const payload = await res.json();
    const d = Array.isArray(payload.results) ? payload.results : [];
    if (d.length) setMetaPickerPin(parseFloat(d[0].lat), parseFloat(d[0].lon));
}
async function openMetadataModalSingle(encSrc) {
    const src = decodeURIComponent(encSrc);
    metaTargetSourcePaths = [src];
    const res = await fetch(`/api/metadata/inspect?source_path=${encodeURIComponent(src)}`);
    const d = await res.json();
    metaTargetOriginalTimestamps = [d.timestamp || 0];
    document.getElementById('meta-datetime').value = d.datetime_local_iso || '';
    document.getElementById('meta-lat').value = d.latitude || '';
    document.getElementById('meta-lon').value = d.longitude || '';
    document.getElementById('meta-sequence-panel').classList.add('hidden');
    document.getElementById('metadata-modal').classList.remove('hidden');
    initOrUpdateMetaPickerMap(d.latitude, d.longitude);
}
async function openMetadataModalForSelection() {
    const arr = Array.from(selectedGalleryPaths);
    if (!arr.length) { showAppToast("Cochez d'abord une ou plusieurs photos dans la Galerie.", 'info'); return; }
    metaTargetSourcePaths = arr;
    const tsMap = {}; currentGalleryItems.forEach(i => tsMap[i.source_path] = i.timestamp || 0);
    metaTargetOriginalTimestamps = arr.map(s => tsMap[s] || 0);
    const res = await fetch(`/api/metadata/inspect?source_path=${encodeURIComponent(arr[0])}`);
    const d = await res.json();
    document.getElementById('meta-datetime').value = d.datetime_local_iso || '';
    document.getElementById('meta-sequence-panel').classList.toggle('hidden', arr.length < 2);
    document.getElementById('metadata-modal').classList.remove('hidden');
    updateSequentialPreview();
    initOrUpdateMetaPickerMap(d.latitude, d.longitude);
}
function closeMetadataModal() {
    if (metaPickerMap) {
        metaPickerMap = (typeof phototoDetachMap === 'function') ? phototoDetachMap(metaPickerMap) : (metaPickerMap.remove(), null);
        metaPickerMarker = null;
    }
    document.getElementById('metadata-modal').classList.add('hidden');
}
function updateSequentialPreview() {
    if (metaTargetSourcePaths.length < 2) return;
    const dtVal = document.getElementById('meta-datetime').value;
    if (!dtVal) return;
    const mode = document.querySelector('input[name="time_seq_mode"]:checked').value;
    const step = parseInt(document.getElementById('meta-step-sec').value || '17', 10);
    const baseMs = new Date(dtVal).getTime();
    const firstOrig = metaTargetOriginalTimestamps[0] || 0;
    const lines = [];
    for (let i = 0; i < Math.min(metaTargetSourcePaths.length, 5); i++) {
        let ms = baseMs;
        if (mode === 'FIXED_STEP') ms = baseMs + i * step * 1000;
        else if (mode === 'PRESERVE_GAPS' && i > 0) {
            const orig = metaTargetOriginalTimestamps[i] || 0;
            ms = (orig > firstOrig && firstOrig > 0) ? (baseMs + (orig - firstOrig) * 1000) : (baseMs + i * step * 1000);
        }
        lines.push(`<div>Fichier #${i+1} ➔ <b>${new Date(ms).toLocaleTimeString('fr-FR')}</b></div>`);
    }
    document.getElementById('meta-seq-preview').innerHTML = lines.join('');
}
async function saveMetadataChanges() {
    const dtVal = document.getElementById('meta-datetime').value;
    const lat = document.getElementById('meta-lat').value;
    const lon = document.getElementById('meta-lon').value;
    await fetch('/api/metadata/batch_update', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({
            source_paths: metaTargetSourcePaths,
            start_datetime_iso: dtVal ? (dtVal.length === 16 ? dtVal+':00' : dtVal) : null,
            time_sequence_mode: document.querySelector('input[name="time_seq_mode"]:checked')?.value || 'PRESERVE_GAPS',
            step_seconds: parseInt(document.getElementById('meta-step-sec').value || '17', 10),
            latitude: lat !== '' ? parseFloat(lat) : null,
            longitude: lon !== '' ? parseFloat(lon) : null,
            description: document.getElementById('meta-desc').value || null
        })
    });
    closeMetadataModal();
    refreshActiveMediaView();
    if (typeof loadLightboxMetadataInfo === 'function' && !document.getElementById('lb-info-drawer')?.classList.contains('hidden')) {
        await loadLightboxMetadataInfo();
    }
}
async function stripMetadata(gpsOnly, allExif) {
    await fetch('/api/metadata/batch_strip', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({source_paths: metaTargetSourcePaths, strip_gps: gpsOnly, strip_all_exif: allExif})
    });
    closeMetadataModal();
    refreshActiveMediaView();
    if (typeof loadLightboxMetadataInfo === 'function' && !document.getElementById('lb-info-drawer')?.classList.contains('hidden')) {
        await loadLightboxMetadataInfo();
    }
}

// ==================== ÉDITEUR STUDIO PHOTO & VIDÉO PRO ====================

let studioSourcePath = "", studioDestPath = "", studioIsVideo = false, studioMouseTool = "CROP";
let studioRotation = 0, studioStraighten = 0, studioFlipH = false, studioFlipV = false;
let studioCropRect = null, studioEraserBoxes = [], studioEraserStrokes = [], studioDrawStrokes = [];
let studioGlareStrokes = [], studioRedeyeStrokes = [], studioBlemishStrokes = [];
let _studioRetouchUndoOrder = [];
let studioImageOverlays = [], studioExtraTextLayers = [], studioExtraClips = [];
let studioDrawing = false, stStartX = 0, stStartY = 0;
let _studioCurrentTab = 'transform';
let _studioDecorationSubtab = 'draw';
let _studioRetouchMode = 'object';
let _studioOrigImgEl = null;
let _studioBrushMode = 'brush';
let _studioBrushColor = '#f43f5e';
let _studioActiveDrawStroke = null;
let _studioAiInstallTimer = null;
let _studioOrigMediaUrl = '';
let _studioEraserPreviewUrl = '';
let _studioShowEraserMasks = false;
let _studioActiveBrushStroke = null;
let _studioEraserReqSeq = 0;
let _studioZoomScale = 1;
let _studioPanX = 0;
let _studioPanY = 0;
let _studioPanDrag = null;
let _studioCropAspect = 'free';
let _studioActivePreset = 'original';
let _studioCompareOrig = false;
let _studioSplitCompare = false;
let _studioSplitPct = 50;
let _studioSplitDrag = false;
let _studioGridMode = 0; // 0=off, 1=thirds
let _studioVideoLoop = true;
let _studioVideoDur = 0;
let _studioVideoListenersBound = false;
let _studioTlDragMode = null;
let _studioCropDrag = null;
let _studioTextDrag = null;
let _studioShapeDrag = null;
let _studioOverlayDrag = null;
let _studioExtraTextDrag = null;
let _studioHistRaf = null;
let _studioLibBinFilter = '';
let _studioHistory = [];
let _studioHistoryIdx = -1;

const STUDIO_FILTER_PRESETS = [
    { key: 'original', label: 'Original',   b: 1.0,  c: 1.0,  s: 1.0,  w: 0.0,   t: 0.0,   f: 0.0,  v: 0.0 },
    { key: 'vivid',    label: 'Vif',        b: 1.05, c: 1.15, s: 1.4,  w: 0.1,   t: 0.0,   f: 0.0,  v: 0.0 },
    { key: 'soft',     label: 'Doux',       b: 1.05, c: 0.9,  s: 0.85, w: 0.05,  t: 0.0,   f: 0.25, v: 0.15 },
    { key: 'warm',     label: 'Doré',       b: 1.05, c: 1.05, s: 1.12, w: 0.45,  t: 0.05,  f: 0.05, v: 0.05 },
    { key: 'cool',     label: 'Azur',       b: 1.0,  c: 1.08, s: 1.05, w: -0.35, t: -0.05, f: 0.0,  v: 0.1 },
    { key: 'cinema',   label: 'Cinéma',     b: 0.95, c: 1.25, s: 0.85, w: -0.2,  t: 0.08,  f: 0.15, v: 0.4 },
    { key: 'bw',       label: 'N&B',        b: 1.0,  c: 1.28, s: 0.0,  w: 0.0,   t: 0.0,   f: 0.0,  v: 0.2 },
    { key: 'bw_high',  label: 'N&B Fort',   b: 1.02, c: 1.48, s: 0.0,  w: 0.0,   t: 0.0,   f: 0.0,  v: 0.32 },
    { key: 'sepia',    label: 'Sépia',      b: 1.02, c: 1.1,  s: 0.25, w: 0.55,  t: 0.08,  f: 0.15, v: 0.2 },
    { key: 'vintage',  label: 'Vintage',    b: 1.04, c: 0.94, s: 0.72, w: 0.28,  t: -0.08, f: 0.35, v: 0.3 },
    { key: 'nordic',   label: 'Nordique',   b: 1.02, c: 1.12, s: 0.82, w: -0.45, t: -0.05, f: 0.12, v: 0.15 },
    { key: 'sunset',   label: 'Coucher',    b: 1.04, c: 1.14, s: 1.25, w: 0.52,  t: 0.22,  f: 0.05, v: 0.18 },
    { key: 'dramatic', label: 'Dramat.',    b: 0.92, c: 1.42, s: 0.75, w: -0.1,  t: 0.05,  f: 0.08, v: 0.45 },
    { key: 'matte',    label: 'Argent.',    b: 1.02, c: 0.92, s: 0.78, w: 0.15,  t: -0.05, f: 0.45, v: 0.25 },
    { key: 'neon',     label: 'Contraste',  b: 1.0,  c: 1.38, s: 1.35, w: -0.1,  t: 0.2,   f: 0.0,  v: 0.3 },
];

function _fmtStudioSec(sec) {
    const s = Math.max(0, Number(sec || 0));
    const m = Math.floor(s / 60);
    const rem = (s % 60).toFixed(1).padStart(4, '0');
    return `${String(m).padStart(2, '0')}:${rem}`;
}

let studioBgRemove = { enabled: false, mode: 'transparent' };
let studioAutoRetouch = { enabled: false, strength: 0.65, skin_wrinkles: true, redeye: true, blemish_glare: true };
let studioBorder = { style: 'none', color: '#ffffff', thickness: 3.0 };
let studioAppliedTemplates = [];
let _studioEditingTemplateId = null;
let _studioEditingAppliedIdx = null;

function _captureStudioSnapshot() {
    return JSON.stringify({
        rotate: studioRotation,
        straighten: studioStraighten,
        flipH: studioFlipH,
        flipV: studioFlipV,
        aspect: _studioCropAspect,
        preset: _studioActivePreset,
        presetInt: document.getElementById('st-preset-intensity')?.value || '100',
        crop: studioCropRect,
        erasers: studioEraserBoxes,
        strokes: studioEraserStrokes,
        glareStrokes: studioGlareStrokes,
        redeyeStrokes: studioRedeyeStrokes,
        blemishStrokes: studioBlemishStrokes,
        retouchOrder: _studioRetouchUndoOrder,
        bgRemove: { ...studioBgRemove },
        autoRetouch: { ...studioAutoRetouch },
        border: { ...studioBorder },
        drawStrokes: studioDrawStrokes,
        overlays: studioImageOverlays,
        extraTexts: studioExtraTextLayers,
        extraClips: studioExtraClips,
        appliedTemplates: studioAppliedTemplates,
        bright: document.getElementById('st-bright')?.value || '1.0',
        contrast: document.getElementById('st-contrast')?.value || '1.0',
        highlights: document.getElementById('st-highlights')?.value || '0.0',
        shadows: document.getElementById('st-shadows')?.value || '0.0',
        fade: document.getElementById('st-fade')?.value || '0.0',
        sat: document.getElementById('st-sat')?.value || '1.0',
        warmth: document.getElementById('st-warmth')?.value || '0.0',
        tint: document.getElementById('st-tint')?.value || '0.0',
        sharp: document.getElementById('st-sharp')?.value || '1.0',
        grain: document.getElementById('st-grain')?.value || '0.0',
        vignette: document.getElementById('st-vignette')?.value || '0.0',
        textVal: document.getElementById('st-text-val')?.value || '',
        textCol: document.getElementById('st-text-color')?.value || '#ffffff',
        textBg: document.getElementById('st-text-bg')?.value || 'transparent',
        textSize: document.getElementById('st-text-size')?.value || '40',
        textOp: document.getElementById('st-text-opacity')?.value || '1.0',
        textX: document.getElementById('st-text-x')?.value || '5',
        textY: document.getElementById('st-text-y')?.value || '86',
        textStart: document.getElementById('st-text-start')?.value || '0',
        textEnd: document.getElementById('st-text-end')?.value || '0',
        textFont: document.getElementById('st-text-font')?.value || '',
        textStyles: { ...studioTextStyles },
        drawLayerHidden: Boolean(typeof studioDrawLayerHidden !== 'undefined' && studioDrawLayerHidden),
        vidStart: document.getElementById('st-vid-start')?.value || '0',
        vidEnd: document.getElementById('st-vid-end')?.value || '0',
        vidSpeed: document.getElementById('st-vid-speed')?.value || '1.0',
        vidMute: Boolean(document.getElementById('st-vid-mute')?.checked),
        vidAudio: document.getElementById('st-vid-audio')?.value || '',
        mixMode: document.getElementById('st-audio-mix-mode')?.value || 'replace',
        origVol: document.getElementById('st-orig-vol')?.value || '1.0',
        musicVol: document.getElementById('st-music-vol')?.value || '1.0',
    });
}

function _restoreStudioSnapshot(jsonStr) {
    if (!jsonStr) return;
    try {
        const st = JSON.parse(jsonStr);
        studioRotation = Number(st.rotate || 0);
        studioStraighten = Number(st.straighten || 0);
        studioFlipH = Boolean(st.flipH);
        studioFlipV = Boolean(st.flipV);
        _studioCropAspect = st.aspect || 'free';
        _studioActivePreset = st.preset || 'original';
        studioCropRect = st.crop ? { ...st.crop } : null;
        studioEraserBoxes = Array.isArray(st.erasers) ? st.erasers.map(b => ({ ...b })) : [];
        studioEraserStrokes = Array.isArray(st.strokes) ? st.strokes.map(s => ({ nr: s.nr, points: (s.points || []).map(p => ({ ...p })) })) : [];
        studioGlareStrokes = Array.isArray(st.glareStrokes) ? st.glareStrokes.map(s => ({ nr: s.nr, points: (s.points || []).map(p => ({ ...p })) })) : [];
        studioRedeyeStrokes = Array.isArray(st.redeyeStrokes) ? st.redeyeStrokes.map(s => ({ nr: s.nr, points: (s.points || []).map(p => ({ ...p })) })) : [];
        studioBlemishStrokes = Array.isArray(st.blemishStrokes) ? st.blemishStrokes.map(s => ({ nr: s.nr, points: (s.points || []).map(p => ({ ...p })) })) : [];
        _studioRetouchUndoOrder = Array.isArray(st.retouchOrder) ? [...st.retouchOrder] : [];
        studioBgRemove = st.bgRemove ? { ...st.bgRemove } : { enabled: false, mode: 'transparent' };
        studioAutoRetouch = st.autoRetouch ? { ...st.autoRetouch } : { enabled: false, strength: 0.65, skin_wrinkles: true, redeye: true, blemish_glare: true };
        studioBorder = st.border ? { ...st.border } : { style: 'none', color: '#ffffff', thickness: 3.0 };
        studioDrawStrokes = Array.isArray(st.drawStrokes) ? st.drawStrokes.map(s => ({ ...s, points: (s.points || []).map(p => ({ ...p })) })) : [];
        studioImageOverlays = Array.isArray(st.overlays) ? st.overlays.map(o => ({ ...o })) : [];
        studioExtraTextLayers = Array.isArray(st.extraTexts) ? st.extraTexts.map(t => ({ ...t })) : [];
        studioExtraClips = Array.isArray(st.extraClips) ? st.extraClips.map(c => ({ ...c })) : [];
        studioAppliedTemplates = Array.isArray(st.appliedTemplates) ? st.appliedTemplates.map(a => ({ ...a })) : [];

        const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
        setVal('st-straighten', String(studioStraighten));
        setVal('st-preset-intensity', st.presetInt ?? '100');
        setVal('st-bright', st.bright ?? '1.0');
        setVal('st-contrast', st.contrast ?? '1.0');
        setVal('st-highlights', st.highlights ?? '0.0');
        setVal('st-shadows', st.shadows ?? '0.0');
        setVal('st-fade', st.fade ?? '0.0');
        setVal('st-sat', st.sat ?? '1.0');
        setVal('st-warmth', st.warmth ?? '0.0');
        setVal('st-tint', st.tint ?? '0.0');
        setVal('st-sharp', st.sharp ?? '1.0');
        setVal('st-grain', st.grain ?? '0.0');
        setVal('st-vignette', st.vignette ?? '0.0');
        setVal('st-text-val', st.textVal ?? '');
        setVal('st-text-color', st.textCol ?? '#ffffff');
        setVal('st-text-bg', st.textBg ?? 'transparent');
        setVal('st-text-size', st.textSize ?? '40');
        setVal('st-text-opacity', st.textOp ?? '1.0');
        setVal('st-text-x', st.textX ?? '5');
        setVal('st-text-y', st.textY ?? '86');
        setVal('st-text-start', st.textStart ?? '0');
        setVal('st-text-end', st.textEnd ?? '0');
        if (st.textFont !== undefined) setVal('st-text-font', st.textFont);
        if (st.textStyles) {
            studioTextStyles = {
                bold: st.textStyles.bold !== false,
                italic: Boolean(st.textStyles.italic),
                shadow: st.textStyles.shadow !== false,
            };
            _syncStudioTextStyleButtonsUI();
        }
        if (typeof studioDrawLayerHidden !== 'undefined' && st.drawLayerHidden !== undefined) {
            studioDrawLayerHidden = Boolean(st.drawLayerHidden);
        }
        setVal('st-vid-start', st.vidStart ?? '0');
        setVal('st-vid-end', st.vidEnd ?? '0');
        setVal('st-vid-speed', st.vidSpeed ?? '1.0');
        const mu = document.getElementById('st-vid-mute'); if (mu) mu.checked = Boolean(st.vidMute);
        setVal('st-vid-audio', st.vidAudio ?? '');
        setVal('st-audio-mix-mode', st.mixMode ?? 'replace');
        setVal('st-orig-vol', st.origVol ?? '1.0');
        setVal('st-music-vol', st.musicVol ?? '1.0');

        _syncStudioAspectButtonsUI();
        _renderStudioFilterPresetThumbs();
        _applyStudioCropBoxUI();
        _renderStudioEraserBoxes();
        _renderStudioBrushLayers();
        _renderStudioImageOverlaysUI();
        _renderStudioExtraTextListUI();
        _renderStudioExtraClipsUI();
        refreshStudioPhotoStageSource();
        updateStudioLivePreview();
        syncStudioAudioVolumes();
        syncStudioTimelineUI();
        _syncStudioToolsSubUI();
        _syncStudioBorderUI();
        _syncStudioUndoRedoButtons();
        _renderStudioHistoryListUI();
    } catch (_) {}
}

function _syncStudioUndoRedoButtons() {
    const uBtn = document.getElementById('studio-btn-undo');
    const rBtn = document.getElementById('studio-btn-redo');
    if (uBtn) uBtn.classList.toggle('opacity-35', _studioHistoryIdx <= 0);
    if (rBtn) rBtn.classList.toggle('opacity-35', _studioHistoryIdx >= _studioHistory.length - 1);
}

function pushStudioHistorySnapshot() {
    const snap = _captureStudioSnapshot();
    if (_studioHistoryIdx >= 0 && _studioHistory[_studioHistoryIdx] === snap) return;
    _studioHistory = _studioHistory.slice(0, _studioHistoryIdx + 1);
    _studioHistory.push(snap);
    if (_studioHistory.length > 40) _studioHistory.shift();
    _studioHistoryIdx = _studioHistory.length - 1;
    _syncStudioUndoRedoButtons();
}

function studioUndo() {
    if (_studioHistoryIdx <= 0) return;
    _studioHistoryIdx -= 1;
    _restoreStudioSnapshot(_studioHistory[_studioHistoryIdx]);
}

function studioRedo() {
    if (_studioHistoryIdx >= _studioHistory.length - 1) return;
    _studioHistoryIdx += 1;
    _restoreStudioSnapshot(_studioHistory[_studioHistoryIdx]);
}

function toggleStudioDrawerCollapsed(forceOpen = null) {
    const drawer = document.getElementById('studio-tools-drawer');
    if (!drawer) return;
    const hide = forceOpen === null ? !drawer.classList.contains('hidden') : !forceOpen;
    drawer.classList.toggle('hidden', hide);
    if (hide) {
        ['transform', 'tone', 'filter', 'decoration', 'layers', 'tools', 'history'].forEach(t => {
            const btn = document.getElementById(`studio-stab-${t}`);
            if (!btn) return;
            btn.className = t === 'tools'
                ? 'relative w-full py-2 rounded-xl hover:bg-rose-500/20 text-rose-200 opacity-85 flex flex-col items-center justify-center gap-1 text-[10px] font-bold transition cursor-pointer'
                : 'relative w-full py-2 rounded-xl hover:bg-white/15 opacity-75 flex flex-col items-center justify-center gap-1 text-[10px] font-bold transition cursor-pointer';
        });
        setStudioMouseTool('NONE');
    }
}

function selectStudioSidebarTab(tabName, subTab = null) {
    const validTabs = ['transform', 'tone', 'filter', 'decoration', 'layers', 'tools', 'history'];
    const targetTab = validTabs.includes(tabName) ? tabName : 'transform';
    const drawer = document.getElementById('studio-tools-drawer');
    const drawerOpen = drawer && !drawer.classList.contains('hidden');
    if (drawerOpen && targetTab === _studioCurrentTab && !subTab) {
        toggleStudioDrawerCollapsed(false);
        return;
    }

    _studioCurrentTab = targetTab;
    toggleStudioDrawerCollapsed(true);
    const titles = {
        transform: 'Transformation',
        tone: 'Ajuster',
        filter: 'Filtres & Looks',
        decoration: 'Décoration',
        layers: 'Calques',
        tools: 'Outils',
        history: 'Historique',
    };
    const tEl = document.getElementById('studio-drawer-title');
    if (tEl) tEl.textContent = titles[_studioCurrentTab] || 'Outils';

    validTabs.forEach(t => {
        const btn = document.getElementById(`studio-stab-${t}`);
        const pan = document.getElementById(`studio-panel-${t}`);
        const act = t === _studioCurrentTab;
        if (btn) {
            if (t === 'tools') {
                btn.className = act
                    ? 'relative w-full py-2 rounded-xl bg-rose-500/35 text-rose-100 ring-1 ring-rose-300/60 flex flex-col items-center justify-center gap-1 text-[10px] font-bold transition cursor-pointer'
                    : 'relative w-full py-2 rounded-xl hover:bg-rose-500/20 text-rose-200 opacity-85 flex flex-col items-center justify-center gap-1 text-[10px] font-bold transition cursor-pointer';
            } else {
                btn.className = act
                    ? 'relative w-full py-2 rounded-xl bg-white/25 text-white flex flex-col items-center justify-center gap-1 text-[10px] font-bold transition cursor-pointer'
                    : 'relative w-full py-2 rounded-xl hover:bg-white/15 opacity-75 flex flex-col items-center justify-center gap-1 text-[10px] font-bold transition cursor-pointer';
            }
        }
        if (pan) pan.classList.toggle('hidden', !act);
    });

    if (_studioCurrentTab === 'transform') {
        _studioCropPreviewOn = false;
        _syncStudioCropPreviewBtn();
        setStudioMouseTool('CROP');
    } else if (_studioCurrentTab === 'decoration') {
        selectStudioDecorationSubtab(subTab || (['draw', 'image', 'text', 'border'].includes(_studioDecorationSubtab) ? _studioDecorationSubtab : 'draw'));
    } else if (_studioCurrentTab === 'layers') {
        setStudioMouseTool('NONE');
        selectStudioLayerSubtab(subTab || _studioLayerSubtab || 'templates');
        loadStudioLibraryBin(_studioLibBinFilter);
        loadStudioLayerTemplates();
        _renderStudioLayersStackUI();
        _renderStudioDraftWatermarksList();
    } else if (_studioCurrentTab === 'tools') {
        selectStudioRetouchTool(_studioRetouchMode);
    } else if (_studioCurrentTab === 'history') {
        setStudioMouseTool('NONE');
        _renderStudioHistoryListUI();
    } else {
        setStudioMouseTool('NONE');
    }
    _applyStudioCropBoxUI();
}

let _studioLayerSubtab = 'templates';

function selectStudioLayerSubtab(sub) {
    _studioLayerSubtab = ['templates', 'create'].includes(sub) ? sub : 'templates';
    ['templates', 'create'].forEach(s => {
        const btn = document.getElementById(`studio-layertab-${s}`);
        const box = document.getElementById(`studio-layersub-${s}`);
        const act = s === _studioLayerSubtab;
        if (btn) {
            btn.className = act
                ? 'py-1.5 rounded-xl bg-white/25 text-white transition cursor-pointer'
                : 'py-1.5 rounded-xl hover:bg-white/15 opacity-75 transition cursor-pointer';
        }
        if (box) box.classList.toggle('hidden', !act);
    });
}

function selectStudioDecorationSubtab(sub) {
    _studioDecorationSubtab = ['draw', 'image', 'text', 'border'].includes(sub) ? sub : 'draw';
    ['draw', 'image', 'text', 'border'].forEach(s => {
        const btn = document.getElementById(`studio-dectab-${s}`);
        const box = document.getElementById(`studio-decsub-${s}`);
        const act = s === _studioDecorationSubtab;
        if (btn) {
            btn.className = act
                ? 'py-1.5 rounded-xl bg-white/25 text-white transition cursor-pointer'
                : 'py-1.5 rounded-xl hover:bg-white/15 opacity-75 transition cursor-pointer';
        }
        if (box) box.classList.toggle('hidden', !act);
    });
    if (_studioDecorationSubtab === 'draw') {
        setStudioMouseTool('BRUSH');
        syncStudioBrushStyleUI();
    } else if (_studioDecorationSubtab === 'image') {
        setStudioMouseTool('NONE');
        loadStudioLibraryBin('IMAGE');
        _renderStudioImageOverlaysUI();
    } else if (_studioDecorationSubtab === 'border') {
        setStudioMouseTool('NONE');
        _syncStudioBorderUI();
    } else {
        setStudioMouseTool('NONE');
        loadStudioSystemFonts();
    }
}

function selectStudioRetouchTool(tool) {
    _studioRetouchMode = ['object', 'bg_remove', 'auto_retouch', 'glare', 'redeye', 'blemish'].includes(tool) ? tool : 'object';
    const isBrushSub = ['glare', 'redeye', 'blemish'].includes(_studioRetouchMode);
    const activeMain = isBrushSub ? 'auto_retouch' : _studioRetouchMode;

    ['object', 'bg_remove', 'auto_retouch'].forEach(m => {
        const b = document.getElementById(`st-rmode-${m}`);
        if (!b) return;
        const act = m === activeMain;
        b.className = act
            ? 'py-2 px-1.5 rounded-xl bg-rose-500/35 text-rose-100 ring-1 ring-rose-300/60 flex flex-col items-center justify-center gap-1 transition cursor-pointer'
            : 'py-2 px-1.5 rounded-xl bg-white/10 hover:bg-white/20 flex flex-col items-center justify-center gap-1 transition cursor-pointer';
    });
    ['glare', 'redeye', 'blemish'].forEach(m => {
        const b = document.getElementById(`st-rmode-${m}`);
        if (!b) return;
        const act = m === _studioRetouchMode;
        b.className = act
            ? 'py-1.5 px-1 rounded-xl bg-emerald-500/35 text-emerald-100 ring-1 ring-emerald-300/60 transition cursor-pointer'
            : 'py-1.5 px-1 rounded-xl bg-white/10 hover:bg-white/20 transition cursor-pointer';
    });

    document.getElementById('studio-tool-object-box')?.classList.toggle('hidden', activeMain !== 'object');
    document.getElementById('studio-tool-bg-box')?.classList.toggle('hidden', activeMain !== 'bg_remove');
    document.getElementById('studio-tool-auto-retouch-box')?.classList.toggle('hidden', activeMain !== 'auto_retouch');
    document.getElementById('studio-eraser-bar')?.classList.toggle('hidden', activeMain === 'bg_remove');

    if (activeMain === 'object') refreshStudioAiInpaintStatus();
    if (activeMain === 'bg_remove') refreshStudioAiBgRemoveStatus();
    _syncStudioToolsSubUI();

    const meta = {
        object: ["Pinceau Effaceur d'objet", "Coloriez l'objet à supprimer : l'IA reconstruit l'arrière-plan automatiquement."],
        bg_remove: ["Suppression d'arrière-plan IA", "Isole le sujet principal automatiquement."],
        auto_retouch: ["Retouche automatique & Pinceaux", "Activez la retouche en 1 clic ci-dessus ou choisissez un pinceau ciblé (Boutons, Yeux rouges, Reflets)."],
        glare: ["Pinceau Effaceur de reflets", "Peignez sur les reflets lumineux ou de vitre : la brillance est atténuée en douceur."],
        redeye: ["Pinceau Yeux rouges", "Passez sur la pupille rouge : correction naturelle tout en gardant l'éclat de l'œil."],
        blemish: ["Pinceau Boutons & défauts", "Tapotez ou peignez une imperfection pour la fondre avec les alentours."],
    };
    const [lbl, help] = meta[_studioRetouchMode] || meta.object;
    const lblEl = document.getElementById('studio-retouch-active-label');
    const helpEl = document.getElementById('studio-retouch-help-text');
    if (lblEl) lblEl.textContent = lbl;
    if (helpEl) helpEl.textContent = help;
    setStudioMouseTool(activeMain === 'bg_remove' ? 'NONE' : 'ERASER');
}

function _syncStudioToolsSubUI() {
    const bgBtn = document.getElementById('st-bg-remove-toggle');
    if (bgBtn) {
        bgBtn.textContent = studioBgRemove.enabled ? 'Arrière-plan supprimé (Désactiver)' : "Supprimer l'arrière-plan par IA";
        bgBtn.className = studioBgRemove.enabled
            ? 'w-full py-2 rounded-xl bg-sky-500 text-black hover:bg-sky-400 text-[11px] font-extrabold transition cursor-pointer'
            : 'w-full py-2 rounded-xl bg-sky-500/25 hover:bg-sky-500/35 text-sky-100 border border-sky-300/35 text-[11px] font-extrabold transition cursor-pointer';
    }
    const bgModeEl = document.getElementById('st-bg-remove-mode');
    if (bgModeEl) bgModeEl.value = studioBgRemove.mode || 'transparent';

    const arBtn = document.getElementById('st-auto-retouch-toggle');
    const arBadge = document.getElementById('st-auto-retouch-state-badge');
    if (arBtn) {
        arBtn.textContent = studioAutoRetouch.enabled ? 'Retouche automatique active (Désactiver)' : 'Lancer la retouche automatique';
        arBtn.className = studioAutoRetouch.enabled
            ? 'w-full py-2 rounded-xl bg-emerald-400 text-black hover:bg-emerald-300 text-[11px] font-extrabold transition cursor-pointer'
            : 'w-full py-2 rounded-xl bg-emerald-500/25 hover:bg-emerald-500/35 text-emerald-100 border border-emerald-300/35 text-[11px] font-extrabold transition cursor-pointer';
    }
    if (arBadge) {
        arBadge.textContent = studioAutoRetouch.enabled ? 'Active' : 'Désactivée';
        arBadge.className = studioAutoRetouch.enabled
            ? 'px-2 py-0.5 rounded-full bg-emerald-400/30 text-emerald-100 text-[9px] font-extrabold'
            : 'px-2 py-0.5 rounded-full bg-white/15 text-[9px] font-extrabold';
    }
    const sEl = document.getElementById('st-auto-retouch-strength');
    const sVal = document.getElementById('st-auto-retouch-strength-val');
    if (sEl) sEl.value = String(studioAutoRetouch.strength ?? 0.65);
    if (sVal) sVal.textContent = `${Math.round((studioAutoRetouch.strength ?? 0.65) * 100)}%`;
    const cSkin = document.getElementById('st-auto-retouch-skin');
    const cRed = document.getElementById('st-auto-retouch-redeye');
    const cBlem = document.getElementById('st-auto-retouch-blemish');
    if (cSkin) cSkin.checked = studioAutoRetouch.skin_wrinkles !== false;
    if (cRed) cRed.checked = studioAutoRetouch.redeye !== false;
    if (cBlem) cBlem.checked = studioAutoRetouch.blemish_glare !== false;
}

async function refreshStudioAiBgRemoveStatus() {
    try {
        const res = await fetch('/api/studio/ai_bg_remove/status');
        if (!res.ok) return;
        const st = await res.json();
        const badge = document.getElementById('studio-ai-bg-badge');
        const desc = document.getElementById('studio-ai-bg-desc');
        const instBtn = document.getElementById('studio-ai-bg-install-btn');
        if (badge) {
            badge.textContent = st.installed ? `Prêt (${st.device_label || 'ONNX'})` : (st.installing ? 'Téléchargement...' : 'Repli OpenCV');
        }
        if (desc && st.error) desc.textContent = `Erreur : ${st.error}`;
        if (instBtn) instBtn.classList.toggle('hidden', Boolean(st.installed || st.installing));
    } catch (_) {}
}

async function installStudioBgRemoveModel() {
    try {
        const btn = document.getElementById('studio-ai-bg-install-btn');
        if (btn) { btn.disabled = true; btn.textContent = 'Téléchargement en cours...'; }
        await fetch('/api/studio/ai_bg_remove/install', { method: 'POST' });
        setTimeout(refreshStudioAiBgRemoveStatus, 1800);
    } catch (_) {}
}

function toggleStudioBgRemove() {
    studioBgRemove.enabled = !studioBgRemove.enabled;
    studioBgRemove.mode = document.getElementById('st-bg-remove-mode')?.value || 'transparent';
    _syncStudioToolsSubUI();
    refreshStudioPhotoStageSource();
    updateStudioLivePreview(true);
}

function onStudioBgRemoveModeChange() {
    studioBgRemove.mode = document.getElementById('st-bg-remove-mode')?.value || 'transparent';
    if (studioBgRemove.enabled) {
        refreshStudioPhotoStageSource();
        updateStudioLivePreview(true);
    }
}

function toggleStudioAutoRetouch() {
    studioAutoRetouch.enabled = !studioAutoRetouch.enabled;
    _syncStudioToolsSubUI();
    refreshStudioPhotoStageSource();
    updateStudioLivePreview(true);
}

function onStudioAutoRetouchChange(recordHistory = false) {
    studioAutoRetouch.strength = parseFloat(document.getElementById('st-auto-retouch-strength')?.value || '0.65') || 0.65;
    studioAutoRetouch.skin_wrinkles = Boolean(document.getElementById('st-auto-retouch-skin')?.checked);
    studioAutoRetouch.redeye = Boolean(document.getElementById('st-auto-retouch-redeye')?.checked);
    studioAutoRetouch.blemish_glare = Boolean(document.getElementById('st-auto-retouch-blemish')?.checked);
    _syncStudioToolsSubUI();
    if (studioAutoRetouch.enabled) {
        refreshStudioPhotoStageSource();
        updateStudioLivePreview(recordHistory);
    }
}

function setStudioMouseTool(t) {
    studioMouseTool = ['NONE', 'CROP', 'BRUSH', 'ERASER'].includes(t) ? t : 'NONE';
    const bNone = document.getElementById('studio-tool-NONE');
    if (bNone) {
        bNone.className = studioMouseTool === 'NONE'
            ? 'w-full py-1.5 rounded-xl bg-white/25 text-white flex flex-col items-center justify-center gap-0.5 text-[9px] font-bold transition cursor-pointer'
            : 'w-full py-1.5 rounded-xl hover:bg-white/15 opacity-70 flex flex-col items-center justify-center gap-0.5 text-[9px] font-bold transition cursor-pointer';
    }
    const bCrop = document.getElementById('studio-tool-CROP');
    if (bCrop) {
        bCrop.className = studioMouseTool === 'CROP'
            ? 'py-1.5 rounded-xl bg-white/25 text-white transition cursor-pointer'
            : 'py-1.5 rounded-xl bg-white/10 hover:bg-white/20 opacity-80 transition cursor-pointer';
    }
    const st = document.getElementById('studio-stage');
    const usesBrushCursor = studioMouseTool === 'ERASER' || studioMouseTool === 'BRUSH';
    if (st) {
        st.style.cursor = usesBrushCursor
            ? 'none'
            : (studioMouseTool === 'CROP' ? 'crosshair' : 'default');
    }
    const curEl = document.getElementById('studio-eraser-cursor');
    if (curEl && !usesBrushCursor) curEl.classList.add('hidden');
    if (usesBrushCursor) syncStudioEraserCursorSize();
    _applyStudioCropBoxUI();
}

function syncStudioEraserCursorSize() {
    const isBrush = studioMouseTool === 'BRUSH';
    const px = Number(document.getElementById(isBrush ? 'st-brush-size' : 'st-eraser-size')?.value || (isBrush ? 16 : 24));
    const ePx = Number(document.getElementById('st-eraser-size')?.value || 24);
    const lbl = document.getElementById('st-eraser-size-val');
    if (lbl) lbl.textContent = `${ePx}px`;
    const curEl = document.getElementById('studio-eraser-cursor');
    if (curEl) {
        const displayPx = Math.max(6, Math.round(px * (isBrush && _studioBrushMode === 'pen' ? 0.55 : (isBrush && _studioBrushMode === 'highlighter' ? 1.35 : 1))));
        curEl.style.width = `${displayPx}px`;
        curEl.style.height = `${displayPx}px`;
        if (isBrush) {
            if (_studioBrushMode === 'stroke_eraser') {
                curEl.style.borderColor = '#fb7185';
                curEl.style.background = 'rgba(251, 113, 133, 0.25)';
                curEl.style.borderStyle = 'dashed';
            } else if (_studioBrushMode === 'blur') {
                curEl.style.borderColor = '#38bdf8';
                curEl.style.background = 'rgba(56, 189, 248, 0.22)';
                curEl.style.borderStyle = 'dashed';
            } else {
                curEl.style.borderColor = _studioBrushColor || '#f43f5e';
                curEl.style.background = 'rgba(255, 255, 255, 0.14)';
                curEl.style.borderStyle = 'solid';
            }
        } else if (_studioRetouchMode === 'glare') {
            curEl.style.borderColor = '#38bdf8';
            curEl.style.background = 'rgba(56, 189, 248, 0.22)';
            curEl.style.borderStyle = 'solid';
        } else if (_studioRetouchMode === 'redeye') {
            curEl.style.borderColor = '#fbbf24';
            curEl.style.background = 'rgba(251, 191, 36, 0.24)';
            curEl.style.borderStyle = 'solid';
        } else if (_studioRetouchMode === 'blemish') {
            curEl.style.borderColor = '#34d399';
            curEl.style.background = 'rgba(52, 211, 153, 0.22)';
            curEl.style.borderStyle = 'solid';
        } else {
            curEl.style.borderColor = 'rgba(253, 164, 175, 0.95)';
            curEl.style.background = 'rgba(244, 63, 94, 0.25)';
            curEl.style.borderStyle = 'solid';
        }
    }
}

// ==================== PINCEAU, STYLO, SURLIGNEUR, FLOUTAGE & EFFACEUR IA ====================

let _studioBrushBlurStyle = 'blur';
let _studioBrushShape = 'circle';

function setStudioBlurStyle(style) {
    _studioBrushBlurStyle = style === 'pixelate' ? 'pixelate' : 'blur';
    ['blur', 'pixelate'].forEach(s => {
        const b = document.getElementById(`st-blurstyle-${s}`);
        if (!b) return;
        b.className = s === _studioBrushBlurStyle
            ? 'py-1.5 rounded-xl bg-white/25 text-white transition cursor-pointer'
            : 'py-1.5 rounded-xl bg-white/10 hover:bg-white/20 transition cursor-pointer';
    });
    syncStudioEraserCursorSize();
}

function setStudioBrushShape(shape) {
    _studioBrushShape = ['circle', 'rect', 'triangle', 'arrow', 'line', 'star'].includes(shape) ? shape : 'circle';
    ['circle', 'rect', 'triangle', 'arrow', 'line', 'star'].forEach(s => {
        const b = document.getElementById(`st-shape-${s}`);
        if (!b) return;
        b.className = s === _studioBrushShape
            ? 'py-1.5 rounded-lg bg-white/25 text-white cursor-pointer'
            : 'py-1.5 rounded-lg bg-white/10 hover:bg-white/20 cursor-pointer';
    });
}

function selectStudioImageSource(src) {
    const mode = src === 'pc' ? 'pc' : 'gallery';
    const bGal = document.getElementById('st-imgsrc-gallery');
    const bPc = document.getElementById('st-imgsrc-pc');
    if (bGal) bGal.className = mode === 'gallery' ? 'py-1.5 rounded-lg bg-white/25 text-white transition cursor-pointer' : 'py-1.5 rounded-lg hover:bg-white/15 opacity-75 transition cursor-pointer';
    if (bPc) bPc.className = mode === 'pc' ? 'py-1.5 rounded-lg bg-white/25 text-white transition cursor-pointer' : 'py-1.5 rounded-lg hover:bg-white/15 opacity-75 transition cursor-pointer';
    document.getElementById('studio-dec-gallery-wrap')?.classList.toggle('hidden', mode !== 'gallery');
    document.getElementById('studio-dec-pc-wrap')?.classList.toggle('hidden', mode !== 'pc');
    if (mode === 'gallery') loadStudioLibraryBin('IMAGE');
}

function selectStudioBrushMode(mode) {
    _studioBrushMode = ['brush', 'pen', 'highlighter', 'blur', 'shape', 'stroke_eraser'].includes(mode) ? mode : 'brush';
    ['brush', 'pen', 'highlighter', 'blur', 'shape', 'stroke_eraser'].forEach(m => {
        const b = document.getElementById(`st-bmode-${m}`);
        if (!b) return;
        const act = m === _studioBrushMode;
        if (m === 'stroke_eraser') {
            b.className = act
                ? 'py-2 px-1 rounded-xl bg-rose-500/45 text-white ring-1 ring-rose-300/70 flex flex-col items-center justify-center gap-1 transition cursor-pointer'
                : 'py-2 px-1 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 flex flex-col items-center justify-center gap-1 transition cursor-pointer';
        } else {
            b.className = act
                ? 'py-2 px-1 rounded-xl bg-white/25 text-white font-bold ring-1 ring-white/40 flex flex-col items-center justify-center gap-1 transition cursor-pointer'
                : 'py-2 px-1 rounded-xl bg-white/10 hover:bg-white/20 flex flex-col items-center justify-center gap-1 transition cursor-pointer';
        }
    });
    document.getElementById('studio-brush-blur-style-row')?.classList.toggle('hidden', _studioBrushMode !== 'blur');
    document.getElementById('studio-brush-shape-row')?.classList.toggle('hidden', _studioBrushMode !== 'shape');
    const colorRow = document.getElementById('studio-brush-color-row');
    const opRow = document.getElementById('studio-brush-opacity-row');
    const needsColor = ['brush', 'pen', 'highlighter', 'shape'].includes(_studioBrushMode);
    if (colorRow) colorRow.classList.toggle('hidden', !needsColor);
    if (opRow) opRow.classList.toggle('hidden', !needsColor);
    if (studioMouseTool !== 'BRUSH') setStudioMouseTool('BRUSH');
    syncStudioBrushStyleUI();
}

function setStudioBrushColor(hex) {
    _studioBrushColor = hex || '#f43f5e';
    const inp = document.getElementById('st-brush-color');
    if (inp) inp.value = _studioBrushColor;
    syncStudioBrushStyleUI();
}

function setStudioTextColor(hex) {
    const inp = document.getElementById('st-text-color');
    if (inp) inp.value = hex || '#ffffff';
    updateStudioLivePreview(true);
}

function setStudioBorderColor(hex) {
    studioBorder.color = hex || '#ffffff';
    const inp = document.getElementById('st-border-color');
    if (inp) inp.value = studioBorder.color;
    _syncStudioBorderUI();
    updateStudioLivePreview(true);
}

async function pickStudioColorWithPipette(target = 'brush') {
    if (typeof window.EyeDropper === 'function') {
        try {
            const ed = new window.EyeDropper();
            const res = await ed.open();
            if (res && res.sRGBHex) {
                if (target === 'text') setStudioTextColor(res.sRGBHex);
                else if (target === 'border') setStudioBorderColor(res.sRGBHex);
                else setStudioBrushColor(res.sRGBHex);
                return;
            }
        } catch (_) {
            return;
        }
    }
    if (typeof showAppToast === 'function') {
        showAppToast('Pipette non supportée par ce navigateur ; utilisez le sélecteur rond.', 'info');
    }
}

function stepStudioSlider(sliderId, delta, cb) {
    const sl = document.getElementById(sliderId);
    if (!sl) return;
    const min = parseFloat(sl.min || '0');
    const max = parseFloat(sl.max || '100');
    const cur = parseFloat(sl.value || String(min)) || 0;
    const next = Math.max(min, Math.min(max, Number((cur + delta).toFixed(2))));
    sl.value = String(next);
    if (typeof cb === 'function') cb();
}

function syncStudioNumberToSlider(numId, sliderId, cb) {
    const numEl = document.getElementById(numId);
    const sl = document.getElementById(sliderId);
    if (!numEl || !sl) return;
    const min = parseFloat(sl.min || '0');
    const max = parseFloat(sl.max || '100');
    const val = Math.max(min, Math.min(max, parseFloat(numEl.value || String(min)) || min));
    sl.value = String(val);
    if (typeof cb === 'function') cb();
}

function syncStudioOpacityNumToSlider(numId, sliderId, cb) {
    const numEl = document.getElementById(numId);
    const sl = document.getElementById(sliderId);
    if (!numEl || !sl) return;
    const pct = Math.max(10, Math.min(100, parseFloat(numEl.value || '100') || 100));
    sl.value = String(Number((pct / 100).toFixed(2)));
    if (typeof cb === 'function') cb();
}

function syncStudioBrushStyleUI() {
    const colEl = document.getElementById('st-brush-color');
    if (colEl && colEl.value) _studioBrushColor = colEl.value;
    const szEl = document.getElementById('st-brush-size');
    const szNum = document.getElementById('st-brush-size-num');
    if (szNum && szEl) szNum.value = szEl.value;
    const opEl = document.getElementById('st-brush-opacity');
    const opNum = document.getElementById('st-brush-opacity-num');
    if (opNum && opEl) opNum.value = String(Math.round(parseFloat(opEl.value || '1') * 100));
    syncStudioEraserCursorSize();
}

function _hexToRgba(hex, alpha) {
    const clean = (hex || '#f43f5e').replace('#', '');
    const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
    const n = parseInt(full, 16) || 0;
    const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return `rgba(${r}, ${g}, ${b}, ${Math.max(0.02, Math.min(1, Number(alpha ?? 1))).toFixed(2)})`;
}

function _paintBrushStrokeListToContexts(drawCtx, maskCtx, w, h, strokes, pixelMaskCtx = null) {
    let hasDraw = false;
    let hasBlur = false;
    let hasPixel = false;
    const refDim = Math.max(1, w, h);
    strokes.forEach(st => {
        const pts = st.points || [];
        if (!pts.length) return;
        const baseLw = Math.max(2, Number(st.nr || 0.015) * refDim * 2);
        const drawSinglePath = (ctx) => {
            ctx.beginPath();
            pts.forEach((p, idx) => {
                const px = p.nx * w, py = p.ny * h;
                if (idx === 0) ctx.moveTo(px, py);
                else ctx.lineTo(px, py);
            });
            if (pts.length === 1) {
                ctx.lineTo(pts[0].nx * w + 0.1, pts[0].ny * h + 0.1);
            }
            ctx.stroke();
        };

        if (st.mode === 'stroke_eraser') {
            [drawCtx, maskCtx, pixelMaskCtx].forEach(ctx => {
                if (!ctx) return;
                ctx.save();
                ctx.globalCompositeOperation = 'destination-out';
                ctx.lineCap = 'round';
                ctx.lineJoin = 'round';
                ctx.lineWidth = Math.max(4, baseLw);
                ctx.strokeStyle = 'rgba(0, 0, 0, 1)';
                drawSinglePath(ctx);
                ctx.restore();
            });
        } else if (st.mode === 'blur') {
            hasBlur = true;
            if (maskCtx) {
                maskCtx.save();
                maskCtx.globalCompositeOperation = 'source-over';
                maskCtx.lineCap = 'round';
                maskCtx.lineJoin = 'round';
                maskCtx.lineWidth = Math.max(6, baseLw);
                maskCtx.strokeStyle = '#ffffff';
                drawSinglePath(maskCtx);
                maskCtx.restore();
            }
        } else if (st.mode === 'pixelate') {
            hasPixel = true;
            if (pixelMaskCtx) {
                pixelMaskCtx.save();
                pixelMaskCtx.globalCompositeOperation = 'source-over';
                pixelMaskCtx.lineCap = 'round';
                pixelMaskCtx.lineJoin = 'round';
                pixelMaskCtx.lineWidth = Math.max(6, baseLw);
                pixelMaskCtx.strokeStyle = '#ffffff';
                drawSinglePath(pixelMaskCtx);
                pixelMaskCtx.restore();
            }
        } else if (st.mode === 'shape' && drawCtx) {
            hasDraw = true;
            const p0 = pts[0], p1 = pts[pts.length - 1];
            const x0 = p0.nx * w, y0 = p0.ny * h, x1 = p1.nx * w, y1 = p1.ny * h;
            const minX = Math.min(x0, x1), minY = Math.min(y0, y1), bw = Math.abs(x1 - x0), bh = Math.abs(y1 - y0);
            const colRgba = _hexToRgba(st.color || '#f43f5e', Number(st.opacity ?? 1));
            drawCtx.save();
            drawCtx.globalCompositeOperation = 'source-over';
            drawCtx.lineCap = 'round';
            drawCtx.lineJoin = 'round';
            drawCtx.lineWidth = Math.max(2, baseLw);
            drawCtx.strokeStyle = colRgba;
            drawCtx.fillStyle = colRgba;
            drawCtx.beginPath();
            if (st.shape === 'rect') {
                drawCtx.rect(minX, minY, bw, bh);
            } else if (st.shape === 'triangle') {
                drawCtx.moveTo((minX + minX + bw) * 0.5, minY);
                drawCtx.lineTo(minX + bw, minY + bh);
                drawCtx.lineTo(minX, minY + bh);
                drawCtx.closePath();
            } else if (st.shape === 'line') {
                drawCtx.moveTo(x0, y0);
                drawCtx.lineTo(x1, y1);
            } else if (st.shape === 'arrow') {
                drawCtx.moveTo(x0, y0);
                drawCtx.lineTo(x1, y1);
                const ang = Math.atan2(y1 - y0, x1 - x0);
                const head = Math.max(10, baseLw * 2.4);
                drawCtx.lineTo(x1 - head * Math.cos(ang - Math.PI / 6), y1 - head * Math.sin(ang - Math.PI / 6));
                drawCtx.moveTo(x1, y1);
                drawCtx.lineTo(x1 - head * Math.cos(ang + Math.PI / 6), y1 - head * Math.sin(ang + Math.PI / 6));
            } else if (st.shape === 'star') {
                const cx = (x0 + x1) * 0.5, cy = (y0 + y1) * 0.5;
                const rx = Math.max(4, bw * 0.5), ry = Math.max(4, bh * 0.5);
                for (let i = 0; i < 10; i++) {
                    const a = -Math.PI / 2 + (i * Math.PI) / 5;
                    const k = i % 2 === 0 ? 1 : 0.44;
                    const px = cx + Math.cos(a) * rx * k, py = cy + Math.sin(a) * ry * k;
                    if (i === 0) drawCtx.moveTo(px, py); else drawCtx.lineTo(px, py);
                }
                drawCtx.closePath();
            } else {
                drawCtx.ellipse((x0 + x1) * 0.5, (y0 + y1) * 0.5, Math.max(2, bw * 0.5), Math.max(2, bh * 0.5), 0, 0, Math.PI * 2);
            }
            if (st.fill && st.shape !== 'line' && st.shape !== 'arrow') drawCtx.fill();
            else drawCtx.stroke();
            drawCtx.restore();
        } else if (drawCtx) {
            hasDraw = true;
            const lw = st.mode === 'pen'
                ? Math.max(1.5, baseLw * 0.55)
                : (st.mode === 'highlighter' ? Math.max(6, baseLw * 1.35) : baseLw);
            const alpha = st.mode === 'highlighter'
                ? Math.min(0.48, Number(st.opacity ?? 1) * 0.42)
                : Number(st.opacity ?? 1);
            drawCtx.save();
            drawCtx.globalCompositeOperation = 'source-over';
            drawCtx.lineCap = 'round';
            drawCtx.lineJoin = 'round';
            drawCtx.lineWidth = lw;
            drawCtx.strokeStyle = _hexToRgba(st.color || '#f43f5e', alpha);
            drawSinglePath(drawCtx);
            drawCtx.restore();
        }
    });
    return { hasDraw, hasBlur, hasPixel };
}

let studioDrawLayerHidden = false;
let _studioBrushScratch = null;

function _getStudioBrushScratchCanvases(w, h) {
    if (!_studioBrushScratch && typeof document !== 'undefined') {
        _studioBrushScratch = {
            mask: document.createElement('canvas'),
            pixelMask: document.createElement('canvas'),
            tiny: document.createElement('canvas'),
        };
    }
    if (_studioBrushScratch) {
        if (_studioBrushScratch.mask.width !== w || _studioBrushScratch.mask.height !== h) {
            _studioBrushScratch.mask.width = w;
            _studioBrushScratch.mask.height = h;
        }
        if (_studioBrushScratch.pixelMask.width !== w || _studioBrushScratch.pixelMask.height !== h) {
            _studioBrushScratch.pixelMask.width = w;
            _studioBrushScratch.pixelMask.height = h;
        }
    }
    return _studioBrushScratch;
}

function _renderStudioBrushLayers() {
    const drawCv = document.getElementById('studio-draw-canvas');
    const blurCv = document.getElementById('studio-blur-canvas');
    const pixelCv = document.getElementById('studio-pixel-canvas');
    if (!drawCv || !stStage) return;

    const strokes = _studioActiveDrawStroke ? [...studioDrawStrokes, _studioActiveDrawStroke] : studioDrawStrokes;
    if (_studioCompareOrig || studioDrawLayerHidden || !strokes.length) {
        drawCv.classList.add('hidden');
        if (blurCv) blurCv.classList.add('hidden');
        if (pixelCv) pixelCv.classList.add('hidden');
        syncStudioTabBadges();
        return;
    }

    const w = Math.max(1, stStage.clientWidth || Math.round(stStage.getBoundingClientRect().width));
    const h = Math.max(1, stStage.clientHeight || Math.round(stStage.getBoundingClientRect().height));
    if (drawCv.width !== w || drawCv.height !== h) {
        drawCv.width = w;
        drawCv.height = h;
    }
    const drawCtx = drawCv.getContext('2d');
    if (drawCtx) drawCtx.clearRect(0, 0, w, h);

    const scratch = _getStudioBrushScratchCanvases(w, h);
    const maskCanvas = scratch.mask;
    const maskCtx = maskCanvas.getContext('2d');
    if (maskCtx) maskCtx.clearRect(0, 0, w, h);

    const pixelMaskCanvas = scratch.pixelMask;
    const pixelMaskCtx = pixelMaskCanvas.getContext('2d');
    if (pixelMaskCtx) pixelMaskCtx.clearRect(0, 0, w, h);

    const { hasDraw, hasBlur, hasPixel } = _paintBrushStrokeListToContexts(drawCtx, maskCtx, w, h, strokes, pixelMaskCtx);
    drawCv.classList.toggle('hidden', !hasDraw);

    const srcEl = studioIsVideo ? document.getElementById('studio-video') : document.getElementById('studio-img');
    const ready = studioIsVideo
        ? (srcEl && srcEl.videoWidth > 0)
        : (srcEl && srcEl.complete && srcEl.naturalWidth > 0);

    if (blurCv) {
        if (!hasBlur || !ready) {
            blurCv.classList.add('hidden');
        } else {
            if (blurCv.width !== w || blurCv.height !== h) {
                blurCv.width = w;
                blurCv.height = h;
            }
            const bCtx = blurCv.getContext('2d');
            if (bCtx) {
                bCtx.clearRect(0, 0, w, h);
                bCtx.save();
                const baseFilter = (srcEl.style.filter && srcEl.style.filter !== 'none') ? `${srcEl.style.filter} ` : '';
                bCtx.filter = `${baseFilter}blur(16px)`;
                bCtx.drawImage(srcEl, 0, 0, w, h);
                bCtx.restore();
                bCtx.save();
                bCtx.globalCompositeOperation = 'destination-in';
                bCtx.drawImage(maskCanvas, 0, 0, w, h);
                bCtx.restore();
                blurCv.classList.remove('hidden');
            } else {
                blurCv.classList.add('hidden');
            }
        }
    }

    if (pixelCv) {
        if (!hasPixel || !ready) {
            pixelCv.classList.add('hidden');
        } else {
            if (pixelCv.width !== w || pixelCv.height !== h) {
                pixelCv.width = w;
                pixelCv.height = h;
            }
            const pCtx = pixelCv.getContext('2d');
            if (pCtx) {
                const block = Math.max(8, Math.round(Math.max(w, h) / 48));
                const tw = Math.max(1, Math.floor(w / block));
                const th = Math.max(1, Math.floor(h / block));
                const tiny = scratch.tiny;
                if (tiny.width !== tw || tiny.height !== th) {
                    tiny.width = tw;
                    tiny.height = th;
                }
                const tCtx = tiny.getContext('2d');
                if (tCtx) {
                    tCtx.clearRect(0, 0, tw, th);
                    tCtx.drawImage(srcEl, 0, 0, tw, th);
                }
                pCtx.clearRect(0, 0, w, h);
                pCtx.save();
                pCtx.imageSmoothingEnabled = false;
                pCtx.drawImage(tiny, 0, 0, tw, th, 0, 0, w, h);
                pCtx.restore();
                pCtx.save();
                pCtx.globalCompositeOperation = 'destination-in';
                pCtx.drawImage(pixelMaskCanvas, 0, 0, w, h);
                pCtx.restore();
                pixelCv.classList.remove('hidden');
            } else {
                pixelCv.classList.add('hidden');
            }
        }
    }
    _renderStudioShapesOverlay();
    syncStudioTabBadges();
}

function removeStudioShapeStroke(idx) {
    studioDrawStrokes.splice(idx, 1);
    _renderStudioBrushLayers();
    pushStudioHistorySnapshot();
}

function _renderStudioShapesOverlay() {
    const layer = document.getElementById('studio-shapes-layer');
    if (!layer) return;
    if (_studioCompareOrig || studioDrawLayerHidden || !studioDrawStrokes.length) {
        layer.innerHTML = '';
        return;
    }
    const items = [];
    studioDrawStrokes.forEach((st, idx) => {
        if (st.mode !== 'shape' || !st.points || st.points.length < 2) return;
        const p0 = st.points[0], p1 = st.points[st.points.length - 1];
        const minX = Math.min(p0.nx, p1.nx), minY = Math.min(p0.ny, p1.ny);
        const w = Math.max(0.02, Math.abs(p1.nx - p0.nx));
        const h = Math.max(0.02, Math.abs(p1.ny - p0.ny));
        items.push(`
            <div data-shape-idx="${idx}" title="Glisser pour déplacer la forme"
                 style="left:${(minX * 100).toFixed(2)}%;top:${(minY * 100).toFixed(2)}%;width:${(w * 100).toFixed(2)}%;height:${(h * 100).toFixed(2)}%;"
                 class="pointer-events-auto absolute group border border-dashed border-transparent hover:border-sky-300/80 cursor-move rounded-sm">
                <button type="button" onclick="event.stopPropagation(); removeStudioShapeStroke(${idx})" title="Supprimer cette forme"
                        class="opacity-0 group-hover:opacity-100 absolute -top-2.5 -right-2.5 w-4 h-4 rounded-full bg-rose-500 text-white text-[10px] leading-none flex items-center justify-center shadow cursor-pointer">×</button>
                <div data-shape-resize="${idx}" title="Redimensionner la forme"
                     class="opacity-0 group-hover:opacity-100 absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 rounded-full bg-sky-400 border border-black cursor-nwse-resize"></div>
            </div>
        `);
    });
    layer.innerHTML = items.join('');
}

function undoStudioBrushStep() {
    if (!studioDrawStrokes.length) return;
    studioDrawStrokes.pop();
    _renderStudioBrushLayers();
    pushStudioHistorySnapshot();
}

function clearStudioBrushLayers() {
    studioDrawStrokes = [];
    _studioActiveDrawStroke = null;
    _renderStudioBrushLayers();
    pushStudioHistorySnapshot();
}

function _exportStudioBrushPayloads() {
    if (studioDrawLayerHidden || !studioDrawStrokes.length) {
        return { draw_layer_png: null, blur_mask_png: null, blur_strokes: [], pixel_mask_png: null, pixel_strokes: [] };
    }
    const [rawW, rawH] = _getNaturalStageDimensions();
    const natW = Math.max(1, rawW || stStage?.clientWidth || 1200);
    const natH = Math.max(1, rawH || stStage?.clientHeight || 900);
    const scale = Math.min(1, 1920 / Math.max(natW, natH));
    const w = Math.max(1, Math.round(natW * scale));
    const h = Math.max(1, Math.round(natH * scale));

    const drawCv = document.createElement('canvas');
    drawCv.width = w;
    drawCv.height = h;
    const drawCtx = drawCv.getContext('2d');

    const maskCv = document.createElement('canvas');
    maskCv.width = w;
    maskCv.height = h;
    const maskCtx = maskCv.getContext('2d');

    const pixelMaskCv = document.createElement('canvas');
    pixelMaskCv.width = w;
    pixelMaskCv.height = h;
    const pixelMaskCtx = pixelMaskCv.getContext('2d');

    const { hasDraw, hasBlur, hasPixel } = _paintBrushStrokeListToContexts(drawCtx, maskCtx, w, h, studioDrawStrokes, pixelMaskCtx);

    const hasPixels = (ctx) => {
        if (!ctx) return false;
        const data = ctx.getImageData(0, 0, w, h).data;
        for (let i = 3; i < data.length; i += 4) {
            if (data[i] > 4) return true;
        }
        return false;
    };

    const drawPng = (hasDraw && hasPixels(drawCtx)) ? drawCv.toDataURL('image/png') : null;
    const blurMaskPng = (!studioIsVideo && hasBlur && hasPixels(maskCtx)) ? maskCv.toDataURL('image/png') : null;
    const pixelMaskPng = (!studioIsVideo && hasPixel && hasPixels(pixelMaskCtx)) ? pixelMaskCv.toDataURL('image/png') : null;
    const blurStrokes = studioDrawStrokes
        .filter(s => s.mode === 'blur')
        .map(s => ({ nr: s.nr, points: s.points }));
    const pixelStrokes = studioDrawStrokes
        .filter(s => s.mode === 'pixelate')
        .map(s => ({ nr: s.nr, points: s.points }));

    return {
        draw_layer_png: drawPng,
        blur_mask_png: blurMaskPng,
        blur_strokes: blurStrokes,
        pixel_mask_png: pixelMaskPng,
        pixel_strokes: pixelStrokes,
    };
}

async function refreshStudioAiInpaintStatus() {
    const badge = document.getElementById('studio-ai-inpaint-badge');
    const desc = document.getElementById('studio-ai-inpaint-desc');
    const btn = document.getElementById('studio-ai-inpaint-install-btn');
    if (!badge && !desc && !btn) return;
    try {
        const res = await fetch('/api/studio/ai_inpaint/status');
        if (!res.ok) return;
        const d = await res.json();
        if (d.installed) {
            if (badge) {
                badge.textContent = `LaMa IA actif (${d.device_label || 'ONNX'})`;
                badge.className = 'px-2 py-0.5 rounded-full bg-emerald-500/30 text-emerald-100 text-[9px] font-extrabold';
            }
            if (desc) desc.textContent = `Réseau neuronal ${d.model_name || 'LaMa ONNX'} prêt (${d.size_mb || 200} Mo). Effacement haute précision actif.`;
            if (btn) btn.classList.add('hidden');
            if (_studioAiInstallTimer) { clearInterval(_studioAiInstallTimer); _studioAiInstallTimer = null; }
        } else if (d.installing) {
            if (badge) {
                badge.textContent = 'Téléchargement...';
                badge.className = 'px-2 py-0.5 rounded-full bg-amber-500/30 text-amber-100 text-[9px] font-extrabold';
            }
            if (desc) desc.textContent = 'Téléchargement du modèle LaMa ONNX (~200 Mo) depuis HuggingFace en cours…';
            if (btn) {
                btn.disabled = true;
                btn.textContent = 'Téléchargement en cours...';
                btn.classList.remove('hidden');
            }
            if (!_studioAiInstallTimer) {
                _studioAiInstallTimer = setInterval(refreshStudioAiInpaintStatus, 1500);
            }
        } else {
            if (_studioAiInstallTimer) { clearInterval(_studioAiInstallTimer); _studioAiInstallTimer = null; }
            if (badge) {
                badge.textContent = d.error ? 'Erreur téléchargement' : 'Mode secours (OpenCV)';
                badge.className = d.error
                    ? 'px-2 py-0.5 rounded-full bg-rose-500/30 text-rose-100 text-[9px] font-extrabold'
                    : 'px-2 py-0.5 rounded-full bg-white/15 text-white/80 text-[9px] font-extrabold';
            }
            if (desc) {
                desc.textContent = d.error
                    ? `Échec installation IA : ${d.error}`
                    : "Téléchargez le modèle LaMa ONNX (~200 Mo) pour une reconstruction neuronale réaliste (100% hors-ligne après installation).";
            }
            if (btn) {
                btn.disabled = false;
                btn.textContent = 'Installer le modèle IA LaMa (~200 Mo)';
                btn.classList.remove('hidden');
            }
        }
    } catch (_) {}
}

async function installStudioAiInpaintModel() {
    const btn = document.getElementById('studio-ai-inpaint-install-btn');
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Lancement...';
    }
    try {
        await fetch('/api/studio/ai_inpaint/install', { method: 'POST' });
    } catch (_) {}
    refreshStudioAiInpaintStatus();
}

function toggleStudioEraserMasksOverlay() {
    _studioShowEraserMasks = !_studioShowEraserMasks;
    const btn = document.getElementById('studio-eraser-masks-btn');
    if (btn) btn.classList.toggle('bg-rose-500/35', _studioShowEraserMasks);
    _renderStudioEraserBoxes();
}

function cycleStudioGridOverlay() {
    _studioGridMode = _studioGridMode ? 0 : 1;
    const grid = document.getElementById('studio-stage-grid');
    const btn = document.getElementById('studio-btn-grid');
    if (grid) grid.classList.toggle('hidden', !_studioGridMode);
    if (btn) btn.classList.toggle('bg-white/25', Boolean(_studioGridMode));
}

function toggleStudioSplitCompare() {
    if (studioIsVideo) {
        setStudioCompareOriginal(!_studioCompareOrig);
        return;
    }
    _studioSplitCompare = !_studioSplitCompare;
    const btn = document.getElementById('studio-btn-split');
    if (btn) btn.classList.toggle('bg-white/25', _studioSplitCompare);
    _syncStudioSplitCompareUI();
}

function _syncStudioSplitCompareUI() {
    const origImg = document.getElementById('studio-split-orig-img');
    const divEl = document.getElementById('studio-split-divider');
    const active = _studioSplitCompare && !studioIsVideo && Boolean(_studioOrigMediaUrl);
    if (!origImg || !divEl) return;
    if (!active) {
        origImg.classList.add('hidden');
        divEl.classList.add('hidden');
        return;
    }
    if (origImg.src !== _studioOrigMediaUrl) origImg.src = _studioOrigMediaUrl;
    origImg.style.transform = studioRotation || studioFlipH || studioFlipV || Math.abs(studioStraighten) >= 0.1
        ? `rotate(${studioRotation + studioStraighten}deg) scale(${studioFlipH ? -1 : 1}, ${studioFlipV ? -1 : 1})`
        : 'none';
    const pct = Math.max(4, Math.min(96, _studioSplitPct));
    origImg.style.clipPath = `inset(0 ${(100 - pct).toFixed(1)}% 0 0)`;
    divEl.style.left = `${pct}%`;
    origImg.classList.remove('hidden');
    divEl.classList.remove('hidden');
}

function adjustStudioZoom(delta) {
    _studioZoomScale = Math.max(0.5, Math.min(3.5, Number((_studioZoomScale + delta).toFixed(2))));
    if (_studioZoomScale <= 1.01) {
        _studioPanX = 0;
        _studioPanY = 0;
    }
    const wrap = document.getElementById('studio-zoom-wrap');
    const lbl = document.getElementById('studio-zoom-label');
    if (wrap) wrap.style.transform = `translate(${_studioPanX}px, ${_studioPanY}px) scale(${_studioZoomScale})`;
    if (lbl) lbl.textContent = `${Math.round(_studioZoomScale * 100)}%`;
}

function resetStudioZoom() {
    _studioZoomScale = 1;
    _studioPanX = 0;
    _studioPanY = 0;
    adjustStudioZoom(0);
}

function resetStudioSection(sectionName) {
    const setV = (id, v) => { const el = document.getElementById(id); if (el) el.value = String(v); };
    if (sectionName === 'light') {
        setV('st-bright', '1.0');
        setV('st-contrast', '1.0');
        setV('st-highlights', '0.0');
        setV('st-shadows', '0.0');
        setV('st-fade', '0.0');
    } else if (sectionName === 'color') {
        setV('st-sat', '1.0');
        setV('st-warmth', '0.0');
        setV('st-tint', '0.0');
    } else if (sectionName === 'optics') {
        setV('st-sharp', '1.0');
        setV('st-grain', '0.0');
        setV('st-vignette', '0.0');
    }
    _studioActivePreset = 'original';
    _renderStudioFilterPresetThumbs();
    updateStudioLivePreview(true);
}

function clearPrimaryStudioText() {
    const inp = document.getElementById('st-text-val');
    if (inp) inp.value = '';
    updateStudioLivePreview(true);
}

function setStudioInputToPlayhead(inputId) {
    const vidEl = document.getElementById('studio-video');
    const inp = document.getElementById(inputId);
    if (!vidEl || !inp) return;
    inp.value = String(Number((vidEl.currentTime || 0).toFixed(1)));
    pushStudioHistorySnapshot();
}

function syncStudioSaveButtonLabel() {
    const copyBtn = document.getElementById('studio-save-copy-btn');
    const owBtn = document.getElementById('studio-save-overwrite-btn');
    if (copyBtn) {
        copyBtn.textContent = (studioIsVideo && studioExtraClips.length > 0)
            ? `Créer copie (${1 + studioExtraClips.length} clips)`
            : 'Créer une copie';
    }
    if (owBtn) owBtn.textContent = 'Remplacer';
}

function syncStudioTabBadges() {
    const hasFilter = _studioActivePreset !== 'original';
    document.getElementById('studio-tab-badge-filter')?.classList.toggle('hidden', !hasFilter);

    const hasTone = Math.abs((parseFloat(document.getElementById('st-bright')?.value || '1') || 1) - 1) > 0.02
        || Math.abs((parseFloat(document.getElementById('st-contrast')?.value || '1') || 1) - 1) > 0.02
        || Math.abs((parseFloat(document.getElementById('st-sat')?.value || '1') || 1) - 1) > 0.02
        || Math.abs(parseFloat(document.getElementById('st-warmth')?.value || '0') || 0) > 0.02
        || Math.abs(parseFloat(document.getElementById('st-tint')?.value || '0') || 0) > 0.02
        || Math.abs(parseFloat(document.getElementById('st-highlights')?.value || '0') || 0) > 0.02
        || Math.abs(parseFloat(document.getElementById('st-shadows')?.value || '0') || 0) > 0.02
        || (parseFloat(document.getElementById('st-fade')?.value || '0') || 0) > 0.02
        || (parseFloat(document.getElementById('st-grain')?.value || '0') || 0) > 0.02
        || (parseFloat(document.getElementById('st-vignette')?.value || '0') || 0) > 0.02;
    document.getElementById('studio-tab-badge-tone')?.classList.toggle('hidden', !hasTone);

    const hasTransf = Boolean(studioCropRect || studioRotation || studioFlipH || studioFlipV || Math.abs(studioStraighten) >= 0.1);
    document.getElementById('studio-tab-badge-transform')?.classList.toggle('hidden', !hasTransf);

    const decCnt = (!studioDrawLayerHidden && studioDrawStrokes.length ? 1 : 0)
        + ((document.getElementById('st-text-val')?.value || '').trim() ? 1 : 0)
        + studioExtraTextLayers.filter(tl => !tl.hidden).length;
    const decBadge = document.getElementById('studio-tab-badge-decoration');
    if (decBadge) {
        decBadge.textContent = String(decCnt);
        decBadge.classList.toggle('hidden', decCnt === 0);
    }

    const layerCnt = studioAppliedTemplates.length
        + (studioDrawStrokes.length ? 1 : 0)
        + ((document.getElementById('st-text-val')?.value || '').trim() ? 1 : 0)
        + studioExtraTextLayers.length
        + studioImageOverlays.length
        + studioExtraClips.length
        + ((document.getElementById('st-vid-audio')?.value || '').trim() ? 1 : 0);
    const layBadge = document.getElementById('studio-tab-badge-layers');
    if (layBadge) {
        layBadge.textContent = String(layerCnt);
        layBadge.classList.toggle('hidden', layerCnt === 0);
    }

    const toolCnt = studioEraserBoxes.length + studioEraserStrokes.length + studioGlareStrokes.length + studioRedeyeStrokes.length + studioBlemishStrokes.length
        + (studioBgRemove.enabled ? 1 : 0) + (studioAutoRetouch.enabled ? 1 : 0);
    const tlBadge = document.getElementById('studio-tab-badge-tools');
    if (tlBadge) {
        tlBadge.textContent = String(toolCnt);
        tlBadge.classList.toggle('hidden', toolCnt === 0);
    }
    const mods = _getStudioActiveModifications();
    const histBadge = document.getElementById('studio-tab-badge-history');
    if (histBadge) {
        histBadge.textContent = String(mods.length);
        histBadge.classList.toggle('hidden', mods.length === 0);
    }
    _renderStudioLayersStackUI();
    _renderStudioTemplateElementsList();
    _renderStudioAppliedTemplatesStage();
    _renderStudioHistoryListUI(mods);
    syncStudioSaveButtonLabel();
}

function _getStudioActiveModifications() {
    const mods = [];
    if (studioCropRect) mods.push({ key: 'crop', cat: 'Transf.', label: 'Recadrage' });
    if (studioRotation) mods.push({ key: 'rotate', cat: 'Transf.', label: `Rotation ${studioRotation}°` });
    if (studioFlipH) mods.push({ key: 'flip_h', cat: 'Transf.', label: 'Miroir horizontal' });
    if (studioFlipV) mods.push({ key: 'flip_v', cat: 'Transf.', label: 'Miroir vertical' });
    if (Math.abs(studioStraighten) >= 0.1) mods.push({ key: 'straighten', cat: 'Transf.', label: `Angle ${studioStraighten.toFixed(1)}°` });

    const adjSpecs = [
        ['st-bright', 1.0, 'Luminosité'],
        ['st-contrast', 1.0, 'Contraste'],
        ['st-highlights', 0.0, 'Hautes lumières'],
        ['st-shadows', 0.0, 'Ombres'],
        ['st-fade', 0.0, 'Fondu'],
        ['st-sat', 1.0, 'Saturation'],
        ['st-warmth', 0.0, 'Température'],
        ['st-tint', 0.0, 'Teinte'],
        ['st-sharp', 1.0, 'Netteté'],
        ['st-grain', 0.0, 'Grain'],
        ['st-vignette', 0.0, 'Vignette'],
    ];
    adjSpecs.forEach(([id, defVal, title]) => {
        const v = parseFloat(document.getElementById(id)?.value ?? String(defVal));
        if (Math.abs(v - defVal) > 0.02) {
            mods.push({ key: `adj:${id}`, cat: 'Ajuster', label: `${title} (${v.toFixed(2)})` });
        }
    });

    if (_studioActivePreset && _studioActivePreset !== 'original') {
        mods.push({ key: 'preset', cat: 'Filtre', label: `Filtre : ${_studioActivePreset}` });
    }
    if (studioDrawStrokes.length) {
        mods.push({ key: 'draw', cat: 'Décor.', label: `Dessin (${studioDrawStrokes.length} tracé${studioDrawStrokes.length > 1 ? 's' : ''})` });
    }
    const pTxt = (document.getElementById('st-text-val')?.value || '').trim();
    if (pTxt) mods.push({ key: 'text_main', cat: 'Décor.', label: `Texte : "${pTxt.slice(0, 22)}"` });
    studioExtraTextLayers.forEach((tl, i) => {
        mods.push({ key: `text_extra:${i}`, cat: 'Décor.', label: `Calque texte : "${(tl.text || '').slice(0, 20)}"` });
    });
    studioImageOverlays.forEach((ov, i) => {
        mods.push({ key: `overlay:${i}`, cat: 'Calques', label: `Image : ${(ov.name || 'Logo').slice(0, 20)}` });
    });
    studioAppliedTemplates.forEach((tpl, i) => {
        mods.push({ key: `tpl:${i}`, cat: 'Calques', label: `Modèle : ${(tpl.name || 'Modèle').slice(0, 22)}` });
    });
    if (studioBgRemove.enabled) {
        mods.push({ key: 'bg_remove', cat: 'Outils', label: `Suppr. arrière-plan IA (${studioBgRemove.mode || 'transparent'})` });
    }
    if (studioBorder && studioBorder.style && studioBorder.style !== 'none') {
        mods.push({ key: 'border', cat: 'Calques', label: `Bordure ${studioBorder.style} (${studioBorder.thickness || 3}%)` });
    }
    if (studioAutoRetouch.enabled) {
        mods.push({ key: 'auto_retouch', cat: 'Outils', label: `Retouche auto (${Math.round((studioAutoRetouch.strength ?? 0.65) * 100)}%)` });
    }
    const objCnt = studioEraserBoxes.length + studioEraserStrokes.length;
    if (objCnt) mods.push({ key: 'eraser_object', cat: 'Outils', label: `Effaceur d'objet (${objCnt})` });
    if (studioGlareStrokes.length) mods.push({ key: 'eraser_glare', cat: 'Outils', label: `Reflets (${studioGlareStrokes.length})` });
    if (studioRedeyeStrokes.length) mods.push({ key: 'eraser_redeye', cat: 'Outils', label: `Yeux rouges (${studioRedeyeStrokes.length})` });
    if (studioBlemishStrokes.length) mods.push({ key: 'eraser_blemish', cat: 'Outils', label: `Défauts (${studioBlemishStrokes.length})` });
    return mods;
}

function _renderStudioHistoryListUI(precomputedMods = null) {
    const listEl = document.getElementById('studio-history-list');
    const cntEl = document.getElementById('studio-history-count');
    if (!listEl) return;
    const mods = precomputedMods || _getStudioActiveModifications();
    if (cntEl) cntEl.textContent = String(mods.length);
    if (!mods.length) {
        listEl.innerHTML = '<p class="text-[10px] opacity-55">Aucune modification active pour le moment.</p>';
        return;
    }
    listEl.innerHTML = mods.map(m => `
        <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-white/10 border border-white/10">
            <div class="min-w-0 flex-1">
                <span class="px-1.5 py-0.5 rounded bg-white/15 text-[9px] font-extrabold mr-1.5">${m.cat}</span>
                <span class="text-[11px] font-bold truncate">${m.label.replace(/</g, '&lt;')}</span>
            </div>
            <button type="button" onclick="removeStudioHistoryModification('${m.key.replace(/'/g, "\\'")}')" title="Supprimer cette modification"
                    class="px-2 py-0.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 text-[10px] font-bold shrink-0 cursor-pointer">
                Suppr.
            </button>
        </div>
    `).join('');
}

function removeStudioHistoryModification(key) {
    if (key === 'crop') {
        studioCropRect = null;
        _applyStudioCropBoxUI();
        updateStudioLivePreview(true);
        return;
    }
    if (key === 'rotate') { studioRotation = 0; refreshStudioPhotoStageSource(); updateStudioLivePreview(true); return; }
    if (key === 'flip_h') { studioFlipH = false; refreshStudioPhotoStageSource(); updateStudioLivePreview(true); return; }
    if (key === 'flip_v') { studioFlipV = false; refreshStudioPhotoStageSource(); updateStudioLivePreview(true); return; }
    if (key === 'straighten') { resetStudioStraighten(); return; }
    if (key.startsWith('adj:')) {
        const id = key.slice(4);
        const defMap = { 'st-bright': '1.0', 'st-contrast': '1.0', 'st-sat': '1.0', 'st-sharp': '1.0' };
        const el = document.getElementById(id);
        if (el) el.value = defMap[id] || '0.0';
        updateStudioLivePreview(true);
        return;
    }
    if (key === 'preset') { applyStudioFilterPreset('original'); return; }
    if (key === 'draw') { clearStudioBrushLayers(); return; }
    if (key === 'text_main') { clearPrimaryStudioText(); return; }
    if (key.startsWith('text_extra:')) { removeExtraStudioTextLayer(parseInt(key.split(':')[1], 10)); return; }
    if (key.startsWith('overlay:')) { removeStudioImageOverlay(parseInt(key.split(':')[1], 10)); return; }
    if (key.startsWith('tpl:')) { removeStudioAppliedTemplate(parseInt(key.split(':')[1], 10)); return; }
    if (key === 'bg_remove') { studioBgRemove.enabled = false; _syncStudioToolsSubUI(); refreshStudioPhotoStageSource(); updateStudioLivePreview(true); return; }
    if (key === 'border') { setStudioBorderStyle('none'); return; }
    if (key === 'auto_retouch') { studioAutoRetouch.enabled = false; _syncStudioToolsSubUI(); refreshStudioPhotoStageSource(); updateStudioLivePreview(true); return; }
    if (key === 'eraser_object') { studioEraserBoxes = []; studioEraserStrokes = []; _renderStudioEraserBoxes(); refreshStudioPhotoStageSource(); updateStudioLivePreview(true); return; }
    if (key === 'eraser_glare') { studioGlareStrokes = []; _renderStudioEraserBoxes(); refreshStudioPhotoStageSource(); updateStudioLivePreview(true); return; }
    if (key === 'eraser_redeye') { studioRedeyeStrokes = []; _renderStudioEraserBoxes(); refreshStudioPhotoStageSource(); updateStudioLivePreview(true); return; }
    if (key === 'eraser_blemish') { studioBlemishStrokes = []; _renderStudioEraserBoxes(); refreshStudioPhotoStageSource(); updateStudioLivePreview(true); return; }
}

let _studioStraightenDragging = false;
let _studioBakedStraighten = 0;

function onStudioStraightenInput() {
    studioStraighten = parseFloat(document.getElementById('st-straighten')?.value || '0') || 0;
    const lbl = document.getElementById('st-straighten-val');
    if (lbl) lbl.textContent = `${studioStraighten.toFixed(1)}°`;
    _studioStraightenDragging = !studioIsVideo;
    updateStudioLivePreview();
}

function commitStudioStraightenChange() {
    _studioStraightenDragging = false;
    studioStraighten = parseFloat(document.getElementById('st-straighten')?.value || '0') || 0;
    const lbl = document.getElementById('st-straighten-val');
    if (lbl) lbl.textContent = `${studioStraighten.toFixed(1)}°`;
    if (!studioIsVideo) refreshStudioPhotoStageSource();
    updateStudioLivePreview(true);
}

function resetStudioStraighten() {
    _studioStraightenDragging = false;
    studioStraighten = 0;
    const el = document.getElementById('st-straighten');
    if (el) el.value = '0';
    const lbl = document.getElementById('st-straighten-val');
    if (lbl) lbl.textContent = '0.0°';
    if (!studioIsVideo) refreshStudioPhotoStageSource();
    updateStudioLivePreview(true);
}

function studioAutoEnhance() {
    _studioActivePreset = 'vivid';
    const setV = (id, v) => { const el = document.getElementById(id); if (el) el.value = String(v); };
    setV('st-preset-intensity', 85);
    setV('st-bright', 1.04);
    setV('st-contrast', 1.14);
    setV('st-highlights', -0.1);
    setV('st-shadows', 0.15);
    setV('st-sat', 1.16);
    setV('st-warmth', 0.08);
    setV('st-vignette', 0.12);
    _renderStudioFilterPresetThumbs();
    updateStudioLivePreview(true);
}

function _parseCropAspectValue(ratioKey = _studioCropAspect) {
    if (ratioKey === 'orig') {
        const [nw, nh] = _getNaturalStageDimensions();
        return (nw > 0 && nh > 0) ? (nw / nh) : null;
    }
    if (ratioKey === '1:1') return 1;
    if (ratioKey === '4:3') return 4 / 3;
    if (ratioKey === '16:9') return 16 / 9;
    if (ratioKey === '4:5') return 4 / 5;
    if (ratioKey === '9:16') return 9 / 16;
    if (ratioKey === '3:2') return 3 / 2;
    return null;
}

function _syncStudioAspectButtonsUI() {
    ['free', 'orig', '1:1', '4:3', '16:9', '4:5', '9:16', '3:2'].forEach(k => {
        const b = document.getElementById(`st-ratio-${k}`);
        if (b) {
            b.className = _studioCropAspect === k
                ? 'h-11 rounded-xl bg-white/25 text-white ring-1 ring-white/50 flex items-center justify-center transition cursor-pointer'
                : 'h-11 rounded-xl bg-white/10 hover:bg-white/20 text-white/85 flex items-center justify-center transition cursor-pointer';
        }
    });
}

function setStudioCropAspect(ratioKey) {
    _studioCropAspect = ratioKey || 'free';
    _syncStudioAspectButtonsUI();
    setStudioMouseTool('CROP');
    const st = document.getElementById('studio-stage');
    const r = st ? st.getBoundingClientRect() : null;
    const ratio = _parseCropAspectValue(_studioCropAspect);
    if (r && r.width > 20 && r.height > 20) {
        if (ratio) {
            const stageRatio = r.width / r.height;
            let nw = 0.82, nh = 0.82;
            if (stageRatio > ratio) {
                nh = 0.84;
                nw = (nh * r.height * ratio) / r.width;
            } else {
                nw = 0.84;
                nh = (nw * r.width / ratio) / r.height;
            }
            nw = Math.min(0.96, Math.max(0.1, nw));
            nh = Math.min(0.96, Math.max(0.1, nh));
            studioCropRect = { nx: (1 - nw) / 2, ny: (1 - nh) / 2, nw, nh };
        } else if (!studioCropRect) {
            studioCropRect = { nx: 0.08, ny: 0.08, nw: 0.84, nh: 0.84 };
        }
        _applyStudioCropBoxUI();
        updateStudioLivePreview();
        pushStudioHistorySnapshot();
    }
}

function _getNaturalStageDimensions() {
    if (studioIsVideo) {
        const v = document.getElementById('studio-video');
        let w = Number(v?.videoWidth || 0), h = Number(v?.videoHeight || 0);
        if (studioRotation % 180 !== 0) [w, h] = [h, w];
        return [w, h];
    }
    const base = _studioOrigImgEl;
    if (base && base.naturalWidth) {
        let w = Number(base.naturalWidth || 0), h = Number(base.naturalHeight || 0);
        if (studioRotation % 180 !== 0) [w, h] = [h, w];
        return [w, h];
    }
    const im = document.getElementById('studio-img');
    return [Number(im?.naturalWidth || 0), Number(im?.naturalHeight || 0)];
}

function _syncStudioDimensionsBadge() {
    const [natW, natH] = _getNaturalStageDimensions();
    const pill = document.getElementById('studio-dims-pill');
    const cropBadge = document.getElementById('studio-crop-size-badge');
    if (!natW || !natH) {
        if (pill) pill.textContent = '—';
        if (cropBadge) cropBadge.textContent = '';
        return;
    }
    if (studioCropRect && studioCropRect.nw > 0.02 && studioCropRect.nh > 0.02) {
        const cw = Math.max(1, Math.round(studioCropRect.nw * natW));
        const ch = Math.max(1, Math.round(studioCropRect.nh * natH));
        if (pill) pill.textContent = `${cw} × ${ch}`;
        if (cropBadge) cropBadge.textContent = `${cw} × ${ch}`;
    } else {
        if (pill) pill.textContent = `${natW} × ${natH}`;
        if (cropBadge) cropBadge.textContent = '';
    }
}

let _studioCropPreviewOn = false;

function _syncStudioCropPreviewBtn() {
    const btn = document.getElementById('studio-crop-preview-btn');
    if (!btn) return;
    btn.className = _studioCropPreviewOn
        ? 'w-full py-1.5 rounded-xl bg-white/25 text-white ring-1 ring-white/50 text-[11px] font-extrabold transition cursor-pointer'
        : 'w-full py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-[11px] font-extrabold transition cursor-pointer';
}

function toggleStudioCropPreview() {
    _studioCropPreviewOn = !_studioCropPreviewOn;
    _syncStudioCropPreviewBtn();
    setStudioMouseTool(_studioCropPreviewOn ? 'NONE' : 'CROP');
}

function _applyStudioCropBoxUI() {
    const box = document.getElementById('studio-crop-box');
    const stStageEl = document.getElementById('studio-stage');
    const hasCrop = Boolean(studioCropRect && studioCropRect.nw > 0.02 && studioCropRect.nh > 0.02);
    const editingCrop = hasCrop && studioMouseTool === 'CROP';

    if (stStageEl) {
        if (hasCrop && !editingCrop && !_studioCompareOrig) {
            const t = Math.max(0, studioCropRect.ny * 100).toFixed(2);
            const r = Math.max(0, (1 - studioCropRect.nx - studioCropRect.nw) * 100).toFixed(2);
            const b = Math.max(0, (1 - studioCropRect.ny - studioCropRect.nh) * 100).toFixed(2);
            const l = Math.max(0, studioCropRect.nx * 100).toFixed(2);
            stStageEl.style.clipPath = `inset(${t}% ${r}% ${b}% ${l}%)`;
        } else {
            stStageEl.style.clipPath = 'none';
        }
    }

    if (!box) return;
    if (!editingCrop) {
        box.classList.add('hidden');
        _syncStudioDimensionsBadge();
        return;
    }
    box.style.left = `${studioCropRect.nx * 100}%`;
    box.style.top = `${studioCropRect.ny * 100}%`;
    box.style.width = `${studioCropRect.nw * 100}%`;
    box.style.height = `${studioCropRect.nh * 100}%`;
    box.classList.remove('hidden');
    _syncStudioDimensionsBadge();
}

function removeStudioRetouchStroke(kind, idx) {
    const map = {
        box: studioEraserBoxes,
        object: studioEraserStrokes,
        glare: studioGlareStrokes,
        redeye: studioRedeyeStrokes,
        blemish: studioBlemishStrokes,
    };
    const arr = map[kind];
    if (arr && idx >= 0 && idx < arr.length) arr.splice(idx, 1);
    _renderStudioEraserBoxes();
    refreshStudioPhotoStageSource();
    pushStudioHistorySnapshot();
}

function removeStudioEraserAt(idx) {
    if (idx >= 0 && idx < studioEraserBoxes.length) {
        removeStudioRetouchStroke('box', idx);
    } else if (idx >= studioEraserBoxes.length) {
        removeStudioRetouchStroke('object', idx - studioEraserBoxes.length);
    }
}

function _renderStudioEraserBoxes() {
    const el = document.getElementById('studio-eraser-boxes');
    const cntEl = document.getElementById('studio-eraser-count');
    const listEl = document.getElementById('studio-eraser-strokes-list');
    const totalMarks = studioEraserBoxes.length + studioEraserStrokes.length + studioGlareStrokes.length + studioRedeyeStrokes.length + studioBlemishStrokes.length;
    if (cntEl) cntEl.textContent = String(totalMarks);

    if (listEl) {
        if (!totalMarks) {
            listEl.innerHTML = '<p class="text-[10px] opacity-55">Sélectionnez un outil ci-dessus et peignez sur la photo.</p>';
        } else {
            const items = [];
            studioEraserBoxes.forEach((_, idx) => {
                items.push(`<div class="flex items-center justify-between px-2 py-1 rounded-lg bg-white/10 text-[10px] font-bold"><span>Objet rectangle #${idx + 1}</span><button type="button" onclick="removeStudioRetouchStroke('box', ${idx})" class="text-rose-300 hover:text-rose-100 cursor-pointer">×</button></div>`);
            });
            [
                ['object', 'Objet IA', 'text-rose-200', studioEraserStrokes],
                ['glare', 'Reflet', 'text-sky-200', studioGlareStrokes],
                ['redeye', 'Yeux rouges', 'text-amber-200', studioRedeyeStrokes],
                ['blemish', 'Défaut', 'text-emerald-200', studioBlemishStrokes],
            ].forEach(([kind, label, colCls, arr]) => {
                arr.forEach((st, si) => {
                    items.push(`<div class="flex items-center justify-between px-2 py-1 rounded-lg bg-white/10 text-[10px] font-bold"><span class="${colCls}">${label} #${si + 1} (${(st.points || []).length} pts)</span><button type="button" onclick="removeStudioRetouchStroke('${kind}', ${si})" class="text-rose-300 hover:text-rose-100 cursor-pointer">×</button></div>`);
                });
            });
            listEl.innerHTML = items.join('');
        }
    }

    if (!el) return;
    const showBoxes = studioIsVideo || _studioShowEraserMasks;
    if (!showBoxes) {
        el.innerHTML = '';
        return;
    }
    const boxesHtml = studioEraserBoxes.map((nb, idx) =>
        `<div onclick="event.stopPropagation(); removeStudioRetouchStroke('box', ${idx})" title="Cliquer pour supprimer cette zone"
              style="left:${nb.nx*100}%;top:${nb.ny*100}%;width:${nb.nw*100}%;height:${nb.nh*100}%;"
              class="pointer-events-auto cursor-pointer absolute border-2 border-rose-400 bg-rose-500/30 hover:bg-rose-500/45 rounded-sm transition"></div>`
    ).join('');
    const renderStrokeGroup = (arr, kind, borderCls) => arr.map((st, sIdx) => {
        const pts = st.points || [];
        if (!pts.length) return '';
        let minX = 1, minY = 1, maxX = 0, maxY = 0;
        pts.forEach(p => {
            if (p.nx < minX) minX = p.nx; if (p.nx > maxX) maxX = p.nx;
            if (p.ny < minY) minY = p.ny; if (p.ny > maxY) maxY = p.ny;
        });
        const pad = Math.max(0.015, Number(st.nr || 0.025));
        const lx = Math.max(0, minX - pad), ty = Math.max(0, minY - pad);
        const rw = Math.min(1 - lx, (maxX - minX) + pad * 2);
        const rh = Math.min(1 - ty, (maxY - minY) + pad * 2);
        return `<div onclick="event.stopPropagation(); removeStudioRetouchStroke('${kind}', ${sIdx})" title="Cliquer pour supprimer ce tracé"
                     style="left:${lx*100}%;top:${ty*100}%;width:${rw*100}%;height:${rh*100}%;"
                     class="pointer-events-auto cursor-pointer absolute border border-dashed ${borderCls} rounded-xl transition"></div>`;
    }).join('');
    el.innerHTML = boxesHtml
        + renderStrokeGroup(studioEraserStrokes, 'object', 'border-rose-300 bg-rose-500/20 hover:bg-rose-500/35')
        + renderStrokeGroup(studioGlareStrokes, 'glare', 'border-sky-300 bg-sky-500/20 hover:bg-sky-500/35')
        + renderStrokeGroup(studioRedeyeStrokes, 'redeye', 'border-amber-300 bg-amber-500/20 hover:bg-amber-500/35')
        + renderStrokeGroup(studioBlemishStrokes, 'blemish', 'border-emerald-300 bg-emerald-500/20 hover:bg-emerald-500/35');
    syncStudioTabBadges();
}

function clearStudioCrop() {
    studioCropRect = null;
    _studioCropAspect = 'free';
    _syncStudioAspectButtonsUI();
    _applyStudioCropBoxUI();
    pushStudioHistorySnapshot();
}

function undoLastStudioEraser() {
    const lastKind = _studioRetouchUndoOrder.pop();
    const map = {
        object: studioEraserStrokes,
        glare: studioGlareStrokes,
        redeye: studioRedeyeStrokes,
        blemish: studioBlemishStrokes,
        box: studioEraserBoxes,
    };
    if (lastKind && map[lastKind]?.length) {
        map[lastKind].pop();
    } else if (studioEraserStrokes.length) {
        studioEraserStrokes.pop();
    } else if (studioGlareStrokes.length) {
        studioGlareStrokes.pop();
    } else if (studioRedeyeStrokes.length) {
        studioRedeyeStrokes.pop();
    } else if (studioBlemishStrokes.length) {
        studioBlemishStrokes.pop();
    } else if (studioEraserBoxes.length) {
        studioEraserBoxes.pop();
    } else {
        return;
    }
    _renderStudioEraserBoxes();
    refreshStudioPhotoStageSource();
    pushStudioHistorySnapshot();
}

function clearStudioDrawings() {
    studioCropRect = null;
    studioEraserBoxes = [];
    studioEraserStrokes = [];
    studioGlareStrokes = [];
    studioRedeyeStrokes = [];
    studioBlemishStrokes = [];
    _studioRetouchUndoOrder = [];
    studioDrawStrokes = [];
    _studioActiveDrawStroke = null;
    _studioCropAspect = 'free';
    _syncStudioAspectButtonsUI();
    _applyStudioCropBoxUI();
    _renderStudioEraserBoxes();
    _renderStudioBrushLayers();
    if (!studioIsVideo) refreshStudioPhotoStageSource();
}

function _renderStudioFilterPresetThumbs() {
    const cont = document.getElementById('studio-filter-presets');
    if (!cont) return;
    const thumbSrc = studioDestPath ? `/thumb?path=${encodeURIComponent(studioDestPath)}` : '';
    cont.innerHTML = STUDIO_FILTER_PRESETS.map(p => {
        const act = _studioActivePreset === p.key;
        const filt = `brightness(${p.b}) contrast(${p.c}) saturate(${p.s})`;
        const warmTint = p.w > 0 ? `rgba(255,155,60,${(p.w * 0.35).toFixed(2)})` : (p.w < 0 ? `rgba(80,165,255,${(Math.abs(p.w) * 0.35).toFixed(2)})` : 'transparent');
        return `
            <button type="button" onclick="applyStudioFilterPreset('${p.key}')"
                    class="flex flex-col items-center gap-1 p-1 rounded-xl border transition cursor-pointer ${act ? 'bg-white/25 border-white/65' : 'bg-white/5 border-white/10 hover:bg-white/15'}">
                <div class="w-full aspect-video rounded-lg overflow-hidden bg-black/45 relative">
                    ${thumbSrc ? `<img src="${thumbSrc}" loading="lazy" style="filter:${filt};" class="w-full h-full object-cover pointer-events-none"/>` : ''}
                    ${warmTint !== 'transparent' ? `<div style="background:${warmTint};" class="absolute inset-0 mix-blend-soft-light pointer-events-none"></div>` : ''}
                </div>
                <span class="truncate w-full text-center text-[10px]">${p.label}</span>
            </button>`;
    }).join('');
}

function _applyPresetWithIntensity(p, intensityPct) {
    const k = Math.max(0, Math.min(1, Number(intensityPct ?? 100) / 100));
    const lerp = (base, target) => Number((base + (target - base) * k).toFixed(2));
    const setV = (id, v) => { const el = document.getElementById(id); if (el) el.value = String(v); };
    setV('st-bright', lerp(1.0, p.b));
    setV('st-contrast', lerp(1.0, p.c));
    setV('st-sat', lerp(1.0, p.s));
    setV('st-warmth', lerp(0.0, p.w));
    setV('st-tint', lerp(0.0, p.t || 0.0));
    setV('st-fade', lerp(0.0, p.f || 0.0));
    setV('st-vignette', lerp(0.0, p.v));
}

function applyStudioFilterPreset(presetKey) {
    const p = STUDIO_FILTER_PRESETS.find(x => x.key === presetKey) || STUDIO_FILTER_PRESETS[0];
    _studioActivePreset = p.key;
    const intPct = Number(document.getElementById('st-preset-intensity')?.value || 100);
    _applyPresetWithIntensity(p, intPct);
    _renderStudioFilterPresetThumbs();
    updateStudioLivePreview(true);
}

function onStudioPresetIntensityInput() {
    const val = Number(document.getElementById('st-preset-intensity')?.value || 100);
    const lbl = document.getElementById('st-preset-intensity-val');
    if (lbl) lbl.textContent = `${val}%`;
    const p = STUDIO_FILTER_PRESETS.find(x => x.key === _studioActivePreset) || STUDIO_FILTER_PRESETS[0];
    if (p.key !== 'original') {
        _applyPresetWithIntensity(p, val);
    }
    updateStudioLivePreview();
}

function _scheduleStudioHistogramUpdate() {
    if (_studioHistRaf) return;
    _studioHistRaf = requestAnimationFrame(() => {
        _studioHistRaf = null;
        _drawStudioHistogram();
    });
}

function _drawStudioHistogram() {
    const cv = document.getElementById('studio-histogram-canvas');
    if (!cv) return;
    const srcEl = studioIsVideo ? document.getElementById('studio-video') : (_studioOrigImgEl || document.getElementById('studio-img'));
    const ready = studioIsVideo ? (srcEl && srcEl.videoWidth > 0) : (srcEl && srcEl.complete && srcEl.naturalWidth > 0);
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, cv.width, cv.height);
    if (!ready) return;

    try {
        const tmp = document.createElement('canvas');
        tmp.width = 96;
        tmp.height = 64;
        const tctx = tmp.getContext('2d');
        tctx.drawImage(srcEl, 0, 0, 96, 64);
        const data = tctx.getImageData(0, 0, 96, 64).data;

        const bright = parseFloat(document.getElementById('st-bright')?.value || '1.0') || 1.0;
        const contrast = parseFloat(document.getElementById('st-contrast')?.value || '1.0') || 1.0;
        const sat = parseFloat(document.getElementById('st-sat')?.value || '1.0') || 1.0;
        const warmth = parseFloat(document.getElementById('st-warmth')?.value || '0.0') || 0.0;
        const tint = parseFloat(document.getElementById('st-tint')?.value || '0.0') || 0.0;
        const fade = parseFloat(document.getElementById('st-fade')?.value || '0.0') || 0.0;

        const binsR = new Uint32Array(64), binsG = new Uint32Array(64), binsB = new Uint32Array(64), binsL = new Uint32Array(64);
        let sumL = 0, pxCnt = 0;
        for (let i = 0; i < data.length; i += 4) {
            let r = data[i] * bright * (1 + 0.16 * warmth + 0.07 * tint);
            let g = data[i + 1] * bright * (1 - 0.14 * tint);
            let b = data[i + 2] * bright * (1 - 0.16 * warmth + 0.07 * tint);
            r = (r - 128) * contrast + 128;
            g = (g - 128) * contrast + 128;
            b = (b - 128) * contrast + 128;
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            r = lum + (r - lum) * sat + fade * 28;
            g = lum + (g - lum) * sat + fade * 28;
            b = lum + (b - lum) * sat + fade * 28;

            const ri = Math.max(0, Math.min(63, (r >> 2) | 0));
            const gi = Math.max(0, Math.min(63, (g >> 2) | 0));
            const bi = Math.max(0, Math.min(63, (b >> 2) | 0));
            const li = Math.max(0, Math.min(63, ((0.299 * r + 0.587 * g + 0.114 * b) >> 2) | 0));
            binsR[ri]++; binsG[gi]++; binsB[bi]++; binsL[li]++;
            sumL += Math.max(0, Math.min(255, 0.299 * r + 0.587 * g + 0.114 * b));
            pxCnt++;
        }

        let maxBin = 1;
        for (let i = 1; i < 63; i++) {
            maxBin = Math.max(maxBin, binsR[i], binsG[i], binsB[i], binsL[i]);
        }

        const drawChannel = (bins, fill) => {
            ctx.beginPath();
            ctx.moveTo(0, cv.height);
            for (let i = 0; i < 64; i++) {
                const x = (i / 63) * cv.width;
                const y = cv.height - Math.min(1, bins[i] / maxBin) * (cv.height - 4);
                ctx.lineTo(x, y);
            }
            ctx.lineTo(cv.width, cv.height);
            ctx.closePath();
            ctx.fillStyle = fill;
            ctx.fill();
        };

        ctx.globalCompositeOperation = 'screen';
        drawChannel(binsR, 'rgba(244,63,94,0.45)');
        drawChannel(binsG, 'rgba(16,185,129,0.45)');
        drawChannel(binsB, 'rgba(56,189,248,0.45)');
        ctx.globalCompositeOperation = 'source-over';
        drawChannel(binsL, 'rgba(255,255,255,0.22)');

        const lLbl = document.getElementById('studio-hist-luma');
        if (lLbl && pxCnt > 0) lLbl.textContent = `Lum ${Math.round((sumL / pxCnt / 255) * 100)}%`;
    } catch (_) {}
}

function setStudioTextPresetPos(nxPct, nyPct) {
    const xEl = document.getElementById('st-text-x');
    const yEl = document.getElementById('st-text-y');
    if (xEl) xEl.value = String(nxPct);
    if (yEl) yEl.value = String(nyPct);
    updateStudioLivePreview(true);
}

let _studioSystemFonts = [];
const _studioLoadedFontFaces = new Set();

function _getSelectedStudioTextFont() {
    const sel = document.getElementById('st-text-font');
    if (!sel || !sel.value) return { font_family: null, font_path: null };
    const opt = sel.options[sel.selectedIndex];
    return {
        font_family: sel.value || null,
        font_path: opt?.dataset?.path || null,
    };
}

async function _ensureStudioFontFace(family, fontPath) {
    if (!family || !fontPath || _studioLoadedFontFaces.has(family) || typeof FontFace === 'undefined') return;
    _studioLoadedFontFaces.add(family);
    try {
        const ff = new FontFace(family, `url('/api/studio/font_file?path=${encodeURIComponent(fontPath)}')`);
        await ff.load();
        document.fonts.add(ff);
    } catch (_) {}
}

async function loadStudioSystemFonts(force = false) {
    const sel = document.getElementById('st-text-font');
    if (!sel) return;
    if (_studioSystemFonts.length && !force) return;
    try {
        const res = await fetch('/api/studio/system_fonts');
        if (!res.ok) return;
        const d = await res.json();
        _studioSystemFonts = d.fonts || [];
        const prev = sel.value;
        sel.innerHTML = '<option value="" data-path="">Défaut système (Segoe UI)</option>'
            + _studioSystemFonts.map(f => {
                const esc = typeof escapeHtml === 'function' ? escapeHtml : (s => String(s ?? ''));
                const fam = esc(f.family || '');
                const p = esc(f.path || '');
                return `<option value="${fam}" data-path="${p}" style="font-family:'${fam}',sans-serif;">${fam}</option>`;
            }).join('');
        if (prev) sel.value = prev;
    } catch (_) {}
}

async function onStudioTextFontChanged() {
    const { font_family, font_path } = _getSelectedStudioTextFont();
    if (font_family && font_path) await _ensureStudioFontFace(font_family, font_path);
    updateStudioLivePreview(true);
}

let studioTextStyles = { bold: true, italic: false, shadow: true };

function toggleStudioTextStyle(prop) {
    if (!['bold', 'italic', 'shadow'].includes(prop)) return;
    studioTextStyles[prop] = !studioTextStyles[prop];
    _syncStudioTextStyleButtonsUI();
    updateStudioLivePreview(true);
}

function _syncStudioTextStyleButtonsUI() {
    const bBtn = document.getElementById('st-text-bold');
    const iBtn = document.getElementById('st-text-italic');
    const sBtn = document.getElementById('st-text-shadow');
    if (bBtn) bBtn.className = studioTextStyles.bold
        ? 'py-1.5 rounded-xl bg-white/25 text-white font-black transition cursor-pointer'
        : 'py-1.5 rounded-xl bg-white/10 hover:bg-white/20 font-black opacity-70 transition cursor-pointer';
    if (iBtn) iBtn.className = studioTextStyles.italic
        ? 'py-1.5 rounded-xl bg-white/25 text-white italic transition cursor-pointer'
        : 'py-1.5 rounded-xl bg-white/10 hover:bg-white/20 italic opacity-70 transition cursor-pointer';
    if (sBtn) sBtn.className = studioTextStyles.shadow
        ? 'py-1.5 rounded-xl bg-white/25 text-white transition cursor-pointer'
        : 'py-1.5 rounded-xl bg-white/10 hover:bg-white/20 opacity-70 transition cursor-pointer';
}

let _studioEditingTextIdx = null;

function editStudioTextLayer(idx) {
    const tl = studioExtraTextLayers[idx];
    if (!tl) return;
    _studioEditingTextIdx = idx;
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    setVal('st-text-val', tl.text || '');
    setVal('st-text-color', tl.color || '#ffffff');
    setVal('st-text-bg', tl.bg_color || 'transparent');
    setVal('st-text-size', String(tl.size || 40));
    setVal('st-text-opacity', String(tl.opacity ?? 1.0));
    setVal('st-text-x', String(Math.round((tl.nx ?? 0.1) * 100)));
    setVal('st-text-y', String(Math.round((tl.ny ?? 0.25) * 100)));
    if (tl.font_family) setVal('st-text-font', tl.font_family);
    studioTextStyles.bold = tl.bold !== false;
    studioTextStyles.italic = Boolean(tl.italic);
    studioTextStyles.shadow = tl.shadow !== false;
    _syncStudioTextStyleButtonsUI();
    const banner = document.getElementById('studio-text-editing-banner');
    const lbl = document.getElementById('studio-text-editing-label');
    if (lbl) lbl.textContent = `Modification du texte #${idx + 2}`;
    if (banner) banner.classList.remove('hidden');
    selectStudioSidebarTab('decoration', 'text');
    updateStudioLivePreview(false);
    document.getElementById('st-text-val')?.focus();
}

function finishEditingStudioTextLayer() {
    _studioEditingTextIdx = null;
    document.getElementById('studio-text-editing-banner')?.classList.add('hidden');
    const vEl = document.getElementById('st-text-val');
    if (vEl) vEl.value = '';
    updateStudioLivePreview(true);
}

function addExtraStudioTextLayer() {
    _studioEditingTextIdx = null;
    document.getElementById('studio-text-editing-banner')?.classList.add('hidden');
    const txt = (document.getElementById('st-text-val')?.value || '').trim() || `Texte #${studioExtraTextLayers.length + 2}`;
    const { font_family, font_path } = _getSelectedStudioTextFont();
    studioExtraTextLayers.push({
        text: txt,
        nx: 0.12 + (studioExtraTextLayers.length % 4) * 0.08,
        ny: 0.25 + (studioExtraTextLayers.length % 4) * 0.12,
        size: parseInt(document.getElementById('st-text-size')?.value || '38', 10),
        color: document.getElementById('st-text-color')?.value || '#ffffff',
        bg_color: document.getElementById('st-text-bg')?.value || 'transparent',
        opacity: parseFloat(document.getElementById('st-text-opacity')?.value || '1.0') || 1.0,
        bold: Boolean(studioTextStyles.bold),
        italic: Boolean(studioTextStyles.italic),
        shadow: Boolean(studioTextStyles.shadow),
        font_family,
        font_path,
        start_sec: parseFloat(document.getElementById('st-text-start')?.value || '0') || 0,
        end_sec: parseFloat(document.getElementById('st-text-end')?.value || '0') || 0,
    });
    _renderStudioExtraTextListUI();
    updateStudioLivePreview(true);
}

function removeExtraStudioTextLayer(idx) {
    studioExtraTextLayers.splice(idx, 1);
    _renderStudioExtraTextListUI();
    updateStudioLivePreview(true);
}

function _renderStudioExtraTextStageOnly() {
    const layer = document.getElementById('studio-extra-texts-layer');
    if (!layer) return;
    if (_studioCompareOrig || !studioExtraTextLayers.length) {
        layer.innerHTML = '';
        return;
    }
    const vidEl = document.getElementById('studio-video');
    const curT = vidEl ? Number(vidEl.currentTime || 0) : 0;
    layer.innerHTML = studioExtraTextLayers.map((tl, idx) => {
        if (tl.hidden) return '';
        const enS = Number(tl.end_sec || 0), stS = Number(tl.start_sec || 0);
        const hiddenByTime = studioIsVideo && enS > stS && (curT < stS || curT > enS);
        if (hiddenByTime) return '';
        if (tl.font_family && tl.font_path) _ensureStudioFontFace(tl.font_family, tl.font_path);
        const bgStyle = tl.bg_color === 'dark' ? 'background:rgba(0,0,0,0.68);' : (tl.bg_color === 'light' ? 'background:rgba(255,255,255,0.86);' : '');
        const safeFontFamily = String(tl.font_family || '').replace(/['";<>\\]/g, '').trim();
        const ffStyle = safeFontFamily ? `font-family:'${safeFontFamily}',sans-serif;` : '';
        const safeColor = /^#[0-9a-fA-F]{3,8}$/.test(String(tl.color || '').trim()) ? String(tl.color).trim() : '#ffffff';
        const fwStyle = tl.bold === false ? 'font-weight:500;' : 'font-weight:800;';
        const fsStyle = tl.italic ? 'font-style:italic;' : '';
        const shStyle = tl.shadow === false ? '' : 'text-shadow:0 2px 6px rgba(0,0,0,0.92);';
        const op = Math.max(0, Math.min(1, Number(tl.opacity ?? 1.0) || 1.0));
        return `<div data-extra-text-idx="${idx}" title="Glisser pour déplacer"
                     style="left:${(tl.nx * 100).toFixed(1)}%;top:${(tl.ny * 100).toFixed(1)}%;color:${safeColor};opacity:${op};font-size:${Math.max(12, Math.round((tl.size || 36) * 0.55))}px;${ffStyle}${fwStyle}${fsStyle}${shStyle}${bgStyle}"
                     class="pointer-events-auto group absolute whitespace-nowrap px-2.5 py-0.5 rounded-lg border border-dashed border-white/40 cursor-move hover:border-white">
                    <span>${escapeHtml(tl.text || '')}</span>
                    <button type="button" onclick="event.stopPropagation(); removeExtraStudioTextLayer(${idx})" title="Supprimer ce texte"
                            class="opacity-0 group-hover:opacity-100 absolute -top-2 -right-2 w-4 h-4 rounded-full bg-rose-500 text-white text-[10px] leading-none flex items-center justify-center shadow cursor-pointer">×</button>
                    <div data-extra-text-resize="${idx}" title="Agrandir / Réduire le texte"
                         class="opacity-0 group-hover:opacity-100 absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 rounded-full bg-amber-400 border border-black cursor-nwse-resize"></div>
                </div>`;
    }).join('');
}

function _renderStudioExtraTextListUI() {
    const list = document.getElementById('studio-extra-text-list');
    if (list && (!document.activeElement || !list.contains(document.activeElement))) {
        list.innerHTML = studioExtraTextLayers.map((tl, idx) => `
            <div class="flex items-center gap-1.5 bg-white/10 border ${_studioEditingTextIdx === idx ? 'border-amber-300/70' : 'border-white/10'} rounded-xl px-2 py-1 ${tl.hidden ? 'opacity-50' : ''}">
                <input type="text" value="${escapeHtml(tl.text || '')}"
                       oninput="studioExtraTextLayers[${idx}].text=this.value; updateStudioLivePreview()"
                       onchange="pushStudioHistorySnapshot()"
                       class="flex-1 min-w-0 bg-transparent text-[11px] font-bold outline-none"/>
                <span class="text-[9px] opacity-65 tabular-nums">${Math.round((tl.opacity ?? 1) * 100)}%</span>
                <button type="button" onclick="editStudioTextLayer(${idx})" title="Modifier ce texte" class="text-amber-300 hover:text-amber-100 p-0.5 cursor-pointer">
                    <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
                </button>
                <button type="button" onclick="removeExtraStudioTextLayer(${idx})" class="text-rose-300 hover:text-rose-100 font-bold cursor-pointer">×</button>
            </div>
        `).join('');
    }
    _renderStudioExtraTextStageOnly();
}

