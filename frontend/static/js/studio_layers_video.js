// ==================== MODÈLES DE CALQUES & WATERMARKS ====================

let _studioLayerTemplates = [];

async function loadStudioLayerTemplates() {
    try {
        const res = await fetch('/api/studio/layer_templates');
        if (!res.ok) return;
        const d = await res.json();
        _studioLayerTemplates = d.templates || [];
        _renderStudioLayerTemplatesList();
    } catch (_) {}
}

function _renderStudioLayerTemplatesList() {
    const cont = document.getElementById('studio-layer-templates-list');
    if (!cont) return;
    if (!_studioLayerTemplates.length) {
        cont.innerHTML = '<p class="text-[10px] opacity-55">Aucun modèle de calque enregistré.</p>';
        return;
    }
    cont.innerHTML = _studioLayerTemplates.map(tpl => {
        const txtCnt = (tpl.text_layers || []).length;
        const imgCnt = (tpl.image_overlays || []).length;
        const badge = tpl.builtin
            ? '<span class="px-1.5 py-0.5 rounded bg-white/10 text-[9px] opacity-75">Intégré</span>'
            : '<span class="px-1.5 py-0.5 rounded bg-amber-400/20 text-amber-200 text-[9px] font-extrabold">Perso</span>';
        const encId = encodeSafeArg(tpl.id);
        return `
            <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 transition">
                <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-1.5">
                        <span class="truncate text-[11px] font-bold">${(tpl.name || 'Modèle').replace(/</g, '&lt;')}</span>
                        ${badge}
                    </div>
                    <div class="text-[9px] opacity-60">${txtCnt} texte(s) · ${imgCnt} image(s)</div>
                </div>
                <div class="flex items-center gap-1 shrink-0">
                    <button type="button" onclick="applyStudioLayerTemplate(decodeURIComponent('${encId}'))"
                            class="px-2 py-1 rounded-lg bg-white text-black hover:bg-white/90 text-[10px] font-extrabold cursor-pointer">Appliquer</button>
                    ${!tpl.builtin ? `<button type="button" onclick="editStudioLayerTemplate(decodeURIComponent('${encId}'))" title="Modifier ce modèle" class="px-1.5 py-1 text-amber-300 hover:text-amber-100 cursor-pointer"><svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button>` : ''}
                    ${!tpl.builtin ? `<button type="button" onclick="deleteStudioLayerTemplate(decodeURIComponent('${encId}'))" title="Supprimer ce modèle" class="px-1.5 py-1 text-rose-300 hover:text-rose-100 font-bold cursor-pointer">×</button>` : ''}
                </div>
            </div>`;
    }).join('');
}

function toggleStudioTemplateCreator(forceState = null) {
    selectStudioSidebarTab('layers', forceState === false ? 'templates' : 'create');
}

function focusStudioTemplateCreator() {
    selectStudioSidebarTab('layers', 'create');
    const curTxt = (document.getElementById('st-text-val')?.value || '').trim();
    const wmTxt = document.getElementById('st-tpl-wm-text');
    if (curTxt && wmTxt && !wmTxt.value) wmTxt.value = curTxt;
    document.getElementById('st-tpl-name')?.focus();
}

let _studioPendingTplApply = null;

function applyStudioLayerTemplate(templateId) {
    const tpl = _studioLayerTemplates.find(t => t.id === templateId);
    if (!tpl) return;
    if (tpl.builtin) {
        _studioPendingTplApply = tpl;
        const box = document.getElementById('studio-tpl-apply-customizer');
        const titleEl = document.getElementById('studio-tpl-apply-title');
        const txtWrap = document.getElementById('studio-tpl-apply-text-wrap');
        const txtIn = document.getElementById('studio-tpl-apply-text');
        const imgIn = document.getElementById('studio-tpl-apply-img-path');
        if (titleEl) titleEl.textContent = tpl.name || 'Personnaliser le modèle';
        const firstTxt = (tpl.text_layers && tpl.text_layers[0]?.text) || '';
        if (txtWrap) txtWrap.classList.toggle('hidden', !(tpl.text_layers && tpl.text_layers.length));
        if (txtIn) txtIn.value = firstTxt;
        if (imgIn) imgIn.value = (tpl.image_overlays && tpl.image_overlays[0]?.path) || '';
        if (box) box.classList.remove('hidden');
        return;
    }
    _commitStudioLayerTemplate(tpl);
}

function cancelApplyStudioLayerTemplate() {
    _studioPendingTplApply = null;
    document.getElementById('studio-tpl-apply-customizer')?.classList.add('hidden');
}

async function pickImageForStudioTemplateApply() {
    try {
        const res = await fetch('/api/dialog/browse?mode=images', { method: 'POST' });
        const d = await res.json();
        const chosen = (d.paths || [])[0];
        if (chosen) {
            const imgIn = document.getElementById('studio-tpl-apply-img-path');
            if (imgIn) imgIn.value = chosen;
        }
    } catch (_) {}
}

function confirmApplyStudioLayerTemplate() {
    if (!_studioPendingTplApply) return;
    const tpl = _studioPendingTplApply;
    const customTxt = (document.getElementById('studio-tpl-apply-text')?.value || '').trim();
    const customImg = (document.getElementById('studio-tpl-apply-img-path')?.value || '').trim();
    const cloned = {
        ...tpl,
        text_layers: (tpl.text_layers || []).map(tl => ({ ...tl, text: customTxt || tl.text })),
        image_overlays: (tpl.image_overlays || []).map(ov => ({ ...ov })),
    };
    if (customImg) {
        if (cloned.image_overlays.length) {
            cloned.image_overlays[0].path = customImg;
            cloned.image_overlays[0].name = customImg.split(/[\\/]/).pop() || 'Logo';
        } else {
            cloned.image_overlays.push({
                path: customImg,
                name: customImg.split(/[\\/]/).pop() || 'Logo',
                nx: 0.06,
                ny: 0.06,
                nw: 0.22,
                opacity: 0.85,
            });
        }
    }
    cancelApplyStudioLayerTemplate();
    _commitStudioLayerTemplate(cloned);
}

function openStudioCreatorDecorationTool(sub) {
    selectStudioSidebarTab('decoration', sub || 'text');
}

function _commitStudioLayerTemplate(tpl) {
    studioAppliedTemplates.push({
        id: tpl.id || `tpl_${Date.now()}`,
        name: tpl.name || 'Modèle',
        category: tpl.category || 'watermark',
        builtin: Boolean(tpl.builtin),
        text_layers: (tpl.text_layers || []).map(tl => ({ ...tl })),
        image_overlays: (tpl.image_overlays || []).map(ov => ({ ...ov })),
        border: tpl.border ? { ...tpl.border } : null,
        hidden: false,
    });
    if (tpl.border && tpl.border.style && tpl.border.style !== 'none') {
        studioBorder = {
            style: ['none', 'solid', 'polaroid'].includes(tpl.border.style) ? tpl.border.style : 'solid',
            color: _sanitizeStudioColor(tpl.border.color, '#ffffff'),
            thickness: Number.isFinite(Number(tpl.border.thickness)) ? Math.max(0.5, Math.min(25, Number(tpl.border.thickness))) : 3.0,
        };
        _syncStudioBorderUI();
    }
    _renderStudioAppliedTemplatesStage();
    updateStudioLivePreview(true);
    syncStudioTimelineUI();
    if (typeof showAppToast === 'function') showAppToast(`Modèle « ${tpl.name} » appliqué`, 'success');
}

function toggleStudioAppliedTemplateHidden(idx) {
    if (!studioAppliedTemplates[idx]) return;
    studioAppliedTemplates[idx].hidden = !studioAppliedTemplates[idx].hidden;
    _renderStudioAppliedTemplatesStage();
    updateStudioLivePreview(true);
}

function removeStudioAppliedTemplate(idx) {
    studioAppliedTemplates.splice(idx, 1);
    _renderStudioAppliedTemplatesStage();
    updateStudioLivePreview(true);
}

function _sanitizeStudioColor(col, fallback = '#ffffff') {
    const s = String(col || '').trim();
    return /^#[0-9a-fA-F]{3,8}$/.test(s) ? s : fallback;
}

