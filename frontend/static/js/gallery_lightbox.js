// ==================== VISIONNEUSE PLEIN ÉCRAN (LIGHTBOX) ====================

let lbMiniMap = null;
let lbMiniMarker = null;
let lbZoomScale = 1;
let lbPanX = 0;
let lbPanY = 0;
let lbIsDragging = false;
let lbDragStartX = 0;
let lbDragStartY = 0;
let lbSlideshowTimer = null;

function _applyLightboxZoomTransform() {
    const imgEl = document.getElementById('lb-img');
    const lbl = document.getElementById('lb-zoom-label');
    if (imgEl) {
        imgEl.style.transform = `translate(${lbPanX}px, ${lbPanY}px) scale(${lbZoomScale})`;
        imgEl.style.cursor = lbZoomScale > 1 ? (lbIsDragging ? 'grabbing' : 'grab') : 'zoom-in';
    }
    if (lbl) lbl.textContent = `${Math.round(lbZoomScale * 100)}%`;
}

function resetLightboxZoom() {
    lbZoomScale = 1;
    lbPanX = 0;
    lbPanY = 0;
    _applyLightboxZoomTransform();
}

function adjustLightboxZoom(delta) {
    const imgEl = document.getElementById('lb-img');
    if (!imgEl || imgEl.classList.contains('hidden')) return;
    lbZoomScale = Math.min(4, Math.max(1, Number((lbZoomScale + delta).toFixed(2))));
    if (lbZoomScale <= 1) {
        lbPanX = 0;
        lbPanY = 0;
    }
    _applyLightboxZoomTransform();
}

function toggleLightboxDoubleClickZoom(e) {
    if (e) e.stopPropagation();
    if (lbZoomScale > 1.05) {
        resetLightboxZoom();
    } else {
        lbZoomScale = 2.25;
        lbPanX = 0;
        lbPanY = 0;
        _applyLightboxZoomTransform();
    }
}

const _LB_PLAY_SVG = '<svg class="w-3 h-3" fill="currentColor" viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
const _LB_PAUSE_SVG = '<svg class="w-3 h-3" fill="currentColor" viewBox="0 0 24 24"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>';
const _LB_EDIT_PHOTO_SVG = '<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><path d="M12 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><path d="M3 16.5l4-3.5 4 3.5"/><path d="M19 3a1.8 1.8 0 0 1 2.5 2.5L15.5 11.5 13 9 19 3Z"/><path d="M13 9c-1.5.4-2.4 1.8-2.7 3.5 1.7-.3 3.1-1.2 3.7-2.5"/></svg>';
const _LB_EDIT_VIDEO_SVG = '<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><path d="M10.5 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6"/><polygon points="6.5 13.5 11 16.2 6.5 18.9" fill="currentColor" stroke="none"/><circle cx="16" cy="3.8" r="1.5"/><circle cx="20.2" cy="8" r="1.5"/><line x1="15.6" y1="5.2" x2="12.2" y2="12"/><line x1="18.8" y1="8.2" x2="11" y2="9.2"/></svg>';

function updateLightboxEditButton(isVid) {
    const btn = document.getElementById('lb-btn-edit');
    if (!btn) return;
    btn.innerHTML = isVid ? _LB_EDIT_VIDEO_SVG : _LB_EDIT_PHOTO_SVG;
    btn.title = isVid ? 'Modifier la vidéo' : 'Modifier la photo';
}

function toggleLightboxSlideshow(forceStop = false) {
    const iconEl = document.getElementById('lb-slideshow-icon');
    const btnEl = document.getElementById('lb-btn-slideshow');
    if (lbSlideshowTimer || forceStop) {
        clearInterval(lbSlideshowTimer);
        lbSlideshowTimer = null;
        if (iconEl) iconEl.innerHTML = _LB_PLAY_SVG;
        if (btnEl) btnEl.classList.remove('bg-white/25');
        return;
    }
    if (iconEl) iconEl.innerHTML = _LB_PAUSE_SVG;
    if (btnEl) btnEl.classList.add('bg-white/25');
    lbSlideshowTimer = setInterval(() => {
        if (currentLightboxIndex < currentGalleryItems.length - 1) {
            navigateLightbox(1);
        } else {
            openLightbox(0);
        }
    }, 3000);
}

function toggleLightboxFullscreen() {
    const modal = document.getElementById('lightbox-modal');
    if (!modal) return;
    if (!document.fullscreenElement) {
        modal.requestFullscreen?.().catch(() => {});
    } else {
        document.exitFullscreen?.().catch(() => {});
    }
}

function _preloadLightboxNeighbors(idx) {
    [idx + 1, idx - 1].forEach(nIdx => {
        if (nIdx < 0 || nIdx >= currentGalleryItems.length) return;
        const neighbor = currentGalleryItems[nIdx];
        if (!neighbor || isVideoFile(neighbor.dest_path)) return;
        const pre = new Image();
        pre.src = `/media?path=${encodeURIComponent(neighbor.dest_path)}`;
    });
}

function handleLightboxFilmstripWheel(e) {
    const strip = document.getElementById('lb-filmstrip');
    if (!strip) return;
    const rawDelta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (!rawDelta) return;
    e.preventDefault();
    e.stopPropagation();
    const unit = e.deltaMode === 1 ? 36 : (e.deltaMode === 2 ? strip.clientWidth : 1);
    const delta = rawDelta * unit;
    if (strip.scrollWidth > strip.clientWidth + 1) {
        strip.scrollLeft += delta;
    } else {
        navigateLightbox(delta > 0 ? 1 : -1);
    }
}

let _lbWheelNavLockUntil = 0;
let _lbWheelNavAccum = 0;
let _lbWheelNavDir = 0;

function handleLightboxWheel(e) {
    const lbModal = document.getElementById('lightbox-modal');
    if (!lbModal || lbModal.classList.contains('hidden')) return;
    if (e.target && e.target.closest('#lb-info-drawer, #lb-filmstrip, #lb-analyze-modal, #lb-faces-edit-modal, #lb-albums-edit-modal, #lb-location-edit-modal, #lb-delete-confirm')) {
        return;
    }

    const imgEl = document.getElementById('lb-img');
    const vidEl = document.getElementById('lb-video');
    if (vidEl && !vidEl.classList.contains('hidden') && (e.target === vidEl || vidEl.contains(e.target))) {
        return;
    }

    const rawDelta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (!rawDelta) return;

    if (imgEl && !imgEl.classList.contains('hidden')) {
        const rect = imgEl.getBoundingClientRect();
        const onImg = e.target === imgEl || (
            rect.width > 0 && rect.height > 0 &&
            e.clientX >= rect.left && e.clientX <= rect.right &&
            e.clientY >= rect.top && e.clientY <= rect.bottom
        );
        if (onImg) {
            e.preventDefault();
            adjustLightboxZoom(rawDelta < 0 ? 0.25 : -0.25);
            return;
        }
    }

    e.preventDefault();
    const unit = e.deltaMode === 1 ? 36 : (e.deltaMode === 2 ? window.innerHeight : 1);
    const delta = rawDelta * unit;
    const now = performance.now();
    if (now < _lbWheelNavLockUntil) return;

    const dir = delta > 0 ? 1 : -1;
    if (dir !== _lbWheelNavDir) {
        _lbWheelNavAccum = 0;
        _lbWheelNavDir = dir;
    }
    _lbWheelNavAccum += Math.abs(delta);
    if (_lbWheelNavAccum < 40) return;

    _lbWheelNavAccum = 0;
    _lbWheelNavLockUntil = now + 160;
    navigateLightbox(dir);
}

document.addEventListener('DOMContentLoaded', () => {
    const lbModal = document.getElementById('lightbox-modal');
    const imgEl = document.getElementById('lb-img');
    if (lbModal) {
        lbModal.addEventListener('wheel', handleLightboxWheel, { passive: false });
    }
    const filmstrip = document.getElementById('lb-filmstrip');
    if (filmstrip) {
        filmstrip.addEventListener('wheel', handleLightboxFilmstripWheel, { passive: false });
    }
    if (imgEl) {
        let _lbPanRaf = 0;
        const _clampLbPan = () => {
            const maxX = Math.max(200, (imgEl.clientWidth || 600) * lbZoomScale * 0.6);
            const maxY = Math.max(200, (imgEl.clientHeight || 450) * lbZoomScale * 0.6);
            lbPanX = Math.max(-maxX, Math.min(maxX, lbPanX));
            lbPanY = Math.max(-maxY, Math.min(maxY, lbPanY));
        };
        imgEl.addEventListener('mousedown', (e) => {
            if (e.button !== 0 || lbZoomScale <= 1) return;
            e.preventDefault();
            lbIsDragging = true;
            lbDragStartX = e.clientX - lbPanX;
            lbDragStartY = e.clientY - lbPanY;
            _applyLightboxZoomTransform();
        });
        window.addEventListener('mousemove', (e) => {
            if (!lbIsDragging) return;
            lbPanX = e.clientX - lbDragStartX;
            lbPanY = e.clientY - lbDragStartY;
            _clampLbPan();
            if (!_lbPanRaf) {
                _lbPanRaf = requestAnimationFrame(() => {
                    _lbPanRaf = 0;
                    _applyLightboxZoomTransform();
                });
            }
        });
        window.addEventListener('mouseup', () => {
            if (!lbIsDragging) return;
            lbIsDragging = false;
            _applyLightboxZoomTransform();
        });
    }
});

async function openLightbox(idx) {
    if (idx < 0 || idx >= currentGalleryItems.length) return;
    currentLightboxIndex = idx;
    const item = currentGalleryItems[idx];
    const isHeic = /\.(heic|heif)$/i.test(item.dest_path || '');
    const url = `/media?path=${encodeURIComponent(item.dest_path)}${isHeic ? '&preview=1' : ''}`;
    const isVid = isVideoFile(item.dest_path);

    resetLightboxZoom();

    const imgEl = document.getElementById('lb-img');
    const vidEl = document.getElementById('lb-video');
    const vidWrap = document.getElementById('lb-video-wrapper');
    const errBanner = document.getElementById('lb-video-error-banner');
    const loadEl = document.getElementById('lb-video-loading');
    if (errBanner) errBanner.classList.add('hidden');
    if (loadEl) loadEl.classList.add('hidden');
    if (vidEl) {
        vidEl.dataset.compatTried = '';
        vidEl.dataset.basePath = item.dest_path || '';
        vidEl.dataset.playbackStarted = '';
    }
    if (isVid) {
        imgEl.classList.add('hidden');
        if (vidWrap) vidWrap.classList.remove('hidden');
        vidEl.classList.remove('hidden');
        vidEl.src = url;
        vidEl.playbackRate = 1;
        if (typeof vidEl.load === 'function') vidEl.load();
        _syncLightboxVideoUI();
    } else {
        vidEl.pause();
        if (vidEl.getAttribute('src') || vidEl.src) {
            vidEl.removeAttribute('src');
            if (typeof vidEl.load === 'function') vidEl.load();
        }
        vidEl.classList.add('hidden');
        if (vidWrap) vidWrap.classList.add('hidden');
        imgEl.classList.remove('hidden');
        imgEl.src = url;
    }

    const animBadge = document.getElementById('lb-animated-badge');
    if (animBadge) {
        const isAnim = item.is_animated === 1 || /\.(gif|apng)$/i.test(item.dest_path || '');
        animBadge.classList.toggle('hidden', !isAnim);
    }

    const counterEl = document.getElementById('lb-counter');
    if (counterEl) {
        let displayPos = idx + 1;
        let displayTotal = currentGalleryItems.length;
        if (!lightboxIsCustomItem) {
            if (currentTab === 'albums' && openedAlbumName) {
                displayTotal = Math.max(singleAlbumTotalItems, currentGalleryItems.length);
            } else if (currentTab === 'gallery' || currentTab === 'favorites' || currentTab === 'recent') {
                displayPos = currentSkipOffset + idx + 1;
                displayTotal = Math.max(galleryTotalItems, currentSkipOffset + currentGalleryItems.length);
            }
        }
        counterEl.textContent = `${displayPos} / ${displayTotal}`;
    }

    updateLightboxFavButton(item.is_favorite);
    updateLightboxEditButton(isVid);
    const isTrashCtx = Boolean(item._isTrashContext || currentTab === 'trash');
    ['lb-btn-edit', 'lb-btn-fav', 'lb-btn-add-album'].forEach(btnId => {
        document.getElementById(btnId)?.classList.toggle('hidden', isTrashCtx);
    });
    const prevBtn = document.getElementById('lb-prev-btn');
    const nextBtn = document.getElementById('lb-next-btn');
    if (prevBtn) prevBtn.classList.toggle('opacity-30', idx <= 0);
    if (nextBtn) nextBtn.classList.toggle('opacity-30', idx >= currentGalleryItems.length - 1);
    if (!lightboxIsCustomItem) currentLightboxDupGroup = null;
    renderLightboxFilmstrip(idx);
    document.getElementById('lightbox-modal').classList.remove('hidden');
    _preloadLightboxNeighbors(idx);
    _syncLightboxDuplicatesUI(item, idx);

    if (!lightboxIsCustomItem && idx >= currentGalleryItems.length - 5) {
        if (currentTab === 'albums' && openedAlbumName) loadSingleAlbumItems(true);
        else if (currentTab === 'gallery' || currentTab === 'favorites' || currentTab === 'recent') loadGalleryItems(true);
    }

    if (localStorage.getItem('phototo_lb_info_open') === '1') {
        document.getElementById('lb-info-drawer')?.classList.remove('hidden');
    }
    syncLightboxInfoButtonState();
    if (!document.getElementById('lb-info-drawer').classList.contains('hidden')) {
        await loadLightboxMetadataInfo();
    }
}

let _lbSavedGalleryState = null;

function openLightboxForCustomItem(encSrc, encDest, ts = 0, isFav = 0) {
    if (!lightboxIsCustomItem && Array.isArray(currentGalleryItems)) {
        _lbSavedGalleryState = {
            items: currentGalleryItems,
            skipOffset: typeof currentSkipOffset !== 'undefined' ? currentSkipOffset : 0,
            totalItems: typeof galleryTotalItems !== 'undefined' ? galleryTotalItems : 0,
        };
    }
    lightboxIsCustomItem = true;
    currentLightboxDupGroup = null;
    currentGalleryItems = [{
        source_path: decodeURIComponent(encSrc),
        dest_path: decodeURIComponent(encDest),
        timestamp: ts,
        is_favorite: isFav,
        detected_people: ''
    }];
    openLightbox(0);
}

function openLightboxForComparisonGroup(items, targetIdx = 0, meta = {}) {
    const cleanItems = (items || []).filter(Boolean).map(it => ({ ...it }));
    if (!cleanItems.length) return;
    if (!lightboxIsCustomItem && Array.isArray(currentGalleryItems)) {
        _lbSavedGalleryState = {
            items: currentGalleryItems,
            skipOffset: typeof currentSkipOffset !== 'undefined' ? currentSkipOffset : 0,
            totalItems: typeof galleryTotalItems !== 'undefined' ? galleryTotalItems : 0,
        };
    }
    lightboxIsCustomItem = true;
    currentLightboxDupGroup = { items: cleanItems, ...meta };
    currentGalleryItems = cleanItems;
    const safeIdx = Math.max(0, Math.min(targetIdx, cleanItems.length - 1));
    openLightbox(safeIdx);
}

function _renderLightboxDuplicatesBar(items, activeSourcePath, isGroupScoped) {
    const bar = document.getElementById('lb-duplicates-bar');
    const cmpBtn = document.getElementById('lb-btn-compare');
    const strip = document.getElementById('lb-filmstrip');
    const valid = Array.isArray(items) && items.length >= 2;
    if (cmpBtn) cmpBtn.classList.toggle('hidden', !valid);
    if (!bar) return;
    if (!valid) {
        bar.classList.add('hidden');
        bar.innerHTML = '';
        return;
    }
    const labelTxt = currentLightboxDupGroup?.kind === 'similar'
        ? `Similaires (${items.length})`
        : `Doublons (${items.length})`;
    const cardsHtml = items.map((it, i) => {
        const isActive = it.source_path === activeSourcePath;
        const ringCls = isActive ? 'ring-2 ring-white bg-white/20 opacity-100' : 'bg-white/5 hover:bg-white/15 opacity-75 hover:opacity-100';
        const fname = escapeHtml((it.dest_path || it.source_path || '').split(/[\\/]/).pop() || `Copie ${i + 1}`);
        const dim = (it.width && it.height) ? `${it.width}×${it.height}` : '';
        const mb = it.file_size ? `${(it.file_size / (1024 * 1024)).toFixed(1).replace('.', ',')} Mo` : '';
        const tsVal = it.timestamp || it.modified_at || 0;
        const timePart = typeof formatTime === 'function' ? formatTime(tsVal) : '';
        const fullDateTitle = typeof formatDateTime === 'function' ? formatDateTime(tsVal) : '';
        const metaTxt = [dim, mb, timePart].filter(Boolean).join(' · ') || fname;
        const clickExpr = isGroupScoped ? `openLightbox(${i})` : `switchLightboxToDetectedDuplicate(${i})`;
        return `
            <button type="button" onclick="event.stopPropagation(); ${clickExpr}"
                    title="${fname}${fullDateTitle ? ' — ' + _escTileText(fullDateTitle) : ''}${metaTxt ? ' (' + _escTileText(metaTxt) + ')' : ''}"
                    class="shrink-0 flex items-center gap-1.5 rounded-xl px-2 py-1 transition cursor-pointer ${ringCls}">
                <img src="${typeof thumbUrlWithVer === 'function' ? thumbUrlWithVer(it.dest_path, it) : `/thumb?path=${encodeURIComponent(it.dest_path)}`}" loading="lazy" class="w-7 h-7 rounded-lg object-cover shrink-0"/>
                <div class="text-left leading-tight max-w-[155px]">
                    <div class="text-[10px] font-extrabold truncate">${fname}</div>
                    <div class="text-[9px] text-white/70 font-semibold truncate tabular-nums">${_escTileText(metaTxt)}</div>
                </div>
            </button>`;
    }).join('');
    bar.innerHTML = `
        <span class="text-[10px] font-extrabold uppercase tracking-wider text-white/70 shrink-0 pl-0.5">${labelTxt}</span>
        ${cardsHtml}
        <button type="button" onclick="event.stopPropagation(); openCompareModalFromLightbox()"
                class="shrink-0 px-2.5 py-1 rounded-full bg-white/15 hover:bg-white/25 text-[10px] font-extrabold flex items-center gap-1 transition cursor-pointer">
            <svg class="w-3 h-3 shrink-0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>
            </svg>
            Comparer
        </button>`;
    bar.classList.remove('hidden');
    if (isGroupScoped && strip) {
        strip.classList.add('hidden');
    }
    const lbImg = document.getElementById('lb-img');
    const lbVid = document.getElementById('lb-video');
    requestAnimationFrame(() => {
        const multiRow = !bar.classList.contains('hidden') && bar.offsetHeight > 60;
        if (lbImg) {
            lbImg.classList.toggle('max-h-[calc(100vh-145px)]', !multiRow);
            lbImg.classList.toggle('max-h-[calc(100vh-210px)]', multiRow);
        }
        if (lbVid) {
            lbVid.classList.toggle('max-h-[calc(100vh-225px)]', !multiRow);
            lbVid.classList.toggle('max-h-[calc(100vh-275px)]', multiRow);
        }
    });
}