function _sanitizeStudioFontFamily(ff) {
    return String(ff || '').replace(/['";<>\\{}()]/g, '').trim();
}

function _escStudioHtml(str) {
    return (typeof escapeHtml === 'function')
        ? escapeHtml(String(str ?? ''))
        : String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function _renderStudioAppliedTemplatesStage() {
    const layer = document.getElementById('studio-applied-templates-layer');
    if (!layer) return;
    if (_studioCompareOrig || !studioAppliedTemplates.length) {
        layer.innerHTML = '';
        return;
    }
    const htmlParts = [];
    studioAppliedTemplates.forEach(tpl => {
        if (tpl.hidden) return;
        (tpl.text_layers || []).forEach(tl => {
            if (tl.font_family && tl.font_path) _ensureStudioFontFace(tl.font_family, tl.font_path);
            const bgStyle = tl.bg_color === 'dark' ? 'background:rgba(0,0,0,0.68);' : (tl.bg_color === 'light' ? 'background:rgba(255,255,255,0.86);' : '');
            const safeFf = _sanitizeStudioFontFamily(tl.font_family);
            const ffStyle = safeFf ? `font-family:'${safeFf}',sans-serif;` : '';
            const safeColor = _sanitizeStudioColor(tl.color, '#ffffff');
            const opVal = Number.isFinite(Number(tl.opacity)) ? Math.max(0, Math.min(1, Number(tl.opacity))) : 1.0;
            const nxVal = Number.isFinite(Number(tl.nx)) ? Number(tl.nx) : 0.1;
            const nyVal = Number.isFinite(Number(tl.ny)) ? Number(tl.ny) : 0.8;
            const fwStyle = tl.bold === false ? 'font-weight:500;' : 'font-weight:800;';
            const fsStyle = tl.italic ? 'font-style:italic;' : '';
            const shStyle = tl.shadow === false ? '' : 'text-shadow:0 2px 6px rgba(0,0,0,0.92);';
            htmlParts.push(`
                <div style="left:${(nxVal * 100).toFixed(1)}%;top:${(nyVal * 100).toFixed(1)}%;color:${safeColor};opacity:${opVal};font-size:${Math.max(12, Math.round((Number(tl.size) || 32) * 0.55))}px;${ffStyle}${fwStyle}${fsStyle}${shStyle}${bgStyle}"
                     class="absolute whitespace-nowrap px-2 py-0.5 rounded-lg pointer-events-none select-none">${_escStudioHtml(tl.text || '')}</div>
            `);
        });
        (tpl.image_overlays || []).forEach(ov => {
            if (!ov.path) return;
            const opVal = Number.isFinite(Number(ov.opacity)) ? Math.max(0, Math.min(1, Number(ov.opacity))) : 1.0;
            const nxVal = Number.isFinite(Number(ov.nx)) ? Number(ov.nx) : 0.08;
            const nyVal = Number.isFinite(Number(ov.ny)) ? Number(ov.ny) : 0.08;
            const nwVal = Number.isFinite(Number(ov.nw)) ? Math.max(0.02, Math.min(1, Number(ov.nw))) : 0.25;
            htmlParts.push(`
                <div style="left:${(nxVal * 100).toFixed(1)}%;top:${(nyVal * 100).toFixed(1)}%;width:${(nwVal * 100).toFixed(1)}%;opacity:${opVal};"
                     class="absolute pointer-events-none select-none">
                    <img src="/media?path=${encodeURIComponent(ov.path)}" class="w-full h-auto block"/>
                </div>
            `);
        });
    });
    layer.innerHTML = htmlParts.join('');
}

function editStudioLayerTemplate(templateId, appliedIdx = null) {
    let tpl = (appliedIdx !== null && studioAppliedTemplates[appliedIdx])
        ? studioAppliedTemplates[appliedIdx]
        : _studioLayerTemplates.find(t => t.id === templateId);
    if (!tpl) return;

    _studioEditingTemplateId = tpl.builtin ? null : tpl.id;
    _studioEditingAppliedIdx = appliedIdx;

    const nmEl = document.getElementById('st-tpl-name');
    if (nmEl) nmEl.value = tpl.name || '';
    const ban = document.getElementById('studio-tpl-edit-banner');
    const lbl = document.getElementById('studio-tpl-edit-label');
    if (lbl) lbl.textContent = `Modification : ${tpl.name || 'Modèle'}`;
    if (ban) ban.classList.remove('hidden');

    document.getElementById('st-tpl-save-btn')?.classList.add('hidden');
    document.getElementById('studio-tpl-edit-save-bar')?.classList.remove('hidden');

    // Charger les éléments du modèle dans le brouillon Filigrane / scène pour modification
    _studioDraftWatermarks = [];
    if ((tpl.text_layers && tpl.text_layers.length) || (tpl.image_overlays && tpl.image_overlays.length)) {
        _studioDraftWatermarks.push({
            wmType: (tpl.image_overlays && tpl.image_overlays.length && !(tpl.text_layers && tpl.text_layers.length)) ? 'image' : 'text',
            wmText: (tpl.text_layers && tpl.text_layers[0]?.text) || 'Modèle',
            wmImg: (tpl.image_overlays && tpl.image_overlays[0]?.path) || '',
            opacity: (tpl.text_layers?.[0]?.opacity ?? tpl.image_overlays?.[0]?.opacity ?? 0.7),
            size: (tpl.text_layers?.[0]?.size ?? 28),
            layout: 'br',
            repeat: (tpl.text_layers?.length || 0) > 1 ? 'grid' : 'once',
            spacing: 30,
            textLayers: (tpl.text_layers || []).map(tl => ({ ...tl })),
            imageOverlays: (tpl.image_overlays || []).map(ov => ({ ...ov })),
        });
    }
    if (tpl.border && tpl.border.style && tpl.border.style !== 'none') {
        studioBorder = {
            style: ['none', 'solid', 'polaroid'].includes(tpl.border.style) ? tpl.border.style : 'solid',
            color: _sanitizeStudioColor(tpl.border.color, '#ffffff'),
            thickness: Number.isFinite(Number(tpl.border.thickness)) ? Math.max(0.5, Math.min(25, Number(tpl.border.thickness))) : 3.0,
        };
        _syncStudioBorderUI();
    }
    selectStudioSidebarTab('layers', 'create');
    _renderStudioDraftWatermarksList();
    _renderStudioTemplateElementsList();
    previewStudioWatermarkLive();
}

function cancelEditStudioLayerTemplate() {
    _studioEditingTemplateId = null;
    _studioEditingAppliedIdx = null;
    document.getElementById('studio-tpl-edit-banner')?.classList.add('hidden');
    document.getElementById('st-tpl-save-btn')?.classList.remove('hidden');
    document.getElementById('studio-tpl-edit-save-bar')?.classList.add('hidden');
    const nmEl = document.getElementById('st-tpl-name');
    if (nmEl) nmEl.value = '';
    _studioDraftWatermarks = [];
    clearStudioWatermarkDraft();
}

function _renderStudioTemplateElementsList() {
    const cont = document.getElementById('studio-tpl-elements-list');
    if (!cont) return;
    const rows = [];
    const pTxt = (document.getElementById('st-text-val')?.value || '').trim();
    if (pTxt) {
        rows.push(`<div class="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg bg-black/40 border border-white/15 text-[10px]"><span class="truncate font-bold">Texte : "${pTxt.replace(/</g, '&lt;')}"</span><div class="flex items-center gap-1 shrink-0"><button type="button" onclick="openStudioCreatorDecorationTool('text')" class="text-amber-300 cursor-pointer">Édit.</button><button type="button" onclick="clearPrimaryStudioText()" class="text-rose-300 font-bold cursor-pointer">×</button></div></div>`);
    }
    studioExtraTextLayers.forEach((tl, idx) => {
        rows.push(`<div class="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg bg-black/40 border border-white/15 text-[10px]"><span class="truncate font-bold">Texte #${idx + 2} : "${(tl.text || '').replace(/</g, '&lt;')}"</span><div class="flex items-center gap-1 shrink-0"><button type="button" onclick="editStudioTextLayer(${idx})" class="text-amber-300 cursor-pointer">Édit.</button><button type="button" onclick="removeExtraStudioTextLayer(${idx})" class="text-rose-300 font-bold cursor-pointer">×</button></div></div>`);
    });
    studioImageOverlays.forEach((ov, idx) => {
        rows.push(`<div class="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg bg-black/40 border border-white/15 text-[10px]"><span class="truncate font-bold">Image : ${(ov.name || 'Logo').replace(/</g, '&lt;')}</span><div class="flex items-center gap-1 shrink-0"><button type="button" onclick="openStudioCreatorDecorationTool('image')" class="text-amber-300 cursor-pointer">Édit.</button><button type="button" onclick="removeStudioImageOverlay(${idx})" class="text-rose-300 font-bold cursor-pointer">×</button></div></div>`);
    });
    if (studioDrawStrokes.length) {
        rows.push(`<div class="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg bg-black/40 border border-white/15 text-[10px]"><span class="truncate font-bold">Dessin (${studioDrawStrokes.length} tracé(s))</span><div class="flex items-center gap-1 shrink-0"><button type="button" onclick="openStudioCreatorDecorationTool('draw')" class="text-amber-300 cursor-pointer">Édit.</button><button type="button" onclick="clearStudioBrushLayers()" class="text-rose-300 font-bold cursor-pointer">×</button></div></div>`);
    }
    if (studioBorder && studioBorder.style && studioBorder.style !== 'none') {
        const safeBdrStyle = ['none', 'solid', 'polaroid'].includes(studioBorder.style) ? studioBorder.style : 'solid';
        const safeBdrThick = Number.isFinite(Number(studioBorder.thickness)) ? Math.max(0.5, Math.min(25, Number(studioBorder.thickness))) : 3;
        rows.push(`<div class="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg bg-black/40 border border-white/15 text-[10px]"><span class="truncate font-bold">Bordure : ${_escStudioHtml(safeBdrStyle)} (${safeBdrThick}%)</span><div class="flex items-center gap-1 shrink-0"><button type="button" onclick="openStudioCreatorDecorationTool('border')" class="text-amber-300 cursor-pointer">Édit.</button><button type="button" onclick="setStudioBorderStyle('none')" class="text-rose-300 font-bold cursor-pointer">×</button></div></div>`);
    }
    cont.innerHTML = rows.length
        ? rows.join('')
        : '<p class="text-[10px] opacity-55">Aucun élément composé pour le moment.</p>';
}

async function _persistStudioLayerTemplate(name, textLayers, imageOverlays, category = 'watermark', templateId = null, border = null) {
    const isOverwrite = Boolean(templateId && !String(templateId).startsWith('builtin_'));
    const url = isOverwrite ? `/api/studio/layer_templates/${encodeURIComponent(templateId)}` : '/api/studio/layer_templates';
    const res = await fetch(url, {
        method: isOverwrite ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            template_id: isOverwrite ? templateId : null,
            name,
            category,
            text_layers: textLayers,
            image_overlays: imageOverlays,
            border: (border && border.style && border.style !== 'none') ? border : null,
        }),
    });
    if (res.ok) {
        const d = await res.json();
        _studioLayerTemplates = d.templates || _studioLayerTemplates;
        _renderStudioLayerTemplatesList();
        const nmEl = document.getElementById('st-tpl-name'); if (nmEl) nmEl.value = '';
        if (typeof showAppToast === 'function') showAppToast(`Modèle « ${name} » enregistré !`, 'success');
        return d.template;
    }
    return null;
}

function setStudioWatermarkType(type) {
    const t = type === 'image' ? 'image' : 'text';
    const hiddenEl = document.getElementById('st-tpl-wm-type');
    if (hiddenEl) hiddenEl.value = t;
    const bTxt = document.getElementById('st-tpl-wm-type-text');
    const bImg = document.getElementById('st-tpl-wm-type-image');
    if (bTxt) bTxt.className = t === 'text' ? 'py-1 rounded-lg bg-white/25 text-white transition cursor-pointer' : 'py-1 rounded-lg hover:bg-white/15 opacity-75 transition cursor-pointer';
    if (bImg) bImg.className = t === 'image' ? 'py-1 rounded-lg bg-white/25 text-white transition cursor-pointer' : 'py-1 rounded-lg hover:bg-white/15 opacity-75 transition cursor-pointer';
    document.getElementById('st-tpl-wm-text-wrap')?.classList.toggle('hidden', t !== 'text');
    document.getElementById('st-tpl-wm-img-wrap')?.classList.toggle('hidden', t !== 'image');
    previewStudioWatermarkLive();
}

function onStudioWatermarkRepeatChange() {
    const rep = document.getElementById('st-tpl-wm-repeat')?.value || 'once';
    document.getElementById('st-tpl-wm-spacing-row')?.classList.toggle('hidden', rep === 'once');
    previewStudioWatermarkLive();
}

async function pickImageForStudioWatermark() {
    try {
        const res = await fetch('/api/dialog/browse?mode=images', { method: 'POST' });
        const d = await res.json();
        const chosen = (d.paths || [])[0];
        if (chosen) {
            const pEl = document.getElementById('st-tpl-wm-img-path');
            if (pEl) pEl.value = chosen;
            previewStudioWatermarkLive();
        }
    } catch (_) {}
}

let _studioDraftWatermarks = [];
let _studioEditingDraftWmIdx = null;

function previewStudioWatermarkLive() {
    const layer = document.getElementById('studio-wm-preview-layer');
    if (!layer) return;
    if (_studioCompareOrig) {
        layer.innerHTML = '';
        return;
    }
    const allTexts = [];
    const allImgs = [];
    _studioDraftWatermarks.forEach((dw, idx) => {
        if (_studioEditingDraftWmIdx === idx) return;
        (dw.textLayers || []).forEach(tl => allTexts.push(tl));
        (dw.imageOverlays || []).forEach(ov => allImgs.push(ov));
    });
    const activeDraft = _buildStudioWatermarkEntries();
    activeDraft.textLayers.forEach(tl => allTexts.push(tl));
    activeDraft.imageOverlays.forEach(ov => allImgs.push(ov));

    if (!allTexts.length && !allImgs.length) {
        layer.innerHTML = '';
        return;
    }
    const txtHtml = allTexts.map(tl => `
        <div style="left:${(tl.nx * 100).toFixed(1)}%;top:${(tl.ny * 100).toFixed(1)}%;color:${tl.color || '#ffffff'};opacity:${tl.opacity ?? 0.55};font-size:${Math.max(12, Math.round((tl.size || 28) * 0.55))}px;text-shadow:0 2px 6px rgba(0,0,0,0.85);"
             class="absolute font-extrabold whitespace-nowrap pointer-events-none select-none">${(tl.text || '').replace(/</g, '&lt;')}</div>
    `).join('');
    const imgHtml = allImgs.map(ov => `
        <div style="left:${(ov.nx * 100).toFixed(1)}%;top:${(ov.ny * 100).toFixed(1)}%;width:${(ov.nw * 100).toFixed(1)}%;opacity:${ov.opacity ?? 0.55};"
             class="absolute pointer-events-none select-none">
            <img src="/media?path=${encodeURIComponent(ov.path)}" class="w-full h-auto block"/>
        </div>
    `).join('');
    layer.innerHTML = txtHtml + imgHtml;
}

function _renderStudioDraftWatermarksList() {
    const listEl = document.getElementById('studio-tpl-wm-draft-list');
    if (!listEl) return;
    if (!_studioDraftWatermarks.length) {
        listEl.innerHTML = '';
        return;
    }
    listEl.innerHTML = _studioDraftWatermarks.map((dw, idx) => {
        const label = dw.wmType === 'image'
            ? (dw.wmImg?.split(/[\\/]/).pop() || 'Image')
            : (dw.wmText || 'Filigrane');
        const repLabel = dw.repeat === 'grid' ? 'Aligné' : (dw.repeat === 'staggered' ? 'Décalé' : '1x');
        return `
            <div class="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg bg-black/40 border ${_studioEditingDraftWmIdx === idx ? 'border-amber-300/70' : 'border-white/15'} text-[10px]">
                <span class="truncate font-bold flex-1">#${idx + 1} · ${label.replace(/</g, '&lt;')} (${repLabel})</span>
                <div class="flex items-center gap-1 shrink-0">
                    <button type="button" onclick="editStudioDraftWatermark(${idx})" title="Modifier ce filigrane" class="text-amber-300 hover:text-amber-100 cursor-pointer p-0.5">
                        <svg class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
                    </button>
                    <button type="button" onclick="removeStudioDraftWatermark(${idx})" title="Supprimer ce filigrane" class="text-rose-300 hover:text-rose-100 font-bold cursor-pointer px-1">×</button>
                </div>
            </div>`;
    }).join('');
}

function validateStudioWatermarkToScene() {
    const wm = _buildStudioWatermarkEntries();
    if (!wm.textLayers.length && !wm.imageOverlays.length) {
        if (typeof showAppToast === 'function') showAppToast('Saisissez un texte ou choisissez une image de filigrane.', 'info');
        return;
    }
    const item = {
        wmType: document.getElementById('st-tpl-wm-type')?.value || 'text',
        wmText: (document.getElementById('st-tpl-wm-text')?.value || '').trim(),
        wmImg: (document.getElementById('st-tpl-wm-img-path')?.value || '').trim(),
        opacity: parseFloat(document.getElementById('st-tpl-wm-opacity')?.value || '0.55') || 0.55,
        size: parseInt(document.getElementById('st-tpl-wm-size')?.value || '28', 10) || 28,
        layout: document.getElementById('st-tpl-wm-layout')?.value || 'br',
        repeat: document.getElementById('st-tpl-wm-repeat')?.value || 'once',
        spacing: parseInt(document.getElementById('st-tpl-wm-spacing')?.value || '30', 10) || 30,
        textLayers: wm.textLayers,
        imageOverlays: wm.imageOverlays,
    };
    if (_studioEditingDraftWmIdx !== null && _studioDraftWatermarks[_studioEditingDraftWmIdx]) {
        _studioDraftWatermarks[_studioEditingDraftWmIdx] = item;
        _studioEditingDraftWmIdx = null;
    } else {
        _studioDraftWatermarks.push(item);
    }
    const tEl = document.getElementById('st-tpl-wm-text'); if (tEl) tEl.value = '';
    const iEl = document.getElementById('st-tpl-wm-img-path'); if (iEl) iEl.value = '';
    _renderStudioDraftWatermarksList();
    previewStudioWatermarkLive();
    if (typeof showAppToast === 'function') showAppToast('Filigrane ajouté au modèle en cours !', 'success');
}

function editStudioDraftWatermark(idx) {
    const dw = _studioDraftWatermarks[idx];
    if (!dw) return;
    _studioEditingDraftWmIdx = idx;
    setStudioWatermarkType(dw.wmType || 'text');
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    setVal('st-tpl-wm-text', dw.wmText || '');
    setVal('st-tpl-wm-img-path', dw.wmImg || '');
    setVal('st-tpl-wm-opacity', String(dw.opacity ?? 0.55));
    const opLbl = document.getElementById('st-tpl-wm-op-val');
    if (opLbl) opLbl.textContent = `${Math.round((dw.opacity ?? 0.55) * 100)}%`;
    setVal('st-tpl-wm-size', String(dw.size ?? 28));
    const szLbl = document.getElementById('st-tpl-wm-size-val');
    if (szLbl) szLbl.textContent = String(dw.size ?? 28);
    setVal('st-tpl-wm-layout', dw.layout || 'br');
    setVal('st-tpl-wm-repeat', dw.repeat || 'once');
    setVal('st-tpl-wm-spacing', String(dw.spacing ?? 30));
    const spLbl = document.getElementById('st-tpl-wm-spacing-val');
    if (spLbl) spLbl.textContent = `${dw.spacing ?? 30}%`;
    onStudioWatermarkRepeatChange();
    _renderStudioDraftWatermarksList();
    previewStudioWatermarkLive();
}

function removeStudioDraftWatermark(idx) {
    _studioDraftWatermarks.splice(idx, 1);
    if (_studioEditingDraftWmIdx === idx) _studioEditingDraftWmIdx = null;
    else if (_studioEditingDraftWmIdx !== null && _studioEditingDraftWmIdx > idx) _studioEditingDraftWmIdx -= 1;
    _renderStudioDraftWatermarksList();
    previewStudioWatermarkLive();
}

function clearStudioWatermarkDraft() {
    _studioEditingDraftWmIdx = null;
    const tEl = document.getElementById('st-tpl-wm-text');
    if (tEl) tEl.value = '';
    const iEl = document.getElementById('st-tpl-wm-img-path');
    if (iEl) iEl.value = '';
    _renderStudioDraftWatermarksList();
    previewStudioWatermarkLive();
}

function _buildStudioWatermarkEntries() {
    const wmType = document.getElementById('st-tpl-wm-type')?.value || 'text';
    const wmText = (document.getElementById('st-tpl-wm-text')?.value || '').trim();
    const wmImg = (document.getElementById('st-tpl-wm-img-path')?.value || '').trim();
    const op = parseFloat(document.getElementById('st-tpl-wm-opacity')?.value || '0.55') || 0.55;
    const size = parseInt(document.getElementById('st-tpl-wm-size')?.value || '28', 10) || 28;
    const layout = document.getElementById('st-tpl-wm-layout')?.value || 'br';
    const repeat = document.getElementById('st-tpl-wm-repeat')?.value || 'once';
    const spacingPct = Math.max(18, Math.min(50, parseInt(document.getElementById('st-tpl-wm-spacing')?.value || '30', 10) || 30));

    if (wmType === 'text' && !wmText) return { textLayers: [], imageOverlays: [] };
    if (wmType === 'image' && !wmImg) return { textLayers: [], imageOverlays: [] };

    const positions = [];
    if (repeat === 'once') {
        const posMap = {
            br: { nx: 0.64, ny: 0.86 },
            bl: { nx: 0.04, ny: 0.86 },
            tr: { nx: 0.64, ny: 0.06 },
            tl: { nx: 0.04, ny: 0.06 },
            center: { nx: 0.36, ny: 0.46 },
        };
        positions.push(posMap[layout] || posMap.br);
    } else {
        const step = spacingPct / 100.0;
        let rowIdx = 0;
        for (let y = 0.08; y <= 0.88; y += step) {
            const xOffset = (repeat === 'staggered' && rowIdx % 2 === 1) ? step * 0.5 : 0;
            for (let x = 0.06 + xOffset; x <= 0.88; x += step) {
                positions.push({ nx: Number(x.toFixed(2)), ny: Number(y.toFixed(2)) });
            }
            rowIdx += 1;
        }
    }

    if (wmType === 'text') {
        return {
            textLayers: positions.map(p => ({
                text: wmText,
                nx: p.nx,
                ny: p.ny,
                size,
                color: '#ffffff',
                bg_color: 'transparent',
                opacity: op,
            })),
            imageOverlays: [],
        };
    }

    const imgName = wmImg.split(/[\\/]/).pop() || 'Watermark';
    const nw = Math.max(0.08, Math.min(0.65, size / 120.0));
    return {
        textLayers: [],
        imageOverlays: positions.map(p => ({
            path: wmImg,
            name: imgName,
            nx: p.nx,
            ny: p.ny,
            nw: Number(nw.toFixed(2)),
            opacity: op,
        })),
    };
}

async function saveStudioLayerTemplateUnified(mode = 'new') {
    const rawName = (document.getElementById('st-tpl-name')?.value || '').trim();
    const wm = _buildStudioWatermarkEntries();
    const txtVal = (document.getElementById('st-text-val')?.value || '').trim();
    const textLayers = [];
    if (txtVal) {
        textLayers.push({
            text: txtVal,
            nx: parseFloat(document.getElementById('st-text-x')?.value || '5') / 100.0,
            ny: parseFloat(document.getElementById('st-text-y')?.value || '86') / 100.0,
            size: parseInt(document.getElementById('st-text-size')?.value || '40', 10),
            color: document.getElementById('st-text-color')?.value || '#ffffff',
            bg_color: document.getElementById('st-text-bg')?.value || 'transparent',
            opacity: parseFloat(document.getElementById('st-text-opacity')?.value || '1.0') || 1.0,
        });
    }
    studioExtraTextLayers.forEach(tl => textLayers.push({ ...tl }));
    _studioDraftWatermarks.forEach(dw => {
        (dw.textLayers || []).forEach(tl => textLayers.push({ ...tl }));
    });
    wm.textLayers.forEach(tl => textLayers.push(tl));

    const imageOverlays = [...studioImageOverlays.map(ov => ({ ...ov }))];
    _studioDraftWatermarks.forEach(dw => {
        (dw.imageOverlays || []).forEach(ov => imageOverlays.push({ ...ov }));
    });
    wm.imageOverlays.forEach(ov => imageOverlays.push(ov));
    const hasBdr = Boolean(studioBorder && studioBorder.style && studioBorder.style !== 'none');
    if (!textLayers.length && !imageOverlays.length && !hasBdr) {
        if (typeof showAppToast === 'function') showAppToast('Ajoutez un élément (texte/image/bordure) ou configurez le filigrane.', 'info');
        return;
    }
    const baseName = rawName || `Mon modèle ${new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`;
    const name = (mode === 'copy' && _studioEditingTemplateId && rawName) ? `${baseName} (copie)` : baseName;
    const targetId = (mode === 'overwrite' && _studioEditingTemplateId) ? _studioEditingTemplateId : null;
    const created = await _persistStudioLayerTemplate(
        name,
        textLayers,
        imageOverlays,
        (_studioDraftWatermarks.length || wm.textLayers.length || wm.imageOverlays.length) ? 'watermark' : 'custom',
        targetId,
        hasBdr ? { ...studioBorder } : null
    );
    if (created) {
        if (mode === 'overwrite' && _studioEditingAppliedIdx !== null && studioAppliedTemplates[_studioEditingAppliedIdx]) {
            studioAppliedTemplates[_studioEditingAppliedIdx] = {
                ...created,
                hidden: Boolean(studioAppliedTemplates[_studioEditingAppliedIdx].hidden),
            };
        } else if (mode !== 'overwrite') {
            _commitStudioLayerTemplate(created);
        }
        cancelEditStudioLayerTemplate();
        selectStudioLayerSubtab('templates');
        _renderStudioAppliedTemplatesStage();
        updateStudioLivePreview(true);
    }
}

async function saveCurrentCanvasAsLayerTemplate() {
    return saveStudioLayerTemplateUnified();
}

async function saveStudioWatermarkQuickTemplate() {
    return saveStudioLayerTemplateUnified();
}

async function deleteStudioLayerTemplate(templateId) {
    try {
        const res = await fetch(`/api/studio/layer_templates/${encodeURIComponent(templateId)}`, { method: 'DELETE' });
        if (res.ok) {
            const d = await res.json();
            _studioLayerTemplates = d.templates || [];
            _renderStudioLayerTemplatesList();
        }
    } catch (_) {}
}

// ==================== AJOUTER DES FICHIERS (UPLOAD, BIBLIOTHÈQUE, INCRUSTATIONS V2, CLIPS V1) ====================

function addStudioAssetByPath(filePath, name, kind, durSec = 3.0) {
    if (!filePath) return;
    const ext = (filePath.split('.').pop() || '').toLowerCase();
    const detectedKind = kind || (['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg'].includes(ext)
        ? 'audio'
        : (['mp4', 'mov', 'mkv', 'avi', 'webm', 'm4v'].includes(ext) ? 'video' : 'image'));

    if (detectedKind === 'audio') {
        const inp = document.getElementById('st-vid-audio');
        if (inp) inp.value = filePath;
        onStudioAudioPathChanged();
        pushStudioHistorySnapshot();
        if (typeof showAppToast === 'function') showAppToast(`Piste audio ajoutée : ${name || filePath.split(/[\\/]/).pop()}`, 'success');
        return;
    }

    if (detectedKind === 'video' && studioIsVideo) {
        studioExtraClips.push({
            path: filePath,
            name: name || filePath.split(/[\\/]/).pop(),
            duration_sec: Math.max(1, Number(durSec || 4)),
            start_sec: 0,
            end_sec: 0,
        });
        _renderStudioExtraClipsUI();
        syncStudioTimelineUI();
        pushStudioHistorySnapshot();
        if (typeof showAppToast === 'function') showAppToast(`Clip vidéo ajouté à la piste V1`, 'success');
        return;
    }

    // Image / Logo -> Incrustation calque (V2 sur vidéo ou calque image sur photo)
    studioImageOverlays.push({
        path: filePath,
        name: name || filePath.split(/[\\/]/).pop(),
        nx: 0.32,
        ny: 0.25,
        nw: 0.28,
        opacity: 1.0,
        start_sec: 0,
        end_sec: 0,
    });
    _renderStudioImageOverlaysUI();
    syncStudioTimelineUI();
    pushStudioHistorySnapshot();
    if (typeof showAppToast === 'function') showAppToast(`Incrustation ajoutée : ${name || 'Image'}`, 'success');
}

function appendLibraryAssetAsVideoClip(filePath, name, durSec) {
    if (!studioIsVideo) {
        addStudioAssetByPath(filePath, name, 'image', durSec);
        return;
    }
    studioExtraClips.push({
        path: filePath,
        name: name || filePath.split(/[\\/]/).pop(),
        duration_sec: Math.max(1, Number(durSec || 3)),
        start_sec: 0,
        end_sec: 0,
    });
    _renderStudioExtraClipsUI();
    syncStudioTimelineUI();
    pushStudioHistorySnapshot();
}

async function handleStudioLocalFilesSelected(fileList) {
    if (!fileList || !fileList.length) return;
    for (const f of Array.from(fileList)) {
        const fd = new FormData();
        fd.append('file', f);
        try {
            const res = await fetch('/api/studio/upload_asset', { method: 'POST', body: fd });
            if (res.ok) {
                const d = await res.json();
                addStudioAssetByPath(d.path, d.name, d.kind, d.duration_sec);
            }
        } catch (_) {}
    }
}

function handleStudioStageDrop(ev) {
    ev.preventDefault();
    ev.currentTarget?.classList.remove('ring-2', 'ring-white/40');
    const files = ev.dataTransfer?.files;
    if (files && files.length) {
        handleStudioLocalFilesSelected(files);
        selectStudioSidebarTab('layers');
    }
}

async function openStudioNativeMediaDialog() {
    const mode = studioIsVideo ? 'media' : 'images';
    try {
        const res = await fetch(`/api/dialog/browse?mode=${mode}`, { method: 'POST' });
        const d = await res.json();
        (d.paths || []).forEach(p => addStudioAssetByPath(p));
    } catch (_) {}
}

async function loadStudioLibraryBin(mediaTypeFilter = '') {
    _studioLibBinFilter = mediaTypeFilter || '';
    const mapBtns = { '': 'studio-lib-filt-all', 'IMAGE': 'studio-lib-filt-img', 'VIDEO': 'studio-lib-filt-vid' };
    Object.entries(mapBtns).forEach(([k, id]) => {
        const b = document.getElementById(id);
        if (b) b.className = _studioLibBinFilter === k ? 'px-2 py-0.5 rounded-full bg-white/25 cursor-pointer' : 'px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/20 cursor-pointer';
    });
    const grid = document.getElementById('studio-library-bin-grid');
    const decGrid = document.getElementById('studio-dec-library-bin-grid');
    if (!grid && !decGrid) return;
    if (grid) grid.innerHTML = '<div class="col-span-3 text-center opacity-55 py-3 text-[10px]">Chargement...</div>';
    if (decGrid) decGrid.innerHTML = '<div class="col-span-3 text-center opacity-55 py-3 text-[10px]">Chargement...</div>';
    try {
        const res = await fetch(`/api/gallery/items?media_type=${encodeURIComponent(_studioLibBinFilter)}&limit=36`);
        const d = await res.json();
        const items = d.items || [];
        if (!items.length) {
            if (grid) grid.innerHTML = '<div class="col-span-3 text-center opacity-55 py-3 text-[10px]">Aucun média trouvé</div>';
            if (decGrid) decGrid.innerHTML = '<div class="col-span-3 text-center opacity-55 py-3 text-[10px]">Aucune photo trouvée</div>';
            return;
        }
        const html = items.map(it => {
            const p = it.dest_path || it.source_path || '';
            const fname = p.split(/[\\/]/).pop() || 'Média';
            const isVid = Boolean(it.duration_sec > 0 || isVideoFile(p));
            const encP = encodeSafeArg(p);
            const encN = encodeSafeArg(fname);
            return `
                <div class="group relative aspect-square rounded-xl overflow-hidden bg-black/45 border border-white/10">
                    <img src="/thumb?path=${encP}" loading="lazy" class="w-full h-full object-cover"/>
                    ${isVid ? `<span class="absolute top-1 left-1 px-1 py-0.5 rounded bg-black/75 text-[8px] font-extrabold">${Math.round(it.duration_sec || 0)}s</span>` : ''}
                    <div class="opacity-0 group-hover:opacity-100 absolute inset-0 bg-black/65 flex flex-col items-center justify-center gap-1 p-1 transition">
                        ${(!isVid) ? `<button type="button" onclick="addStudioAssetByPath(decodeURIComponent('${encP}'), decodeURIComponent('${encN}'), 'image')" class="w-full py-0.5 rounded bg-white text-black text-[9px] font-extrabold cursor-pointer">+ Image</button>` : ''}
                        ${studioIsVideo ? `<button type="button" onclick="appendLibraryAssetAsVideoClip(decodeURIComponent('${encP}'), decodeURIComponent('${encN}'), ${Number(it.duration_sec || 3)})" class="w-full py-0.5 rounded bg-amber-400 text-black text-[9px] font-extrabold cursor-pointer">+ Clip V1</button>` : ''}
                    </div>
                </div>`;
        }).join('');
        if (grid) grid.innerHTML = html;
        if (decGrid) decGrid.innerHTML = html;
    } catch (_) {
        if (grid) grid.innerHTML = '<div class="col-span-3 text-center opacity-55 py-3 text-[10px]">Erreur de chargement</div>';
        if (decGrid) decGrid.innerHTML = '<div class="col-span-3 text-center opacity-55 py-3 text-[10px]">Erreur de chargement</div>';
    }
}

function removeStudioImageOverlay(idx) {
    studioImageOverlays.splice(idx, 1);
    _renderStudioImageOverlaysUI();
    syncStudioTimelineUI();
    pushStudioHistorySnapshot();
}

function _renderStudioImageOverlaysUI() {
    const cnt = document.getElementById('studio-overlays-count');
    if (cnt) cnt.textContent = String(studioImageOverlays.length);
    const decCnt = document.getElementById('studio-dec-images-count');
    if (decCnt) decCnt.textContent = String(studioImageOverlays.length);

    const listEl = document.getElementById('studio-overlays-list');
    const decListEl = document.getElementById('studio-dec-images-list');
    const emptyHtml = '<p class="text-[10px] opacity-55">Ajoutez un logo, watermark ou image par-dessus votre média.</p>';
    const cardsHtml = !studioImageOverlays.length ? emptyHtml : studioImageOverlays.map((ov, idx) => `
                <div class="p-2 rounded-xl bg-white/10 border border-white/10 space-y-1.5">
                    <div class="flex items-center justify-between gap-2">
                        <span class="truncate font-bold text-[10px]">${(ov.name || 'Image').replace(/</g, '&lt;')}</span>
                        <button type="button" onclick="removeStudioImageOverlay(${idx})" class="text-rose-300 hover:text-rose-100 font-bold cursor-pointer">×</button>
                    </div>
                    <div class="grid grid-cols-2 gap-2 text-[10px]">
                        <label class="space-y-0.5">
                            <span class="opacity-70 flex justify-between"><span>Taille</span><span>${Math.round((ov.nw || 0.28) * 100)}%</span></span>
                            <input type="range" min="0.08" max="0.9" step="0.02" value="${ov.nw || 0.28}"
                                   oninput="studioImageOverlays[${idx}].nw=parseFloat(this.value); _renderStudioImageOverlaysUI()"
                                   onchange="pushStudioHistorySnapshot()" class="studio-range"/>
                        </label>
                        <label class="space-y-0.5">
                            <span class="opacity-70 flex justify-between"><span>Opacité</span><span>${Math.round((ov.opacity ?? 1) * 100)}%</span></span>
                            <input type="range" min="0.1" max="1.0" step="0.05" value="${ov.opacity ?? 1.0}"
                                   oninput="studioImageOverlays[${idx}].opacity=parseFloat(this.value); _renderStudioImageOverlaysUI()"
                                   onchange="pushStudioHistorySnapshot()" class="studio-range"/>
                        </label>
                    </div>
                    ${studioIsVideo ? `
                    <div class="grid grid-cols-2 gap-1.5 text-[10px]">
                        <input type="number" min="0" step="0.5" placeholder="Début (s)" value="${ov.start_sec || 0}"
                               onchange="studioImageOverlays[${idx}].start_sec=parseFloat(this.value)||0; _renderStudioImageOverlaysUI(); pushStudioHistorySnapshot()"
                               class="bg-black/40 border border-white/15 rounded-lg px-2 py-0.5 tabular-nums"/>
                        <input type="number" min="0" step="0.5" placeholder="Fin (0=touj.)" value="${ov.end_sec || 0}"
                               onchange="studioImageOverlays[${idx}].end_sec=parseFloat(this.value)||0; _renderStudioImageOverlaysUI(); pushStudioHistorySnapshot()"
                               class="bg-black/40 border border-white/15 rounded-lg px-2 py-0.5 tabular-nums"/>
                    </div>` : ''}
                </div>
            `).join('');
    if (listEl) listEl.innerHTML = cardsHtml;
    if (decListEl) decListEl.innerHTML = cardsHtml;

    const stageLayer = document.getElementById('studio-img-overlays-layer');
    if (stageLayer) {
        if (_studioCompareOrig || !studioImageOverlays.length) {
            stageLayer.innerHTML = '';
        } else {
            const vidEl = document.getElementById('studio-video');
            const curT = vidEl ? Number(vidEl.currentTime || 0) : 0;
            stageLayer.innerHTML = studioImageOverlays.map((ov, idx) => {
                if (ov.hidden) return '';
                const stS = Number(ov.start_sec || 0), enS = Number(ov.end_sec || 0);
                if (studioIsVideo && enS > stS && (curT < stS || curT > enS)) return '';
                return `
                    <div data-ov-idx="${idx}" title="Glisser pour déplacer l'incrustation"
                         style="left:${(ov.nx * 100).toFixed(2)}%;top:${(ov.ny * 100).toFixed(2)}%;width:${(ov.nw * 100).toFixed(2)}%;opacity:${ov.opacity ?? 1.0};"
                         class="pointer-events-auto absolute group border border-dashed border-sky-300/60 hover:border-sky-300 rounded-md cursor-move">
                        <img src="/media?path=${encodeURIComponent(ov.path)}" draggable="false" class="w-full h-auto block pointer-events-none select-none rounded-md"/>
                        <button type="button" onclick="event.stopPropagation(); removeStudioImageOverlay(${idx})" title="Supprimer cette incrustation"
                                class="opacity-0 group-hover:opacity-100 absolute -top-2 -right-2 w-4 h-4 rounded-full bg-rose-500 text-white text-[10px] leading-none flex items-center justify-center shadow cursor-pointer">×</button>
                        <div data-ov-resize="${idx}" title="Redimensionner" class="opacity-0 group-hover:opacity-100 absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 rounded-full bg-sky-400 border border-black cursor-nwse-resize"></div>
                    </div>`;
            }).join('');
        }
    }

    const v2Rail = document.getElementById('studio-tl-v2-rail');
    if (v2Rail) {
        if (!studioImageOverlays.length) {
            v2Rail.innerHTML = '<span class="text-[10px] opacity-55">Aucune incrustation (+ Ajouter)</span>';
        } else {
            v2Rail.innerHTML = studioImageOverlays.map(ov =>
                `<span class="h-4 px-2 rounded-md bg-sky-500/30 border border-sky-300/40 text-[10px] font-bold truncate max-w-[140px]">${(ov.name || 'Image').replace(/</g, '&lt;')}</span>`
            ).join('');
        }
    }
    syncStudioTabBadges();
}

function toggleStudioDrawLayerHidden() {
    studioDrawLayerHidden = !studioDrawLayerHidden;
    _renderStudioBrushLayers();
    pushStudioHistorySnapshot();
}

function setStudioBorderStyle(style) {
    studioBorder.style = ['none', 'solid', 'polaroid'].includes(style) ? style : 'none';
    _syncStudioBorderUI();
    updateStudioLivePreview(true);
}

function onStudioBorderChange(recordHistory = false) {
    studioBorder.color = document.getElementById('st-border-color')?.value || '#ffffff';
    studioBorder.thickness = parseFloat(document.getElementById('st-border-size')?.value || '3') || 3;
    _syncStudioBorderUI();
    updateStudioLivePreview(recordHistory);
}

function _syncStudioBorderUI() {
    ['none', 'solid', 'polaroid'].forEach(st => {
        const b = document.getElementById(`st-bdr-${st}`);
        if (!b) return;
        const act = st === (studioBorder.style || 'none');
        b.className = act
            ? 'py-1.5 rounded-xl bg-white/25 text-white font-bold transition cursor-pointer'
            : 'py-1.5 rounded-xl bg-white/10 hover:bg-white/20 transition cursor-pointer';
    });
    const colEl = document.getElementById('st-border-color');
    if (colEl) colEl.value = studioBorder.color || '#ffffff';
    const szEl = document.getElementById('st-border-size');
    const szLbl = document.getElementById('st-border-size-val');
    if (szEl) szEl.value = String(studioBorder.thickness ?? 3);
    if (szLbl) szLbl.textContent = `${Number(studioBorder.thickness ?? 3).toFixed(1).replace(/\.0$/, '')}%`;

    const frame = document.getElementById('studio-border-frame') || document.getElementById('studio-zoom-wrap');
    const stage = document.getElementById('studio-stage');
    if (stage) {
        stage.style.padding = '';
        stage.style.backgroundColor = '';
    }
    if (frame) {
        if (!studioBorder.style || studioBorder.style === 'none' || _studioCompareOrig) {
            frame.style.padding = '';
            frame.style.backgroundColor = '';
        } else {
            const safeThick = Number.isFinite(Number(studioBorder.thickness)) ? Math.max(0.5, Math.min(25, Number(studioBorder.thickness))) : 3;
            const px = Math.max(4, Math.round(safeThick * 3.5));
            frame.style.backgroundColor = _sanitizeStudioColor(studioBorder.color, '#ffffff');
            frame.style.padding = studioBorder.style === 'polaroid'
                ? `${px}px ${px}px ${px * 3}px ${px}px`
                : `${px}px`;
        }
    }
}

function toggleStudioLayerHidden(kind, idx) {
    if (kind === 'image' && studioImageOverlays[idx]) {
        studioImageOverlays[idx].hidden = !studioImageOverlays[idx].hidden;
        _renderStudioImageOverlaysUI();
    } else if (kind === 'text' && studioExtraTextLayers[idx]) {
        studioExtraTextLayers[idx].hidden = !studioExtraTextLayers[idx].hidden;
        _renderStudioExtraTextListUI();
    }
    updateStudioLivePreview(true);
}

function moveStudioLayer(kind, idx, delta) {
    const arr = kind === 'image' ? studioImageOverlays : (kind === 'text' ? studioExtraTextLayers : null);
    if (!arr) return;
    const ni = idx + delta;
    if (ni < 0 || ni >= arr.length) return;
    [arr[idx], arr[ni]] = [arr[ni], arr[idx]];
    if (kind === 'image') _renderStudioImageOverlaysUI();
    else _renderStudioExtraTextListUI();
    updateStudioLivePreview(true);
}

function duplicateStudioLayer(kind, idx) {
    if (kind === 'image' && studioImageOverlays[idx]) {
        const copy = { ...studioImageOverlays[idx] };
        copy.nx = Math.min(0.85, (copy.nx || 0.1) + 0.04);
        copy.ny = Math.min(0.85, (copy.ny || 0.1) + 0.04);
        copy.name = `${copy.name || 'Image'} (copie)`;
        studioImageOverlays.splice(idx + 1, 0, copy);
        _renderStudioImageOverlaysUI();
    } else if (kind === 'text' && studioExtraTextLayers[idx]) {
        const copy = { ...studioExtraTextLayers[idx] };
        copy.nx = Math.min(0.85, (copy.nx || 0.12) + 0.04);
        copy.ny = Math.min(0.85, (copy.ny || 0.25) + 0.04);
        studioExtraTextLayers.splice(idx + 1, 0, copy);
        _renderStudioExtraTextListUI();
    }
    updateStudioLivePreview(true);
}

function _renderStudioLayersStackUI() {
    const listEl = document.getElementById('studio-layers-stack-list');
    const cntEl = document.getElementById('studio-layers-stack-count');
    if (!listEl) return;

    const rows = [];
    studioAppliedTemplates.forEach((tpl, idx) => {
        const isHidden = Boolean(tpl.hidden);
        const encId = encodeSafeArg(tpl.id || '');
        rows.push(`
            <div class="flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-xl bg-amber-400/15 border border-amber-300/30 ${isHidden ? 'opacity-50' : ''}">
                <div class="flex items-center gap-1.5 min-w-0 flex-1">
                    <span class="px-1.5 py-0.5 rounded bg-amber-400/30 text-amber-100 text-[9px] font-extrabold shrink-0">MODÈLE</span>
                    <span class="truncate font-bold">${(tpl.name || 'Modèle').replace(/</g, '&lt;')}</span>
                </div>
                <div class="flex items-center gap-1 shrink-0">
                    <button type="button" onclick="toggleStudioAppliedTemplateHidden(${idx})" class="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] cursor-pointer">${isHidden ? 'Masqué' : 'Visible'}</button>
                    <button type="button" onclick="editStudioLayerTemplate(decodeURIComponent('${encId}'), ${idx})" title="Modifier ce modèle" class="text-amber-300 hover:text-amber-100 p-0.5 cursor-pointer"><svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button>
                    <button type="button" onclick="removeStudioAppliedTemplate(${idx})" title="Retirer ce modèle" class="px-1 text-rose-300 hover:text-rose-100 font-bold cursor-pointer">×</button>
                </div>
            </div>
        `);
    });

    const primaryTxt = (document.getElementById('st-text-val')?.value || '').trim();
    if (primaryTxt) {
        rows.push(`
            <div class="flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-xl bg-white/10 border border-white/10">
                <div class="flex items-center gap-1.5 min-w-0 flex-1">
                    <span class="px-1.5 py-0.5 rounded bg-violet-500/30 text-violet-200 text-[9px] font-extrabold shrink-0">TXT</span>
                    <span class="truncate font-bold">${primaryTxt.replace(/</g, '&lt;')}</span>
                </div>
                <div class="flex items-center gap-1 shrink-0">
                    <button type="button" onclick="selectStudioSidebarTab('decoration','text')" title="Modifier le texte" class="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] cursor-pointer">Édit.</button>
                    <button type="button" onclick="clearPrimaryStudioText()" title="Supprimer" class="px-1 text-rose-300 hover:text-rose-100 font-bold cursor-pointer">×</button>
                </div>
            </div>
        `);
    }

    studioExtraTextLayers.forEach((tl, idx) => {
        const isHidden = Boolean(tl.hidden);
        rows.push(`
            <div class="flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-xl bg-white/10 border border-white/10 ${isHidden ? 'opacity-50' : ''}">
                <div class="flex items-center gap-1.5 min-w-0 flex-1">
                    <span class="px-1.5 py-0.5 rounded bg-violet-500/30 text-violet-200 text-[9px] font-extrabold shrink-0">TXT</span>
                    <span class="truncate font-bold">${(tl.text || 'Texte').replace(/</g, '&lt;')}</span>
                </div>
                <div class="flex items-center gap-0.5 shrink-0">
                    <button type="button" onclick="toggleStudioLayerHidden('text', ${idx})" title="${isHidden ? 'Afficher' : 'Masquer'}" class="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] cursor-pointer">${isHidden ? 'Masqué' : 'Visible'}</button>
                    <button type="button" onclick="moveStudioLayer('text', ${idx}, -1)" title="Monter" class="px-1 py-0.5 rounded hover:bg-white/15 cursor-pointer">↑</button>
                    <button type="button" onclick="moveStudioLayer('text', ${idx}, 1)" title="Descendre" class="px-1 py-0.5 rounded hover:bg-white/15 cursor-pointer">↓</button>
                    <button type="button" onclick="duplicateStudioLayer('text', ${idx})" title="Dupliquer" class="px-1 py-0.5 rounded hover:bg-white/15 text-[10px] cursor-pointer">+</button>
                    <button type="button" onclick="removeExtraStudioTextLayer(${idx})" title="Supprimer" class="px-1 text-rose-300 hover:text-rose-100 font-bold cursor-pointer">×</button>
                </div>
            </div>
        `);
    });

    studioImageOverlays.forEach((ov, idx) => {
        const isHidden = Boolean(ov.hidden);
        rows.push(`
            <div class="flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-xl bg-white/10 border border-white/10 ${isHidden ? 'opacity-50' : ''}">
                <div class="flex items-center gap-1.5 min-w-0 flex-1">
                    <span class="px-1.5 py-0.5 rounded bg-sky-500/30 text-sky-200 text-[9px] font-extrabold shrink-0">IMG</span>
                    <span class="truncate font-bold">${(ov.name || 'Image').replace(/</g, '&lt;')}</span>
                </div>
                <div class="flex items-center gap-0.5 shrink-0">
                    <button type="button" onclick="toggleStudioLayerHidden('image', ${idx})" title="${isHidden ? 'Afficher' : 'Masquer'}" class="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] cursor-pointer">${isHidden ? 'Masqué' : 'Visible'}</button>
                    <button type="button" onclick="moveStudioLayer('image', ${idx}, -1)" title="Monter" class="px-1 py-0.5 rounded hover:bg-white/15 cursor-pointer">↑</button>
                    <button type="button" onclick="moveStudioLayer('image', ${idx}, 1)" title="Descendre" class="px-1 py-0.5 rounded hover:bg-white/15 cursor-pointer">↓</button>
                    <button type="button" onclick="duplicateStudioLayer('image', ${idx})" title="Dupliquer" class="px-1 py-0.5 rounded hover:bg-white/15 text-[10px] cursor-pointer">+</button>
                    <button type="button" onclick="removeStudioImageOverlay(${idx})" title="Supprimer" class="px-1 text-rose-300 hover:text-rose-100 font-bold cursor-pointer">×</button>
                </div>
            </div>
        `);
    });

    if (studioDrawStrokes.length) {
        rows.push(`
            <div class="flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-xl bg-white/10 border border-white/10 ${studioDrawLayerHidden ? 'opacity-50' : ''}">
                <div class="flex items-center gap-1.5 min-w-0 flex-1">
                    <span class="px-1.5 py-0.5 rounded bg-pink-500/30 text-pink-200 text-[9px] font-extrabold shrink-0">DESSIN</span>
                    <span class="truncate font-bold">${studioDrawStrokes.length} tracé(s)</span>
                </div>
                <div class="flex items-center gap-1 shrink-0">
                    <button type="button" onclick="toggleStudioDrawLayerHidden()" class="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] cursor-pointer">${studioDrawLayerHidden ? 'Masqué' : 'Visible'}</button>
                    <button type="button" onclick="clearStudioBrushLayers()" title="Effacer le dessin" class="px-1 text-rose-300 hover:text-rose-100 font-bold cursor-pointer">×</button>
                </div>
            </div>
        `);
    }

    if (cntEl) cntEl.textContent = String(rows.length);
    listEl.innerHTML = rows.length
        ? rows.join('')
        : '<p class="text-[10px] opacity-55">Aucun calque actif. Ajoutez un texte, dessin ou image ci-dessous.</p>';
}

function moveStudioExtraClip(idx, delta) {
    const ni = idx + delta;
    if (ni < 0 || ni >= studioExtraClips.length) return;
    [studioExtraClips[idx], studioExtraClips[ni]] = [studioExtraClips[ni], studioExtraClips[idx]];
    _renderStudioExtraClipsUI();
    pushStudioHistorySnapshot();
}

function removeStudioExtraClip(idx) {
    studioExtraClips.splice(idx, 1);
    _renderStudioExtraClipsUI();
    syncStudioTimelineUI();
    pushStudioHistorySnapshot();
}

function _renderStudioExtraClipsUI() {
    const cntEl = document.getElementById('studio-clips-count');
    if (cntEl) cntEl.textContent = String(1 + studioExtraClips.length);

    const listEl = document.getElementById('studio-extra-clips-list');
    if (listEl) {
        const mainName = studioDestPath.split(/[\\/]/).pop() || 'Clip principal';
        const mainRow = `<div class="px-2 py-1.5 rounded-xl bg-amber-500/15 border border-amber-400/35 flex items-center justify-between"><span class="truncate font-extrabold text-[10px]">1. ${mainName.replace(/</g, '&lt;')}</span><span class="text-[9px] opacity-75">Principal</span></div>`;
        const extraRows = studioExtraClips.map((c, idx) => `
            <div class="px-2 py-1.5 rounded-xl bg-white/10 border border-white/10 flex items-center justify-between gap-1.5">
                <span class="truncate font-bold text-[10px] flex-1">${idx + 2}. ${(c.name || 'Clip').replace(/</g, '&lt;')}</span>
                <div class="flex items-center gap-1 shrink-0">
                    <button type="button" onclick="moveStudioExtraClip(${idx}, -1)" class="px-1 hover:bg-white/15 rounded cursor-pointer">↑</button>
                    <button type="button" onclick="moveStudioExtraClip(${idx}, 1)" class="px-1 hover:bg-white/15 rounded cursor-pointer">↓</button>
                    <button type="button" onclick="removeStudioExtraClip(${idx})" class="text-rose-300 hover:text-rose-100 px-1 font-bold cursor-pointer">×</button>
                </div>
            </div>
        `).join('');
        listEl.innerHTML = mainRow + extraRows;
    }

    const tlExtra = document.getElementById('studio-tl-extra-clips');
    if (tlExtra) {
        if (!studioExtraClips.length) {
            tlExtra.classList.add('hidden');
            tlExtra.innerHTML = '';
        } else {
            tlExtra.classList.remove('hidden');
            tlExtra.innerHTML = studioExtraClips.map((c, idx) => `
                <div class="h-10 min-w-[78px] max-w-[120px] px-2 rounded-xl bg-amber-500/20 border border-amber-300/45 flex items-center justify-between gap-1 shrink-0">
                    <span class="text-[10px] font-bold truncate">${(c.name || 'Clip').replace(/</g, '&lt;')}</span>
                    <button type="button" onclick="removeStudioExtraClip(${idx})" class="text-[11px] opacity-75 hover:opacity-100 cursor-pointer">×</button>
                </div>
            `).join('');
        }
    }
}

function _syncStudioMusicAudioSource() {
    const au = document.getElementById('studio-music-player');
    const path = (document.getElementById('st-vid-audio')?.value || '').trim();
    if (!au) return;
    if (!path) {
        au.pause();
        au.removeAttribute('src');
        au.load();
        return;
    }
    const targetSrc = `/media?path=${encodeURIComponent(path)}`;
    if (!au.getAttribute('data-path') || au.getAttribute('data-path') !== path) {
        au.setAttribute('data-path', path);
        au.src = targetSrc;
        au.load();
    }
}

function onStudioAudioPathChanged() {
    _syncStudioMusicAudioSource();
    syncStudioTimelineUI();
    syncStudioTabBadges();
}

function clearStudioAudioTrack() {
    const inp = document.getElementById('st-vid-audio');
    if (inp) inp.value = '';
    _syncStudioMusicAudioSource();
    syncStudioTimelineUI();
    pushStudioHistorySnapshot();
}

function syncStudioAudioVolumes() {
    const ov = parseFloat(document.getElementById('st-orig-vol')?.value ?? '1.0');
    const mv = parseFloat(document.getElementById('st-music-vol')?.value ?? '1.0');
    const ovLbl = document.getElementById('st-orig-vol-val');
    const mvLbl = document.getElementById('st-music-vol-val');
    if (ovLbl) ovLbl.textContent = `${Math.round(ov * 100)}%`;
    if (mvLbl) mvLbl.textContent = `${Math.round(mv * 100)}%`;
    const vidEl = document.getElementById('studio-video');
    if (vidEl && studioIsVideo) vidEl.volume = Math.max(0, Math.min(1, ov));
    const au = document.getElementById('studio-music-player');
    if (au) au.volume = Math.max(0, Math.min(1, mv));
}

function setStudioCompareOriginal(active) {
    _studioCompareOrig = Boolean(active);
    const btn = document.getElementById('studio-btn-compare');
    if (btn) btn.classList.toggle('bg-white/25', _studioCompareOrig);
    if (!studioIsVideo) refreshStudioPhotoStageSource();
    _applyStudioCropBoxUI();
    _renderStudioBrushLayers();
    updateStudioLivePreview();
}

function resetStudioEdits() {
    studioRotation = 0;
    studioStraighten = 0;
    studioFlipH = false;
    studioFlipV = false;
    _studioCompareOrig = false;
    _studioSplitCompare = false;
    _studioSplitPct = 50;
    _studioActivePreset = 'original';
    _studioCropAspect = 'free';
    studioImageOverlays = [];
    studioExtraTextLayers = [];
    studioExtraClips = [];
    studioAppliedTemplates = [];
    _studioDraftWatermarks = [];
    cancelEditStudioLayerTemplate();
    _renderStudioAppliedTemplatesStage();
    studioBgRemove = { enabled: false, mode: 'transparent' };
    studioAutoRetouch = { enabled: false, strength: 0.65, skin_wrinkles: true, redeye: true, blemish_glare: true };
    studioBorder = { style: 'none', color: '#ffffff', thickness: 3.0 };
    studioTextStyles = { bold: true, italic: false, shadow: true };
    _syncStudioTextStyleButtonsUI();
    _syncStudioToolsSubUI();
    _syncStudioBorderUI();
    _syncStudioAspectButtonsUI();
    clearStudioDrawings();
    resetStudioZoom();
    ['st-bright', 'st-contrast', 'st-sat', 'st-sharp', 'st-orig-vol', 'st-music-vol'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '1.0';
    });
    ['st-warmth', 'st-tint', 'st-highlights', 'st-shadows', 'st-fade', 'st-grain', 'st-vignette', 'st-straighten'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '0.0';
    });
    const pi = document.getElementById('st-preset-intensity'); if (pi) pi.value = '100';
    const svLbl = document.getElementById('st-straighten-val'); if (svLbl) svLbl.textContent = '0.0°';
    const txtEl = document.getElementById('st-text-val');
    if (txtEl) txtEl.value = '';
    const bgEl = document.getElementById('st-text-bg'); if (bgEl) bgEl.value = 'transparent';
    setStudioTextPresetPos(5, 86);
    const szEl = document.getElementById('st-text-size'); if (szEl) szEl.value = '40';
    const opEl = document.getElementById('st-text-opacity'); if (opEl) opEl.value = '1.0';
    const colEl = document.getElementById('st-text-color'); if (colEl) colEl.value = '#ffffff';
    const tStart = document.getElementById('st-text-start'); if (tStart) tStart.value = '0';
    const tEnd = document.getElementById('st-text-end'); if (tEnd) tEnd.value = '0';
    resetStudioTrim(false);
    const spEl = document.getElementById('st-vid-speed'); if (spEl) spEl.value = '1.0';
    const muEl = document.getElementById('st-vid-mute'); if (muEl) muEl.checked = false;
    const auEl = document.getElementById('st-vid-audio'); if (auEl) auEl.value = '';
    const mmEl = document.getElementById('st-audio-mix-mode'); if (mmEl) mmEl.value = 'replace';
    const vidEl = document.getElementById('studio-video');
    if (vidEl && studioIsVideo) {
        vidEl.playbackRate = 1.0;
        vidEl.muted = false;
        vidEl.volume = 1.0;
    }
    const splitBtn = document.getElementById('studio-btn-split');
    if (splitBtn) splitBtn.classList.remove('bg-white/25');
    _syncStudioSplitCompareUI();
    _renderStudioFilterPresetThumbs();
    _renderStudioImageOverlaysUI();
    _renderStudioExtraTextListUI();
    _renderStudioExtraClipsUI();
    syncStudioAudioVolumes();
    updateStudioLivePreview();
    syncStudioTimelineUI();
    _studioHistory = [_captureStudioSnapshot()];
    _studioHistoryIdx = 0;
    _syncStudioUndoRedoButtons();
}