function switchLightboxToDetectedDuplicate(idx) {
    const items = window._lbDetectedDupItems;
    if (!Array.isArray(items) || items.length < 2) return;
    openLightboxForComparisonGroup(items, idx, { kind: 'dups', title: 'Doublons du média' });
}

async function _syncLightboxDuplicatesUI(item, idx) {
    if (currentLightboxDupGroup && Array.isArray(currentLightboxDupGroup.items) && currentLightboxDupGroup.items.length >= 2) {
        window._lbDetectedDupItems = currentLightboxDupGroup.items;
        _renderLightboxDuplicatesBar(currentLightboxDupGroup.items, item.source_path, true);
        return;
    }
    window._lbDetectedDupItems = null;
    _renderLightboxDuplicatesBar([], item.source_path, false);
    if (!item || !item.source_path || item._isTrashContext) return;
    const seq = ++_lbDupLookupSeq;
    try {
        const res = await fetch(`/api/media/duplicates?source_path=${encodeURIComponent(item.source_path)}`);
        if (!res.ok || seq !== _lbDupLookupSeq) return;
        const d = await res.json();
        const lbModal = document.getElementById('lightbox-modal');
        if (!lbModal || lbModal.classList.contains('hidden')) return;
        const active = currentGalleryItems[currentLightboxIndex];
        if (!active || active.source_path !== item.source_path) return;
        const items = Array.isArray(d.items) ? d.items : [];
        if (items.length >= 2) {
            window._lbDetectedDupItems = items;
            _renderLightboxDuplicatesBar(items, item.source_path, false);
        }
    } catch (_) {}
}

function closeLightbox() {
    cancelLightboxDelete();
    closeLightboxAnalyzeModal();
    closeLightboxLocationEditor();
    if (lbMiniMap) {
        lbMiniMap = (typeof phototoDetachMap === 'function') ? phototoDetachMap(lbMiniMap) : (lbMiniMap.remove(), null);
    }
    toggleLightboxSlideshow(true);
    resetLightboxZoom();
    currentLightboxDupGroup = null;
    window._lbDetectedDupItems = null;
    _renderLightboxDuplicatesBar([], '', false);
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    closeLightboxVideoSpeedMenu();
    const vidEl = document.getElementById('lb-video');
    if (vidEl) {
        vidEl.pause();
        if (vidEl.getAttribute('src') || vidEl.src) {
            vidEl.removeAttribute('src');
            if (typeof vidEl.load === 'function') vidEl.load();
        }
    }
    const imgEl = document.getElementById('lb-img');
    if (imgEl && (imgEl.getAttribute('src') || imgEl.src)) {
        imgEl.removeAttribute('src');
    }
    const vidWrap = document.getElementById('lb-video-wrapper');
    if (vidWrap) vidWrap.classList.add('hidden');
    if (_lbSavedGalleryState) {
        currentGalleryItems = _lbSavedGalleryState.items;
        if (typeof currentSkipOffset !== 'undefined') currentSkipOffset = _lbSavedGalleryState.skipOffset;
        if (typeof galleryTotalItems !== 'undefined') galleryTotalItems = _lbSavedGalleryState.totalItems;
        _lbSavedGalleryState = null;
    }
    lightboxIsCustomItem = false;
    ['lb-btn-edit', 'lb-btn-fav', 'lb-btn-add-album'].forEach(btnId => {
        document.getElementById(btnId)?.classList.remove('hidden');
    });
    document.getElementById('lightbox-modal').classList.add('hidden');
}

function _formatVideoTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return '0:00';
    const total = Math.floor(sec);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    return `${m}:${String(s).padStart(2, '0')}`;
}

function _syncLightboxVideoUI() {
    const vid = document.getElementById('lb-video');
    if (!vid) return;
    const isPaused = vid.paused || vid.ended;
    const centerPlay = document.getElementById('lb-video-center-play');
    if (centerPlay) centerPlay.classList.toggle('hidden', !isPaused);

    const playIcon = document.getElementById('lb-vid-play-icon');
    if (playIcon) {
        playIcon.innerHTML = isPaused
            ? '<polygon points="6 4 20 12 6 20 6 4"/>'
            : '<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>';
    }

    const dur = Number.isFinite(vid.duration) ? vid.duration : 0;
    const cur = Number.isFinite(vid.currentTime) ? vid.currentTime : 0;
    const curEl = document.getElementById('lb-vid-time-cur');
    const durEl = document.getElementById('lb-vid-time-dur');
    if (curEl) curEl.textContent = _formatVideoTime(cur);
    if (durEl) durEl.textContent = _formatVideoTime(dur);

    const seekEl = document.getElementById('lb-vid-seek');
    if (seekEl) {
        seekEl.max = dur > 0 ? dur : 100;
        seekEl.value = dur > 0 ? cur : 0;
        const pct = dur > 0 ? Math.max(0, Math.min(100, (cur / dur) * 100)) : 0;
        seekEl.style.setProperty('--vid-progress', `${pct.toFixed(2)}%`);
    }

    const volEl = document.getElementById('lb-vid-volume');
    if (volEl) {
        const vol = vid.muted ? 0 : vid.volume;
        volEl.value = vol;
        volEl.style.setProperty('--vid-progress', `${Math.round(vol * 100)}%`);
    }

    const volIcon = document.getElementById('lb-vid-vol-icon');
    if (volIcon) {
        volIcon.innerHTML = (vid.muted || vid.volume === 0)
            ? '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>'
            : '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>';
    }

    const curRate = Number(vid.playbackRate || 1);
    const speedBtn = document.getElementById('lb-vid-speed-btn');
    if (speedBtn) speedBtn.textContent = `${curRate}x`;
    document.querySelectorAll('#lb-vid-speed-menu .lb-vid-speed-opt').forEach(btn => {
        const val = Number(btn.getAttribute('data-vid-speed'));
        const active = Math.abs(val - curRate) < 0.01;
        btn.classList.toggle('bg-white/20', active);
        btn.classList.toggle('text-white', active);
        btn.classList.toggle('text-white/75', !active);
        const dot = btn.querySelector('.lb-vid-speed-dot');
        if (dot) dot.classList.toggle('hidden', !active);
    });
}

function toggleLightboxVideoPlay() {
    const vid = document.getElementById('lb-video');
    if (!vid) return;
    if (vid.paused || vid.ended) {
        vid.play().catch(() => {});
    } else {
        vid.pause();
    }
}

function seekLightboxVideo(val) {
    const vid = document.getElementById('lb-video');
    if (!vid || !Number.isFinite(vid.duration) || vid.duration <= 0) return;
    vid.currentTime = Math.max(0, Math.min(vid.duration, Number(val) || 0));
    _syncLightboxVideoUI();
}

function toggleLightboxVideoMute() {
    const vid = document.getElementById('lb-video');
    if (!vid) return;
    vid.muted = !vid.muted;
    _syncLightboxVideoUI();
}

function setLightboxVideoVolume(val) {
    const vid = document.getElementById('lb-video');
    if (!vid) return;
    const v = Math.max(0, Math.min(1, Number(val)));
    vid.volume = v;
    vid.muted = v === 0;
    _syncLightboxVideoUI();
}

function closeLightboxVideoSpeedMenu() {
    const menu = document.getElementById('lb-vid-speed-menu');
    const btn = document.getElementById('lb-vid-speed-btn');
    if (menu) menu.classList.add('hidden');
    if (btn) btn.setAttribute('aria-expanded', 'false');
}

function toggleLightboxVideoSpeedMenu(e) {
    if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
    const menu = document.getElementById('lb-vid-speed-menu');
    const btn = document.getElementById('lb-vid-speed-btn');
    if (!menu) return;
    const willOpen = menu.classList.contains('hidden');
    menu.classList.toggle('hidden', !willOpen);
    if (btn) btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    if (willOpen) _syncLightboxVideoUI();
}

function setLightboxVideoSpeed(rate) {
    const vid = document.getElementById('lb-video');
    const safeRate = Math.max(0.25, Math.min(2, Number(rate) || 1));
    if (vid) vid.playbackRate = safeRate;
    closeLightboxVideoSpeedMenu();
    _syncLightboxVideoUI();
}

function cycleLightboxVideoSpeed() {
    const vid = document.getElementById('lb-video');
    if (!vid) return;
    const speeds = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
    const idx = speeds.indexOf(vid.playbackRate);
    vid.playbackRate = speeds[(idx + 1) % speeds.length];
    _syncLightboxVideoUI();
}

function toggleLightboxVideoFullscreen() {
    const wrap = document.getElementById('lb-video-wrapper') || document.getElementById('lb-video');
    if (!wrap) return;
    if (document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {});
    } else {
        wrap.requestFullscreen?.().catch(() => {});
    }
}

async function openLightboxVideoExternal() {
    const item = currentGalleryItems[currentLightboxIndex];
    if (!item) return;
    const vid = document.getElementById('lb-video');
    if (vid && !vid.paused) vid.pause();
    const mediaPath = item.dest_path || item.source_path;
    if (!mediaPath) return;
    try {
        const res = await fetch('/api/media/open-external', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: mediaPath })
        });
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            if (typeof showAppToast === 'function') showAppToast(err.detail || "Impossible d'ouvrir la vidéo", 'error');
        }
    } catch (_) {
        if (typeof showAppToast === 'function') showAppToast("Impossible d'ouvrir le lecteur système", 'error');
    }
}

async function retryLightboxVideoCompat() {
    const vid = document.getElementById('lb-video');
    if (!vid) return;
    const basePath = vid.dataset.basePath || currentGalleryItems[currentLightboxIndex]?.dest_path || '';
    if (!basePath) return;
    vid.dataset.compatTried = '1';
    document.getElementById('lb-video-error-banner')?.classList.add('hidden');
    const loadEl = document.getElementById('lb-video-loading');
    const loadTxt = document.getElementById('lb-video-loading-text');
    if (loadTxt) loadTxt.textContent = 'Préparation lecture compatible…';
    if (loadEl) loadEl.classList.remove('hidden');
    vid.src = `/media?path=${encodeURIComponent(basePath)}&compat=1`;
    vid.load();
    try {
        await vid.play();
    } catch (_) {}
}

document.addEventListener('click', (e) => {
    const menu = document.getElementById('lb-vid-speed-menu');
    const btn = document.getElementById('lb-vid-speed-btn');
    if (menu && !menu.classList.contains('hidden')) {
        if (!menu.contains(e.target) && (!btn || !btn.contains(e.target))) {
            closeLightboxVideoSpeedMenu();
        }
    }
});

document.addEventListener('DOMContentLoaded', () => {
    const vid = document.getElementById('lb-video');
    if (vid) {
        ['play', 'pause', 'timeupdate', 'loadedmetadata', 'ended', 'volumechange', 'ratechange'].forEach(evt => {
            vid.addEventListener(evt, _syncLightboxVideoUI);
        });
        const setLoading = (show, text = 'Chargement de la vidéo…') => {
            const lbModal = document.getElementById('lightbox-modal');
            if (!lbModal || lbModal.classList.contains('hidden')) return;
            if (!vid.getAttribute('src')) return;
            const loadEl = document.getElementById('lb-video-loading');
            const loadTxt = document.getElementById('lb-video-loading-text');
            if (loadTxt && text) loadTxt.textContent = text;
            if (loadEl) loadEl.classList.toggle('hidden', !show);
        };
        vid.addEventListener('loadstart', () => setLoading(true, vid.dataset.compatTried ? 'Préparation lecture compatible…' : 'Chargement de la vidéo…'));
        vid.addEventListener('waiting', () => setLoading(true));
        vid.addEventListener('loadedmetadata', () => {
            if (vid.readyState >= 2) setLoading(false);
        });
        vid.addEventListener('canplay', () => setLoading(false));
        vid.addEventListener('canplaythrough', () => setLoading(false));
        vid.addEventListener('loadeddata', () => setLoading(false));
        vid.addEventListener('abort', () => setLoading(false));
        vid.addEventListener('emptied', () => setLoading(false));
        vid.addEventListener('playing', () => {
            setLoading(false);
            vid.dataset.playbackStarted = '1';
            vid.dataset.playWallStart = String(Date.now());
            vid.dataset.playStartPos = String(vid.currentTime || 0);
        });
        vid.addEventListener('ended', () => {
            setLoading(false);
            if (!vid.getAttribute('src') || vid.dataset.compatTried) return;
            const dur = Number.isFinite(vid.duration) ? vid.duration : 0;
            const startPos = Number(vid.dataset.playStartPos || 0);
            const wallMs = Date.now() - Number(vid.dataset.playWallStart || 0);
            const remaining = Math.max(0, dur - startPos);
            const expectedMinMs = Math.max(1200, (remaining * 350) / Math.max(1, vid.playbackRate || 1));
            if (remaining >= 4 && wallMs > 0 && wallMs < expectedMinMs) {
                retryLightboxVideoCompat();
            }
        });
        vid.addEventListener('error', () => {
            setLoading(false);
            if (!vid.getAttribute('src')) return;
            if (!vid.dataset.compatTried) {
                retryLightboxVideoCompat();
                return;
            }
            const errEl = document.getElementById('lb-video-error-banner');
            const errTxt = document.getElementById('lb-video-error-text');
            if (errTxt) errTxt.textContent = 'Vidéo endommagée, tronquée ou incompatible avec le lecteur intégré.';
            if (errEl) errEl.classList.remove('hidden');
        });
    }
});

document.addEventListener('keydown', (e) => {
    const isModalVisible = id => {
        const el = document.getElementById(id);
        return Boolean(el && !el.classList.contains('hidden'));
    };
    if (['studio-modal', 'compare-modal', 'manual-face-modal', 'metadata-modal', 'album-picker-modal', 'lb-delete-confirm'].some(isModalVisible)) return;
    const lb = document.getElementById('lightbox-modal');
    const vidWrap = document.getElementById('lb-video-wrapper');
    if (!lb || lb.classList.contains('hidden') || !vidWrap || vidWrap.classList.contains('hidden')) return;
    const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.code === 'Space' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        e.stopImmediatePropagation();
        toggleLightboxVideoPlay();
    } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        e.stopImmediatePropagation();
        toggleLightboxVideoMute();
    }
});

function renderLightboxFilmstrip(activeIdx) {
    const strip = document.getElementById('lb-filmstrip');
    if (!strip) return;
    if (!currentGalleryItems || currentGalleryItems.length <= 1) {
        strip.classList.add('hidden');
        strip.innerHTML = '';
        return;
    }
    strip.classList.remove('hidden');
    const start = Math.max(0, activeIdx - 60);
    const end = Math.min(currentGalleryItems.length - 1, activeIdx + 60);
    let html = '';
    for (let i = start; i <= end; i++) {
        const it = currentGalleryItems[i];
        const isActive = i === activeIdx;
        const ringCls = isActive ? 'ring-2 ring-white scale-105 opacity-100' : 'opacity-55 hover:opacity-100';
        const ringStyle = isActive ? 'box-shadow:0 0 0 2px var(--sel-color);' : '';
        html += `
            <button type="button" ${isActive ? 'data-lb-active="1"' : ''} onclick="event.stopPropagation(); openLightbox(${i})"
                    style="${ringStyle}"
                    class="shrink-0 w-8 h-8 rounded-md overflow-hidden transition cursor-pointer ${ringCls}">
                <img src="/thumb?path=${encodeURIComponent(it.dest_path)}" loading="lazy" class="w-full h-full object-cover"/>
            </button>`;
    }
    strip.innerHTML = html;
    const activeBtn = strip.querySelector('[data-lb-active="1"]');
    if (activeBtn) {
        strip.scrollLeft = Math.max(0, activeBtn.offsetLeft - (strip.clientWidth - activeBtn.offsetWidth) / 2);
    }
}

function navigateLightbox(delta) {
    const nextIdx = currentLightboxIndex + delta;
    if (nextIdx >= 0 && nextIdx < currentGalleryItems.length) openLightbox(nextIdx);
}

window.addEventListener('keydown', e => {
    const studioModal = document.getElementById('studio-modal');
    if (studioModal && !studioModal.classList.contains('hidden')) {
        const isTyping = ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target?.tagName);
        if (e.key === 'Escape' && typeof closeStudioModal === 'function') {
            closeStudioModal();
            return;
        }
        if ((e.ctrlKey || e.metaKey) && !isTyping && e.key.toLowerCase() === 'z') {
            e.preventDefault();
            if (e.shiftKey && typeof studioRedo === 'function') studioRedo();
            else if (!e.shiftKey && typeof studioUndo === 'function') studioUndo();
            return;
        }
        if ((e.ctrlKey || e.metaKey) && !isTyping && e.key.toLowerCase() === 'y') {
            e.preventDefault();
            if (typeof studioRedo === 'function') studioRedo();
            return;
        }
        if (e.key === ' ' && typeof studioIsVideo !== 'undefined' && studioIsVideo && !isTyping) {
            e.preventDefault();
            if (typeof toggleStudioVideoPlay === 'function') toggleStudioVideoPlay();
            return;
        }
        if (!isTyping) {
            const kLow = e.key.toLowerCase();
            if (kLow === 'g' && typeof cycleStudioGridOverlay === 'function') {
                e.preventDefault();
                cycleStudioGridOverlay();
            } else if (kLow === 'm' && typeof toggleStudioSplitCompare === 'function') {
                e.preventDefault();
                toggleStudioSplitCompare();
            } else if (kLow === 'i' && typeof studioIsVideo !== 'undefined' && studioIsVideo && typeof setStudioTrimInAtPlayhead === 'function') {
                e.preventDefault();
                setStudioTrimInAtPlayhead();
            } else if (kLow === 'o' && typeof studioIsVideo !== 'undefined' && studioIsVideo && typeof setStudioTrimOutAtPlayhead === 'function') {
                e.preventDefault();
                setStudioTrimOutAtPlayhead();
            } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && typeof studioIsVideo !== 'undefined' && studioIsVideo && typeof stepStudioVideo === 'function') {
                e.preventDefault();
                const dt = e.shiftKey ? 0.1 : 1.0;
                stepStudioVideo(e.key === 'ArrowLeft' ? -dt : dt);
            } else if ((e.key === '[' || e.key === ']') && typeof studioMouseTool !== 'undefined' && studioMouseTool === 'ERASER') {
                const sl = document.getElementById('st-eraser-size');
                if (sl) {
                    sl.value = String(Math.max(8, Math.min(72, Number(sl.value || 24) + (e.key === ']' ? 4 : -4))));
                    if (typeof syncStudioEraserCursorSize === 'function') syncStudioEraserCursorSize();
                }
            }
        }
        return;
    }
    const cmpModal = document.getElementById('compare-modal');
    if (cmpModal && !cmpModal.classList.contains('hidden')) {
        if (e.key === 'Escape' && typeof closeCompareModal === 'function') {
            closeCompareModal();
        }
        return;
    }
    const topOverlayClosers = [
        ['manual-face-modal', () => typeof closeManualFaceModal === 'function' && closeManualFaceModal()],
        ['metadata-modal', () => typeof closeMetadataModal === 'function' && closeMetadataModal()],
        ['album-picker-modal', () => typeof closeAlbumPickerModal === 'function' && closeAlbumPickerModal()],
        ['album-form-modal', () => typeof closeAlbumFormModal === 'function' && closeAlbumFormModal()],
        ['album-delete-modal', () => typeof closeAlbumDeleteModal === 'function' && closeAlbumDeleteModal()],
        ['lb-delete-confirm', () => cancelLightboxDelete()],
    ];
    for (const [mId, closeFn] of topOverlayClosers) {
        const mEl = document.getElementById(mId);
        if (mEl && !mEl.classList.contains('hidden')) {
            if (e.key === 'Escape') closeFn();
            return;
        }
    }
    const lbOpen = !document.getElementById('lightbox-modal').classList.contains('hidden');
    if (!lbOpen) {
        if (e.key === 'Escape') {
            const analyzeModal = document.getElementById('lb-analyze-modal');
            if (analyzeModal && !analyzeModal.classList.contains('hidden')) {
                closeLightboxAnalyzeModal();
                return;
            }
            const albumsEditModal = document.getElementById('lb-albums-edit-modal');
            if (albumsEditModal && !albumsEditModal.classList.contains('hidden')) {
                closeLightboxAlbumsEditor();
                return;
            }
            const toolsAiModal = document.getElementById('tools-ai-modal');
            if (toolsAiModal && !toolsAiModal.classList.contains('hidden') && typeof closeToolsAiModal === 'function') {
                closeToolsAiModal();
                return;
            }
        }
        return;
    }
    if (e.key === 'Escape') {
        const locEditModal = document.getElementById('lb-location-edit-modal');
        if (locEditModal && !locEditModal.classList.contains('hidden')) {
            closeLightboxLocationEditor();
            return;
        }
        const albumsEditModal = document.getElementById('lb-albums-edit-modal');
        if (albumsEditModal && !albumsEditModal.classList.contains('hidden')) {
            closeLightboxAlbumsEditor();
            return;
        }
        const facesEditModal = document.getElementById('lb-faces-edit-modal');
        if (facesEditModal && !facesEditModal.classList.contains('hidden')) {
            closeLightboxFacesEditor();
            return;
        }
        const analyzeModal = document.getElementById('lb-analyze-modal');
        if (analyzeModal && !analyzeModal.classList.contains('hidden')) {
            closeLightboxAnalyzeModal();
            return;
        }
        if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) {
            e.target.blur();
            return;
        }
        closeLightbox();
        return;
    }
    if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    else if (e.key === 'ArrowLeft') navigateLightbox(-1);
    else if (e.key === 'ArrowRight') navigateLightbox(1);
    else if (e.key === 'f' || e.key === 'F') lightboxToggleFavorite();
    else if (e.key === 'i' || e.key === 'I') toggleLightboxInfoDrawer();
    else if (e.key === 'Delete') lightboxDeleteMedia();
    else if (e.key === ' ') {
        const vidWrap = document.getElementById('lb-video-wrapper');
        if (!vidWrap || vidWrap.classList.contains('hidden')) {
            e.preventDefault();
            toggleLightboxSlideshow();
        }
    }
    else if (e.key === '+' || e.key === '=') adjustLightboxZoom(0.25);
    else if (e.key === '-') adjustLightboxZoom(-0.25);
    else if (e.key === '0') resetLightboxZoom();
});

function updateLightboxFavButton(isFav) {
    const icon = document.getElementById('lb-fav-icon');
    const btn = document.getElementById('lb-btn-fav');
    if (!icon || !btn) return;
    btn.classList.toggle('lb-fav-active', Boolean(isFav));
    if (isFav) {
        const col = (typeof currentFavMatchAccent !== 'undefined' && currentFavMatchAccent) ? 'var(--sel-text)' : '#ffffff';
        icon.setAttribute('fill', col);
        icon.setAttribute('stroke', col);
    } else {
        icon.setAttribute('fill', 'none');
        icon.setAttribute('stroke', 'currentColor');
    }
}

async function lightboxToggleFavorite() {
    const item = currentGalleryItems[currentLightboxIndex];
    if (!item) return;
    const res = await fetch('/api/media/toggle_favorite', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({source_path: item.source_path})
    });
    if (res.ok) {
        const d = await res.json();
        item.is_favorite = d.is_favorite;
        updateLightboxFavButton(d.is_favorite);
        updateSingleTileFavoriteDOM(currentLightboxIndex, d.is_favorite);
        loadStats();
    }
}

async function openAlbumPickerModal(sourcePaths, defaultAlbum = '', onSuccess = null) {
    _albumPickerState = { sourcePaths, onSuccess };
    const inputEl = document.getElementById('album-picker-input');
    const errEl = document.getElementById('album-picker-error');
    const listEl = document.getElementById('album-picker-list');

    inputEl.value = defaultAlbum || '';
    errEl.textContent = '';
    errEl.classList.add('hidden');
    listEl.innerHTML = '<div class="text-xs opacity-60 py-2">Chargement des albums...</div>';

    document.getElementById('album-picker-modal').classList.remove('hidden');

    try {
        const res = await fetch('/api/albums/list?flat=true');
        const data = await res.json();
        const albums = data.all_albums || data.albums || [];
        listEl.innerHTML = '';
        if (albums.length === 0) {
            listEl.innerHTML = '<div class="text-xs opacity-50 py-2">Aucun album existant. Saisissez un nom ci-dessus pour le créer.</div>';
        } else {
            albums.forEach(alb => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'w-full flex items-center justify-between px-3 py-2 rounded-xl bg-black/15 hover:bg-white/10 transition text-left text-xs';
                const left = document.createElement('span');
                left.className = 'font-medium truncate';
                left.textContent = `📁 ${alb.full_path}`;
                const right = document.createElement('span');
                right.className = 'opacity-60 shrink-0 ml-2';
                right.textContent = `${alb.count || 0}`;
                btn.appendChild(left);
                btn.appendChild(right);
                btn.onclick = () => selectAlbumFromPicker(alb.full_path);
                listEl.appendChild(btn);
            });
        }
    } catch (e) {
        listEl.innerHTML = '<div class="text-xs text-rose-400 py-2">Impossible de charger la liste des albums.</div>';
    }
    setTimeout(() => inputEl.focus(), 50);
}

function closeAlbumPickerModal() {
    document.getElementById('album-picker-modal').classList.add('hidden');
}

function selectAlbumFromPicker(albumPath) {
    document.getElementById('album-picker-input').value = albumPath;
    submitAlbumPickerModal();
}

async function submitAlbumPickerModal(e) {
    if (e) e.preventDefault();
    const inputEl = document.getElementById('album-picker-input');
    const errEl = document.getElementById('album-picker-error');
    const albumName = inputEl.value.trim();

    if (!albumName) {
        errEl.textContent = "Veuillez saisir ou sélectionner un album.";
        errEl.classList.remove('hidden');
        return;
    }

    const res = await fetch('/api/gallery/batch_action', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
            source_paths: _albumPickerState.sourcePaths,
            action: 'ALBUM_ADD',
            album_name: albumName
        })
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        errEl.textContent = err.detail || "Erreur lors de l'ajout à l'album.";
        errEl.classList.remove('hidden');
        return;
    }

    closeAlbumPickerModal();
    if (typeof _albumPickerState.onSuccess === 'function') {
        await _albumPickerState.onSuccess(albumName);
    }
}

async function lightboxAddToAlbum() {
    await openLightboxAlbumsEditor();
}

function _recordClientMediaActivity(actionType, title, detail, paths) {
    try {
        fetch('/api/activities/log', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            keepalive: true,
            body: JSON.stringify({
                action_type: actionType,
                title: title,
                detail: detail,
                files: Array.isArray(paths) ? paths.filter(Boolean) : []
            })
        }).catch(() => {});
    } catch (_) {}
}

function _triggerDownloadHref(href, fileName) {
    const a = document.createElement('a');
    a.href = href;
    a.download = fileName || 'media';
    document.body.appendChild(a);
    a.click();
    a.remove();
}

async function _shareMediaItems(items) {
    if (!items || !items.length) return;
    if (items.length === 1) {
        const item = items[0];
        const rawPath = item.dest_path || item.source_path || '';
        const fullUrl = `${window.location.origin}/media?path=${encodeURIComponent(rawPath)}`;
        const fileName = rawPath.split(/[\\/]/).pop() || 'media';
        if (navigator.share) {
            try {
                await navigator.share({ title: fileName, url: fullUrl });
                _recordClientMediaActivity('MEDIA_SHARE', 'Fichier partagé', `${fileName} partagé`, [rawPath]);
                return;
            } catch (e) {}
        }
        try {
            const norm = rawPath.replace(/\\/g, '/');
            await navigator.clipboard.writeText(norm);
            _recordClientMediaActivity('MEDIA_SHARE', 'Fichier partagé', `${fileName} (chemin copié)`, [rawPath]);
            showAppToast(`Chemin copié dans le presse-papiers : ${norm}`, 'success');
        } catch (e) {}
        return;
    }

    const displayPaths = items.map(it => (it.dest_path || it.source_path || '').replace(/\\/g, '/')).filter(Boolean);
    if (!displayPaths.length) return;
    if (navigator.share) {
        try {
            await navigator.share({
                title: `${displayPaths.length} médias Phototo`,
                text: displayPaths.join('\n')
            });
            _recordClientMediaActivity('MEDIA_SHARE', 'Fichiers partagés', `${displayPaths.length} fichier(s) partagé(s)`, displayPaths);
            return;
        } catch (e) {}
    }
    try {
        await navigator.clipboard.writeText(displayPaths.join('\n'));
        _recordClientMediaActivity('MEDIA_SHARE', 'Fichiers partagés', `${displayPaths.length} chemin(s) copié(s)`, displayPaths);
        showAppToast(`${displayPaths.length} chemins copiés dans le presse-papiers.`, 'success');
    } catch (e) {}
}

async function lightboxShareMedia() {
    const item = currentGalleryItems[currentLightboxIndex];
    if (!item) return;
    await _shareMediaItems([item]);
}

function lightboxDownloadMedia() {
    const item = currentGalleryItems[currentLightboxIndex];
    const targetPath = item && (item.dest_path || item.source_path);
    if (!targetPath) return;
    const fName = targetPath.split(/[\\/]/).pop() || 'media';
    _triggerDownloadHref(`/media?path=${encodeURIComponent(targetPath)}`, fName);
    _recordClientMediaActivity('MEDIA_DOWNLOAD', 'Fichier téléchargé', `${fName} téléchargé`, [targetPath]);
}

let _deleteConfirmMode = null;

function _syncLightboxDeleteModalLabels(isPermanent = false) {
    const titleEl = document.getElementById('lb-delete-title');
    const btnEl = document.getElementById('lb-delete-confirm-btn');
    if (titleEl) titleEl.textContent = isPermanent ? 'Supprimer définitivement ?' : 'Mettre à la corbeille ?';
    if (btnEl) btnEl.textContent = isPermanent ? 'Supprimer définitivement' : 'Mettre à la corbeille';
}

function openBatchTrashConfirm() {
    const count = selectedGalleryPaths.size;
    if (!count) return;
    _deleteConfirmMode = 'batch';
    _syncLightboxDeleteModalLabels(false);
    const modal = document.getElementById('lb-delete-confirm');
    const nameEl = document.getElementById('lb-delete-filename');
    if (nameEl) {
        nameEl.textContent = `${count} média${count > 1 ? 's' : ''} sélectionné${count > 1 ? 's' : ''}`;
    }
    if (modal) modal.classList.remove('hidden');
}

function lightboxDeleteMedia() {
    const item = currentGalleryItems[currentLightboxIndex];
    if (!item) return;
    const isTrashPerm = Boolean(item._isTrashContext || currentTab === 'trash');
    _deleteConfirmMode = isTrashPerm ? 'lightbox_trash_perm' : 'lightbox';
    _syncLightboxDeleteModalLabels(isTrashPerm);
    const modal = document.getElementById('lb-delete-confirm');
    const nameEl = document.getElementById('lb-delete-filename');
    if (nameEl) {
        const rawPath = item.dest_path || item.source_path || '';
        nameEl.textContent = rawPath.split(/[\\/]/).pop() || '';
    }
    if (modal) modal.classList.remove('hidden');
}

function cancelLightboxDelete() {
    _deleteConfirmMode = null;
    const modal = document.getElementById('lb-delete-confirm');
    if (modal) modal.classList.add('hidden');
}

async function confirmLightboxDelete() {
    const mode = _deleteConfirmMode;
    const item = currentGalleryItems[currentLightboxIndex];
    cancelLightboxDelete();
    if (mode === 'batch') {
        await runGalleryBatch('TRASH', true);
        return;
    }
    if (!item) return;
    const action = mode === 'lightbox_trash_perm' ? 'DELETE_PERMANENTLY' : 'MOVE_TO_TRASH';
    const res = await fetch('/api/trash/action', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({source_paths: [item.source_path], action})
    });
    if (!res.ok) {
        if (typeof showAppToast === 'function') showAppToast('Échec de la suppression.', 'error');
        return;
    }
    closeLightbox(); refreshActiveMediaView(); loadStats();
}

function lightboxOpenStudio() {
    const item = currentGalleryItems[currentLightboxIndex];
    if (item) openStudioModal(encodeURIComponent(item.source_path), encodeURIComponent(item.dest_path));
}

function lightboxOpenFaceTagger() {
    const item = currentGalleryItems[currentLightboxIndex];
    if (item) openManualFaceModal(encodeURIComponent(item.dest_path));
}

function lightboxOpenMetadataEditor() {
    const item = currentGalleryItems[currentLightboxIndex];
    if (item) openMetadataModalSingle(encodeURIComponent(item.source_path));
}

function syncLightboxInfoButtonState() {
    const dr = document.getElementById('lb-info-drawer');
    const btn = document.getElementById('lb-btn-info');
    if (!dr || !btn) return;
    const isOpen = !dr.classList.contains('hidden');
    btn.setAttribute('aria-pressed', isOpen ? 'true' : 'false');
    btn.title = isOpen ? 'Masquer les informations (I)' : 'Afficher les informations (I)';
    btn.classList.toggle('bg-white', isOpen);
    btn.classList.toggle('text-black', isOpen);
    btn.classList.toggle('shadow-sm', isOpen);
    btn.classList.toggle('hover:bg-white/20', !isOpen);
    btn.classList.toggle('hover:text-amber-300', !isOpen);
}

async function toggleLightboxInfoDrawer() {
    const dr = document.getElementById('lb-info-drawer');
    dr.classList.toggle('hidden');
    const isOpen = !dr.classList.contains('hidden');
    localStorage.setItem('phototo_lb_info_open', isOpen ? '1' : '0');
    syncLightboxInfoButtonState();
    if (isOpen) {
        await loadLightboxMetadataInfo();
    }
}