function _renderStudioTimelineRuler(dur) {
    const ruler = document.getElementById('studio-tl-ruler');
    if (!ruler) return;
    if (!dur || dur <= 0) {
        ruler.innerHTML = '<span>0.0s</span><span>—</span>';
        return;
    }
    const ticks = 6;
    const out = [];
    for (let i = 0; i <= ticks; i++) {
        const t = (dur * i) / ticks;
        out.push(`<span>${t >= 60 ? _fmtStudioSec(t) : `${t.toFixed(1)}s`}</span>`);
    }
    ruler.innerHTML = out.join('');
}

function _renderStudioAudioWaveform(isMuted) {
    const wf = document.getElementById('studio-tl-waveform');
    if (!wf) return;
    const pattern = [4, 9, 13, 7, 14, 10, 6, 12, 15, 8, 5, 11, 14, 9, 6, 13, 10, 5, 8, 12, 7, 14, 9, 6, 11, 7, 14, 9];
    wf.innerHTML = pattern.map(h =>
        `<span class="w-[2px] rounded-full ${isMuted ? 'bg-white/30' : 'bg-emerald-300'}" style="height:${isMuted ? 3 : h}px;"></span>`
    ).join('');
}

let _studioFilmstripSeq = 0;

function _renderStudioImageOverlaysStageOnly() {
    const stageLayer = document.getElementById('studio-img-overlays-layer');
    if (!stageLayer) return;
    if (_studioCompareOrig || !studioImageOverlays.length) {
        stageLayer.innerHTML = '';
        return;
    }
    const vidEl = document.getElementById('studio-video');
    const curT = vidEl ? Number(vidEl.currentTime || 0) : 0;
    stageLayer.innerHTML = studioImageOverlays.map((ov, idx) => {
        if (ov.hidden) return '';
        const stS = Number(ov.start_sec || 0), enS = Number(ov.end_sec || 0);
        if (studioIsVideo && enS > stS && (curT < stS || curT > enS)) return '';
        return `
            <div data-ov-idx="${idx}" title="Glisser pour déplacer l'incrustation"
                 style="left:${(ov.nx * 100).toFixed(2)}%;top:${(ov.ny * 100).toFixed(2)}%;width:${(ov.nw * 100).toFixed(2)}%;opacity:${ov.opacity ?? 1.0};"
                 class="pointer-events-auto absolute group border border-dashed border-sky-300/60 hover:border-sky-300 rounded-md cursor-move">
                <img src="/media?path=${encodeURIComponent(ov.path)}" draggable="false" class="w-full h-auto block pointer-events-none select-none rounded-md"/>
                <button type="button" onclick="event.stopPropagation(); removeStudioImageOverlay(${idx})" title="Supprimer cette incrustation"
                        class="opacity-0 group-hover:opacity-100 absolute -top-2 -right-2 w-4 h-4 rounded-full bg-rose-500 text-white text-[10px] leading-none flex items-center justify-center shadow cursor-pointer">×</button>
                <div data-ov-resize="${idx}" title="Redimensionner" class="opacity-0 group-hover:opacity-100 absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 rounded-full bg-sky-400 border border-black cursor-nwse-resize"></div>
            </div>`;
    }).join('');
}