function toggleLightboxExifDetails() {
    const extra = document.getElementById('lb-info-exif-extra');
    const btn = document.getElementById('lb-info-more-btn');
    if (!extra || !btn) return;
    extra.classList.toggle('hidden');
    btn.textContent = extra.classList.contains('hidden') ? '+ plus de détails' : '− moins de détails';
}

function copyLightboxFilePath() {
    const pathPill = document.getElementById('lb-info-path-pill');
    const fullPath = pathPill?.title || '';
    if (!fullPath) return;
    navigator.clipboard?.writeText(fullPath).then(() => {
        pathPill.textContent = '✓ Chemin copié';
        setTimeout(() => { pathPill.textContent = fullPath; }, 1400);
    }).catch(() => {});
}

async function revealLightboxMediaInFolder() {
    const item = currentGalleryItems[currentLightboxIndex];
    if (!item) return;
    const res = await fetch('/api/media/reveal', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ source_path: item.source_path })
    });
    if (!res.ok) {
        showAppToast('Impossible d’ouvrir le dossier du média.', 'error');
    }
}

function toggleLightboxTitleEdit() {
    const editor = document.getElementById('lb-info-title-editor');
    const inp = document.getElementById('lb-info-title-input');
    const lbl = document.getElementById('lb-info-filename');
    if (!editor || !inp || !lbl) return;
    if (!editor.classList.contains('hidden')) {
        cancelLightboxTitleEdit();
        return;
    }
    inp.value = lbl.textContent || '';
    editor.classList.remove('hidden');
    inp.focus();
    const dotIdx = inp.value.lastIndexOf('.');
    inp.setSelectionRange(0, dotIdx > 0 ? dotIdx : inp.value.length);
}

function cancelLightboxTitleEdit() {
    document.getElementById('lb-info-title-editor')?.classList.add('hidden');
}

async function saveLightboxTitleEdit() {
    const item = currentGalleryItems[currentLightboxIndex];
    const inp = document.getElementById('lb-info-title-input');
    const newName = (inp?.value || '').trim();
    if (!item || !newName) { cancelLightboxTitleEdit(); return; }
    const res = await fetch('/api/media/rename', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ source_path: item.source_path, new_name: newName })
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        showAppToast(err.detail || 'Impossible de renommer ce fichier.', 'error');
        return;
    }
    const data = await res.json();
    item.dest_path = data.dest_path;
    cancelLightboxTitleEdit();
    await loadLightboxMetadataInfo();
    refreshActiveMediaView();
}

let lbCalViewYear = 2026;
let lbCalViewMonth = 0;
let lbCalSelectedDate = '';

function renderLightboxCalendar() {
    const labelEl = document.getElementById('lb-cal-month-label');
    const gridEl = document.getElementById('lb-cal-days-grid');
    if (!labelEl || !gridEl) return;
    const monthDate = new Date(lbCalViewYear, lbCalViewMonth, 1);
    labelEl.textContent = monthDate.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });

    const startOffset = (monthDate.getDay() + 6) % 7; // Lundi = 0
    const daysInMonth = new Date(lbCalViewYear, lbCalViewMonth + 1, 0).getDate();
    let html = '';
    for (let i = 0; i < startOffset; i++) {
        html += '<span></span>';
    }
    for (let day = 1; day <= daysInMonth; day++) {
        const iso = `${lbCalViewYear}-${String(lbCalViewMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const isSel = iso === lbCalSelectedDate;
        const cls = isSel
            ? 'bg-white text-[#1E1E1E] font-bold'
            : 'text-white/80 hover:bg-white/20';
        html += `<button type="button" onclick="selectLightboxCalDay('${iso}')" class="w-6 h-6 mx-auto rounded-full flex items-center justify-center transition ${cls}">${day}</button>`;
    }
    gridEl.innerHTML = html;
}

function changeLightboxCalMonth(delta) {
    lbCalViewMonth += delta;
    if (lbCalViewMonth < 0) { lbCalViewMonth = 11; lbCalViewYear -= 1; }
    else if (lbCalViewMonth > 11) { lbCalViewMonth = 0; lbCalViewYear += 1; }
    renderLightboxCalendar();
}

function selectLightboxCalDay(isoDate) {
    lbCalSelectedDate = isoDate;
    const inp = document.getElementById('lb-info-date-input');
    if (inp) {
        const timePart = (inp.value && inp.value.includes('T')) ? inp.value.split('T')[1] : '12:00:00';
        inp.value = `${isoDate}T${timePart}`;
    }
    renderLightboxCalendar();
}

function toggleLightboxCalendarPopup() {
    const pop = document.getElementById('lb-cal-popover');
    const inp = document.getElementById('lb-info-date-input');
    if (!pop) return;
    if (!pop.classList.contains('hidden')) {
        pop.classList.add('hidden');
        return;
    }
    const raw = (inp?.value || window._lbCurrentInspectData?.datetime_local_iso || '').trim();
    const baseDate = raw ? new Date(raw) : new Date();
    const validDate = isNaN(baseDate.getTime()) ? new Date() : baseDate;
    lbCalViewYear = validDate.getFullYear();
    lbCalViewMonth = validDate.getMonth();
    lbCalSelectedDate = `${lbCalViewYear}-${String(lbCalViewMonth + 1).padStart(2, '0')}-${String(validDate.getDate()).padStart(2, '0')}`;
    renderLightboxCalendar();
    pop.classList.remove('hidden');
}

function _setLightboxUtcSelectValue(offsetStr, labelStr) {
    const tzSel = document.getElementById('lb-info-tz-select');
    if (!tzSel || !offsetStr) return;
    if (!Array.from(tzSel.options).some(o => o.value === offsetStr)) {
        const opt = document.createElement('option');
        opt.value = offsetStr;
        opt.textContent = labelStr || `UTC${offsetStr}`;
        tzSel.appendChild(opt);
    }
    tzSel.value = offsetStr;
}

function toggleLightboxDateEdit() {
    const editor = document.getElementById('lb-info-date-editor');
    const dateInp = document.getElementById('lb-info-date-only-input');
    const timeInp = document.getElementById('lb-info-time-only-input');
    if (!editor || !dateInp || !timeInp) return;
    if (!editor.classList.contains('hidden')) {
        cancelLightboxDateEdit();
        return;
    }
    const iso = (window._lbCurrentInspectData?.datetime_local_iso || '').trim();
    const [dPart, tPart] = iso.includes('T') ? iso.split('T') : ['', ''];
    dateInp.value = dPart || '';
    timeInp.value = tPart ? tPart.slice(0, 8) : '12:00:00';
    _setLightboxUtcSelectValue(
        window._lbCurrentInspectData?.file_utc_offset || '+01:00',
        window._lbCurrentInspectData?.utc_offset_label
    );
    editor.classList.remove('hidden');
    dateInp.focus();
}

function cancelLightboxDateEdit() {
    document.getElementById('lb-info-date-editor')?.classList.add('hidden');
}

async function saveLightboxDateEdit() {
    const item = currentGalleryItems[currentLightboxIndex];
    const dateInp = document.getElementById('lb-info-date-only-input');
    const timeInp = document.getElementById('lb-info-time-only-input');
    const tzSel = document.getElementById('lb-info-tz-select');
    const dVal = (dateInp?.value || '').trim();
    const tRaw = (timeInp?.value || '12:00:00').trim();
    const tVal = tRaw.length === 5 ? `${tRaw}:00` : tRaw;
    const dtVal = dVal ? `${dVal}T${tVal}` : '';
    if (!item || !dtVal) { cancelLightboxDateEdit(); return; }
    const res = await fetch('/api/metadata/batch_update', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
            source_paths: [item.source_path],
            start_datetime_iso: dtVal,
            utc_offset: tzSel?.value || null
        })
    });
    if (!res.ok) {
        showAppToast('Impossible de mettre à jour la date.', 'error');
        return;
    }
    cancelLightboxDateEdit();
    await loadLightboxMetadataInfo();
    refreshActiveMediaView();
}

function toggleLightboxNoteEdit() {
    const editor = document.getElementById('lb-info-note-editor');
    const inp = document.getElementById('lb-info-note-input');
    if (!editor || !inp) return;
    if (!editor.classList.contains('hidden')) {
        cancelLightboxNoteEdit();
        return;
    }
    inp.value = window._lbCurrentInspectData?.description || '';
    editor.classList.remove('hidden');
    inp.focus();
}

function cancelLightboxNoteEdit() {
    document.getElementById('lb-info-note-editor')?.classList.add('hidden');
}

async function saveLightboxNoteEdit() {
    const item = currentGalleryItems[currentLightboxIndex];
    const inp = document.getElementById('lb-info-note-input');
    if (!item || !inp) { cancelLightboxNoteEdit(); return; }
    const res = await fetch('/api/metadata/batch_update', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ source_paths: [item.source_path], description: inp.value.trim() })
    });
    if (!res.ok) {
        showAppToast("Impossible d'enregistrer la note.", 'error');
        return;
    }
    cancelLightboxNoteEdit();
    await loadLightboxMetadataInfo();
}

let _lbInfoReqSeq = 0;
let _lbInfoAbortCtrl = null;
const _lbCityCache = new Map();

async function resolveLightboxPlaceCity(lat, lon, reqSeq, prefilledCity = '', prefilledLabel = '') {
    const placeEl = document.getElementById('lb-info-place-title');
    if (!placeEl) return;
    const key = `${Number(lat).toFixed(2)},${Number(lon).toFixed(2)}`;
    if (prefilledCity) {
        _lbCityCache.set(key, { city: prefilledCity, label: prefilledLabel || prefilledCity });
        return;
    }
    const cached = _lbCityCache.get(key);
    if (cached) {
        placeEl.textContent = cached.city || cached.label || 'Lieu inconnu';
        placeEl.title = cached.label || cached.city || '';
        return;
    }
    try {
        const res = await fetch(`/api/map/reverse?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`, {
            signal: _lbInfoAbortCtrl ? _lbInfoAbortCtrl.signal : undefined
        });
        if (reqSeq !== _lbInfoReqSeq) return;
        if (!res.ok) {
            placeEl.textContent = 'Lieu inconnu';
            return;
        }
        const geo = await res.json();
        if (reqSeq !== _lbInfoReqSeq) return;
        const city = (geo.city || '').trim();
        const label = (geo.label || city || 'Lieu inconnu').trim();
        const text = city || label || 'Lieu inconnu';
        placeEl.textContent = text;
        placeEl.title = label;
        if (city) {
            _lbCityCache.set(key, { city, label });
        }
    } catch (e) {
        if (e && e.name === 'AbortError') return;
        if (reqSeq === _lbInfoReqSeq) placeEl.textContent = 'Lieu inconnu';
    }
}

async function loadLightboxMetadataInfo() {
    const item = currentGalleryItems[currentLightboxIndex];
    if (!item) return;
    const reqSeq = ++_lbInfoReqSeq;
    if (_lbInfoAbortCtrl) _lbInfoAbortCtrl.abort();
    _lbInfoAbortCtrl = new AbortController();

    cancelLightboxTitleEdit();
    cancelLightboxDateEdit();
    cancelLightboxNoteEdit();

    const rawDest = (item.dest_path || item.source_path || '').replace(/\\/g, '/');
    document.getElementById('lb-info-filename').textContent = rawDest.split('/').pop() || 'Média';
    document.getElementById('lb-info-dims').textContent = 'Chargement...';
    document.getElementById('lb-info-size').textContent = '';
    document.getElementById('lb-info-date').textContent = '...';
    document.getElementById('lb-info-weekday').textContent = '';
    document.getElementById('lb-info-time').textContent = '';
    document.getElementById('lb-info-camera').textContent = '';
    document.getElementById('lb-info-lens').textContent = '';
    document.getElementById('lb-info-faces-card')?.classList.add('hidden');
    document.getElementById('lb-info-cats-card')?.classList.add('hidden');
    document.getElementById('lb-info-map-card')?.classList.add('hidden');
    const pathPillPre = document.getElementById('lb-info-path-pill');
    if (pathPillPre) {
        pathPillPre.textContent = rawDest;
        pathPillPre.title = rawDest;
    }

    let res;
    try {
        res = await fetch(`/api/metadata/inspect?source_path=${encodeURIComponent(item.source_path)}`, {
            signal: _lbInfoAbortCtrl.signal
        });
    } catch (e) {
        if (e && e.name === 'AbortError') return;
        return;
    }
    if (reqSeq !== _lbInfoReqSeq) return;
    if (!res.ok) {
        document.getElementById('lb-info-dims').textContent = 'Métadonnées indisponibles';
        document.getElementById('lb-info-date').textContent = 'Date inconnue';
        return;
    }
    const d = await res.json();
    if (reqSeq !== _lbInfoReqSeq || currentGalleryItems[currentLightboxIndex]?.source_path !== item.source_path) return;
    window._lbCurrentInspectData = d;

    const fname = (d.dest_path || '').split(/[\\/]/).pop() || 'Média';
    document.getElementById('lb-info-filename').textContent = fname;

    // Dimensions & Mégapixels (avec repli sur l'élément média chargé)
    let w = Number(d.width || 0);
    let h = Number(d.height || 0);
    if (!w || !h) {
        const imgEl = document.getElementById('lb-img');
        const vidEl = document.getElementById('lb-video');
        if (imgEl && !imgEl.classList.contains('hidden') && imgEl.naturalWidth && imgEl.naturalHeight) {
            w = imgEl.naturalWidth;
            h = imgEl.naturalHeight;
        } else if (vidEl && !vidEl.classList.contains('hidden') && vidEl.videoWidth && vidEl.videoHeight) {
            w = vidEl.videoWidth;
            h = vidEl.videoHeight;
        }
    }
    if (w > 0 && h > 0) {
        const rawMpx = (w * h) / 1000000;
        const mpxLabel = rawMpx >= 1 ? `${Math.round(rawMpx)} Mpx` : `${rawMpx.toFixed(1).replace('.', ',')} Mpx`;
        document.getElementById('lb-info-dims').textContent = `${mpxLabel} • ${w} × ${h}`;
    } else {
        document.getElementById('lb-info-dims').textContent = 'Dimensions inconnues';
    }

    // Jour, Heure, UTC et Date complète (UTC original du fichier, ou fuseau configuré si absent)
    const utcEl = document.getElementById('lb-info-utc');
    if (utcEl) utcEl.textContent = d.utc_offset_label || 'UTC';
    const defTimeEl = document.getElementById('lb-info-default-time');
    if (defTimeEl) {
        defTimeEl.textContent = d.default_tz_time_label || '';
        defTimeEl.classList.toggle('hidden', !d.default_tz_time_label);
    }
    if (d.file_utc_offset) _setLightboxUtcSelectValue(d.file_utc_offset, d.utc_offset_label);
    if (d.timestamp && d.timestamp > 0) {
        const dt = d.datetime_local_iso ? new Date(d.datetime_local_iso) : new Date(d.timestamp * 1000);
        const wd = dt.toLocaleDateString('fr-FR', { weekday: 'long' });
        document.getElementById('lb-info-weekday').textContent = wd.charAt(0).toUpperCase() + wd.slice(1);
        document.getElementById('lb-info-time').textContent = dt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }).replace(':', 'h');
        document.getElementById('lb-info-date').textContent = dt.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
    } else {
        document.getElementById('lb-info-weekday').textContent = '';
        document.getElementById('lb-info-time').textContent = '';
        document.getElementById('lb-info-date').textContent = 'Date inconnue';
    }

    // Appareil & Paramètres optiques EXIF
    document.getElementById('lb-info-camera').textContent = d.camera_model || 'Appareil standard';
    document.getElementById('lb-info-lens').textContent = d.lens_specs || '';

    // Taille en Mo avec virgule française + détails EXIF supplémentaires
    const mb = d.file_size ? (d.file_size / (1024 * 1024)).toFixed(2).replace('.', ',') + ' Mo' : '0,00 Mo';
    document.getElementById('lb-info-size').textContent = mb;
    const extMatch = (d.dest_path || '').match(/\.([a-zA-Z0-9]+)$/);
    const fmtEl = document.getElementById('lb-info-format');
    if (fmtEl) fmtEl.textContent = extMatch ? `Format : ${extMatch[1].toUpperCase()}` : '';
    const isoEl = document.getElementById('lb-info-iso-date');
    if (isoEl) isoEl.textContent = d.datetime_local_iso ? `Horodatage : ${d.datetime_local_iso.replace('T', ' ')}` : '';

    // Carte Album : 1er album affiché + flèche si multi-albums + album principal / sous-album cliquables
    if (currentGalleryItems[currentLightboxIndex]) {
        currentGalleryItems[currentLightboxIndex].album_name = d.album_name || '';
    }
    const albumsListEl = document.getElementById('lb-info-albums-list');
    if (albumsListEl) {
        const albumsList = (Array.isArray(d.albums) && d.albums.length > 0)
            ? d.albums
            : (d.album_name
                ? d.album_name.split(',').map(s => s.trim()).filter(Boolean).map(name => ({
                    name,
                    display_name: name.split('/').pop() || name,
                    cover_path: d.dest_path || '',
                    count: d.album_count || 1
                }))
                : []);
        if (albumsList.length > 0) {
            const extraAlbums = albumsList.slice(1);
            const expandBtnHtml = extraAlbums.length > 0
                ? `<button type="button" id="lb-albums-expand-btn" onclick="toggleLightboxExtraAlbums()"
                           aria-expanded="false"
                           title="Afficher ${extraAlbums.length} autre${extraAlbums.length > 1 ? 's' : ''} album${extraAlbums.length > 1 ? 's' : ''}"
                           class="shrink-0 w-6 h-6 rounded-full bg-white/10 hover:bg-white/20 text-white/75 hover:text-white flex items-center justify-center transition cursor-pointer">
                       <svg id="lb-albums-expand-chevron" class="w-3.5 h-3.5 transition-transform duration-200" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                           <polyline points="6 9 12 15 18 9"/>
                       </svg>
                   </button>`
                : '';
            const firstHtml = _renderLightboxAlbumRowHtml(albumsList[0], expandBtnHtml);
            const extraHtml = extraAlbums.length > 0
                ? `<div id="lb-info-albums-extra" class="hidden space-y-1.5 pt-1 border-t border-white/10">
                       ${extraAlbums.map(a => _renderLightboxAlbumRowHtml(a)).join('')}
                   </div>`
                : '';
            albumsListEl.innerHTML = firstHtml + extraHtml;
        } else {
            albumsListEl.innerHTML = `
                <button type="button" onclick="openLightboxAlbumsEditor()"
                        class="w-full text-left text-[11px] font-medium text-white/60 hover:text-white transition cursor-pointer">
                    Ajouter à un album
                </button>
            `;
        }
    }

    // Carte Personnes + Carte Catégories + Bouton flottant "Analyser le média"
    const facesCard = document.getElementById('lb-info-faces-card');
    const catsCard = document.getElementById('lb-info-cats-card');
    const analyzeBtn = document.getElementById('lb-info-analyze-btn');
    const facesList = d.faces || [];
    const catsList = d.smart_categories || [];

    if (facesList.length > 0) {
        if (facesCard) facesCard.classList.remove('hidden');
        const seenPersons = new Set();
        const seenNamed = new Set();
        const uniquePeople = [];
        facesList.forEach(f => {
            const pKey = f.person_id ? `p:${f.person_id}` : `f:${f.face_id}`;
            if (seenPersons.has(pKey)) return;
            const nm = String(f.name || '').trim();
            const nmLow = nm.toLowerCase();
            if (nm && nmLow !== 'inconnu') {
                if (seenNamed.has(nmLow)) return;
                seenNamed.add(nmLow);
            }
            seenPersons.add(pKey);
            uniquePeople.push(f);
        });
        const facesHtml = uniquePeople.map(f => {
            const thumb = f.person_thumb_path || f.thumb_path || '';
            const dispName = String(f.name || 'Inconnu')
                .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            return `
            <div onclick="if(${f.person_id || 0}) { closeLightbox(); switchTab('faces'); openTimeline(${f.person_id}); }"
                 class="flex flex-col items-center cursor-pointer group">
                <img src="/media?path=${encodeURIComponent(thumb)}" loading="lazy" decoding="async"
                     class="w-11 h-11 rounded-full object-cover bg-black/20 shadow-sm group-hover:scale-105 transition"/>
                <span class="text-[9px] font-extrabold mt-1 max-w-[52px] truncate">${dispName}</span>
            </div>
        `;
        }).join('');
        document.getElementById('lb-info-faces-list').innerHTML = facesHtml;
    } else {
        if (facesCard) facesCard.classList.add('hidden');
        document.getElementById('lb-info-faces-list').innerHTML = '';
    }

    if (catsList.length > 0) {
        if (catsCard) catsCard.classList.remove('hidden');
        const catsHtml = catsList.map(c => `
            <button type="button" onclick="openLightboxSmartCategory(${c.category_id})"
                    class="px-2.5 py-0.5 rounded-full bg-white/15 hover:bg-white/25 text-[10px] font-semibold text-white/90 hover:text-white transition cursor-pointer"
                    title="Ouvrir la catégorie ${_escTileText(c.name || '')}">${_escTileText(c.name || '')}</button>
        `).join('');
        const catsEl = document.getElementById('lb-info-cats-list');
        if (catsEl) catsEl.innerHTML = catsHtml;
    } else {
        if (catsCard) catsCard.classList.add('hidden');
        const catsEl = document.getElementById('lb-info-cats-list');
        if (catsEl) catsEl.innerHTML = '';
    }

    if (analyzeBtn) {
        analyzeBtn.classList.remove('hidden');
    }

    // Carte Lieu & Mini-Carte Leaflet (masquée si aucune coordonnée -> bouton "Ajouter un lieu")
    const mapCard = document.getElementById('lb-info-map-card');
    const mapEmpty = document.getElementById('lb-info-map-empty');
    const mapBox = document.getElementById('lb-mini-map');
    const mapsBtn = document.getElementById('lb-open-maps-btn');
    if (d.latitude && d.longitude && (d.latitude !== 0 || d.longitude !== 0)) {
        if (mapCard) mapCard.classList.remove('hidden');
        if (mapEmpty) mapEmpty.classList.add('hidden');
        const lat = Number(d.latitude);
        const lon = Number(d.longitude);
        const placeEl = document.getElementById('lb-info-place-title');
        const initialCity = (d.location_city || '').trim();
        if (placeEl) {
            placeEl.textContent = initialCity || 'Localisation...';
            placeEl.title = (d.location_label || initialCity || '');
        }
        resolveLightboxPlaceCity(lat, lon, reqSeq, initialCity, d.location_label || '');
        if (mapsBtn) {
            if (typeof isOnlineMapEnabled === 'function' ? !isOnlineMapEnabled() : (typeof isOfflineModeEnabled === 'function' && isOfflineModeEnabled())) {
                mapsBtn.classList.add('hidden');
            } else {
                mapsBtn.href = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`;
                mapsBtn.classList.remove('hidden');
            }
        }
        mapBox.innerHTML = `<div id="lb-leaflet-inner" class="w-full h-full"></div>`;
        setTimeout(() => {
            if (reqSeq !== _lbInfoReqSeq) return;
            const inner = document.getElementById('lb-leaflet-inner');
            if (!inner) return;
            if (lbMiniMap) {
                lbMiniMap = (typeof phototoDetachMap === 'function') ? phototoDetachMap(lbMiniMap) : (lbMiniMap.remove(), null);
            }
            lbMiniMap = new L.Map('lb-leaflet-inner', { zoomControl: false, attributionControl: false }).setView([d.latitude, d.longitude], 12);
            phototoAttachMapBaseLayers(lbMiniMap, { interactive: false });
            const markerIcon = typeof phototoCreateModernMarkerIcon === 'function' ? phototoCreateModernMarkerIcon() : undefined;
            new L.Marker([d.latitude, d.longitude], markerIcon ? { icon: markerIcon } : {}).addTo(lbMiniMap);
        }, 80);
    } else {
        if (mapCard) mapCard.classList.add('hidden');
        if (mapEmpty) mapEmpty.classList.remove('hidden');
        if (mapsBtn) mapsBtn.classList.add('hidden');
        if (lbMiniMap) {
            lbMiniMap = (typeof phototoDetachMap === 'function') ? phototoDetachMap(lbMiniMap) : (lbMiniMap.remove(), null);
        }
        mapBox.innerHTML = '';
    }

    // Carte Note
    cancelLightboxNoteEdit();
    const hasNote = !!(d.description && d.description.trim());
    document.getElementById('lb-info-note').textContent = hasNote ? d.description : 'Ajouter une note...';
    document.getElementById('lb-info-note-edit-btn')?.classList.toggle('hidden', !hasNote);

    // Pilule du chemin complet en bas
    const cleanPath = (d.dest_path || '').replace(/\\/g, '/');
    const pathPill = document.getElementById('lb-info-path-pill');
    pathPill.textContent = cleanPath;
    pathPill.title = cleanPath;
}

let lbAnalyzeVisualCandidates = [];
let lbAnalyzeSelectedSet = new Set();
let lbAnalyzeBatchItems = null;

function _syncAnalyzeModalControlsVisibility(isMultiBatch) {
    const validateBtn = document.getElementById('lb-analyze-validate-btn');
    const redoBtn = document.getElementById('lb-analyze-redo-visual-btn');
    const customRow = document.getElementById('lb-analyze-custom-cat-row');
    if (validateBtn) validateBtn.classList.toggle('hidden', !!isMultiBatch);
    if (redoBtn) redoBtn.classList.toggle('hidden', !!isMultiBatch);
    if (customRow) customRow.classList.toggle('hidden', !!isMultiBatch);
}

function openBatchAnalyzeModal() {
    const items = getSelectedGalleryItems();
    if (!items.length) return;
    lbAnalyzeBatchItems = items;
    const isMulti = items.length > 1;
    const titleEl = document.getElementById('lb-analyze-title');
    const subEl = document.getElementById('lb-analyze-subtitle');
    if (titleEl) titleEl.textContent = isMulti ? `Analyser la sélection (${items.length})` : 'Analyser le média';
    if (subEl) {
        subEl.textContent = isMulti
            ? `Choisissez le type d'analyse à exécuter sur les ${items.length} médias sélectionnés :`
            : "Choisissez le type d'analyse à exécuter uniquement sur ce média :";
    }
    _syncAnalyzeModalControlsVisibility(isMulti);
    document.getElementById('lb-analyze-choice')?.classList.remove('hidden');
    document.getElementById('lb-analyze-loading')?.classList.add('hidden');
    document.getElementById('lb-analyze-results')?.classList.add('hidden');
    document.getElementById('lb-analyze-modal')?.classList.remove('hidden');
}

function openLightboxAnalyzeModal() {
    const modal = document.getElementById('lb-analyze-modal');
    if (!modal) return;
    lbAnalyzeBatchItems = null;
    const titleEl = document.getElementById('lb-analyze-title');
    const subEl = document.getElementById('lb-analyze-subtitle');
    if (titleEl) titleEl.textContent = 'Analyser le média';
    if (subEl) subEl.textContent = "Choisissez le type d'analyse à exécuter uniquement sur ce média :";
    _syncAnalyzeModalControlsVisibility(false);
    document.getElementById('lb-analyze-choice')?.classList.remove('hidden');
    document.getElementById('lb-analyze-loading')?.classList.add('hidden');
    document.getElementById('lb-analyze-results')?.classList.add('hidden');
    modal.classList.remove('hidden');
}

function closeLightboxAnalyzeModal() {
    lbAnalyzeBatchItems = null;
    document.getElementById('lb-analyze-modal')?.classList.add('hidden');
}

function _renderAnalyzeVisualChips() {
    const body = document.getElementById('lb-analyze-visual-body');
    if (!body) return;
    if (!lbAnalyzeVisualCandidates.length) {
        body.innerHTML = `<div class="text-[11px] text-white/55">Aucun élément visuel détecté automatiquement.</div>`;
        return;
    }
    body.innerHTML = lbAnalyzeVisualCandidates.map((c, idx) => {
        const active = lbAnalyzeSelectedSet.has(idx);
        const cls = active
            ? 'bg-white text-[#1E1E1E] border-white font-bold'
            : 'bg-white/10 text-white/80 border-white/15 hover:bg-white/20';
        const pct = c.percent ? ` <span class="opacity-60">${c.percent}%</span>` : '';
        return `<button type="button" onclick="toggleAnalyzeCatChip(${idx})"
                        class="px-2.5 py-1 rounded-full border text-[11px] transition ${cls}">${_escTileText(c.name || '')}${pct}</button>`;
    }).join('');
}

function toggleAnalyzeCatChip(idx) {
    if (lbAnalyzeSelectedSet.has(idx)) lbAnalyzeSelectedSet.delete(idx);
    else lbAnalyzeSelectedSet.add(idx);
    _renderAnalyzeVisualChips();
}

function addCustomAnalyzeCategory() {
    const inp = document.getElementById('lb-analyze-custom-cat');
    const val = (inp?.value || '').trim();
    if (!val) return;
    const existingIdx = lbAnalyzeVisualCandidates.findIndex(c => c.name.toLowerCase() === val.toLowerCase());
    if (existingIdx >= 0) {
        lbAnalyzeSelectedSet.add(existingIdx);
    } else {
        lbAnalyzeVisualCandidates.unshift({ name: val, prompt: val, score: 1.0, percent: 100, already_assigned: true });
        const nextSet = new Set([0]);
        lbAnalyzeSelectedSet.forEach(i => nextSet.add(i + 1));
        lbAnalyzeSelectedSet = nextSet;
    }
    if (inp) inp.value = '';
    _renderAnalyzeVisualChips();
}

function _getAnalyzeTargetItem() {
    if (Array.isArray(lbAnalyzeBatchItems) && lbAnalyzeBatchItems.length === 1) {
        return lbAnalyzeBatchItems[0];
    }
    return currentGalleryItems[currentLightboxIndex] || null;
}

async function _runBatchMediaAnalysis(items, runFaces, runVisual, forceFaces = false) {
    document.getElementById('lb-analyze-modal')?.classList.remove('hidden');
    document.getElementById('lb-analyze-choice')?.classList.add('hidden');
    document.getElementById('lb-analyze-results')?.classList.add('hidden');
    document.getElementById('lb-analyze-loading')?.classList.remove('hidden');
    _syncAnalyzeModalControlsVisibility(true);

    const loadTxt = document.getElementById('lb-analyze-loading-text');
    let okCount = 0;
    let totalFaces = 0;
    let totalCatsApplied = 0;
    let errCount = 0;

    for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (loadTxt) loadTxt.textContent = `Analyse en cours : ${i + 1} / ${items.length}...`;
        try {
            const res = await fetch('/api/media/analyze_single', {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({
                    source_path: it.source_path,
                    run_faces: runFaces,
                    run_visual: runVisual,
                    force_faces: !!forceFaces
                })
            });
            if (!res.ok) {
                errCount++;
                continue;
            }
            const d = await res.json();
            okCount++;
            if (runFaces) {
                totalFaces += (d.faces || []).length;
            }
            if (runVisual && !d.visual_error) {
                const cands = d.visual_candidates || [];
                const chosen = cands.filter((c, idx) => c.already_assigned || (c.confident !== false && idx < 3));
                if (chosen.length > 0) {
                    await fetch('/api/media/apply_categories', {
                        method: 'POST',
                        headers: {'Content-Type': 'application/json'},
                        body: JSON.stringify({ source_path: it.source_path, categories: chosen })
                    });
                    totalCatsApplied++;
                }
            }
        } catch (e) {
            errCount++;
        }
    }

    if (loadTxt) loadTxt.textContent = 'Analyse du média en cours...';
    document.getElementById('lb-analyze-loading')?.classList.add('hidden');
    document.getElementById('lb-analyze-results')?.classList.remove('hidden');

    const facesSec = document.getElementById('lb-analyze-faces-section');
    const facesBody = document.getElementById('lb-analyze-faces-body');
    if (runFaces && facesSec && facesBody) {
        facesSec.classList.remove('hidden');
        facesBody.innerHTML = `<div class="text-xs text-white/80 bg-white/5 border border-white/10 rounded-xl px-3 py-2 w-full">✓ ${okCount}/${items.length} média(s) analysé(s) — <span class="font-bold text-white">${totalFaces}</span> visage(s) détecté(s).</div>`;
    } else if (facesSec) {
        facesSec.classList.add('hidden');
    }

    const visSec = document.getElementById('lb-analyze-visual-section');
    const visBody = document.getElementById('lb-analyze-visual-body');
    if (runVisual && visSec && visBody) {
        visSec.classList.remove('hidden');
        visBody.innerHTML = `<div class="text-xs text-white/80 bg-white/5 border border-white/10 rounded-xl px-3 py-2 w-full">✓ Catégories visuelles appliquées sur <span class="font-bold text-white">${totalCatsApplied}</span> / ${items.length} média(s).${errCount ? ` <span class="text-rose-300">(${errCount} erreur(s))</span>` : ''}</div>`;
    } else if (visSec) {
        visSec.classList.add('hidden');
    }

    await loadGalleryFilters();
    refreshActiveMediaView();
    loadStats();
}