async function _extractStudioVideoFilmstrip(srcUrl) {
    const seq = ++_studioFilmstripSeq;
    const strip = document.getElementById('studio-tl-filmstrip');
    if (!strip) return;
    strip.innerHTML = '';
    const probe = document.createElement('video');
    try {
        probe.muted = true;
        probe.playsInline = true;
        probe.crossOrigin = 'anonymous';
        probe.src = srcUrl;
        await new Promise((resolve, reject) => {
            probe.onloadedmetadata = resolve;
            probe.onerror = reject;
        });
        if (seq !== _studioFilmstripSeq) return;
        const dur = Number(probe.duration || 0);
        if (!dur || dur <= 0) return;
        const count = 8;
        const canvas = document.createElement('canvas');
        canvas.width = 96;
        canvas.height = 54;
        const ctx = canvas.getContext('2d');
        for (let i = 0; i < count; i++) {
            if (seq !== _studioFilmstripSeq || !studioIsVideo || document.getElementById('studio-modal')?.classList.contains('hidden')) break;
            const t = Math.min(Math.max(0.05, (dur * (i + 0.5)) / count), Math.max(0.05, dur - 0.05));
            probe.currentTime = t;
            await new Promise(res => { probe.onseeked = res; setTimeout(res, 350); });
            if (seq !== _studioFilmstripSeq) break;
            if (ctx) {
                ctx.drawImage(probe, 0, 0, canvas.width, canvas.height);
                const img = document.createElement('img');
                img.src = canvas.toDataURL('image/jpeg', 0.65);
                img.className = 'flex-1 h-full object-cover min-w-0';
                strip.appendChild(img);
            }
        }
    } catch (_) {
    } finally {
        try { probe.pause(); } catch (_) {}
        probe.removeAttribute('src');
        try { probe.load(); } catch (_) {}
    }
}

let _studioLastOverlayVisKey = '';
let _studioLastTextVisKey = '';