async function runSingleMediaAnalysis(runFaces, runVisual, forceFaces = false) {
    if (Array.isArray(lbAnalyzeBatchItems) && lbAnalyzeBatchItems.length > 1) {
        await _runBatchMediaAnalysis(lbAnalyzeBatchItems, runFaces, runVisual, forceFaces);
        return;
    }
    const item = _getAnalyzeTargetItem();
    if (!item) return;

    _syncAnalyzeModalControlsVisibility(false);
    const loadTxt = document.getElementById('lb-analyze-loading-text');
    if (loadTxt) loadTxt.textContent = 'Analyse du média en cours...';

    document.getElementById('lb-analyze-modal')?.classList.remove('hidden');
    document.getElementById('lb-analyze-choice')?.classList.add('hidden');
    document.getElementById('lb-analyze-results')?.classList.add('hidden');
    document.getElementById('lb-analyze-loading')?.classList.remove('hidden');

    const res = await fetch('/api/media/analyze_single', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
            source_path: item.source_path,
            run_faces: runFaces,
            run_visual: runVisual,
            force_faces: !!forceFaces
        })
    });

    document.getElementById('lb-analyze-loading')?.classList.add('hidden');
    document.getElementById('lb-analyze-results')?.classList.remove('hidden');

    if (!res.ok) {
        showAppToast("Erreur lors de l'analyse du média.", 'error');
        closeLightboxAnalyzeModal();
        return;
    }
    const d = await res.json();

    const encDest = typeof encodeSafeArg === 'function' ? encodeSafeArg(item.dest_path || item.source_path || '') : encodeURIComponent(item.dest_path || item.source_path || '').replace(/'/g, '%27');
    const facesSec = document.getElementById('lb-analyze-faces-section');
    const facesBody = document.getElementById('lb-analyze-faces-body');
    if (runFaces && facesSec && facesBody) {
        facesSec.classList.remove('hidden');
        const fList = d.faces || [];
        if (d.faces_error) {
            facesBody.innerHTML = `<div class="text-[11px] text-red-300">Erreur détection : ${_escTileText(d.faces_error)}</div>`;
        } else if (fList.length > 0) {
            facesBody.innerHTML = fList.map(f => `
                <div onclick="closeLightboxAnalyzeModal(); openManualFaceModal('${encDest}');" class="flex flex-col items-center cursor-pointer group">
                    <img src="/media?path=${encodeURIComponent(f.thumb_path || '')}" loading="lazy" decoding="async" class="w-11 h-11 rounded-full object-cover bg-black/30 group-hover:scale-105 transition"/>
                    <span class="text-[10px] font-semibold mt-1 max-w-[60px] truncate">${_escTileText(f.name || 'Inconnu')}</span>
                </div>
            `).join('');
        } else {
            facesBody.innerHTML = `
                <div class="w-full flex items-center justify-between gap-2 bg-white/5 border border-white/10 rounded-xl px-3 py-2">
                    <span class="text-[11px] text-white/65">Aucun visage détecté</span>
                    <button type="button" onclick="closeLightboxAnalyzeModal(); openManualFaceModal('${encDest}');"
                            class="px-2.5 py-1 rounded-full bg-white/15 hover:bg-white/25 text-[10px] font-bold transition">
                        Sélectionner manuellement
                    </button>
                </div>`;
        }
    } else if (facesSec) {
        facesSec.classList.add('hidden');
    }

    const visSec = document.getElementById('lb-analyze-visual-section');
    if (runVisual && visSec) {
        visSec.classList.remove('hidden');
        lbAnalyzeVisualCandidates = d.visual_candidates || [];
        lbAnalyzeSelectedSet = new Set();
        lbAnalyzeVisualCandidates.forEach((c, idx) => {
            if (c.already_assigned || (c.confident !== false && idx < 3)) lbAnalyzeSelectedSet.add(idx);
        });
        if (d.visual_error) {
            const escErr = typeof escapeHtml === 'function' ? escapeHtml(d.visual_error) : String(d.visual_error).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
            document.getElementById('lb-analyze-visual-body').innerHTML = `<div class="text-[11px] text-red-300">Erreur analyse visuelle : ${escErr}</div>`;
        } else {
            _renderAnalyzeVisualChips();
        }
    } else if (visSec) {
        visSec.classList.add('hidden');
        lbAnalyzeVisualCandidates = [];
        lbAnalyzeSelectedSet = new Set();
    }

    const lbOpen = !document.getElementById('lightbox-modal')?.classList.contains('hidden');
    if (lbOpen) {
        await loadLightboxMetadataInfo();
    } else {
        await loadGalleryFilters();
        loadStats();
    }
}

async function confirmLightboxAnalyzeResults() {
    const item = _getAnalyzeTargetItem();
    if (!item) { closeLightboxAnalyzeModal(); return; }
    const visSec = document.getElementById('lb-analyze-visual-section');
    if (visSec && !visSec.classList.contains('hidden')) {
        const chosen = Array.from(lbAnalyzeSelectedSet)
            .map(idx => lbAnalyzeVisualCandidates[idx])
            .filter(Boolean);
        await fetch('/api/media/apply_categories', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({ source_path: item.source_path, categories: chosen })
        });
    }
    closeLightboxAnalyzeModal();
    const lbOpen = !document.getElementById('lightbox-modal')?.classList.contains('hidden');
    if (lbOpen) {
        await loadLightboxMetadataInfo();
    } else {
        await loadGalleryFilters();
        refreshActiveMediaView();
        loadStats();
    }
}

function openLightboxSmartCategory(categoryId) {
    if (!categoryId) return;
    closeLightbox();
    switchTab('types');
    openSingleCategoryView(categoryId);
}

function openLightboxCategoriesEditor() {
    const modal = document.getElementById('lb-analyze-modal');
    if (!modal) return;
    lbAnalyzeBatchItems = null;
    _syncAnalyzeModalControlsVisibility(false);
    const titleEl = document.getElementById('lb-analyze-title');
    if (titleEl) titleEl.textContent = 'Analyser le média';
    const d = window._lbCurrentInspectData || {};
    const suggestions = Array.isArray(d.visual_suggestions) ? d.visual_suggestions : [];
    const assigned = Array.isArray(d.smart_categories) ? d.smart_categories : [];
    const assignedMap = new Map();
    assigned.forEach(c => {
        const key = String(c.name || '').trim().toLowerCase();
        if (key && !assignedMap.has(key)) assignedMap.set(key, c);
    });

    const candidates = [];
    const seen = new Set();
    suggestions.forEach(s => {
        const key = String(s.name || '').trim().toLowerCase();
        if (!key || seen.has(key)) return;
        seen.add(key);
        candidates.push({
            ...s,
            already_assigned: assignedMap.has(key)
        });
    });

    const extraAssigned = [];
    assigned.forEach(c => {
        const key = String(c.name || '').trim().toLowerCase();
        if (!key || seen.has(key)) return;
        seen.add(key);
        const rawScore = Number(c.score);
        const score = Number.isFinite(rawScore) ? rawScore : 1.0;
        extraAssigned.push({
            name: c.name,
            prompt: c.name,
            score,
            percent: Math.round(score * 100),
            already_assigned: true,
            confident: true
        });
    });

    lbAnalyzeVisualCandidates = [...extraAssigned, ...candidates];
    lbAnalyzeSelectedSet = new Set();
    const hasAssigned = assignedMap.size > 0;
    lbAnalyzeVisualCandidates.forEach((c, idx) => {
        if (hasAssigned) {
            if (c.already_assigned) lbAnalyzeSelectedSet.add(idx);
        } else if (c.already_assigned || (c.confident !== false && idx < 3)) {
            lbAnalyzeSelectedSet.add(idx);
        }
    });

    document.getElementById('lb-analyze-choice')?.classList.add('hidden');
    document.getElementById('lb-analyze-loading')?.classList.add('hidden');
    document.getElementById('lb-analyze-faces-section')?.classList.add('hidden');
    document.getElementById('lb-analyze-visual-section')?.classList.remove('hidden');
    document.getElementById('lb-analyze-results')?.classList.remove('hidden');
    const customInp = document.getElementById('lb-analyze-custom-cat');
    if (customInp) customInp.value = '';
    _renderAnalyzeVisualChips();
    modal.classList.remove('hidden');
}

let lbFacesEditorPersons = [];

async function openLightboxFacesEditor() {
    const modal = document.getElementById('lb-faces-edit-modal');
    if (!modal) return;
    modal.classList.remove('hidden');
    const listEl = document.getElementById('lb-faces-edit-list');
    if (listEl) {
        listEl.innerHTML = `<div class="text-xs text-white/60 py-4 text-center">Chargement des personnes...</div>`;
    }
    try {
        const res = await fetch('/api/persons');
        if (res.ok) {
            const pData = await res.json();
            lbFacesEditorPersons = pData.persons || [];
        }
    } catch (e) {
        lbFacesEditorPersons = [];
    }
    renderLightboxFacesEditor();
}

function closeLightboxFacesEditor() {
    document.getElementById('lb-faces-edit-modal')?.classList.add('hidden');
}

function renderLightboxFacesEditor() {
    const listEl = document.getElementById('lb-faces-edit-list');
    if (!listEl) return;
    const d = window._lbCurrentInspectData || {};
    const faces = Array.isArray(d.faces) ? d.faces : [];
    if (!faces.length) {
        listEl.innerHTML = `<div class="text-xs text-white/60 py-4 text-center">Aucun visage enregistré sur ce média.</div>`;
        return;
    }

    const escHtml = s => String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const namedPersons = [];
    const seenNames = new Set();
    lbFacesEditorPersons.forEach(p => {
        const pname = String(p.name || '').trim();
        if (!pname || pname.toLowerCase() === 'inconnu') return;
        const low = pname.toLowerCase();
        if (seenNames.has(low)) return;
        seenNames.add(low);
        namedPersons.push(p);
    });
    const datalistHtml = `
        <datalist id="lb-faces-persons-datalist">
            ${namedPersons.map(p => `<option value="${escHtml(p.name)}"></option>`).join('')}
        </datalist>`;

    listEl.innerHTML = datalistHtml + faces.map(f => {
        const rawName = String(f.name || '').trim();
        const isUnknown = !rawName || rawName.toLowerCase() === 'inconnu';
        const knownOptions = lbFacesEditorPersons
            .filter(p => Number(p.person_id) !== Number(f.person_id))
            .map(p => {
                const label = p.name && p.name !== 'Inconnu' ? p.name : `Inconnu (#${p.person_id})`;
                return `<option value="${p.person_id}">${escHtml(label)}</option>`;
            }).join('');

        const displayHtml = isUnknown
            ? `<button type="button" onclick="startLightboxFaceNameEdit(${f.face_id})"
                       title="Cliquer pour nommer ce visage"
                       class="max-w-full text-left text-xs font-semibold italic text-white/65 hover:text-white underline decoration-dotted underline-offset-4 truncate transition cursor-pointer">
                   Inconnu
               </button>`
            : `<div class="flex items-center gap-1.5 min-w-0">
                   <span class="text-xs font-bold text-white truncate">${escHtml(rawName)}</span>
                   <button type="button" onclick="startLightboxFaceNameEdit(${f.face_id})"
                           title="Modifier le nom"
                           class="shrink-0 w-5 h-5 rounded-full hover:bg-white/20 text-white/55 hover:text-white flex items-center justify-center transition cursor-pointer">
                       <svg class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                           <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/>
                       </svg>
                   </button>
               </div>`;

        return `
            <div class="flex items-center gap-2.5 bg-white/5 border border-white/10 rounded-xl px-2.5 py-2">
                <img src="/media?path=${encodeURIComponent(f.thumb_path || '')}" loading="lazy" decoding="async"
                     class="w-10 h-10 rounded-full object-cover bg-black/30 shrink-0"/>
                <div class="flex-1 min-w-0">
                    <div id="lb-face-view-${f.face_id}" class="min-w-0">
                        ${displayHtml}
                    </div>
                    <div id="lb-face-editor-${f.face_id}" class="hidden space-y-1.5">
                        <div class="flex items-center gap-1">
                            <input id="lb-face-name-input-${f.face_id}" type="text" list="lb-faces-persons-datalist"
                                   value="${isUnknown ? '' : escHtml(rawName)}"
                                   placeholder="Nom de la personne..."
                                   onkeydown="if(event.key==='Enter'){event.preventDefault();submitLightboxFaceNameEdit(${f.face_id});}else if(event.key==='Escape'){event.stopPropagation();cancelLightboxFaceNameEdit(${f.face_id});}"
                                   class="flex-1 min-w-0 bg-black/45 border border-white/20 rounded-lg px-2 py-1 text-xs text-white placeholder-white/40 focus:outline-none focus:border-white/45"/>
                            <button type="button" onclick="submitLightboxFaceNameEdit(${f.face_id})" title="Valider"
                                    class="shrink-0 w-6 h-6 rounded-lg bg-white text-[#1E1E1E] hover:bg-white/90 text-[11px] font-bold flex items-center justify-center transition cursor-pointer">✓</button>
                            <button type="button" onclick="cancelLightboxFaceNameEdit(${f.face_id})" title="Annuler"
                                    class="shrink-0 w-6 h-6 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] flex items-center justify-center transition cursor-pointer">✕</button>
                        </div>
                        ${knownOptions ? `
                        <select onchange="changeLightboxFacePerson(${f.face_id}, this)"
                                class="w-full bg-black/45 border border-white/15 rounded-lg px-2 py-1 text-[11px] text-white/85 focus:outline-none focus:border-white/40 cursor-pointer">
                            <option value="">Ou choisir une personne existante...</option>
                            ${knownOptions}
                        </select>` : ''}
                    </div>
                </div>
                <button type="button" onclick="removeLightboxFace(${f.face_id})" title="Retirer ce visage"
                        class="w-7 h-7 rounded-full bg-red-500/15 hover:bg-red-500/35 text-red-300 flex items-center justify-center shrink-0 transition cursor-pointer">
                    <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                        <polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
                    </svg>
                </button>
            </div>
        `;
    }).join('');
}

function startLightboxFaceNameEdit(faceId) {
    const viewEl = document.getElementById(`lb-face-view-${faceId}`);
    const edEl = document.getElementById(`lb-face-editor-${faceId}`);
    const inpEl = document.getElementById(`lb-face-name-input-${faceId}`);
    if (viewEl) viewEl.classList.add('hidden');
    if (edEl) edEl.classList.remove('hidden');
    if (inpEl) {
        inpEl.focus();
        inpEl.select();
    }
}

function cancelLightboxFaceNameEdit(faceId) {
    const viewEl = document.getElementById(`lb-face-view-${faceId}`);
    const edEl = document.getElementById(`lb-face-editor-${faceId}`);
    if (edEl) edEl.classList.add('hidden');
    if (viewEl) viewEl.classList.remove('hidden');
}

async function _applyLightboxFaceReassign(payload) {
    const res = await fetch('/api/faces/reassign', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload)
    });
    if (!res.ok) {
        showAppToast('Impossible de modifier cette personne.', 'error');
        renderLightboxFacesEditor();
        return false;
    }
    try {
        const pRes = await fetch('/api/persons');
        if (pRes.ok) lbFacesEditorPersons = (await pRes.json()).persons || [];
    } catch (e) {}
    await loadLightboxMetadataInfo();
    renderLightboxFacesEditor();
    return true;
}

async function submitLightboxFaceNameEdit(faceId) {
    const inpEl = document.getElementById(`lb-face-name-input-${faceId}`);
    const newName = (inpEl?.value || '').trim();
    if (!newName) {
        cancelLightboxFaceNameEdit(faceId);
        return;
    }
    const faces = (window._lbCurrentInspectData && window._lbCurrentInspectData.faces) || [];
    const curFace = faces.find(f => Number(f.face_id) === Number(faceId));
    const curName = String(curFace?.name || '').trim();
    if (curName && curName.toLowerCase() !== 'inconnu' && curName === newName) {
        cancelLightboxFaceNameEdit(faceId);
        return;
    }

    const existing = lbFacesEditorPersons.find(
        p => p.name && p.name.trim().toLowerCase() === newName.toLowerCase() && p.name.trim().toLowerCase() !== 'inconnu'
    );
    const payload = existing
        ? { face_ids: [faceId], action: 'EXISTING_PERSON', target_person_id: Number(existing.person_id) }
        : { face_ids: [faceId], action: 'NEW_GROUP', new_group_name: newName };
    await _applyLightboxFaceReassign(payload);
}

async function changeLightboxFacePerson(faceId, selectEl) {
    const val = selectEl?.value;
    if (!val) return;
    await _applyLightboxFaceReassign({ face_ids: [faceId], action: 'EXISTING_PERSON', target_person_id: Number(val) });
}

async function removeLightboxFace(faceId) {
    const res = await fetch('/api/faces/reassign', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ face_ids: [faceId], action: 'IGNORE' })
    });
    if (!res.ok) {
        showAppToast('Impossible de supprimer ce visage.', 'error');
        return;
    }
    await loadLightboxMetadataInfo();
    const faces = (window._lbCurrentInspectData && window._lbCurrentInspectData.faces) || [];
    if (!faces.length) {
        closeLightboxFacesEditor();
    } else {
        renderLightboxFacesEditor();
    }
}

async function rerunLightboxFacesAnalysis() {
    closeLightboxFacesEditor();
    await runSingleMediaAnalysis(true, false, true);
}

function _renderLightboxAlbumRowHtml(a, rightControlHtml = '') {
    const escHtml = s => String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    const fullName = String(a.name || '');
    const parts = fullName.split('/').map(s => s.trim()).filter(Boolean);
    const isSubalbum = parts.length > 1;
    const primaryTitle = isSubalbum ? parts[parts.length - 1] : fullName;
    const parentPath = isSubalbum ? parts.slice(0, -1).join('/') : fullName;
    const parentLabel = isSubalbum ? parts.slice(0, -1).join(' / ') : '';
    const cnt = Number(a.count || 1);
    const coverThumb = a.cover_path
        ? `<img src="/thumb?path=${encodeURIComponent(a.cover_path)}" loading="lazy" decoding="async" class="w-10 h-10 rounded-xl object-cover bg-black/30 shrink-0 group-hover:scale-105 transition"/>`
        : `<div class="w-10 h-10 rounded-xl bg-black/30 flex items-center justify-center shrink-0 text-white/50">
               <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>
           </div>`;

    const countLabel = `${cnt} élément${cnt > 1 ? 's' : ''}`;
    const parentBadgeHtml = isSubalbum
        ? `<button type="button" data-album="${escHtml(parentPath)}" onclick="openLightboxAlbum(this.dataset.album)"
                   title="Ouvrir l'album principal ${escHtml(parentPath)}"
                   class="shrink min-w-0 max-w-[45%] px-1.5 py-0.5 rounded-full bg-white/15 hover:bg-white/25 text-[9px] font-semibold text-white/80 hover:text-white truncate transition cursor-pointer">
               ${escHtml(parentLabel)}
           </button>`
        : '';

    return `
        <div class="flex items-center gap-2.5 p-1.5 -mx-1.5 rounded-xl hover:bg-white/10 transition group">
            <button type="button" data-album="${escHtml(fullName)}" onclick="openLightboxAlbum(this.dataset.album)"
                    title="Ouvrir l'album ${escHtml(fullName)}"
                    class="shrink-0 cursor-pointer">
                ${coverThumb}
            </button>
            <div class="min-w-0 flex-1">
                <div class="flex items-center gap-1.5 min-w-0">
                    <button type="button" data-album="${escHtml(fullName)}" onclick="openLightboxAlbum(this.dataset.album)"
                            title="Ouvrir l'album ${escHtml(fullName)}"
                            class="min-w-0 truncate text-left text-xs font-bold group-hover:text-white hover:underline cursor-pointer">
                        ${escHtml(primaryTitle)}
                    </button>
                    ${parentBadgeHtml}
                </div>
                <button type="button" data-album="${escHtml(fullName)}" onclick="openLightboxAlbum(this.dataset.album)"
                        class="block w-full text-left text-[10px] font-medium text-white/60 truncate cursor-pointer">
                    ${countLabel}
                </button>
            </div>
            ${rightControlHtml}
        </div>
    `;
}

function toggleLightboxExtraAlbums() {
    const extraEl = document.getElementById('lb-info-albums-extra');
    const chevronEl = document.getElementById('lb-albums-expand-chevron');
    const btnEl = document.getElementById('lb-albums-expand-btn');
    if (!extraEl) return;
    const nowHidden = extraEl.classList.toggle('hidden');
    if (chevronEl) chevronEl.classList.toggle('rotate-180', !nowHidden);
    if (btnEl) btnEl.setAttribute('aria-expanded', nowHidden ? 'false' : 'true');
}

function openLightboxAlbum(albumName) {
    if (!albumName) return;
    closeLightbox();
    switchTab('albums');
    openSingleAlbumView(albumName);
}

let lbAlbumsEditorAll = [];
let lbAlbumsEditorExpanded = new Set();
let lbAlbumsEditorSortBy = 'date';
let lbAlbumsEditorSortDir = 'desc';

function _syncLightboxAlbumEditorSortUI() {
    const sel = document.getElementById('lb-albums-edit-sort-by');
    if (sel) sel.value = lbAlbumsEditorSortBy;
    _syncSortDirButtonUI(lbAlbumsEditorSortDir === 'asc', 'lb-albums-edit-sort-dir-btn', 'lb-albums-edit-sort-arrow');
}

function onChangeLightboxAlbumEditorSortBy() {
    const sel = document.getElementById('lb-albums-edit-sort-by');
    lbAlbumsEditorSortBy = sel ? sel.value : 'date';
    lbAlbumsEditorSortDir = lbAlbumsEditorSortBy === 'name' ? 'asc' : 'desc';
    _syncLightboxAlbumEditorSortUI();
    renderLightboxAlbumsEditor();
}

function toggleLightboxAlbumEditorSortDir() {
    lbAlbumsEditorSortDir = lbAlbumsEditorSortDir === 'asc' ? 'desc' : 'asc';
    _syncLightboxAlbumEditorSortUI();
    renderLightboxAlbumsEditor();
}

let lbAlbumsEditorSources = [];

function toggleLightboxAlbumCreateBox(forceShow = null) {
    const box = document.getElementById('lb-albums-edit-create-box');
    const errEl = document.getElementById('lb-albums-edit-create-error');
    if (!box) return;
    const shouldShow = forceShow === null ? box.classList.contains('hidden') : !!forceShow;
    box.classList.toggle('hidden', !shouldShow);
    if (errEl) {
        errEl.textContent = '';
        errEl.classList.add('hidden');
    }
    if (shouldShow) {
        _populateLightboxAlbumCreateSourceSelect();
        const nameInp = document.getElementById('lb-albums-edit-new-name');
        if (nameInp) {
            nameInp.value = '';
            setTimeout(() => nameInp.focus(), 30);
        }
    }
}

function _populateLightboxAlbumCreateSourceSelect() {
    const wrap = document.getElementById('lb-albums-edit-new-source-wrap');
    const sel = document.getElementById('lb-albums-edit-new-source');
    if (!wrap || !sel) return;
    if (lbAlbumsEditorSources.length <= 1) {
        wrap.classList.add('hidden');
        sel.innerHTML = '';
        return;
    }
    const prev = sel.value;
    const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    sel.innerHTML = lbAlbumsEditorSources.map(src => `<option value="${esc(src)}">${esc(src)}</option>`).join('');
    if (prev && lbAlbumsEditorSources.includes(prev)) sel.value = prev;
    wrap.classList.remove('hidden');
}

async function submitLightboxCreateAlbum() {
    const nameInp = document.getElementById('lb-albums-edit-new-name');
    const sourceSel = document.getElementById('lb-albums-edit-new-source');
    const errEl = document.getElementById('lb-albums-edit-create-error');
    const name = (nameInp?.value || '').trim();
    const sourceDir = (lbAlbumsEditorSources.length > 1 && sourceSel?.value) ? sourceSel.value : null;
    if (!name) {
        if (errEl) {
            errEl.textContent = "Veuillez saisir un nom d'album.";
            errEl.classList.remove('hidden');
        }
        return;
    }

    const res = await fetch('/api/albums/create', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ name, parent_id: null, source_dir: sourceDir })
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        if (errEl) {
            errEl.textContent = err.detail || "Impossible de créer l'album.";
            errEl.classList.remove('hidden');
        }
        return;
    }
    const created = await res.json();
    toggleLightboxAlbumCreateBox(false);
    const createdPath = created?.album?.full_path || name;
    await addLightboxMediaToAlbum(createdPath);
}

let lbAlbumsEditorCreatingParentId = null;
let lbAlbumsEditorQuery = '';

function onInputLightboxAlbumSearch(val) {
    lbAlbumsEditorQuery = String(val || '');
    renderLightboxAlbumsEditor();
}

let _albumsEditorBatchPaths = null;

function openBatchAlbumsEditor() {
    const paths = Array.from(selectedGalleryPaths);
    if (!paths.length) return;
    openLightboxAlbumsEditor(paths);
}

async function openLightboxAlbumsEditor(batchPaths = null) {
    const modal = document.getElementById('lb-albums-edit-modal');
    if (!modal) return;
    _albumsEditorBatchPaths = (Array.isArray(batchPaths) && batchPaths.length > 0) ? batchPaths.slice() : null;
    lbAlbumsEditorExpanded = new Set();
    lbAlbumsEditorCreatingParentId = null;
    lbAlbumsEditorQuery = '';
    _syncLightboxAlbumEditorSortUI();
    toggleLightboxAlbumCreateBox(false);
    const inp = document.getElementById('lb-albums-edit-input');
    if (inp) inp.value = '';
    modal.classList.remove('hidden');

    const curLbl = document.getElementById('lb-albums-edit-current-label');
    if (curLbl) curLbl.textContent = _albumsEditorBatchPaths ? 'Sélection' : 'Albums actuels';

    const curEl = document.getElementById('lb-albums-edit-current');
    if (curEl) curEl.innerHTML = `<div class="text-xs text-white/60 py-2 text-center">Chargement...</div>`;
    const curItem = _albumsEditorBatchPaths ? null : currentGalleryItems[currentLightboxIndex];
    const needsInspect = !!(curItem && (!window._lbCurrentInspectData || window._lbCurrentInspectData.source_path !== curItem.source_path));
    try {
        const [albRes, libRes, inspRes] = await Promise.all([
            fetch('/api/albums/list?flat=true'),
            fetch('/api/libraries').catch(() => null),
            needsInspect ? fetch(`/api/metadata/inspect?source_path=${encodeURIComponent(curItem.source_path)}`).catch(() => null) : Promise.resolve(null)
        ]);
        if (albRes.ok) {
            const data = await albRes.json();
            lbAlbumsEditorAll = data.all_albums || data.albums || [];
        }
        if (inspRes && inspRes.ok) {
            window._lbCurrentInspectData = await inspRes.json();
        }
        if (libRes && libRes.ok) {
            const libData = await libRes.json();
            const activeLib = (libData.libraries || {})[libData.active_library || ''] || {};
            const rawSources = Array.isArray(activeLib.source_paths) ? activeLib.source_paths : [];
            lbAlbumsEditorSources = [...new Set(rawSources.map(s => String(s || '').trim()).filter(Boolean))];
        } else {
            lbAlbumsEditorSources = [];
        }
    } catch (e) {
        lbAlbumsEditorAll = [];
        lbAlbumsEditorSources = [];
    }
    renderLightboxAlbumsEditor();
    setTimeout(() => inp && inp.focus(), 50);
}

function closeLightboxAlbumsEditor() {
    _albumsEditorBatchPaths = null;
    document.getElementById('lb-albums-edit-modal')?.classList.add('hidden');
}

function renderLightboxAlbumsEditor() {
    const curEl = document.getElementById('lb-albums-edit-current');
    const availEl = document.getElementById('lb-albums-edit-available');
    if (!curEl || !availEl) return;

    const isBatch = !!(_albumsEditorBatchPaths && _albumsEditorBatchPaths.length > 0);
    const d = window._lbCurrentInspectData || {};
    const assigned = isBatch ? [] : ((Array.isArray(d.albums) && d.albums.length > 0)
        ? d.albums
        : (d.album_name
            ? d.album_name.split(',').map(s => s.trim()).filter(Boolean).map(name => ({
                name,
                cover_path: d.dest_path || '',
                count: d.album_count || 1
            }))
            : []));
    const assignedNames = new Set(assigned.map(a => a.name));

    const escHtml = s => String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    if (isBatch) {
        const n = _albumsEditorBatchPaths.length;
        curEl.innerHTML = `<div class="text-[11px] text-white/75 py-1">${n} média${n > 1 ? 's' : ''} sélectionné${n > 1 ? 's' : ''} — choisissez un album ci-dessous.</div>`;
    } else if (assigned.length === 0) {
        curEl.innerHTML = `<div class="text-[11px] text-white/55 py-1">Ce média n'est dans aucun album.</div>`;
    } else {
        curEl.innerHTML = assigned.map((a, idx) => {
            const match = lbAlbumsEditorAll.find(x => x.full_path === a.name);
            const covPath = (match && match.cover_path) || a.cover_path || '';
            const isPrimary = idx === 0;
            const coverThumb = covPath
                ? `<img src="/thumb?path=${encodeURIComponent(covPath)}" loading="lazy" decoding="async" class="w-9 h-9 rounded-lg object-cover bg-black/30 shrink-0"/>`
                : `<div class="w-9 h-9 rounded-lg bg-black/30 flex items-center justify-center shrink-0 text-white/45 text-xs">📁</div>`;
            const starBtn = `<button type="button" data-album="${escHtml(a.name)}"
                       onclick="${isPrimary ? '' : 'setLightboxPrimaryAlbum(this.dataset.album)'}"
                       title="${isPrimary ? 'Album affiché en priorité sur ce média' : 'Afficher cet album en priorité sur ce média'}"
                       class="w-7 h-7 rounded-full ${isPrimary ? 'bg-amber-400/25 text-amber-300 cursor-default' : 'bg-white/10 hover:bg-white/20 text-white/60 hover:text-amber-300 cursor-pointer'} flex items-center justify-center text-xs shrink-0 transition">★</button>`;
            return `
                <div class="flex items-center gap-2.5 bg-white/5 border border-white/10 rounded-xl px-2.5 py-1.5">
                    ${coverThumb}
                    <div class="flex-1 min-w-0">
                        <div class="text-xs font-bold truncate">${escHtml(a.name)}</div>
                        <div class="text-[10px] text-white/55">${Number(a.count || 1)} élément${Number(a.count || 1) > 1 ? 's' : ''}</div>
                    </div>
                    ${starBtn}
                    <button type="button" data-album="${escHtml(a.name)}" onclick="removeLightboxMediaFromAlbum(this.dataset.album)"
                            title="Retirer de cet album"
                            class="w-7 h-7 rounded-full bg-red-500/15 hover:bg-red-500/35 text-red-300 flex items-center justify-center shrink-0 transition">
                        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                            <polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
                        </svg>
                    </button>
                </div>
            `;
        }).join('');
    }

    if (lbAlbumsEditorAll.length === 0) {
        availEl.innerHTML = `<div class="text-[11px] text-white/45 py-1">Aucun album existant.</div>`;
    } else {
        const allIds = new Set(lbAlbumsEditorAll.map(a => a.album_id));
        const byId = new Map(lbAlbumsEditorAll.map(a => [a.album_id, a]));
        const q = lbAlbumsEditorQuery.trim().toLowerCase();
        let sourceList = lbAlbumsEditorAll;
        const forceExpandIds = new Set();

        if (q) {
            const rawChildrenByParent = new Map();
            lbAlbumsEditorAll.forEach(a => {
                const pid = (a.parent_id != null && allIds.has(a.parent_id)) ? a.parent_id : null;
                if (!rawChildrenByParent.has(pid)) rawChildrenByParent.set(pid, []);
                rawChildrenByParent.get(pid).push(a);
            });
            const visibleIds = new Set();
            const addDescendants = (aid) => {
                (rawChildrenByParent.get(aid) || []).forEach(ch => {
                    visibleIds.add(ch.album_id);
                    addDescendants(ch.album_id);
                });
            };
            lbAlbumsEditorAll.forEach(a => {
                const hay = `${a.name || ''} ${a.full_path || ''}`.toLowerCase();
                if (hay.includes(q)) {
                    visibleIds.add(a.album_id);
                    addDescendants(a.album_id);
                    let pid = a.parent_id;
                    while (pid != null && byId.has(pid)) {
                        visibleIds.add(pid);
                        forceExpandIds.add(pid);
                        pid = byId.get(pid).parent_id;
                    }
                }
            });
            sourceList = lbAlbumsEditorAll.filter(a => visibleIds.has(a.album_id));
        }

        if (sourceList.length === 0) {
            availEl.innerHTML = `<div class="text-[11px] text-white/45 py-1">Aucun album ne correspond à « ${escHtml(lbAlbumsEditorQuery.trim())} ».</div>`;
        } else {
            const visibleSet = new Set(sourceList.map(a => a.album_id));
            const childrenByParent = new Map();
            sourceList.forEach(a => {
                const pid = (a.parent_id != null && visibleSet.has(a.parent_id)) ? a.parent_id : null;
                if (!childrenByParent.has(pid)) childrenByParent.set(pid, []);
                childrenByParent.get(pid).push(a);
            });
            childrenByParent.forEach((arr, pid) => {
                childrenByParent.set(pid, arr.sort((a, b) => _compareAlbumItems(a, b, lbAlbumsEditorSortBy, lbAlbumsEditorSortDir)));
            });
            const expandedSet = new Set([...lbAlbumsEditorExpanded, ...forceExpandIds]);
            availEl.innerHTML = _renderAlbumEditorTreeNodes(null, assignedNames, childrenByParent, escHtml, expandedSet);
        }
    }
    _populateLightboxAlbumCreateSourceSelect();
}

function _renderLightboxSubalbumCreateBoxHtml(parentId) {
    return `
        <div class="p-2 rounded-xl bg-black/35 border border-white/15 space-y-1.5">
            <div class="flex items-center gap-1.5">
                <input id="lb-albums-sub-create-input-${parentId}" type="text" placeholder="Nom du sous-album..."
                       onkeydown="if(event.key==='Enter'){event.preventDefault();submitLightboxSubalbumCreate(${parentId});}else if(event.key==='Escape'){event.stopPropagation();cancelLightboxSubalbumCreate();}"
                       class="flex-1 min-w-0 bg-black/45 border border-white/15 rounded-lg px-2 py-1 text-[11px] text-white placeholder-white/40 focus:outline-none focus:border-white/40"/>
                <button type="button" onclick="submitLightboxSubalbumCreate(${parentId})" title="Créer le sous-album"
                        class="w-6 h-6 rounded-lg bg-white text-[#1E1E1E] hover:bg-white/90 text-[11px] font-bold flex items-center justify-center shrink-0 transition cursor-pointer">✓</button>
                <button type="button" onclick="cancelLightboxSubalbumCreate()" title="Annuler"
                        class="w-6 h-6 rounded-lg bg-white/10 hover:bg-white/20 text-white/75 text-[10px] font-bold flex items-center justify-center shrink-0 transition cursor-pointer">✕</button>
            </div>
            <p id="lb-albums-sub-create-err-${parentId}" class="hidden text-[10px] text-red-300"></p>
        </div>
    `;
}