function _bindStudioVideoListeners() {
    if (_studioVideoListenersBound) return;
    const vidEl = document.getElementById('studio-video');
    if (!vidEl) return;
    _studioVideoListenersBound = true;

    vidEl.addEventListener('loadedmetadata', () => {
        _studioVideoDur = Number(vidEl.duration || 0);
        _renderStudioTimelineRuler(_studioVideoDur);
        _syncStudioDimensionsBadge();
        syncStudioTimelineUI();
        _scheduleStudioHistogramUpdate();
    });
    vidEl.addEventListener('timeupdate', () => {
        const dur = _studioVideoDur || Number(vidEl.duration || 0);
        const startS = Math.max(0, parseFloat(document.getElementById('st-vid-start')?.value || '0') || 0);
        const rawEnd = parseFloat(document.getElementById('st-vid-end')?.value || '0') || 0;
        const endS = rawEnd > startS ? rawEnd : dur;
        if (_studioVideoLoop && !vidEl.paused && endS > startS && vidEl.currentTime >= endS - 0.04) {
            vidEl.currentTime = startS;
        }
        syncStudioTimelineUI();
        const curT = Number(vidEl.currentTime || 0);
        if (studioImageOverlays.length && !_studioOverlayDrag) {
            const ovKey = studioImageOverlays.map(ov => {
                const stS = Number(ov.start_sec || 0), enS = Number(ov.end_sec || 0);
                return ov.hidden ? 'h' : ((enS > stS && (curT < stS || curT > enS)) ? '0' : '1');
            }).join(',');
            if (ovKey !== _studioLastOverlayVisKey) {
                _studioLastOverlayVisKey = ovKey;
                _renderStudioImageOverlaysStageOnly();
            }
        }
        if (studioExtraTextLayers.length && !_studioExtraTextDrag && typeof _renderStudioExtraTextsStageOnly === 'function') {
            const txKey = studioExtraTextLayers.map(tl => {
                const stS = Number(tl.start_sec || 0), enS = Number(tl.end_sec || 0);
                return tl.hidden ? 'h' : ((enS > stS && (curT < stS || curT > enS)) ? '0' : '1');
            }).join(',');
            if (txKey !== _studioLastTextVisKey) {
                _studioLastTextVisKey = txKey;
                _renderStudioExtraTextsStageOnly();
            }
        }
    });
    const playSvg = `<svg class="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;
    const pauseSvg = `<svg class="w-3.5 h-3.5" fill="currentColor" viewBox="0 0 24 24"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>`;
    vidEl.addEventListener('play', () => {
        const b = document.getElementById('studio-vid-play-btn');
        if (b) b.innerHTML = pauseSvg;
        const au = document.getElementById('studio-music-player');
        const customAu = (document.getElementById('st-vid-audio')?.value || '').trim();
        const isMuted = Boolean(document.getElementById('st-vid-mute')?.checked);
        if (au && customAu && !isMuted) {
            _syncStudioMusicAudioSource();
            try { au.currentTime = vidEl.currentTime || 0; } catch (_) {}
            au.playbackRate = vidEl.playbackRate || 1.0;
            au.play().catch(() => {});
        }
    });
    vidEl.addEventListener('pause', () => {
        const b = document.getElementById('studio-vid-play-btn');
        if (b) b.innerHTML = playSvg;
        const au = document.getElementById('studio-music-player');
        if (au) au.pause();
    });
    vidEl.addEventListener('seeked', () => {
        const au = document.getElementById('studio-music-player');
        const customAu = (document.getElementById('st-vid-audio')?.value || '').trim();
        if (au && customAu) {
            try { au.currentTime = vidEl.currentTime || 0; } catch (_) {}
        }
    });
}

function toggleStudioVideoPlay() {
    const vidEl = document.getElementById('studio-video');
    if (!vidEl || !studioIsVideo) return;
    if (vidEl.paused) {
        const startS = Math.max(0, parseFloat(document.getElementById('st-vid-start')?.value || '0') || 0);
        const rawEnd = parseFloat(document.getElementById('st-vid-end')?.value || '0') || 0;
        const endS = rawEnd > startS ? rawEnd : (_studioVideoDur || vidEl.duration || 0);
        if (vidEl.currentTime < startS || (endS > startS && vidEl.currentTime >= endS - 0.05)) {
            vidEl.currentTime = startS;
        }
        vidEl.play().catch(() => {});
    } else {
        vidEl.pause();
    }
}

function seekStudioToTrimIn() {
    const vidEl = document.getElementById('studio-video');
    if (!vidEl || !studioIsVideo) return;
    const startS = Math.max(0, parseFloat(document.getElementById('st-vid-start')?.value || '0') || 0);
    vidEl.currentTime = startS;
    syncStudioTimelineUI();
}

function stepStudioVideo(deltaSec) {
    const vidEl = document.getElementById('studio-video');
    if (!vidEl || !studioIsVideo) return;
    const dur = _studioVideoDur || Number(vidEl.duration || 0);
    vidEl.currentTime = Math.max(0, Math.min(dur || 99999, (vidEl.currentTime || 0) + deltaSec));
    syncStudioTimelineUI();
}

function toggleStudioVideoLoop() {
    _studioVideoLoop = !_studioVideoLoop;
    const btn = document.getElementById('studio-vid-loop-btn');
    if (btn) btn.className = _studioVideoLoop
        ? 'px-2.5 h-7 rounded-full bg-white/25 hover:bg-white/30 flex items-center gap-1 transition cursor-pointer'
        : 'px-2.5 h-7 rounded-full opacity-55 hover:bg-white/20 flex items-center gap-1 transition cursor-pointer';
}

function setStudioTrimInAtPlayhead() {
    const vidEl = document.getElementById('studio-video');
    const stIn = document.getElementById('st-vid-start');
    const stOut = document.getElementById('st-vid-end');
    if (!vidEl || !stIn) return;
    const cur = Number((vidEl.currentTime || 0).toFixed(1));
    const curOut = parseFloat(stOut?.value || '0') || 0;
    stIn.value = String(cur);
    if (curOut > 0 && curOut <= cur) stOut.value = '0';
    syncStudioTimelineUI();
    pushStudioHistorySnapshot();
}

function setStudioTrimOutAtPlayhead() {
    const vidEl = document.getElementById('studio-video');
    const stIn = document.getElementById('st-vid-start');
    const stOut = document.getElementById('st-vid-end');
    if (!vidEl || !stOut) return;
    const cur = Number((vidEl.currentTime || 0).toFixed(1));
    const curIn = parseFloat(stIn?.value || '0') || 0;
    stOut.value = cur > curIn ? String(cur) : String(Number((curIn + 0.5).toFixed(1)));
    syncStudioTimelineUI();
    pushStudioHistorySnapshot();
}

function resetStudioTrim(recordHistory = true) {
    const stIn = document.getElementById('st-vid-start');
    const stOut = document.getElementById('st-vid-end');
    if (stIn) stIn.value = '0';
    if (stOut) stOut.value = '0';
    syncStudioTimelineUI();
    if (recordHistory) pushStudioHistorySnapshot();
}

function onStudioTrimInputsChanged() {
    syncStudioTimelineUI();
    pushStudioHistorySnapshot();
}

function onStudioSpeedChanged() {
    const vidEl = document.getElementById('studio-video');
    const spd = parseFloat(document.getElementById('st-vid-speed')?.value || '1.0') || 1.0;
    if (vidEl && studioIsVideo) vidEl.playbackRate = spd;
    pushStudioHistorySnapshot();
}

function toggleStudioMuteQuick() {
    const cb = document.getElementById('st-vid-mute');
    if (!cb) return;
    cb.checked = !cb.checked;
    const vidEl = document.getElementById('studio-video');
    if (vidEl && studioIsVideo) vidEl.muted = cb.checked;
    syncStudioTimelineUI();
    pushStudioHistorySnapshot();
}

function syncStudioTimelineUI() {
    const vidEl = document.getElementById('studio-video');
    const dur = _studioVideoDur || (vidEl ? Number(vidEl.duration || 0) : 0);
    const cur = vidEl ? Number(vidEl.currentTime || 0) : 0;

    const tcEl = document.getElementById('studio-vid-timecode');
    if (tcEl) tcEl.textContent = `${_fmtStudioSec(cur)} / ${_fmtStudioSec(dur)}`;

    let startS = Math.max(0, parseFloat(document.getElementById('st-vid-start')?.value || '0') || 0);
    let rawEnd = Math.max(0, parseFloat(document.getElementById('st-vid-end')?.value || '0') || 0);
    if (dur > 0) {
        startS = Math.min(startS, Math.max(0, dur - 0.1));
        if (rawEnd > dur) rawEnd = 0;
    }
    const endS = rawEnd > startS ? rawEnd : dur;

    const rangeLbl = document.getElementById('studio-trim-range-label');
    if (rangeLbl) rangeLbl.textContent = `${startS.toFixed(1)}s → ${rawEnd > startS ? `${endS.toFixed(1)}s` : 'Fin'}`;
    const durLbl = document.getElementById('studio-trim-dur-label');
    if (durLbl) durLbl.textContent = dur > 0 ? `${Math.max(0, endS - startS).toFixed(1)}s` : '—';

    const playhead = document.getElementById('studio-tl-playhead');
    if (playhead && dur > 0) {
        playhead.style.left = `${Math.max(0, Math.min(100, (cur / dur) * 100))}%`;
    }
    const activeBar = document.getElementById('studio-tl-v1-active');
    const curtL = document.getElementById('studio-tl-curtain-left');
    const curtR = document.getElementById('studio-tl-curtain-right');
    if (activeBar && dur > 0) {
        const leftPct = Math.max(0, Math.min(98, (startS / dur) * 100));
        const rightPct = rawEnd > startS ? Math.max(0, Math.min(98, ((dur - rawEnd) / dur) * 100)) : 0;
        activeBar.style.left = `${leftPct}%`;
        activeBar.style.right = `${rightPct}%`;
        if (curtL) {
            curtL.style.width = `${leftPct}%`;
            curtL.classList.toggle('hidden', leftPct < 0.5);
        }
        if (curtR) {
            curtR.style.width = `${rightPct}%`;
            curtR.classList.toggle('hidden', rightPct < 0.5);
        }
    }

    const txtVal = (document.getElementById('st-text-val')?.value || '').trim();
    const t1Lbl = document.getElementById('studio-tl-t1-label');
    if (t1Lbl) {
        if (txtVal) {
            t1Lbl.textContent = studioExtraTextLayers.length
                ? `« ${txtVal} » (+${studioExtraTextLayers.length})`
                : `« ${txtVal} »`;
        } else if (studioExtraTextLayers.length) {
            t1Lbl.textContent = `${studioExtraTextLayers.length} calque(s) texte`;
        } else {
            t1Lbl.textContent = 'Cliquer pour ajouter un texte';
        }
    }

    const isMuted = Boolean(document.getElementById('st-vid-mute')?.checked);
    const customAu = (document.getElementById('st-vid-audio')?.value || '').trim();
    const mixMode = document.getElementById('st-audio-mix-mode')?.value || 'replace';
    const a1Lbl = document.getElementById('studio-tl-a1-label');
    const a1MuteBtn = document.getElementById('studio-tl-mute-btn');
    if (vidEl && studioIsVideo) vidEl.muted = isMuted || (Boolean(customAu) && mixMode === 'replace');
    const auPlayer = document.getElementById('studio-music-player');
    if (auPlayer) auPlayer.muted = isMuted;

    const totalPill = document.getElementById('studio-montage-total-pill');
    if (totalPill) {
        if (studioExtraClips.length > 0 && dur > 0) {
            const extraDur = studioExtraClips.reduce((acc, c) => acc + Math.max(1, Number(c.duration_sec || 3)), 0);
            totalPill.textContent = `Montage : ${1 + studioExtraClips.length} clips (~${(Math.max(0, endS - startS) + extraDur).toFixed(1)}s)`;
            totalPill.classList.remove('hidden');
        } else {
            totalPill.classList.add('hidden');
        }
    }
    _renderStudioAudioWaveform(isMuted);
    if (a1MuteBtn) {
        a1MuteBtn.classList.toggle('bg-rose-500/30', isMuted);
        a1MuteBtn.querySelector('span').textContent = isMuted ? 'Muet' : 'Son';
    }
    if (a1Lbl) {
        if (isMuted) a1Lbl.textContent = 'Piste audio coupée';
        else if (customAu) a1Lbl.textContent = `${mixMode === 'mix' ? 'Mix : ' : ''}${customAu.split(/[\\/]/).pop()}`;
        else a1Lbl.textContent = 'Audio original';
    }
}

async function refreshStudioPhotoStageSource() {
    if (studioIsVideo) return;
    const imgEl = document.getElementById('studio-img');
    if (!imgEl || !_studioOrigMediaUrl) return;

    if (_studioCompareOrig) {
        imgEl.src = _studioOrigMediaUrl;
        imgEl.style.transform = 'none';
        return;
    }

    const hasEraser = studioEraserBoxes.length > 0
        || studioEraserStrokes.length > 0
        || studioGlareStrokes.length > 0
        || studioRedeyeStrokes.length > 0
        || studioBlemishStrokes.length > 0
        || studioBgRemove.enabled
        || studioAutoRetouch.enabled;
    if (hasEraser) {
        const seq = ++_studioEraserReqSeq;
        const busyEl = document.getElementById('studio-eraser-busy');
        if (busyEl) busyEl.classList.remove('hidden');
        try {
            const res = await fetch('/api/studio/preview_eraser', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    source_path: studioSourcePath,
                    auto_orient: true,
                    rotate: studioRotation,
                    straighten: studioStraighten,
                    flip_h: studioFlipH,
                    flip_v: studioFlipV,
                    inpaint_boxes: studioEraserBoxes,
                    inpaint_strokes: studioEraserStrokes,
                    glare_strokes: studioGlareStrokes,
                    redeye_strokes: studioRedeyeStrokes,
                    blemish_strokes: studioBlemishStrokes,
                    bg_remove: studioBgRemove,
                    auto_retouch: studioAutoRetouch,
                }),
            });
            if (seq !== _studioEraserReqSeq) return;
            if (res.ok) {
                const blob = await res.blob();
                const nextUrl = URL.createObjectURL(blob);
                if (_studioEraserPreviewUrl) URL.revokeObjectURL(_studioEraserPreviewUrl);
                _studioEraserPreviewUrl = nextUrl;
                _studioBakedStraighten = studioStraighten;
                imgEl.src = nextUrl;
                imgEl.style.transform = 'none';
                return;
            }
        } catch (_) {
        } finally {
            if (seq === _studioEraserReqSeq && busyEl) busyEl.classList.add('hidden');
        }
    }

    if (studioRotation === 0 && Math.abs(studioStraighten) < 0.1 && !studioFlipH && !studioFlipV) {
        _studioBakedStraighten = 0;
        imgEl.src = _studioOrigMediaUrl;
        imgEl.style.transform = 'none';
        return;
    }

    const base = _studioOrigImgEl;
    if (base && base.complete && base.naturalWidth > 0) {
        const rot = ((studioRotation % 360) + 360) % 360;
        const swap = rot === 90 || rot === 270;
        const dw = swap ? base.naturalHeight : base.naturalWidth;
        const dh = swap ? base.naturalWidth : base.naturalHeight;
        const scale = Math.min(1, 1600 / Math.max(1, dw, dh));
        const cw = Math.max(1, Math.round(dw * scale));
        const ch = Math.max(1, Math.round(dh * scale));
        const cv = document.createElement('canvas');
        cv.width = cw;
        cv.height = ch;
        const ctx = cv.getContext('2d');
        if (ctx) {
            ctx.translate(cw / 2, ch / 2);
            const fineRad = (studioStraighten * Math.PI) / 180;
            const totalRad = ((rot * Math.PI) / 180) + fineRad;
            if (Math.abs(totalRad) > 0.001) ctx.rotate(totalRad);
            // Auto-zoom pour éviter les coins noirs lors du redressement
            if (Math.abs(studioStraighten) >= 0.1) {
                const ar = Math.abs(fineRad);
                const zoomFit = Math.cos(ar) + Math.sin(ar) * Math.max(cw / Math.max(1, ch), ch / Math.max(1, cw));
                ctx.scale(zoomFit, zoomFit);
            }
            _studioBakedStraighten = studioStraighten;
            ctx.scale(studioFlipH ? -1 : 1, studioFlipV ? -1 : 1);
            const drawW = swap ? ch : cw;
            const drawH = swap ? cw : ch;
            ctx.drawImage(base, -drawW / 2, -drawH / 2, drawW, drawH);
            imgEl.src = cv.toDataURL('image/jpeg', 0.92);
            imgEl.style.transform = 'none';
        }
    }
}

let _studioLauncherKind = 'PHOTO';
let _studioPickerPage = 1;
let _studioPickerHasMore = false;

function openStudioEmptyLauncher(kind = 'PHOTO') {
    _studioLauncherKind = kind === 'VIDEO' ? 'VIDEO' : 'PHOTO';
    studioSourcePath = '';
    studioDestPath = '';
    studioIsVideo = (_studioLauncherKind === 'VIDEO');
    _studioOrigImgEl = null;
    _studioOrigMediaUrl = '';
    const imgEl = document.getElementById('studio-img');
    const vidEl = document.getElementById('studio-video');
    if (imgEl) { imgEl.classList.add('hidden'); imgEl.removeAttribute('src'); }
    if (vidEl) { vidEl.classList.add('hidden'); vidEl.pause(); vidEl.removeAttribute('src'); }

    document.getElementById('studio-center-photo-pill')?.classList.toggle('hidden', studioIsVideo);
    document.getElementById('studio-center-video-pill')?.classList.toggle('hidden', !studioIsVideo);
    document.getElementById('studio-video-timeline-dock')?.classList.toggle('hidden', !studioIsVideo);
    document.getElementById('studio-video-panel')?.classList.toggle('hidden', !studioIsVideo);
    document.getElementById('studio-save-copy-btn')?.classList.add('opacity-40', 'pointer-events-none');
    document.getElementById('studio-save-overwrite-btn')?.classList.add('opacity-40', 'pointer-events-none');

    const titleEl = document.getElementById('studio-launcher-title');
    if (titleEl) titleEl.textContent = studioIsVideo ? 'Éditeur Vidéo' : 'Éditeur Photo';
    const subEl = document.getElementById('studio-launcher-subtitle');
    if (subEl) {
        subEl.textContent = studioIsVideo
            ? 'Choisissez une vidéo de votre galerie ou importez une vidéo depuis votre ordinateur.'
            : 'Choisissez une photo de votre galerie ou importez une image depuis votre ordinateur.';
    }
    const inpEl = document.getElementById('studio-external-file-input');
    if (inpEl) inpEl.accept = studioIsVideo ? 'video/*' : 'image/*,.heic,.heif,.avif';

    const launcher = document.getElementById('studio-empty-launcher');
    if (launcher) launcher.classList.remove('hidden');
    closeStudioGalleryPicker();
    document.getElementById('studio-modal')?.classList.remove('hidden');
}

function closeStudioGalleryPicker() {
    document.getElementById('studio-gallery-picker-modal')?.classList.add('hidden');
}

async function openStudioGalleryPicker() {
    const modal = document.getElementById('studio-gallery-picker-modal');
    if (modal) modal.classList.remove('hidden');
    const titleEl = document.getElementById('studio-gallery-picker-title');
    if (titleEl) titleEl.textContent = _studioLauncherKind === 'VIDEO' ? 'Choisir une vidéo de la galerie' : 'Choisir une photo de la galerie';
    await loadStudioGalleryPickerItems(true);
}

async function loadStudioGalleryPickerItems(reset = true) {
    if (reset) _studioPickerPage = 1;
    else _studioPickerPage += 1;
    const grid = document.getElementById('studio-gallery-picker-grid');
    if (!grid) return;
    if (reset) grid.innerHTML = '<div class="col-span-full py-10 text-center text-xs opacity-60">Chargement...</div>';
    const mt = _studioLauncherKind === 'VIDEO' ? 'VIDEOS' : 'PHOTOS';
    const res = await fetch(`/api/gallery/items?page=${_studioPickerPage}&limit=60&media_type=${mt}`);
    if (!res.ok) return;
    const d = await res.json();
    const items = d.items || [];
    if (reset) grid.innerHTML = '';
    if (reset && !items.length) {
        grid.innerHTML = `<div class="col-span-full py-10 text-center text-xs opacity-65">Aucun média disponible dans la galerie.</div>`;
    } else {
        const html = items.map(it => {
            const escSrc = typeof encodeSafeArg === 'function' ? encodeSafeArg(it.source_path) : encodeURIComponent(it.source_path).replace(/'/g, '%27');
            const escDst = typeof encodeSafeArg === 'function' ? encodeSafeArg(it.dest_path) : encodeURIComponent(it.dest_path).replace(/'/g, '%27');
            return `<button type="button" onclick="selectStudioPickerItem('${escSrc}','${escDst}')"
                            class="aspect-square rounded-2xl overflow-hidden bg-white/5 hover:ring-2 hover:ring-amber-300 transition cursor-pointer relative group">
                        <img src="/thumb?path=${encodeURIComponent(it.dest_path)}" loading="lazy" class="w-full h-full object-cover group-hover:scale-105 transition duration-200"/>
                    </button>`;
        }).join('');
        grid.insertAdjacentHTML('beforeend', html);
    }
    _studioPickerHasMore = Boolean(d.has_more);
    document.getElementById('studio-gallery-picker-more-btn')?.classList.toggle('hidden', !_studioPickerHasMore);
    const cntEl = document.getElementById('studio-gallery-picker-count');
    if (cntEl) cntEl.textContent = `${formatCount(d.total || items.length)} disponible(s)`;
}

function selectStudioPickerItem(encSrc, encDest) {
    closeStudioGalleryPicker();
    openStudioModal(encSrc, encDest);
}

function importExternalMediaIntoStudio() {
    const inp = document.getElementById('studio-external-file-input');
    if (!inp) return;
    inp.value = '';
    inp.click();
}

async function handleStudioExternalFileSelect(inputEl) {
    const file = inputEl?.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch('/api/studio/import_temp', { method: 'POST', body: fd });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        if (typeof showAppToast === 'function') showAppToast(err.detail || "Impossible d'importer ce fichier.", 'error');
        return;
    }
    const d = await res.json();
    closeStudioGalleryPicker();
    openStudioModal(encodeURIComponent(d.source_path), encodeURIComponent(d.dest_path));
}

function openStudioModal(encSrc, encDest) {
    document.getElementById('studio-empty-launcher')?.classList.add('hidden');
    closeStudioGalleryPicker();
    document.getElementById('studio-save-copy-btn')?.classList.remove('opacity-40', 'pointer-events-none');
    document.getElementById('studio-save-overwrite-btn')?.classList.remove('opacity-40', 'pointer-events-none');
    studioSourcePath = decodeURIComponent(encSrc);
    studioDestPath = decodeURIComponent(encDest);
    studioIsVideo = isVideoFile(studioDestPath);
    _studioVideoDur = 0;
    _studioShowEraserMasks = false;
    document.getElementById('studio-eraser-masks-btn')?.classList.remove('bg-rose-500/35');

    const fname = studioDestPath.split(/[\\/]/).pop() || 'Média';
    const fnEl = document.getElementById('studio-info-filename');
    if (fnEl) fnEl.textContent = fname;
    const v1NameEl = document.getElementById('studio-tl-v1-name');
    if (v1NameEl) v1NameEl.textContent = fname;

    document.getElementById('studio-center-photo-pill')?.classList.toggle('hidden', studioIsVideo);
    document.getElementById('studio-center-video-pill')?.classList.toggle('hidden', !studioIsVideo);
    document.getElementById('studio-video-timeline-dock')?.classList.toggle('hidden', !studioIsVideo);
    document.getElementById('studio-video-panel')?.classList.toggle('hidden', !studioIsVideo);
    document.getElementById('studio-media-video-section')?.classList.toggle('hidden', !studioIsVideo);
    document.getElementById('studio-text-timing-row')?.classList.toggle('hidden', !studioIsVideo);
    document.getElementById('studio-sharp-row')?.classList.toggle('hidden', studioIsVideo);
    document.getElementById('studio-grain-row')?.classList.toggle('hidden', studioIsVideo);
    document.getElementById('studio-tone-photo-group')?.classList.toggle('hidden', studioIsVideo);
    document.getElementById('studio-btn-split')?.classList.toggle('hidden', studioIsVideo);

    const imgEl = document.getElementById('studio-img');
    const vidEl = document.getElementById('studio-video');
    const isHeic = !studioIsVideo && /\.(heic|heif)$/i.test(studioDestPath || '');
    const url = `/media?path=${encodeURIComponent(studioDestPath)}${isHeic ? '&preview=1' : ''}&t=${Date.now()}`;
    _studioOrigMediaUrl = url;
    if (_studioEraserPreviewUrl) {
        URL.revokeObjectURL(_studioEraserPreviewUrl);
        _studioEraserPreviewUrl = '';
    }

    if (studioIsVideo) {
        _bindStudioVideoListeners();
        _studioOrigImgEl = null;
        imgEl.classList.add('hidden');
        vidEl.classList.remove('hidden');
        vidEl.src = url;
        vidEl.load();
        _extractStudioVideoFilmstrip(url);
    } else {
        vidEl.classList.add('hidden');
        vidEl.pause();
        vidEl.removeAttribute('src');
        imgEl.classList.remove('hidden');
        const pre = new Image();
        pre.onload = () => {
            _studioOrigImgEl = pre;
            _syncStudioDimensionsBadge();
            _scheduleStudioHistogramUpdate();
        };
        pre.src = url;
        imgEl.onload = () => {
            _syncStudioDimensionsBadge();
            _scheduleStudioHistogramUpdate();
            _renderStudioBrushLayers();
        };
        imgEl.src = url;
    }

    resetStudioEdits();
    loadStudioLayerTemplates();
    refreshStudioAiInpaintStatus();
    selectStudioSidebarTab('transform');
    setStudioMouseTool('NONE');
    document.getElementById('studio-modal').classList.remove('hidden');
}

let _studioBrushDrawRaf = 0;
function _scheduleStudioBrushRaf() {
    if (_studioBrushDrawRaf) return;
    _studioBrushDrawRaf = requestAnimationFrame(() => {
        _studioBrushDrawRaf = 0;
        _renderStudioBrushLayers();
    });
}
let _studioEraserDrawRaf = 0;
function _scheduleStudioEraserRaf() {
    if (_studioEraserDrawRaf) return;
    _studioEraserDrawRaf = requestAnimationFrame(() => {
        _studioEraserDrawRaf = 0;
        _drawLiveEraserStrokePreview();
    });
}
window.addEventListener('blur', () => {
    _studioPanDrag = null;
    _studioSplitDrag = false;
    _studioShapeDrag = null;
    _studioOverlayDrag = null;
    _studioExtraTextDrag = null;
    _studioTextDrag = null;
    _studioTlDragMode = null;
    _studioCropDrag = null;
    studioDrawing = false;
    _studioActiveDrawStroke = null;
    _studioActiveBrushStroke = null;
});

function _transformStudioNormPt(nx, ny, mode) {
    if (mode === 'CW') return { nx: Math.max(0, Math.min(1, 1 - ny)), ny: Math.max(0, Math.min(1, nx)) };
    if (mode === 'CCW') return { nx: Math.max(0, Math.min(1, ny)), ny: Math.max(0, Math.min(1, 1 - nx)) };
    if (mode === 'H') return { nx: Math.max(0, Math.min(1, 1 - nx)), ny };
    if (mode === 'V') return { nx, ny: Math.max(0, Math.min(1, 1 - ny)) };
    return { nx, ny };
}

function _transformStudioNormBox(box, mode) {
    if (!box) return null;
    const x = Number(box.nx || 0), y = Number(box.ny || 0), w = Number(box.nw || 0), h = Number(box.nh || 0);
    if (mode === 'CW') return { ...box, nx: Math.max(0, 1 - (y + h)), ny: Math.max(0, x), nw: h, nh: w };
    if (mode === 'CCW') return { ...box, nx: Math.max(0, y), ny: Math.max(0, 1 - (x + w)), nw: h, nh: w };
    if (mode === 'H') return { ...box, nx: Math.max(0, 1 - (x + w)) };
    if (mode === 'V') return { ...box, ny: Math.max(0, 1 - (y + h)) };
    return box;
}

function _transformStudioNormalizedCoords(mode) {
    if (studioCropRect) studioCropRect = _transformStudioNormBox(studioCropRect, mode);
    studioEraserBoxes = studioEraserBoxes.map(b => _transformStudioNormBox(b, mode));
    const xfStroke = s => ({ ...s, points: (s.points || []).map(p => _transformStudioNormPt(p.nx, p.ny, mode)) });
    studioDrawStrokes = studioDrawStrokes.map(xfStroke);
    studioEraserStrokes = studioEraserStrokes.map(xfStroke);
    studioGlareStrokes = studioGlareStrokes.map(xfStroke);
    studioRedeyeStrokes = studioRedeyeStrokes.map(xfStroke);
    studioBlemishStrokes = studioBlemishStrokes.map(xfStroke);
    studioImageOverlays = studioImageOverlays.map(ov => {
        const pt = _transformStudioNormPt(ov.nx || 0, ov.ny || 0, mode);
        return { ...ov, nx: Math.min(0.95, pt.nx), ny: Math.min(0.95, pt.ny) };
    });
    studioExtraTextLayers = studioExtraTextLayers.map(tl => {
        const pt = _transformStudioNormPt(tl.nx ?? 0.1, tl.ny ?? 0.25, mode);
        return { ...tl, nx: Math.min(0.95, pt.nx), ny: Math.min(0.95, pt.ny) };
    });
    const xEl = document.getElementById('st-text-x');
    const yEl = document.getElementById('st-text-y');
    if (xEl && yEl) {
        const pt = _transformStudioNormPt((parseFloat(xEl.value || '5') || 0) / 100, (parseFloat(yEl.value || '86') || 0) / 100, mode);
        xEl.value = String(Math.round(Math.min(0.95, pt.nx) * 100));
        yEl.value = String(Math.round(Math.min(0.95, pt.ny) * 100));
    }
    if (typeof _applyStudioCropBoxUI === 'function') _applyStudioCropBoxUI();
    if (typeof _renderStudioEraserBoxes === 'function') _renderStudioEraserBoxes();
    if (typeof _renderStudioImageOverlaysUI === 'function') _renderStudioImageOverlaysUI();
    if (typeof _renderStudioExtraTextListUI === 'function') _renderStudioExtraTextListUI();
    if (typeof _renderStudioBrushLayers === 'function') _renderStudioBrushLayers();
}

function closeStudioModal() {
    _studioEraserReqSeq++;
    _studioFilmstripSeq++;
    _studioLastOverlayVisKey = '';
    _studioLastTextVisKey = '';
    _studioCropDrag = null;
    _studioStraightenDragging = false;
    _studioPanDrag = null;
    _studioSplitDrag = false;
    _studioShapeDrag = null;
    _studioOverlayDrag = null;
    _studioExtraTextDrag = null;
    _studioTextDrag = null;
    _studioTlDragMode = null;
    studioDrawing = false;
    _studioActiveDrawStroke = null;
    _studioActiveBrushStroke = null;
    _studioBakedStraighten = 0;
    _studioOrigImgEl = null;
    _studioOrigMediaUrl = '';
    studioCropRect = null;
    if (_studioAiInstallTimer) {
        clearInterval(_studioAiInstallTimer);
        _studioAiInstallTimer = null;
    }
    const vidEl = document.getElementById('studio-video');
    if (vidEl) {
        vidEl.pause();
        if (vidEl.getAttribute('src') || vidEl.src) {
            vidEl.removeAttribute('src');
            if (typeof vidEl.load === 'function') vidEl.load();
        }
    }
    const au = document.getElementById('studio-music-player');
    if (au) {
        au.pause();
        if (au.getAttribute('src') || au.src) {
            au.removeAttribute('src');
            if (typeof au.load === 'function') au.load();
        }
    }
    const imgEl = document.getElementById('studio-img');
    if (imgEl) {
        imgEl.onload = null;
        if (imgEl.getAttribute('src') || imgEl.src) {
            imgEl.removeAttribute('src');
        }
    }
    ['studio-draw-canvas', 'studio-blur-canvas', 'studio-pixel-canvas', 'studio-eraser-canvas'].forEach(id => {
        const cv = document.getElementById(id);
        if (cv && cv.width > 0 && cv.height > 0) {
            const c = cv.getContext?.('2d');
            if (c) c.clearRect(0, 0, cv.width, cv.height);
        }
    });
    ['studio-applied-templates-layer', 'studio-extra-texts-layer', 'studio-img-overlays-layer', 'studio-shapes-layer'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = '';
    });
    if (typeof _studioBrushScratch !== 'undefined') _studioBrushScratch = null;
    const curEl = document.getElementById('studio-eraser-cursor');
    if (curEl) curEl.classList.add('hidden');
    if (_studioEraserPreviewUrl) {
        URL.revokeObjectURL(_studioEraserPreviewUrl);
        _studioEraserPreviewUrl = '';
    }
    document.getElementById('studio-modal').classList.add('hidden');
}

function studioRotate(d) {
    const prev = studioRotation;
    studioRotation = (studioRotation + d + 360) % 360;
    const delta = ((studioRotation - prev) + 360) % 360;
    if (delta === 90) _transformStudioNormalizedCoords('CW');
    else if (delta === 270) _transformStudioNormalizedCoords('CCW');
    else if (delta === 180) { _transformStudioNormalizedCoords('CW'); _transformStudioNormalizedCoords('CW'); }
    if (!studioIsVideo) refreshStudioPhotoStageSource();
    updateStudioLivePreview(true);
}

function studioFlip(ax) {
    if (ax === 'H') {
        studioFlipH = !studioFlipH;
        _transformStudioNormalizedCoords('H');
    } else {
        studioFlipV = !studioFlipV;
        _transformStudioNormalizedCoords('V');
    }
    if (!studioIsVideo) refreshStudioPhotoStageSource();
    updateStudioLivePreview(true);
}

function updateStudioLivePreview(recordHistory = false) {
    const _num = (id, def) => {
        const v = parseFloat(document.getElementById(id)?.value);
        return Number.isFinite(v) ? v : def;
    };
    const b = _num('st-bright', 1.0);
    const c = _num('st-contrast', 1.0);
    const hi = _num('st-highlights', 0.0);
    const shd = _num('st-shadows', 0.0);
    const fade = _num('st-fade', 0.0);
    const s = _num('st-sat', 1.0);
    const w = _num('st-warmth', 0.0);
    const tint = _num('st-tint', 0.0);
    const sh = document.getElementById('st-sharp')?.value || '1.0';
    const gr = _num('st-grain', 0.0);
    const v = _num('st-vignette', 0.0);

    const setTxt = (id, t) => { const e = document.getElementById(id); if (e) e.textContent = t; };
    setTxt('st-bright-val', b.toFixed(2));
    setTxt('st-contrast-val', c.toFixed(2));
    setTxt('st-highlights-val', hi > 0 ? `+${Math.round(hi * 100)}` : String(Math.round(hi * 100)));
    setTxt('st-shadows-val', shd > 0 ? `+${Math.round(shd * 100)}` : String(Math.round(shd * 100)));
    setTxt('st-fade-val', `${Math.round(fade * 100)}%`);
    setTxt('st-sat-val', s.toFixed(2));
    setTxt('st-warmth-val', w > 0 ? `+${Math.round(w * 100)}` : String(Math.round(w * 100)));
    setTxt('st-tint-val', tint > 0 ? `+${Math.round(tint * 100)}` : String(Math.round(tint * 100)));
    setTxt('st-sharp-val', Number(sh).toFixed(1));
    setTxt('st-grain-val', `${Math.round(gr * 100)}%`);
    setTxt('st-vignette-val', `${Math.round(v * 100)}%`);

    const el = studioIsVideo ? document.getElementById('studio-video') : document.getElementById('studio-img');
    if (el) {
        if (_studioCompareOrig) {
            el.style.filter = 'none';
            el.style.transform = 'none';
        } else {
            const effB = Math.max(0.25, b + hi * 0.14 + shd * 0.16);
            const effC = Math.max(0.25, c - Math.abs(shd) * 0.08 - fade * 0.12);
            el.style.filter = `brightness(${effB.toFixed(2)}) contrast(${effC.toFixed(2)}) saturate(${s.toFixed(2)})`;
            if (studioIsVideo) {
                el.style.transform = `rotate(${studioRotation + studioStraighten}deg) scale(${studioFlipH ? -1 : 1}, ${studioFlipV ? -1 : 1})`;
            } else if (typeof _studioStraightenDragging !== 'undefined' && _studioStraightenDragging) {
                const deltaDeg = studioStraighten - (typeof _studioBakedStraighten === 'number' ? _studioBakedStraighten : 0);
                const rad = Math.abs((studioStraighten * Math.PI) / 180);
                const nw = el.naturalWidth || 1;
                const nh = el.naturalHeight || 1;
                const zoomFit = Math.abs(studioStraighten) >= 0.1
                    ? (Math.cos(rad) + Math.sin(rad) * Math.max(nw / nh, nh / nw))
                    : 1;
                el.style.transform = `rotate(${deltaDeg.toFixed(2)}deg) scale(${zoomFit.toFixed(4)})`;
            } else {
                el.style.transform = 'none';
            }
        }
    }

    const warmOverlay = document.getElementById('studio-warmth-tint');
    if (warmOverlay) {
        if (_studioCompareOrig || (Math.abs(w) <= 0.01 && Math.abs(tint) <= 0.01)) {
            warmOverlay.classList.add('hidden');
        } else {
            const rC = Math.max(0, Math.min(255, Math.round(180 + w * 75 + tint * 55)));
            const gC = Math.max(0, Math.min(255, Math.round(170 - tint * 80)));
            const bC = Math.max(0, Math.min(255, Math.round(180 - w * 75 + tint * 55)));
            const alpha = Math.min(0.45, Math.max(Math.abs(w), Math.abs(tint)) * 0.38);
            warmOverlay.style.background = `rgba(${rC}, ${gC}, ${bC}, ${alpha.toFixed(2)})`;
            warmOverlay.classList.remove('hidden');
        }
    }

    const fadeOverlay = document.getElementById('studio-fade-overlay');
    if (fadeOverlay) {
        if (_studioCompareOrig || fade <= 0.01) {
            fadeOverlay.classList.add('hidden');
        } else {
            fadeOverlay.style.opacity = Math.min(0.85, fade * 0.75).toFixed(2);
            fadeOverlay.classList.remove('hidden');
        }
    }

    const grainOverlay = document.getElementById('studio-grain-overlay');
    if (grainOverlay) {
        if (_studioCompareOrig || studioIsVideo || gr <= 0.01) {
            grainOverlay.classList.add('hidden');
        } else {
            grainOverlay.style.opacity = Math.min(0.65, gr * 0.55).toFixed(2);
            grainOverlay.classList.remove('hidden');
        }
    }

    const vigOverlay = document.getElementById('studio-vignette-overlay');
    if (vigOverlay) {
        if (_studioCompareOrig || v <= 0.01) {
            vigOverlay.classList.add('hidden');
        } else {
            vigOverlay.style.background = `radial-gradient(ellipse at center, transparent 42%, rgba(0, 0, 0, ${(v * 0.78).toFixed(2)}) 100%)`;
            vigOverlay.classList.remove('hidden');
        }
    }

    const txtPrev = document.getElementById('studio-text-preview');
    const txtSpan = document.getElementById('studio-text-preview-span');
    const txtVal = (document.getElementById('st-text-val')?.value || '').trim();
    const tsNum = document.getElementById('st-text-size-num');
    if (tsNum) tsNum.value = document.getElementById('st-text-size')?.value || '40';
    const textOp = Math.max(0.1, Math.min(1.0, parseFloat(document.getElementById('st-text-opacity')?.value || '1.0') || 1.0));
    const toNum = document.getElementById('st-text-opacity-num');
    if (toNum) toNum.value = String(Math.round(textOp * 100));
    if (txtPrev) {
        if (_studioEditingTextIdx !== null && studioExtraTextLayers[_studioEditingTextIdx]) {
            const target = studioExtraTextLayers[_studioEditingTextIdx];
            const { font_family, font_path } = _getSelectedStudioTextFont();
            target.text = txtVal;
            target.nx = Math.max(0, Math.min(0.95, (parseFloat(document.getElementById('st-text-x')?.value || '5') || 0) / 100));
            target.ny = Math.max(0, Math.min(0.95, (parseFloat(document.getElementById('st-text-y')?.value || '86') || 0) / 100));
            target.size = Math.max(12, Math.min(140, parseInt(document.getElementById('st-text-size')?.value || '40', 10) || 40));
            target.color = document.getElementById('st-text-color')?.value || '#ffffff';
            target.bg_color = document.getElementById('st-text-bg')?.value || 'transparent';
            target.opacity = textOp;
            target.bold = Boolean(studioTextStyles.bold);
            target.italic = Boolean(studioTextStyles.italic);
            target.shadow = Boolean(studioTextStyles.shadow);
            target.font_family = font_family;
            target.font_path = font_path;
            txtPrev.classList.add('hidden');
        } else if (!txtVal || _studioCompareOrig) {
            txtPrev.classList.add('hidden');
        } else {
            const nx = Math.max(0, Math.min(95, parseFloat(document.getElementById('st-text-x')?.value || '5') || 0));
            const ny = Math.max(0, Math.min(95, parseFloat(document.getElementById('st-text-y')?.value || '86') || 0));
            const sz = Math.max(12, Math.min(140, parseInt(document.getElementById('st-text-size')?.value || '40', 10) || 40));
            const col = document.getElementById('st-text-color')?.value || '#ffffff';
            const bgMode = document.getElementById('st-text-bg')?.value || 'transparent';
            const { font_family, font_path } = _getSelectedStudioTextFont();
            if (font_family && font_path) _ensureStudioFontFace(font_family, font_path);
            if (txtSpan) txtSpan.textContent = txtVal;
            else txtPrev.textContent = txtVal;
            txtPrev.style.left = `${nx}%`;
            txtPrev.style.top = `${ny}%`;
            txtPrev.style.color = col;
            txtPrev.style.opacity = String(textOp);
            txtPrev.style.background = bgMode === 'dark' ? 'rgba(0,0,0,0.68)' : (bgMode === 'light' ? 'rgba(255,255,255,0.88)' : 'transparent');
            txtPrev.style.fontSize = `${Math.max(12, Math.round(sz * 0.55))}px`;
            txtPrev.style.fontFamily = font_family ? `'${font_family}', sans-serif` : '';
            txtPrev.style.fontWeight = studioTextStyles.bold ? '800' : '500';
            txtPrev.style.fontStyle = studioTextStyles.italic ? 'italic' : 'normal';
            txtPrev.style.textShadow = studioTextStyles.shadow ? '0 2px 6px rgba(0,0,0,0.92)' : 'none';
            txtPrev.classList.remove('hidden');
        }
    }
    _renderStudioExtraTextListUI();
    _renderStudioBrushLayers();
    _syncStudioSplitCompareUI();
    _syncStudioDimensionsBadge();
    _scheduleStudioHistogramUpdate();
    syncStudioTabBadges();
    if (studioIsVideo) syncStudioTimelineUI();
    if (recordHistory) pushStudioHistorySnapshot();
}

function _drawLiveEraserStrokePreview() {
    const cv = document.getElementById('studio-eraser-canvas');
    if (!cv || !stStage) return;
    if (!_studioActiveBrushStroke || !_studioActiveBrushStroke.points.length) {
        cv.classList.add('hidden');
        return;
    }
    const w = Math.max(1, stStage.clientWidth || Math.round(stStage.getBoundingClientRect().width));
    const h = Math.max(1, stStage.clientHeight || Math.round(stStage.getBoundingClientRect().height));
    if (cv.width !== w || cv.height !== h) {
        cv.width = w;
        cv.height = h;
    }
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    const pts = _studioActiveBrushStroke.points;
    const brushPx = Number(document.getElementById('st-eraser-size')?.value || 24);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const strokeColors = {
        object: 'rgba(251, 113, 133, 0.58)',
        glare: 'rgba(56, 189, 248, 0.58)',
        redeye: 'rgba(251, 191, 36, 0.62)',
        blemish: 'rgba(52, 211, 153, 0.58)',
    };
    ctx.strokeStyle = strokeColors[_studioRetouchMode] || strokeColors.object;
    ctx.lineWidth = Math.max(2, brushPx / Math.max(0.25, _studioZoomScale));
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
    cv.classList.remove('hidden');
}

const stViewport = document.getElementById('studio-viewport');
if (stViewport) {
    stViewport.addEventListener('wheel', e => {
        if (document.getElementById('studio-modal')?.classList.contains('hidden')) return;
        e.preventDefault();
        adjustStudioZoom(e.deltaY < 0 ? 0.15 : -0.15);
    }, { passive: false });
    stViewport.addEventListener('mousedown', e => {
        const canPan = (e.button === 1) || e.altKey || (_studioZoomScale > 1.01 && studioMouseTool === 'NONE' && e.target === stViewport);
        if (canPan) {
            e.preventDefault();
            _studioPanDrag = { startX: e.clientX, startY: e.clientY, origX: _studioPanX, origY: _studioPanY };
        }
    });
}

const stStage = document.getElementById('studio-stage');
if (stStage) {
    stStage.addEventListener('mouseleave', () => {
        const curEl = document.getElementById('studio-eraser-cursor');
        if (curEl) curEl.classList.add('hidden');
    });
    stStage.addEventListener('mousedown', e => {
        if (e.button !== 0) return;
        // 0. Split Avant/Après divider drag
        if (e.target.closest('#studio-split-divider')) {
            e.stopPropagation();
            _studioSplitDrag = true;
            return;
        }

        // 0a. Shape resize / drag
        const shResIdx = e.target.getAttribute('data-shape-resize');
        if (shResIdx !== null) {
            e.stopPropagation();
            const idx = parseInt(shResIdx, 10);
            const st = studioDrawStrokes[idx];
            if (!st || !st.points || st.points.length < 2) return;
            const r = stStage.getBoundingClientRect();
            _studioShapeDrag = { mode: 'resize', idx, startX: e.clientX, startY: e.clientY, origP1: { ...st.points[st.points.length - 1] }, w: Math.max(1, r.width), h: Math.max(1, r.height) };
            return;
        }
        const shBox = e.target.closest('[data-shape-idx]');
        if (shBox) {
            e.stopPropagation();
            const idx = parseInt(shBox.getAttribute('data-shape-idx'), 10);
            const st = studioDrawStrokes[idx];
            if (!st || !st.points || st.points.length < 2) return;
            const r = stStage.getBoundingClientRect();
            _studioShapeDrag = { mode: 'move', idx, startX: e.clientX, startY: e.clientY, origP0: { ...st.points[0] }, origP1: { ...st.points[st.points.length - 1] }, w: Math.max(1, r.width), h: Math.max(1, r.height) };
            return;
        }

        // 0b. Image overlay resize / drag
        const ovResIdx = e.target.getAttribute('data-ov-resize');
        if (ovResIdx !== null) {
            e.stopPropagation();
            const idx = parseInt(ovResIdx, 10);
            const r = stStage.getBoundingClientRect();
            _studioOverlayDrag = { mode: 'resize', idx, startX: e.clientX, origNw: studioImageOverlays[idx].nw, w: Math.max(1, r.width) };
            return;
        }
        const ovBox = e.target.closest('[data-ov-idx]');
        if (ovBox) {
            e.stopPropagation();
            const idx = parseInt(ovBox.getAttribute('data-ov-idx'), 10);
            const r = stStage.getBoundingClientRect();
            _studioOverlayDrag = { mode: 'move', idx, startX: e.clientX, startY: e.clientY, origNx: studioImageOverlays[idx].nx, origNy: studioImageOverlays[idx].ny, w: Math.max(1, r.width), h: Math.max(1, r.height) };
            return;
        }

        // 0c. Extra text layer resize / drag
        const etResIdx = e.target.getAttribute('data-extra-text-resize');
        if (etResIdx !== null) {
            e.stopPropagation();
            const idx = parseInt(etResIdx, 10);
            _studioExtraTextDrag = { mode: 'resize', idx, startX: e.clientX, origSize: Number(studioExtraTextLayers[idx]?.size || 38) };
            return;
        }
        const etBox = e.target.closest('[data-extra-text-idx]');
        if (etBox) {
            e.stopPropagation();
            const idx = parseInt(etBox.getAttribute('data-extra-text-idx'), 10);
            const r = stStage.getBoundingClientRect();
            _studioExtraTextDrag = { mode: 'move', idx, startX: e.clientX, startY: e.clientY, origNx: studioExtraTextLayers[idx].nx, origNy: studioExtraTextLayers[idx].ny, w: Math.max(1, r.width), h: Math.max(1, r.height) };
            return;
        }

        // 1. Direct text resize / drag on stage
        if (e.target.getAttribute('data-text-resize') === 'main') {
            e.stopPropagation();
            _studioTextDrag = {
                mode: 'resize',
                startX: e.clientX,
                origSize: parseInt(document.getElementById('st-text-size')?.value || '40', 10) || 40,
            };
            return;
        }
        if (e.target.closest('#studio-text-preview')) {
            e.stopPropagation();
            const r = stStage.getBoundingClientRect();
            _studioTextDrag = {
                mode: 'move',
                startX: e.clientX,
                startY: e.clientY,
                origNx: parseFloat(document.getElementById('st-text-x')?.value || '5') / 100,
                origNy: parseFloat(document.getElementById('st-text-y')?.value || '86') / 100,
                w: Math.max(1, r.width),
                h: Math.max(1, r.height),
            };
            return;
        }

        // 2. Existing crop handle drag (8 corners/edges + move)
        const handle = e.target.getAttribute('data-crop-handle');
        if (handle && studioCropRect) {
            e.stopPropagation();
            _studioCropDrag = {
                handle,
                startX: e.clientX,
                startY: e.clientY,
                rect: { ...studioCropRect },
                stageRect: stStage.getBoundingClientRect(),
            };
            return;
        }

        if (studioMouseTool === 'NONE') {
            if (_studioZoomScale > 1.01) {
                _studioPanDrag = { startX: e.clientX, startY: e.clientY, origX: _studioPanX, origY: _studioPanY };
            }
            return;
        }
        e.preventDefault();
        const r = stStage.getBoundingClientRect();
        studioDrawing = true;
        stStartX = Math.max(0, Math.min(e.clientX - r.left, r.width));
        stStartY = Math.max(0, Math.min(e.clientY - r.top, r.height));
        if (studioMouseTool === 'CROP') {
            if (studioCropRect) {
                studioDrawing = false;
                return;
            }
            window._studioPendingCropBackup = null;
        } else if (studioMouseTool === 'BRUSH') {
            const brushPx = Number(document.getElementById('st-brush-size')?.value || 16);
            const opacity = parseFloat(document.getElementById('st-brush-opacity')?.value || '1.0') || 1.0;
            const nr = (brushPx * 0.5) / Math.max(1, r.width, r.height);
            const effMode = _studioBrushMode === 'blur' ? _studioBrushBlurStyle : _studioBrushMode;
            const pt0 = { nx: stStartX / Math.max(1, r.width), ny: stStartY / Math.max(1, r.height) };
            _studioActiveDrawStroke = {
                mode: effMode,
                shape: effMode === 'shape' ? _studioBrushShape : undefined,
                fill: effMode === 'shape' ? Boolean(document.getElementById('st-shape-fill')?.checked) : undefined,
                color: _studioBrushColor || '#f43f5e',
                opacity,
                nr,
                points: effMode === 'shape' ? [pt0, { ...pt0 }] : [pt0],
            };
            _renderStudioBrushLayers();
        } else if (studioMouseTool === 'ERASER' && !studioIsVideo) {
            const brushPx = Number(document.getElementById('st-eraser-size')?.value || 24);
            const nr = (brushPx * 0.5) / Math.max(1, r.width, r.height);
            _studioActiveBrushStroke = {
                nr,
                points: [{ nx: stStartX / Math.max(1, r.width), ny: stStartY / Math.max(1, r.height) }],
            };
            _drawLiveEraserStrokePreview();
        }
    });
}

window.addEventListener('mousemove', e => {
    if (_studioPanDrag) {
        _studioPanX = _studioPanDrag.origX + (e.clientX - _studioPanDrag.startX);
        _studioPanY = _studioPanDrag.origY + (e.clientY - _studioPanDrag.startY);
        const wrap = document.getElementById('studio-zoom-wrap');
        if (wrap) wrap.style.transform = `translate(${_studioPanX}px, ${_studioPanY}px) scale(${_studioZoomScale})`;
        return;
    }
    if (_studioSplitDrag && stStage) {
        const sr = stStage.getBoundingClientRect();
        _studioSplitPct = Math.max(4, Math.min(96, ((e.clientX - sr.left) / Math.max(1, sr.width)) * 100));
        _syncStudioSplitCompareUI();
        return;
    }

    if (_studioShapeDrag) {
        const st = studioDrawStrokes[_studioShapeDrag.idx];
        if (!st || !st.points || st.points.length < 2) return;
        const dx = (e.clientX - _studioShapeDrag.startX) / _studioShapeDrag.w;
        const dy = (e.clientY - _studioShapeDrag.startY) / _studioShapeDrag.h;
        if (_studioShapeDrag.mode === 'resize') {
            st.points[st.points.length - 1] = {
                nx: Math.max(0, Math.min(1, _studioShapeDrag.origP1.nx + dx)),
                ny: Math.max(0, Math.min(1, _studioShapeDrag.origP1.ny + dy)),
            };
        } else {
            st.points[0] = {
                nx: Math.max(0, Math.min(1, _studioShapeDrag.origP0.nx + dx)),
                ny: Math.max(0, Math.min(1, _studioShapeDrag.origP0.ny + dy)),
            };
            st.points[st.points.length - 1] = {
                nx: Math.max(0, Math.min(1, _studioShapeDrag.origP1.nx + dx)),
                ny: Math.max(0, Math.min(1, _studioShapeDrag.origP1.ny + dy)),
            };
        }
        _renderStudioBrushLayers();
        return;
    }

    if (_studioOverlayDrag) {
        const ov = studioImageOverlays[_studioOverlayDrag.idx];
        if (!ov) return;
        if (_studioOverlayDrag.mode === 'resize') {
            const dx = (e.clientX - _studioOverlayDrag.startX) / _studioOverlayDrag.w;
            ov.nw = Math.max(0.08, Math.min(0.92, _studioOverlayDrag.origNw + dx));
        } else {
            const dx = (e.clientX - _studioOverlayDrag.startX) / _studioOverlayDrag.w;
            const dy = (e.clientY - _studioOverlayDrag.startY) / _studioOverlayDrag.h;
            ov.nx = Math.max(0, Math.min(0.92, _studioOverlayDrag.origNx + dx));
            ov.ny = Math.max(0, Math.min(0.92, _studioOverlayDrag.origNy + dy));
        }
        _renderStudioImageOverlaysUI();
        return;
    }

    if (_studioExtraTextDrag) {
        const tl = studioExtraTextLayers[_studioExtraTextDrag.idx];
        if (!tl) return;
        if (_studioExtraTextDrag.mode === 'resize') {
            const delta = Math.round((e.clientX - _studioExtraTextDrag.startX) * 0.4);
            tl.size = Math.max(12, Math.min(140, _studioExtraTextDrag.origSize + delta));
        } else {
            const dx = (e.clientX - _studioExtraTextDrag.startX) / _studioExtraTextDrag.w;
            const dy = (e.clientY - _studioExtraTextDrag.startY) / _studioExtraTextDrag.h;
            tl.nx = Math.max(0, Math.min(0.92, _studioExtraTextDrag.origNx + dx));
            tl.ny = Math.max(0, Math.min(0.92, _studioExtraTextDrag.origNy + dy));
        }
        _renderStudioExtraTextListUI();
        return;
    }

    // 0. Floating brush cursor in ERASER or BRUSH mode
    if ((studioMouseTool === 'ERASER' || studioMouseTool === 'BRUSH') && stStage && !document.getElementById('studio-modal')?.classList.contains('hidden')) {
        const sr = stStage.getBoundingClientRect();
        const curEl = document.getElementById('studio-eraser-cursor');
        if (curEl) {
            const inside = e.clientX >= sr.left && e.clientX <= sr.right && e.clientY >= sr.top && e.clientY <= sr.bottom;
            curEl.classList.toggle('hidden', !inside);
            if (inside) {
                curEl.style.left = `${e.clientX}px`;
                curEl.style.top = `${e.clientY}px`;
            }
        }
    }

    // 1. Timeline In/Out & playhead drag
    if (_studioTlDragMode) {
        const rail = document.getElementById('studio-tl-v1-rail');
        const vidEl = document.getElementById('studio-video');
        const dur = _studioVideoDur || (vidEl ? Number(vidEl.duration || 0) : 0);
        if (!rail || dur <= 0) return;
        const rr = rail.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (e.clientX - rr.left) / Math.max(1, rr.width)));
        const sec = Number((ratio * dur).toFixed(1));
        const stIn = document.getElementById('st-vid-start');
        const stOut = document.getElementById('st-vid-end');
        if (_studioTlDragMode === 'in' && stIn) {
            const curOut = parseFloat(stOut?.value || '0') || dur;
            const maxIn = Math.max(0, (curOut > 0 ? curOut : dur) - 0.3);
            const nextIn = Math.min(sec, Number(maxIn.toFixed(1)));
            stIn.value = String(nextIn);
            if (vidEl) vidEl.currentTime = nextIn;
        } else if (_studioTlDragMode === 'out' && stOut) {
            const curIn = parseFloat(stIn?.value || '0') || 0;
            const nextOut = Math.max(curIn + 0.3, Math.min(dur, sec));
            stOut.value = nextOut >= dur - 0.15 ? '0' : String(Number(nextOut.toFixed(1)));
            if (vidEl) vidEl.currentTime = Math.min(dur, nextOut);
        } else if (_studioTlDragMode === 'scrub' && vidEl) {
            vidEl.currentTime = Math.max(0, Math.min(dur, sec));
        }
        syncStudioTimelineUI();
        return;
    }

    // 2. Direct text positioning & resize drag
    if (_studioTextDrag) {
        if (_studioTextDrag.mode === 'resize') {
            const delta = Math.round((e.clientX - _studioTextDrag.startX) * 0.4);
            const nextSz = Math.max(12, Math.min(140, _studioTextDrag.origSize + delta));
            const szEl = document.getElementById('st-text-size');
            if (szEl) szEl.value = String(nextSz);
            updateStudioLivePreview();
            return;
        }
        const dx = (e.clientX - _studioTextDrag.startX) / _studioTextDrag.w;
        const dy = (e.clientY - _studioTextDrag.startY) / _studioTextDrag.h;
        const nx = Math.max(0, Math.min(92, Math.round((_studioTextDrag.origNx + dx) * 100)));
        const ny = Math.max(0, Math.min(92, Math.round((_studioTextDrag.origNy + dy) * 100)));
        const xEl = document.getElementById('st-text-x'); if (xEl) xEl.value = String(nx);
        const yEl = document.getElementById('st-text-y'); if (yEl) yEl.value = String(ny);
        updateStudioLivePreview();
        return;
    }

    // 3. Interactive crop handle resize / move
    if (_studioCropDrag) {
        const { handle, startX: sx, startY: sy, rect, stageRect } = _studioCropDrag;
        const W = Math.max(1, stageRect.width);
        const H = Math.max(1, stageRect.height);
        const dxPx = e.clientX - sx;
        const dyPx = e.clientY - sy;
        let left = rect.nx * W;
        let top = rect.ny * H;
        let right = (rect.nx + rect.nw) * W;
        let bottom = (rect.ny + rect.nh) * H;
        const minPx = 24;
        const targetRatio = _parseCropAspectValue();

        if (handle === 'move') {
            const wPx = right - left;
            const hPx = bottom - top;
            left = Math.max(0, Math.min(W - wPx, left + dxPx));
            top = Math.max(0, Math.min(H - hPx, top + dyPx));
            right = left + wPx;
            bottom = top + hPx;
        } else if (!targetRatio) {
            if (handle.includes('w')) left = Math.max(0, Math.min(right - minPx, left + dxPx));
            if (handle.includes('e')) right = Math.min(W, Math.max(left + minPx, right + dxPx));
            if (handle.includes('n')) top = Math.max(0, Math.min(bottom - minPx, top + dyPx));
            if (handle.includes('s')) bottom = Math.min(H, Math.max(top + minPx, bottom + dyPx));
        } else if (handle === 'n' || handle === 's') {
            const cx = (left + right) * 0.5;
            if (handle === 'n') top = Math.max(0, Math.min(bottom - minPx, top + dyPx));
            else bottom = Math.min(H, Math.max(top + minPx, bottom + dyPx));
            let hPx = bottom - top;
            let wPx = hPx * targetRatio;
            if (wPx > W) {
                wPx = W;
                hPx = wPx / targetRatio;
                if (handle === 'n') top = bottom - hPx;
                else bottom = top + hPx;
            }
            left = Math.max(0, Math.min(W - wPx, cx - wPx * 0.5));
            right = left + wPx;
        } else {
            if (handle.includes('w')) left = Math.max(0, Math.min(right - minPx, left + dxPx));
            else if (handle.includes('e')) right = Math.min(W, Math.max(left + minPx, right + dxPx));
            let wPx = right - left;
            let hPx = wPx / targetRatio;
            if (handle.includes('n')) {
                const maxH = bottom;
                if (hPx > maxH) {
                    hPx = maxH;
                    wPx = hPx * targetRatio;
                    if (handle.includes('w')) left = right - wPx;
                    else right = left + wPx;
                }
                top = bottom - hPx;
            } else if (handle.includes('s')) {
                const maxH = H - top;
                if (hPx > maxH) {
                    hPx = maxH;
                    wPx = hPx * targetRatio;
                    if (handle.includes('w')) left = right - wPx;
                    else right = left + wPx;
                }
                bottom = top + hPx;
            } else {
                const cy = (top + bottom) * 0.5;
                if (hPx > H) {
                    hPx = H;
                    wPx = hPx * targetRatio;
                    if (handle.includes('w')) left = right - wPx;
                    else right = left + wPx;
                }
                top = Math.max(0, Math.min(H - hPx, cy - hPx * 0.5));
                bottom = top + hPx;
            }
        }
        studioCropRect = {
            nx: Math.max(0, left / W),
            ny: Math.max(0, top / H),
            nw: Math.max(0, (right - left) / W),
            nh: Math.max(0, (bottom - top) / H),
        };
        _applyStudioCropBoxUI();
        return;
    }

    // 4. Fresh crop rectangle draw OR live brush stroke
    if (!studioDrawing || !stStage) return;
    const r = stStage.getBoundingClientRect();
    const cx = Math.max(0, Math.min(e.clientX - r.left, r.width));
    const cy = Math.max(0, Math.min(e.clientY - r.top, r.height));
    let x = Math.min(stStartX, cx), y = Math.min(stStartY, cy);
    let w = Math.abs(cx - stStartX), h = Math.abs(cy - stStartY);

    if (studioMouseTool === 'CROP') {
        if (Math.hypot(cx - stStartX, cy - stStartY) < 8) return;
        const targetRatio = _parseCropAspectValue();
        if (targetRatio && w > 4) {
            const maxW = cx >= stStartX ? (r.width - stStartX) : stStartX;
            const maxH = cy >= stStartY ? (r.height - stStartY) : stStartY;
            w = Math.min(w, maxW);
            h = w / targetRatio;
            if (h > maxH) {
                h = maxH;
                w = h * targetRatio;
            }
            x = cx >= stStartX ? stStartX : Math.max(0, stStartX - w);
            y = cy >= stStartY ? stStartY : Math.max(0, stStartY - h);
        }
        studioCropRect = {
            nx: Math.max(0, x / Math.max(1, r.width)),
            ny: Math.max(0, y / Math.max(1, r.height)),
            nw: Math.min(1, w / Math.max(1, r.width)),
            nh: Math.min(1, h / Math.max(1, r.height))
        };
        _applyStudioCropBoxUI();
    } else if (studioMouseTool === 'BRUSH' && _studioActiveDrawStroke) {
        const nx = cx / Math.max(1, r.width);
        const ny = cy / Math.max(1, r.height);
        const pts = _studioActiveDrawStroke.points;
        if (_studioActiveDrawStroke.mode === 'shape') {
            pts[1] = { nx, ny };
            _scheduleStudioBrushRaf();
        } else {
            const last = pts[pts.length - 1];
            if (!last || Math.hypot(nx - last.nx, ny - last.ny) > 0.003) {
                pts.push({ nx, ny });
                _scheduleStudioBrushRaf();
            }
        }
    } else if (studioMouseTool === 'ERASER' && !studioIsVideo && _studioActiveBrushStroke) {
        const nx = cx / Math.max(1, r.width);
        const ny = cy / Math.max(1, r.height);
        const pts = _studioActiveBrushStroke.points;
        const last = pts[pts.length - 1];
        if (!last || Math.hypot(nx - last.nx, ny - last.ny) > 0.004) {
            pts.push({ nx, ny });
            _scheduleStudioEraserRaf();
        }
    }
});

window.addEventListener('mouseup', e => {
    if (_studioPanDrag) {
        _studioPanDrag = null;
        return;
    }
    if (_studioSplitDrag) {
        _studioSplitDrag = false;
        return;
    }
    if (_studioShapeDrag) {
        _studioShapeDrag = null;
        pushStudioHistorySnapshot();
        return;
    }
    if (_studioOverlayDrag) {
        _studioOverlayDrag = null;
        pushStudioHistorySnapshot();
        return;
    }
    if (_studioExtraTextDrag) {
        _studioExtraTextDrag = null;
        pushStudioHistorySnapshot();
        return;
    }
    if (_studioTlDragMode) {
        const wasTrim = _studioTlDragMode === 'in' || _studioTlDragMode === 'out';
        _studioTlDragMode = null;
        if (wasTrim) pushStudioHistorySnapshot();
        return;
    }
    if (_studioTextDrag) {
        _studioTextDrag = null;
        pushStudioHistorySnapshot();
        return;
    }
    if (_studioCropDrag) {
        _studioCropDrag = null;
        pushStudioHistorySnapshot();
        return;
    }
    if (!studioDrawing || !stStage) return;
    studioDrawing = false;
    if (studioMouseTool === 'CROP') {
        const backup = window._studioPendingCropBackup || null;
        window._studioPendingCropBackup = null;
        const r = stStage.getBoundingClientRect();
        const cx = Math.max(0, Math.min(e.clientX - r.left, r.width));
        const cy = Math.max(0, Math.min(e.clientY - r.top, r.height));
        const dragged = Math.hypot(cx - stStartX, cy - stStartY) >= 8;
        if (!dragged || !studioCropRect || studioCropRect.nw < 0.02 || studioCropRect.nh < 0.02) {
            if (backup) {
                studioCropRect = backup;
                _applyStudioCropBoxUI();
            }
        } else {
            pushStudioHistorySnapshot();
        }
        return;
    }
    if (studioMouseTool === 'BRUSH') {
        if (_studioActiveDrawStroke) {
            studioDrawStrokes.push(_studioActiveDrawStroke);
            _studioActiveDrawStroke = null;
            _renderStudioBrushLayers();
            pushStudioHistorySnapshot();
        }
        return;
    }
    if (studioMouseTool === 'ERASER') {
        if (!studioIsVideo && _studioActiveBrushStroke) {
            if (_studioRetouchMode === 'glare') studioGlareStrokes.push(_studioActiveBrushStroke);
            else if (_studioRetouchMode === 'redeye') studioRedeyeStrokes.push(_studioActiveBrushStroke);
            else if (_studioRetouchMode === 'blemish') studioBlemishStrokes.push(_studioActiveBrushStroke);
            else studioEraserStrokes.push(_studioActiveBrushStroke);
            _studioRetouchUndoOrder.push(_studioRetouchMode);
            _studioActiveBrushStroke = null;
            _drawLiveEraserStrokePreview();
            _renderStudioEraserBoxes();
            refreshStudioPhotoStageSource();
            pushStudioHistorySnapshot();
            return;
        }
        const r = stStage.getBoundingClientRect();
        const cx = Math.max(0, Math.min(e.clientX - r.left, r.width));
        const cy = Math.max(0, Math.min(e.clientY - r.top, r.height));
        const x = Math.min(stStartX, cx), y = Math.min(stStartY, cy);
        const w = Math.abs(cx - stStartX), h = Math.abs(cy - stStartY);
        if (w > 8 && h > 8) {
            studioEraserBoxes.push({
                nx: x / Math.max(1, r.width),
                ny: y / Math.max(1, r.height),
                nw: w / Math.max(1, r.width),
                nh: h / Math.max(1, r.height)
            });
            _studioRetouchUndoOrder.push('box');
            _renderStudioEraserBoxes();
            pushStudioHistorySnapshot();
        }
    }
});

const _tlTracksWrap = document.getElementById('studio-tl-tracks-wrap');
if (_tlTracksWrap) {
    _tlTracksWrap.addEventListener('mousedown', e => {
        const handle = e.target.closest('[data-handle]')?.getAttribute('data-handle');
        if (handle === 'in' || handle === 'out') {
            e.stopPropagation();
            _studioTlDragMode = handle;
            return;
        }
        _studioTlDragMode = 'scrub';
        const rail = document.getElementById('studio-tl-v1-rail');
        const vidEl = document.getElementById('studio-video');
        const dur = _studioVideoDur || (vidEl ? Number(vidEl.duration || 0) : 0);
        if (rail && vidEl && dur > 0) {
            const rr = rail.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rr.left) / Math.max(1, rr.width)));
            vidEl.currentTime = Number((ratio * dur).toFixed(2));
            syncStudioTimelineUI();
        }
    });
}

async function browseStudioAudio() {
    const res = await fetch('/api/dialog/browse?mode=audio', { method: 'POST' });
    const d = await res.json();
    if (d.paths && d.paths.length) {
        const inp = document.getElementById('st-vid-audio');
        if (inp) inp.value = d.paths[0];
        onStudioAudioPathChanged();
        pushStudioHistorySnapshot();
    }
}

async function applyStudioChanges(videoAction = 'EDIT', overwriteMode = false) {
    const isOverwrite = Boolean(overwriteMode);
    const txtVal = (document.getElementById('st-text-val')?.value || '').trim();
    const vidEl = document.getElementById('studio-video');
    const copyBtn = document.getElementById('studio-save-copy-btn');
    const owBtn = document.getElementById('studio-save-overwrite-btn');
    const activeBtn = isOverwrite ? owBtn : copyBtn;
    if (copyBtn) copyBtn.disabled = true;
    if (owBtn) owBtn.disabled = true;
    if (activeBtn) activeBtn.textContent = 'Enregistrement...';
    try {
        const brushData = _exportStudioBrushPayloads();
        const res = await fetch('/api/studio/apply', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                source_path: studioSourcePath,
                overwrite: isOverwrite,
                auto_orient: true,
                crop: studioCropRect,
                rotate: studioRotation,
                straighten: studioStraighten,
                flip_h: studioFlipH,
                flip_v: studioFlipV,
                brightness: parseFloat(document.getElementById('st-bright')?.value || '1.0'),
                contrast: parseFloat(document.getElementById('st-contrast')?.value || '1.0'),
                saturation: parseFloat(document.getElementById('st-sat')?.value || '1.0'),
                sharpness: parseFloat(document.getElementById('st-sharp')?.value || '1.0'),
                warmth: parseFloat(document.getElementById('st-warmth')?.value || '0.0'),
                tint: parseFloat(document.getElementById('st-tint')?.value || '0.0'),
                highlights: parseFloat(document.getElementById('st-highlights')?.value || '0.0'),
                shadows: parseFloat(document.getElementById('st-shadows')?.value || '0.0'),
                fade: parseFloat(document.getElementById('st-fade')?.value || '0.0'),
                grain: parseFloat(document.getElementById('st-grain')?.value || '0.0'),
                vignette: parseFloat(document.getElementById('st-vignette')?.value || '0.0'),
                text_overlay: txtVal ? (() => {
                    const f = _getSelectedStudioTextFont();
                    return {
                        text: txtVal,
                        nx: parseFloat(document.getElementById('st-text-x')?.value || '5') / 100.0,
                        ny: parseFloat(document.getElementById('st-text-y')?.value || '86') / 100.0,
                        size: parseInt(document.getElementById('st-text-size')?.value || '40', 10),
                        color: document.getElementById('st-text-color')?.value || '#ffffff',
                        bg_color: document.getElementById('st-text-bg')?.value || 'transparent',
                        opacity: parseFloat(document.getElementById('st-text-opacity')?.value || '1.0') || 1.0,
                        bold: Boolean(studioTextStyles.bold),
                        italic: Boolean(studioTextStyles.italic),
                        shadow: Boolean(studioTextStyles.shadow),
                        font_family: f.font_family,
                        font_path: f.font_path,
                        start_sec: parseFloat(document.getElementById('st-text-start')?.value || '0') || 0,
                        end_sec: parseFloat(document.getElementById('st-text-end')?.value || '0') || 0,
                    };
                })() : null,
                text_layers: [
                    ...studioExtraTextLayers.filter(tl => !tl.hidden),
                    ...studioAppliedTemplates.filter(t => !t.hidden).flatMap(t => t.text_layers || []),
                ],
                image_overlays: [
                    ...studioImageOverlays.filter(ov => !ov.hidden),
                    ...studioAppliedTemplates.filter(t => !t.hidden).flatMap(t => t.image_overlays || []),
                ],
                extra_clips: studioExtraClips,
                inpaint_boxes: studioEraserBoxes,
                inpaint_strokes: studioEraserStrokes,
                glare_strokes: studioGlareStrokes,
                redeye_strokes: studioRedeyeStrokes,
                blemish_strokes: studioBlemishStrokes,
                bg_remove: studioBgRemove,
                auto_retouch: studioAutoRetouch,
                border: studioBorder,
                draw_layer_png: brushData.draw_layer_png,
                blur_mask_png: brushData.blur_mask_png,
                blur_strokes: brushData.blur_strokes,
                pixel_mask_png: brushData.pixel_mask_png,
                pixel_strokes: brushData.pixel_strokes,
                video_action: videoAction,
                start_sec: parseFloat(document.getElementById('st-vid-start')?.value || '0') || 0,
                end_sec: parseFloat(document.getElementById('st-vid-end')?.value || '0') || 0,
                split_time_sec: (studioIsVideo && vidEl && vidEl.currentTime > 0) ? vidEl.currentTime : 5.0,
                speed: parseFloat(document.getElementById('st-vid-speed')?.value || '1.0') || 1.0,
                mute_audio: Boolean(document.getElementById('st-vid-mute')?.checked),
                custom_audio_path: (document.getElementById('st-vid-audio')?.value || '').trim() || null,
                audio_mix_mode: document.getElementById('st-audio-mix-mode')?.value || 'replace',
                audio_volume: parseFloat(document.getElementById('st-music-vol')?.value || '1.0'),
                original_audio_volume: parseFloat(document.getElementById('st-orig-vol')?.value || '1.0'),
            })
        });
        if (res.ok) {
            if (typeof showAppToast === 'function') {
                const msg = videoAction === 'SPLIT'
                    ? 'Vidéo scindée en 2 extraits.'
                    : (videoAction === 'GIF' ? 'GIF animé exporté.' : (isOverwrite ? 'Original remplacé.' : 'Copie créée.'));
                showAppToast(msg, 'success');
            }
            closeStudioModal();
            if (typeof closeLightbox === 'function' && !document.getElementById('lightbox-modal')?.classList.contains('hidden')) {
                closeLightbox();
            }
            refreshActiveMediaView();
            loadStats();
        } else if (typeof showAppToast === 'function') {
            showAppToast("Échec lors de l'exportation.", 'error');
        }
    } catch (e) {
        if (typeof showAppToast === 'function') showAppToast(`Erreur : ${e.message || e}`, 'error');
    } finally {
        if (copyBtn) copyBtn.disabled = false;
        if (owBtn) owBtn.disabled = false;
        syncStudioSaveButtonLabel();
    }
}