function _renderAlbumEditorTreeNodes(parentId, assignedNames, childrenByParent, escHtml, expandedSet = lbAlbumsEditorExpanded) {
    const list = childrenByParent.get(parentId) || [];
    if (list.length === 0) return '';
    return list.map(a => {
        const children = childrenByParent.get(a.album_id) || [];
        const hasChildren = children.length > 0;
        const isExpanded = expandedSet.has(a.album_id);
        const isCreatingHere = lbAlbumsEditorCreatingParentId === a.album_id;
        const isAssigned = assignedNames.has(a.full_path);
        const coverThumb = a.cover_path
            ? `<img src="/thumb?path=${encodeURIComponent(a.cover_path)}" loading="lazy" decoding="async" class="w-7 h-7 rounded-lg object-cover bg-black/30 shrink-0"/>`
            : `<div class="w-7 h-7 rounded-lg bg-black/30 flex items-center justify-center shrink-0 text-white/45 text-[10px]">📁</div>`;
        const sideActionBtn = hasChildren
            ? `<button type="button" onclick="toggleLightboxEditorSubalbums(${a.album_id})"
                       title="${isExpanded ? 'Masquer les sous-albums' : 'Afficher les sous-albums'}"
                       class="w-7 h-7 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10 text-white/75 hover:text-white flex items-center justify-center shrink-0 transition cursor-pointer">
                   <svg class="w-3.5 h-3.5 transition-transform duration-150 ${isExpanded ? 'rotate-90' : ''}" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                       <polyline points="9 18 15 12 9 6"/>
                   </svg>
               </button>`
            : `<button type="button" onclick="openLightboxSubalbumCreate(${a.album_id})"
                       title="Créer un sous-album"
                       class="w-7 h-7 rounded-lg bg-white/5 hover:bg-white/15 border border-white/10 text-white/75 hover:text-white flex items-center justify-center shrink-0 text-sm font-bold transition cursor-pointer">+</button>`;
        const rightMeta = isAssigned
            ? `<span class="text-[10px] font-bold text-emerald-300 shrink-0">✓</span>`
            : `<span class="text-[10px] text-white/55 shrink-0">${Number(a.count || 0)}</span>`;
        const actionBtn = isAssigned
            ? `<div class="flex-1 min-w-0 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-white/5 border border-white/10 text-left opacity-65">
                   <div class="flex items-center gap-2 min-w-0">
                       ${coverThumb}
                       <span class="text-xs font-medium truncate">${escHtml(a.name || a.full_path)}</span>
                   </div>
                   ${rightMeta}
               </div>`
            : `<button type="button" data-album="${escHtml(a.full_path)}" onclick="addLightboxMediaToAlbum(this.dataset.album)"
                       class="flex-1 min-w-0 flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-left transition cursor-pointer">
                   <div class="flex items-center gap-2 min-w-0">
                       ${coverThumb}
                       <span class="text-xs font-medium truncate">${escHtml(a.name || a.full_path)}</span>
                   </div>
                   ${rightMeta}
               </button>`;

        let subBlockHtml = '';
        if (hasChildren && isExpanded) {
            const subCreateFooter = isCreatingHere
                ? _renderLightboxSubalbumCreateBoxHtml(a.album_id)
                : `<button type="button" onclick="openLightboxSubalbumCreate(${a.album_id})"
                           class="w-full py-1 px-2.5 rounded-xl bg-white/5 hover:bg-white/15 border border-dashed border-white/15 text-[10px] font-semibold text-white/75 hover:text-white text-left transition cursor-pointer">
                       + Créer un sous-album
                   </button>`;
            subBlockHtml = `<div class="ml-3.5 pl-2 border-l border-white/10 space-y-1 mt-1">
                ${_renderAlbumEditorTreeNodes(a.album_id, assignedNames, childrenByParent, escHtml, expandedSet)}
                ${subCreateFooter}
            </div>`;
        } else if (!hasChildren && isCreatingHere) {
            subBlockHtml = `<div class="ml-3.5 pl-2 border-l border-white/10 space-y-1 mt-1">
                ${_renderLightboxSubalbumCreateBoxHtml(a.album_id)}
            </div>`;
        }

        return `
            <div>
                <div class="flex items-center gap-1.5">
                    ${actionBtn}
                    ${sideActionBtn}
                </div>
                ${subBlockHtml}
            </div>
        `;
    }).join('');
}

function openLightboxSubalbumCreate(parentId) {
    lbAlbumsEditorCreatingParentId = parentId;
    lbAlbumsEditorExpanded.add(parentId);
    renderLightboxAlbumsEditor();
    setTimeout(() => document.getElementById(`lb-albums-sub-create-input-${parentId}`)?.focus(), 30);
}

function cancelLightboxSubalbumCreate() {
    lbAlbumsEditorCreatingParentId = null;
    renderLightboxAlbumsEditor();
}

async function submitLightboxSubalbumCreate(parentId) {
    const inp = document.getElementById(`lb-albums-sub-create-input-${parentId}`);
    const errEl = document.getElementById(`lb-albums-sub-create-err-${parentId}`);
    const name = (inp?.value || '').trim();
    if (!name) {
        if (errEl) {
            errEl.textContent = 'Veuillez saisir un nom de sous-album.';
            errEl.classList.remove('hidden');
        }
        return;
    }

    const parentObj = lbAlbumsEditorAll.find(a => Number(a.album_id) === Number(parentId));
    const sourceDir = (parentObj && parentObj.source_dir) ? parentObj.source_dir : null;
    const res = await fetch('/api/albums/create', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ name, parent_id: parentId, source_dir: sourceDir })
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        if (errEl) {
            errEl.textContent = err.detail || 'Impossible de créer le sous-album.';
            errEl.classList.remove('hidden');
        }
        return;
    }
    const created = await res.json();
    lbAlbumsEditorCreatingParentId = null;
    lbAlbumsEditorExpanded.add(parentId);
    const createdPath = created?.album?.full_path;
    if (createdPath) {
        await addLightboxMediaToAlbum(createdPath);
    } else {
        await _refreshAfterLightboxAlbumChange();
    }
}

function toggleLightboxEditorSubalbums(albumId) {
    if (lbAlbumsEditorExpanded.has(albumId)) {
        lbAlbumsEditorExpanded.delete(albumId);
        if (lbAlbumsEditorCreatingParentId === albumId) lbAlbumsEditorCreatingParentId = null;
    } else {
        lbAlbumsEditorExpanded.add(albumId);
    }
    renderLightboxAlbumsEditor();
}

async function _refreshAfterLightboxAlbumChange() {
    try {
        const res = await fetch('/api/albums/list?flat=true');
        if (res.ok) {
            const data = await res.json();
            lbAlbumsEditorAll = data.all_albums || data.albums || [];
        }
    } catch (e) {}
    await loadLightboxMetadataInfo();
    const curItem = currentGalleryItems[currentLightboxIndex];
    if (curItem && window._lbCurrentInspectData && window._lbCurrentInspectData.source_path === curItem.source_path) {
        curItem.album_name = window._lbCurrentInspectData.album_name || '';
    }
    await loadGalleryFilters();
    if (currentTab === 'albums') {
        if (openedAlbumName) loadSingleAlbumItems(true);
        else loadAlbumsView();
    }
    renderLightboxAlbumsEditor();
}

async function addLightboxMediaToAlbum(albumName) {
    if (!albumName) return;
    if (_albumsEditorBatchPaths && _albumsEditorBatchPaths.length > 0) {
        const res = await fetch('/api/gallery/batch_action', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({
                source_paths: _albumsEditorBatchPaths,
                action: 'ALBUM_ADD',
                album_name: albumName
            })
        });
        if (!res.ok) {
            showAppToast("Impossible d'ajouter la sélection à cet album.", 'error');
            return;
        }
        closeLightboxAlbumsEditor();
        selectedGalleryPaths.clear();
        updateGalleryBatchBar();
        await loadGalleryFilters();
        refreshActiveMediaView();
        loadStats();
        return;
    }

    const item = currentGalleryItems[currentLightboxIndex];
    if (!item) return;
    const res = await fetch('/api/gallery/batch_action', {
        method: 'POST',
        headers: {'Content-Type':'application/json'},
        body: JSON.stringify({
            source_paths: [item.source_path],
            action: 'ALBUM_ADD',
            album_name: albumName
        })
    });
    if (!res.ok) {
        showAppToast("Impossible d'ajouter à cet album.", 'error');
        return;
    }
    await _refreshAfterLightboxAlbumChange();
}

async function removeLightboxMediaFromAlbum(albumName) {
    const item = currentGalleryItems[currentLightboxIndex];
    if (!item || !albumName) return;
    const res = await fetch('/api/gallery/batch_action', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
            source_paths: [item.source_path],
            action: 'ALBUM_REMOVE',
            album_name: albumName
        })
    });
    if (!res.ok) {
        showAppToast("Impossible de retirer de cet album.", 'error');
        return;
    }
    await _refreshAfterLightboxAlbumChange();
}

async function setLightboxPrimaryAlbum(albumName) {
    const item = currentGalleryItems[currentLightboxIndex];
    if (!item || !albumName) return;
    const res = await fetch('/api/gallery/batch_action', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
            source_paths: [item.source_path],
            action: 'ALBUM_SET_PRIMARY',
            album_name: albumName
        })
    });
    if (!res.ok) {
        showAppToast("Impossible de définir cet album comme principal.", 'error');
        return;
    }
    await _refreshAfterLightboxAlbumChange();
}

async function setLightboxMediaAsAlbumCover(albumId) {
    const d = window._lbCurrentInspectData || {};
    if (!albumId || !d.dest_path) return;
    const res = await fetch('/api/albums/set_cover', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ album_id: albumId, cover_path: d.dest_path })
    });
    if (!res.ok) {
        showAppToast("Impossible de modifier la couverture.", 'error');
        return;
    }
    await _refreshAfterLightboxAlbumChange();
}

// =========================================================================
// ÉDITION DÉDIÉE DE LA LOCALISATION (LIGHTBOX)
// =========================================================================
let lbLocationPickerMap = null;
let lbLocationPickerMarker = null;
let _lbLocationReqSeq = 0;

function _setLightboxLocationStatus(msg = '') {
    const el = document.getElementById('lb-location-status');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('hidden', !msg);
}

function _isValidLatLon(lat, lon) {
    return Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
}

async function _resolveLightboxPickerLabel(lat, lon) {
    const labelEl = document.getElementById('lb-location-resolved-label');
    if (!labelEl) return;
    const reqSeq = ++_lbLocationReqSeq;
    try {
        const res = await fetch(`/api/map/reverse?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`);
        if (reqSeq !== _lbLocationReqSeq) return;
        if (!res.ok) {
            labelEl.textContent = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
            return;
        }
        const geo = await res.json();
        if (reqSeq !== _lbLocationReqSeq) return;
        const city = (geo.city || '').trim();
        const label = (geo.label || city || '').trim();
        labelEl.textContent = label || `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
        labelEl.title = label;
        if (city) {
            const key = `${Number(lat).toFixed(2)},${Number(lon).toFixed(2)}`;
            _lbCityCache.set(key, { city, label: label || city });
        }
    } catch (e) {
        if (reqSeq === _lbLocationReqSeq) {
            labelEl.textContent = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
        }
    }
}

function _setLightboxLocationPin(lat, lon, resolveCity = true, customLabel = '') {
    if (!_isValidLatLon(lat, lon)) return;
    const latEl = document.getElementById('lb-location-lat');
    const lonEl = document.getElementById('lb-location-lon');
    const saveBtn = document.getElementById('lb-location-save-btn');
    const labelEl = document.getElementById('lb-location-resolved-label');
    if (latEl) latEl.value = lat.toFixed(6);
    if (lonEl) lonEl.value = lon.toFixed(6);
    if (saveBtn) saveBtn.disabled = false;
    _setLightboxLocationStatus('');

    if (lbLocationPickerMap) {
        if (lbLocationPickerMarker) {
            lbLocationPickerMarker.setLatLng([lat, lon]);
        } else {
            lbLocationPickerMarker = new L.Marker([lat, lon]).addTo(lbLocationPickerMap);
        }
        lbLocationPickerMap.setView([lat, lon], Math.max(lbLocationPickerMap.getZoom(), 13));
    }

    if (customLabel && labelEl) {
        labelEl.textContent = customLabel;
        labelEl.title = customLabel;
    } else if (labelEl && !resolveCity) {
        labelEl.textContent = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
    }
    if (resolveCity) {
        if (labelEl && !customLabel) labelEl.textContent = 'Localisation...';
        _resolveLightboxPickerLabel(lat, lon);
    }
}

function onInputLightboxLocationCoords() {
    const lat = parseFloat(document.getElementById('lb-location-lat')?.value || '');
    const lon = parseFloat(document.getElementById('lb-location-lon')?.value || '');
    if (!_isValidLatLon(lat, lon)) {
        const saveBtn = document.getElementById('lb-location-save-btn');
        if (saveBtn) saveBtn.disabled = true;
        return;
    }
    _setLightboxLocationPin(lat, lon, true);
}

async function openLightboxLocationEditor() {
    const modal = document.getElementById('lb-location-edit-modal');
    const curItem = currentGalleryItems[currentLightboxIndex];
    if (!modal || !curItem) return;

    const needsInspect = !window._lbCurrentInspectData || window._lbCurrentInspectData.source_path !== curItem.source_path;
    if (needsInspect) {
        try {
            const res = await fetch(`/api/metadata/inspect?source_path=${encodeURIComponent(curItem.source_path)}`);
            if (res.ok) window._lbCurrentInspectData = await res.json();
        } catch (e) {}
    }

    const d = window._lbCurrentInspectData || {};
    const lat = Number(d.latitude);
    const lon = Number(d.longitude);
    const hasCoords = _isValidLatLon(lat, lon) && (lat !== 0 || lon !== 0);

    const titleEl = document.getElementById('lb-location-modal-title');
    const searchEl = document.getElementById('lb-location-search-input');
    const latEl = document.getElementById('lb-location-lat');
    const lonEl = document.getElementById('lb-location-lon');
    const labelEl = document.getElementById('lb-location-resolved-label');
    const stripBtn = document.getElementById('lb-location-strip-btn');
    const saveBtn = document.getElementById('lb-location-save-btn');

    if (titleEl) titleEl.textContent = hasCoords ? 'Modifier le lieu' : 'Ajouter un lieu';
    if (searchEl) searchEl.value = '';
    _setLightboxLocationStatus('');
    if (stripBtn) stripBtn.classList.toggle('hidden', !hasCoords);
    if (saveBtn) {
        saveBtn.disabled = !hasCoords;
        saveBtn.textContent = 'Enregistrer';
    }
    if (latEl) latEl.value = hasCoords ? lat.toFixed(6) : '';
    if (lonEl) lonEl.value = hasCoords ? lon.toFixed(6) : '';

    if (labelEl) {
        if (hasCoords) {
            const initialPlace = (d.location_label || d.location_city || '').trim();
            labelEl.textContent = initialPlace || 'Localisation...';
            labelEl.title = initialPlace;
            if (!initialPlace) _resolveLightboxPickerLabel(lat, lon);
        } else {
            labelEl.textContent = 'Cliquez sur la carte ou recherchez un lieu';
            labelEl.title = '';
        }
    }

    modal.classList.remove('hidden');

    if (lbLocationPickerMap) {
        lbLocationPickerMap = (typeof phototoDetachMap === 'function') ? phototoDetachMap(lbLocationPickerMap) : (lbLocationPickerMap.remove(), null);
        lbLocationPickerMarker = null;
    }
    setTimeout(() => {
        const container = document.getElementById('lb-location-picker-map');
        if (!container || modal.classList.contains('hidden')) return;
        const center = hasCoords ? [lat, lon] : [46.6, 2.2];
        const zoom = hasCoords ? 13 : 5;
        lbLocationPickerMap = new L.Map('lb-location-picker-map').setView(center, zoom);
        phototoAttachMapBaseLayers(lbLocationPickerMap, { interactive: true });
        if (hasCoords) {
            lbLocationPickerMarker = new L.Marker([lat, lon]).addTo(lbLocationPickerMap);
        }
        lbLocationPickerMap.on('click', (e) => {
            _setLightboxLocationPin(e.latlng.lat, e.latlng.lng, true);
        });
        lbLocationPickerMap.invalidateSize();
        searchEl?.focus();
    }, 60);
}

function closeLightboxLocationEditor() {
    _lbLocationReqSeq++;
    document.getElementById('lb-location-edit-modal')?.classList.add('hidden');
    if (lbLocationPickerMap) {
        lbLocationPickerMap = (typeof phototoDetachMap === 'function') ? phototoDetachMap(lbLocationPickerMap) : (lbLocationPickerMap.remove(), null);
        lbLocationPickerMarker = null;
    }
}

async function searchLightboxLocationPlace() {
    const inp = document.getElementById('lb-location-search-input');
    const btn = document.getElementById('lb-location-search-btn');
    const q = (inp?.value || '').trim();
    if (!q) {
        inp?.focus();
        return;
    }
    if (btn) btn.disabled = true;
    _setLightboxLocationStatus('Recherche...');
    try {
        const res = await fetch(`/api/map/search?limit=1&q=${encodeURIComponent(q)}`);
        if (!res.ok) {
            _setLightboxLocationStatus('Erreur de recherche');
            return;
        }
        const payload = await res.json();
        const data = Array.isArray(payload.results) ? payload.results : [];
        if (data.length === 0) {
            _setLightboxLocationStatus(payload.offline ? 'Lieu introuvable (hors-ligne)' : 'Lieu introuvable');
            return;
        }
        const lat = parseFloat(data[0].lat);
        const lon = parseFloat(data[0].lon);
        _setLightboxLocationPin(lat, lon, true, data[0].display_name || '');
    } catch (e) {
        _setLightboxLocationStatus('Erreur réseau');
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function _refreshAfterLightboxLocationChange() {
    await loadLightboxMetadataInfo();
    refreshActiveMediaView();
}

async function saveLightboxLocationEdit() {
    const item = currentGalleryItems[currentLightboxIndex];
    const lat = parseFloat(document.getElementById('lb-location-lat')?.value || '');
    const lon = parseFloat(document.getElementById('lb-location-lon')?.value || '');
    const saveBtn = document.getElementById('lb-location-save-btn');
    if (!item || !_isValidLatLon(lat, lon)) {
        _setLightboxLocationStatus('Coordonnées invalides');
        return;
    }
    if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.textContent = 'Enregistrement...';
    }
    _setLightboxLocationStatus('');
    try {
        const res = await fetch('/api/metadata/batch_update', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                source_paths: [item.source_path],
                latitude: lat,
                longitude: lon
            })
        });
        if (!res.ok) {
            _setLightboxLocationStatus("Erreur lors de l'enregistrement");
            return;
        }
        closeLightboxLocationEditor();
        await _refreshAfterLightboxLocationChange();
    } catch (e) {
        _setLightboxLocationStatus('Erreur réseau');
    } finally {
        if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.textContent = 'Enregistrer';
        }
    }
}

async function clearLightboxLocationEdit() {
    const item = currentGalleryItems[currentLightboxIndex];
    const stripBtn = document.getElementById('lb-location-strip-btn');
    if (!item) return;
    if (stripBtn) stripBtn.disabled = true;
    _setLightboxLocationStatus('');
    try {
        const res = await fetch('/api/metadata/batch_strip', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                source_paths: [item.source_path],
                strip_gps: true,
                strip_all_exif: false
            })
        });
        if (!res.ok) {
            _setLightboxLocationStatus('Erreur lors de la suppression');
            return;
        }
        closeLightboxLocationEditor();
        await _refreshAfterLightboxLocationChange();
    } catch (e) {
        _setLightboxLocationStatus('Erreur réseau');
    } finally {
        if (stripBtn) stripBtn.disabled = false;
    }
}