// ==================== PERSONNES ====================

let selectedPersonIds = new Set();
let currentTimelinePersonId = null;
let selectedFaceIds = new Set();
let allPersonsCache = [];
let facesLayout = localStorage.getItem('phototo_faces_layout') || 'GRID';
let facesSize = localStorage.getItem('phototo_faces_size') || 'MD';
let selectedFacesYears = [];
let selectedFacesMonths = [];
let selectedFacesContents = [];
let selectedFacesPeriods = [];

function syncFacesLayoutSizeButtons() {
    ['GRID', 'LIST'].forEach(l => {
        const b = document.getElementById(`faces-layout-btn-${l}`);
        if (b) {
            b.classList.toggle('nav-item-active', l === facesLayout);
            b.classList.toggle('ui-pill', l !== facesLayout);
        }
    });
    const sl = document.getElementById('faces-size-slider');
    if (sl) {
        sl.value = String(typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(facesSize) : 3);
        if (typeof syncSizeSliderTrack === 'function') syncSizeSliderTrack(sl);
    }
    if (typeof syncListColsUI === 'function' && typeof getListColsPref === 'function') {
        syncListColsUI('faces-list-cols-wrap', facesLayout === 'LIST', getListColsPref('faces', 2));
    }
}

function setFacesLayout(layout) {
    facesLayout = layout;
    localStorage.setItem('phototo_faces_layout', layout);
    syncFacesLayoutSizeButtons();
    renderPersonsOverviewFromCache();
}

function setFacesSize(size) {
    facesSize = String(typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(size) : 3);
    localStorage.setItem('phototo_faces_size', facesSize);
    syncFacesLayoutSizeButtons();
    renderPersonsOverviewFromCache();
}

function toggleFacesSortOrder() {
    _toggleSortOrderInput('faces-sort-order', 'faces-sort-dir-btn', 'faces-sort-arrow', onFacesControlsChanged);
}

function onFacesControlsChanged() {
    renderPersonsOverviewFromCache();
}

document.addEventListener('DOMContentLoaded', syncFacesLayoutSizeButtons);

function toggleFacesFilterMenu(forceState) {
    const pop = document.getElementById('faces-filter-popover');
    if (!pop) return;
    const willOpen = typeof forceState === 'boolean' ? forceState : pop.classList.contains('hidden');
    pop.classList.toggle('hidden', !willOpen);
}

function _getActiveFacesPeriodsList() {
    const list = selectedFacesPeriods.slice();
    const df = document.getElementById('faces-date-from')?.value || '';
    const dt = document.getElementById('faces-date-to')?.value || '';
    if (df || dt) {
        if (!list.some(p => p.from === df && p.to === dt)) list.push({ from: df, to: dt });
    }
    return list;
}

function populateFacesYearFilterOptions() {
    const ySel = document.getElementById('faces-year');
    if (!ySel) return;
    const yearsSet = new Set();
    (allPersonsCache || []).forEach(p => {
        [p.recent_ts, p.added_ts].forEach(ts => {
            if (ts > 0) yearsSet.add(String(new Date(ts * 1000).getFullYear()));
        });
    });
    const years = Array.from(yearsSet).sort((a, b) => b.localeCompare(a));
    ySel.innerHTML = `<option value="">Années</option>` + years.map(y => `<option value="${y}">${y}</option>`).join('');
}

function toggleFacesMultiFilterValue(kind, selectEl) {
    if (!selectEl || !selectEl.value) return;
    const val = selectEl.value;
    selectEl.value = '';
    const map = { year: selectedFacesYears, month: selectedFacesMonths, content: selectedFacesContents };
    const arr = map[kind];
    if (!arr) return;
    const idx = arr.indexOf(val);
    if (idx >= 0) arr.splice(idx, 1);
    else arr.push(val);
    renderPersonsOverviewFromCache();
}

function addFacesPeriodFromInputs() {
    const dfEl = document.getElementById('faces-date-from');
    const dtEl = document.getElementById('faces-date-to');
    const df = dfEl?.value || '';
    const dt = dtEl?.value || '';
    if (!df && !dt) return;
    if (!selectedFacesPeriods.some(p => p.from === df && p.to === dt)) {
        selectedFacesPeriods.push({ from: df, to: dt });
    }
    if (dfEl) dfEl.value = '';
    if (dtEl) dtEl.value = '';
    renderPersonsOverviewFromCache();
}

function removeFacesFilterChip(kind, idx) {
    if (kind === 'year') selectedFacesYears.splice(idx, 1);
    else if (kind === 'month') selectedFacesMonths.splice(idx, 1);
    else if (kind === 'content') selectedFacesContents.splice(idx, 1);
    else if (kind === 'period') selectedFacesPeriods.splice(idx, 1);
    renderPersonsOverviewFromCache();
}

function resetAllFacesFilters() {
    selectedFacesYears = [];
    selectedFacesMonths = [];
    selectedFacesContents = [];
    selectedFacesPeriods = [];
    const dfEl = document.getElementById('faces-date-from');
    const dtEl = document.getElementById('faces-date-to');
    if (dfEl) dfEl.value = '';
    if (dtEl) dtEl.value = '';
    renderPersonsOverviewFromCache();
}

function _renderFacesFilterChipsAndBadge() {
    const contentLabels = {
        IDENTIFIED: 'Identifiées',
        UNKNOWN: 'Non identifiées',
        MULTI_MEDIA: 'Plusieurs médias (2+)',
        SINGLE_MEDIA: '1 seul média'
    };
    const chips = [];
    selectedFacesYears.forEach((y, i) => chips.push({ kind: 'year', idx: i, label: y }));
    selectedFacesMonths.forEach((m, i) => chips.push({ kind: 'month', idx: i, label: (typeof SHORT_MONTHS_FR !== 'undefined' ? SHORT_MONTHS_FR[parseInt(m, 10)] : m) || m }));
    selectedFacesPeriods.forEach((p, i) => chips.push({ kind: 'period', idx: i, label: `${p.from || '…'} → ${p.to || '…'}` }));
    selectedFacesContents.forEach((c, i) => chips.push({ kind: 'content', idx: i, label: contentLabels[c] || c }));

    const container = document.getElementById('faces-active-filter-chips');
    if (container) {
        if (!chips.length) {
            container.innerHTML = '';
            container.classList.add('hidden');
        } else {
            container.classList.remove('hidden');
            container.innerHTML = chips.map(c =>
                `<span class="plum-btn px-2 py-0.5 rounded-full text-[10px] font-extrabold inline-flex items-center gap-1">
                    <span>${c.label}</span>
                    <button type="button" onclick="event.stopPropagation(); removeFacesFilterChip('${c.kind}', ${c.idx})" class="hover:text-rose-200 font-bold">✕</button>
                </span>`
            ).join('');
        }
    }

    const totalCount = chips.length + ((document.getElementById('faces-date-from')?.value || document.getElementById('faces-date-to')?.value) ? 1 : 0);
    const countBadge = document.getElementById('faces-filter-count');
    if (countBadge) {
        countBadge.textContent = String(totalCount);
        countBadge.classList.toggle('hidden', totalCount <= 0);
    }
    const filterBadge = document.getElementById('faces-active-filter-badge');
    const filterText = document.getElementById('faces-active-filter-text');
    if (filterBadge && filterText) {
        if (totalCount > 0) {
            filterText.textContent = `${totalCount} filtre${totalCount > 1 ? 's' : ''}`;
            filterBadge.classList.remove('hidden');
            filterBadge.classList.add('inline-flex');
        } else {
            filterBadge.classList.add('hidden');
            filterBadge.classList.remove('inline-flex');
        }
    }
    return totalCount;
}

function _personSortTs(p, sortBy) {
    if (sortBy === 'added') return p.added_ts || p.recent_ts || 0;
    return p.recent_ts || p.added_ts || 0;
}

function _isPersonIdentified(p) {
    return Boolean(p.name && p.name.trim().toLowerCase() !== 'inconnu');
}

function _filterPersonsList(persons) {
    const periods = _getActiveFacesPeriodsList();
    const sortBy = document.getElementById('faces-sort-by')?.value || 'content';
    const statusFilters = selectedFacesContents.filter(c => c === 'IDENTIFIED' || c === 'UNKNOWN');
    const countFilters = selectedFacesContents.filter(c => c === 'MULTI_MEDIA' || c === 'SINGLE_MEDIA');

    return (persons || []).filter(p => {
        const ts = _personSortTs(p, sortBy);
        const dt = ts > 0 ? new Date(ts * 1000) : null;
        const yr = dt ? String(dt.getFullYear()) : '';
        const mo = dt ? String(dt.getMonth() + 1).padStart(2, '0') : '';

        const hasYM = selectedFacesYears.length > 0 || selectedFacesMonths.length > 0;
        const hasPer = periods.length > 0;
        if (hasYM || hasPer) {
            let matchYM = false;
            if (hasYM && dt) {
                const okY = !selectedFacesYears.length || selectedFacesYears.includes(yr);
                const okM = !selectedFacesMonths.length || selectedFacesMonths.includes(mo);
                matchYM = okY && okM;
            }
            let matchPer = false;
            if (hasPer && ts > 0) {
                matchPer = periods.some(per => {
                    let ok = true;
                    if (per.from) ok = ok && ts >= Math.floor(new Date(per.from + 'T00:00:00').getTime() / 1000);
                    if (per.to) ok = ok && ts <= Math.floor(new Date(per.to + 'T23:59:59').getTime() / 1000);
                    return ok;
                });
            }
            if (!(matchYM || matchPer)) return false;
        }

        if (statusFilters.length > 0) {
            const isId = _isPersonIdentified(p);
            const okStatus = statusFilters.some(c => (c === 'IDENTIFIED' && isId) || (c === 'UNKNOWN' && !isId));
            if (!okStatus) return false;
        }
        if (countFilters.length > 0) {
            const cnt = Number(p.media_count ?? p.face_count) || 0;
            const okCnt = countFilters.some(c => (c === 'MULTI_MEDIA' && cnt >= 2) || (c === 'SINGLE_MEDIA' && cnt === 1));
            if (!okCnt) return false;
        }
        return true;
    });
}

function _comparePersonItems(a, b, sortBy = 'content', sortOrder = 'desc') {
    const dir = sortOrder === 'asc' ? 1 : -1;
    if (sortBy === 'name') {
        const diff = (a.name || '').localeCompare(b.name || '', 'fr', { sensitivity: 'base' });
        if (diff !== 0) return dir * diff;
        return dir * ((Number(a.media_count ?? a.face_count) || 0) - (Number(b.media_count ?? b.face_count) || 0));
    }
    if (sortBy === 'recent') {
        const diff = (a.recent_ts || 0) - (b.recent_ts || 0);
        if (diff !== 0) return dir * diff;
    } else if (sortBy === 'added') {
        const diff = (a.added_ts || 0) - (b.added_ts || 0);
        if (diff !== 0) return dir * diff;
        const fidDiff = (a.max_face_id || 0) - (b.max_face_id || 0);
        if (fidDiff !== 0) return dir * fidDiff;
    } else {
        const diff = (Number(a.media_count ?? a.face_count) || 0) - (Number(b.media_count ?? b.face_count) || 0);
        if (diff !== 0) return dir * diff;
        const rDiff = (a.recent_ts || 0) - (b.recent_ts || 0);
        if (rDiff !== 0) return dir * rDiff;
    }
    return (a.name || '').localeCompare(b.name || '', 'fr', { sensitivity: 'base' });
}

function getFacesGridClass() {
    const lvl = typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(facesSize) : 3;
    if (facesLayout === 'LIST') {
        if (typeof getListGridClassForCols === 'function' && typeof getListColsPref === 'function') {
            return getListGridClassForCols(getListColsPref('faces', 2), '', 'gap-2.5');
        }
        return 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3';
    }
    if (lvl <= 1) return 'grid grid-cols-6 sm:grid-cols-8 md:grid-cols-12 lg:grid-cols-14 gap-2';
    if (lvl === 2) return 'grid grid-cols-5 sm:grid-cols-7 md:grid-cols-10 lg:grid-cols-12 gap-2.5';
    if (lvl === 4) return 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-5';
    if (lvl >= 5) return 'grid grid-cols-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6';
    return 'grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 lg:grid-cols-7 xl:grid-cols-8 gap-4';
}

function _personGroupKeyAndLabel(person, groupBy, sortBy) {
    if (groupBy === 'LETTER') {
        if (!_isPersonIdentified(person)) return { key: 'zzz', label: 'Non Identifié' };
        const raw = (person.name || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const ch = raw.charAt(0).toUpperCase();
        if (!ch || !/[A-Z]/.test(ch)) return { key: '#', label: '#' };
        return { key: ch, label: ch };
    }
    const ts = _personSortTs(person, sortBy);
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

function renderPersonCardHTML(p) {
    const isChk = selectedPersonIds.has(p.person_id);
    const fCount = Number(p.media_count ?? p.face_count) || 0;
    const safeName = escapeHtml(p.name || 'Inconnu');
    const ringCls = isChk ? 'person-card-selected' : '';

    const fSzLvl = typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(facesSize) : 3;
    if (facesLayout === 'LIST') {
        const thumbCls = fSzLvl <= 2 ? 'w-10 h-10 rounded-xl' : (fSzLvl >= 4 ? 'w-24 h-24 rounded-2xl' : 'w-16 h-16 rounded-2xl');
        const padCls = fSzLvl <= 2 ? 'p-2 gap-2.5 rounded-2xl' : (fSzLvl >= 4 ? 'p-3.5 gap-4 rounded-3xl' : 'p-2.5 gap-3.5 rounded-2xl');
        const titleCls = fSzLvl <= 2 ? 'text-xs' : (fSzLvl >= 4 ? 'text-base' : 'text-sm');
        const dateStr = p.recent_ts ? new Date(p.recent_ts * 1000).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '';
        const metaLine = [`${fCount} média${fCount > 1 ? 's' : ''}`, dateStr].filter(Boolean).join(' · ');
        const listChkCls = isChk
            ? 'person-check-checked'
            : 'bg-black/20 text-white/75 border-white/20 hover:bg-black/35';

        return `
        <div class="person-card ui-card ${padCls} flex items-center cursor-pointer group shadow-sm hover:shadow-lg transition-all duration-150 ${ringCls}"
             onclick="openTimeline(${p.person_id})">
            <label class="${listChkCls} shrink-0 w-5 h-5 rounded-full border flex items-center justify-center cursor-pointer transition-all"
                   title="Sélectionner pour fusionner" onclick="event.stopPropagation()">
                <input type="checkbox" ${isChk ? 'checked' : ''} onchange="togglePersonCardSelection(${p.person_id}, this)" class="sr-only"/>
                <svg class="w-3 h-3 ${isChk ? 'opacity-100' : 'opacity-50'}" fill="none" stroke="currentColor" stroke-width="2.6" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>
            </label>
            <div class="shrink-0 ${thumbCls} overflow-hidden ui-pill">
                <img src="/media?path=${encodeURIComponent(p.thumb_path||'')}" loading="lazy" class="w-full h-full object-cover object-top group-hover:scale-105 transition-transform duration-300"/>
            </div>
            <div class="flex-1 min-w-0" onclick="event.stopPropagation()">
                <input type="text" value="${safeName}" onchange="renamePerson(${p.person_id}, this.value)" title="Cliquer pour renommer"
                       class="w-full bg-transparent hover:bg-[var(--bg-hover)] focus:bg-[var(--bg-pill)] rounded-lg px-1.5 py-0.5 font-extrabold ${titleCls} outline-none transition truncate"/>
                <div class="text-[11px] opacity-60 font-semibold px-1.5 truncate mt-0.5">${metaLine}</div>
            </div>
        </div>`;
    }

    const checkBtnCls = isChk
        ? 'opacity-100 person-check-checked'
        : 'opacity-0 group-hover:opacity-100 bg-black/45 backdrop-blur-md text-white/85 border-white/25 hover:bg-black/65';
    const radiusCls = fSzLvl >= 4 ? 'rounded-[22px]' : (fSzLvl <= 2 ? 'rounded-[14px]' : 'rounded-[18px]');
    const nameTxtCls = fSzLvl >= 4 ? 'text-sm' : (fSzLvl <= 2 ? 'text-[11px]' : 'text-xs');

    return `
    <div class="person-card flex flex-col group">
        <div class="ui-card aspect-square ${radiusCls} overflow-hidden relative shadow-sm group-hover:shadow-lg transition-all duration-200 ${ringCls}">
            <label class="${checkBtnCls} absolute top-1.5 left-1.5 w-5 h-5 rounded-full border flex items-center justify-center cursor-pointer z-10 transition-all shadow-md"
                   title="Sélectionner pour fusionner" onclick="event.stopPropagation()">
                <input type="checkbox" ${isChk ? 'checked' : ''} onchange="togglePersonCardSelection(${p.person_id}, this)"
                       class="sr-only"/>
                <svg class="w-3 h-3 ${isChk ? 'opacity-100' : 'opacity-60'}" fill="none" stroke="currentColor" stroke-width="2.6" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>
            </label>
            <div onclick="openTimeline(${p.person_id})" class="w-full h-full cursor-pointer">
                <img src="/media?path=${encodeURIComponent(p.thumb_path||'')}" loading="lazy" class="w-full h-full object-cover object-top group-hover:scale-105 transition-transform duration-300"/>
            </div>
            <div class="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-black/55 via-black/15 to-transparent opacity-70 group-hover:opacity-90 transition-opacity"></div>
            <span title="${fCount} média${fCount > 1 ? 's' : ''}"
                  class="pointer-events-none absolute bottom-1.5 left-1.5 bg-black/45 backdrop-blur-md border border-white/15 text-white text-[9px] font-bold px-1.5 py-0.5 rounded-full inline-flex items-center gap-1">
                <svg class="w-2.5 h-2.5 shrink-0 opacity-85" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>
                <span>${fCount}</span>
            </span>
        </div>
        <div class="pt-1.5 px-0.5">
            <input type="text" value="${safeName}" onchange="renamePerson(${p.person_id}, this.value)" title="Cliquer pour renommer"
                   class="w-full bg-transparent hover:bg-[var(--bg-hover)] focus:bg-[var(--bg-pill)] rounded-lg px-1.5 py-0.5 ${nameTxtCls} font-extrabold text-center outline-none transition truncate"/>
        </div>
    </div>`;
}

const _PERSONS_CHUNK_SIZE = 120;
let _personsRenderState = { identified: [], unkItems: [], gridCls: '', idShown: 0, unkShown: 0 };

function _renderPersonsChunkAppend(kind) {
    const isId = kind === 'id';
    const grid = document.getElementById(isId ? 'persons-identified-grid' : 'persons-unknown-grid');
    if (!grid) return;
    const list = isId ? _personsRenderState.identified : _personsRenderState.unkItems;
    const cur = isId ? _personsRenderState.idShown : _personsRenderState.unkShown;
    const nextEnd = Math.min(list.length, cur + _PERSONS_CHUNK_SIZE);
    const oldMore = document.getElementById(`persons-load-more-${kind}`);
    if (oldMore) oldMore.remove();
    if (nextEnd > cur) {
        const html = list.slice(cur, nextEnd).map(renderPersonCardHTML).join('');
        grid.insertAdjacentHTML('beforeend', html);
        if (isId) _personsRenderState.idShown = nextEnd;
        else _personsRenderState.unkShown = nextEnd;
    }
    const remaining = list.length - nextEnd;
    if (remaining > 0) {
        grid.insertAdjacentHTML('beforeend', `
            <div id="persons-load-more-${kind}" class="col-span-full flex justify-center pt-2 pb-4">
                <button type="button" onclick="_renderPersonsChunkAppend('${kind}')"
                        class="ui-pill hover:bg-[var(--bg-hover)] px-6 py-2.5 rounded-full text-xs font-extrabold transition cursor-pointer">
                    Afficher ${Math.min(_PERSONS_CHUNK_SIZE, remaining)} personne(s) supplémentaire(s) (${remaining} restante(s))
                </button>
            </div>
        `);
    }
}

function renderPersonsOverviewFromCache() {
    const idGrid = document.getElementById('persons-identified-grid');
    const unkGrid = document.getElementById('persons-unknown-grid');
    const unkSec = document.getElementById('persons-unknown-section');
    if (!idGrid || !unkGrid) return;

    const activeFilterCount = _renderFacesFilterChipsAndBadge();
    const sortBy = document.getElementById('faces-sort-by')?.value || 'content';
    const sortOrder = document.getElementById('faces-sort-order')?.value || 'desc';
    const groupBy = document.getElementById('faces-group-by')?.value || 'NONE';

    const groupFiltered = typeof filterItemsByActiveCustomGroup === 'function'
        ? filterItemsByActiveCustomGroup('persons', allPersonsCache, p => p.person_id)
        : allPersonsCache;
    const filtered = _filterPersonsList(groupFiltered);
    const sorted = [...filtered].sort((a, b) => _comparePersonItems(a, b, sortBy, sortOrder));
    const identified = sorted.filter(_isPersonIdentified);
    const unknown = sorted.filter(p => !_isPersonIdentified(p));

    const totalLbl = document.getElementById('faces-total-label');
    if (totalLbl) {
        totalLbl.textContent = `${identified.length} identifiée${identified.length > 1 ? 's' : ''}`;
    }
    const unknownCntEl = document.getElementById('faces-unknown-count');
    if (unknownCntEl) {
        unknownCntEl.textContent = unknown.length ? String(unknown.length) : '';
    }

    const gridCls = getFacesGridClass();
    if (groupBy !== 'NONE') {
        if (unkSec) unkSec.classList.add('hidden');
        if (sorted.length === 0) {
            idGrid.className = gridCls;
            idGrid.innerHTML = `<div class="col-span-full ui-card rounded-3xl p-8 text-center text-sm font-semibold opacity-60">Aucune personne ne correspond aux filtres sélectionnés.</div>`;
            return;
        }
        const groups = [];
        const groupMap = new Map();
        sorted.forEach(p => {
            const { key, label } = _personGroupKeyAndLabel(p, groupBy, sortBy);
            if (!groupMap.has(key)) {
                const g = { key, label, items: [] };
                groupMap.set(key, g);
                groups.push(g);
            }
            groupMap.get(key).items.push(p);
        });
        idGrid.className = 'space-y-6 pb-10';
        idGrid.innerHTML = groups.map(g => `
            <section class="space-y-3 group-section">
                <div class="flex items-center justify-between">
                    <h3 class="group-section-title text-sm font-extrabold tracking-tight">${g.label}</h3>
                    <span class="text-[11px] font-bold opacity-55">${g.items.length} personne${g.items.length > 1 ? 's' : ''}</span>
                </div>
                <div class="${gridCls}">
                    ${g.items.map(renderPersonCardHTML).join('')}
                </div>
            </section>
        `).join('');
        if (typeof updateFloatingGroupPill === 'function') updateFloatingGroupPill();
        return;
    }

    const hideUnknown = selectedFacesContents.includes('IDENTIFIED') && !selectedFacesContents.includes('UNKNOWN');
    const hideIdentified = selectedFacesContents.includes('UNKNOWN') && !selectedFacesContents.includes('IDENTIFIED');

    idGrid.className = hideIdentified ? 'hidden' : gridCls;
    if (!hideIdentified) {
        if (identified.length) {
            idGrid.innerHTML = '';
            _personsRenderState.identified = identified;
            _personsRenderState.idShown = 0;
            _renderPersonsChunkAppend('id');
        } else if (activeFilterCount > 0) {
            idGrid.innerHTML = `<div class="col-span-full ui-card rounded-3xl p-8 text-center text-sm font-semibold opacity-60">Aucune personne identifiée ne correspond aux filtres sélectionnés.</div>`;
        } else {
            idGrid.innerHTML = `<div class="col-span-full ui-card rounded-3xl p-8 text-center text-sm font-semibold opacity-60">Renommez un visage ci-dessous pour l'ajouter aux personnes identifiées.</div>`;
        }
    }

    if (unkSec) unkSec.classList.toggle('hidden', hideUnknown);
    unkGrid.className = `${gridCls} pb-10`;
    if (!hideUnknown) {
        if (unknown.length) {
            unkGrid.innerHTML = '';
            _personsRenderState.unkItems = unknown;
            _personsRenderState.unkShown = 0;
            _renderPersonsChunkAppend('unk');
        } else if (activeFilterCount > 0) {
            unkGrid.innerHTML = `<div class="col-span-full ui-card rounded-3xl p-8 text-center text-sm font-semibold opacity-60">Aucun visage non identifié ne correspond aux filtres sélectionnés.</div>`;
        } else {
            unkGrid.innerHTML = `<div class="col-span-full ui-card rounded-3xl p-8 text-center text-sm font-semibold opacity-60">Aucun visage non identifié pour le moment.</div>`;
        }
    }
    if (typeof updateFloatingGroupPill === 'function') updateFloatingGroupPill();
}

let _personsLoadSeq = 0;

async function loadPersons() {
    const reqSeq = ++_personsLoadSeq;
    const res = await fetch('/api/persons');
    if (!res.ok) {
        if (typeof showAppToast === 'function') showAppToast("Impossible de charger les personnes.", 'error');
        return;
    }
    const d = await res.json();
    if (reqSeq !== _personsLoadSeq) return;
    allPersonsCache = d.persons || [];
    populateFacesYearFilterOptions();
    syncFacesLayoutSizeButtons();
    if (typeof loadCustomGroups === 'function') await loadCustomGroups('persons');
    if (reqSeq !== _personsLoadSeq) return;
    renderPersonsOverviewFromCache();
}

function togglePersonCardSelection(pid, inputEl) {
    togglePersonSelection(pid);
    const isChk = selectedPersonIds.has(pid);
    const lbl = inputEl?.closest('label');
    const cardBox = inputEl?.closest('.ui-card');
    if (lbl) {
        lbl.className = `${isChk
            ? 'opacity-100 person-check-checked'
            : 'opacity-0 group-hover:opacity-100 bg-black/45 backdrop-blur-md text-white/85 border-white/25 hover:bg-black/65'} absolute top-1.5 left-1.5 w-5 h-5 rounded-full border flex items-center justify-center cursor-pointer z-10 transition-all shadow-md`;
    }
    if (cardBox) cardBox.classList.toggle('person-card-selected', isChk);
}

function togglePersonSelection(pid) {
    if (selectedPersonIds.has(pid)) selectedPersonIds.delete(pid); else selectedPersonIds.add(pid);
    const btn = document.getElementById('btn-merge-selected');
    btn.classList.toggle('hidden', selectedPersonIds.size < 2);
    btn.textContent = `Fusionner (${selectedPersonIds.size})`;
}

async function renamePerson(pid, newName) {
    const res = await fetch('/api/person/rename', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({person_id:pid, new_name:newName})});
    if (!res.ok) {
        if (typeof showAppToast === 'function') showAppToast("Impossible de renommer cette personne.", 'error');
        return;
    }
    loadPersons();
}

async function mergeSelectedPersons() {
    const name = await showAppPrompt("Nom de la personne :", "", { title: 'Fusionner les personnes', placeholder: 'Nom de la personne...' });
    if (name === null) return;
    const res = await fetch('/api/persons/merge', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({person_ids:Array.from(selectedPersonIds), target_name:name})});
    if (!res.ok) {
        if (typeof showAppToast === 'function') showAppToast("Échec de la fusion des personnes.", 'error');
        return;
    }
    selectedPersonIds.clear();
    document.getElementById('btn-merge-selected').classList.add('hidden');
    loadPersons(); loadStats();
}

function toggleSuggestionsPanel() {
    const p = document.getElementById('suggestions-panel');
    p.classList.toggle('hidden');
    if (!p.classList.contains('hidden')) loadMergeSuggestions();
}

async function loadMergeSuggestions() {
    const res = await fetch('/api/persons/suggestions');
    if (!res.ok) return;
    const d = await res.json();
    document.getElementById('suggestions-grid').innerHTML = (d.suggestions||[]).map(s => `
        <div class="ui-pill rounded-2xl p-2.5 flex items-center justify-between">
            <div class="flex items-center gap-2">
                <img src="/media?path=${encodeURIComponent(s.p1.thumb_path)}" loading="lazy" decoding="async" class="w-11 h-11 rounded-full object-cover"/>
                <span class="text-xs font-extrabold">${s.similarity}%</span>
                <img src="/media?path=${encodeURIComponent(s.p2.thumb_path)}" loading="lazy" decoding="async" class="w-11 h-11 rounded-full object-cover"/>
            </div>
            <button onclick="quickMergePair(${s.p1.person_id}, ${s.p2.person_id})" class="plum-btn text-xs font-bold px-3 py-1.5 rounded-full">Fusionner</button>
        </div>`).join('');
}

async function quickMergePair(a, b) {
    await fetch('/api/persons/merge', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({person_ids:[a,b]})});
    loadMergeSuggestions(); loadPersons();
}

let _personTimelineData = null;
let _personFaceEditMode = false;

const _GRID_PAGE_CHUNK = 120;

function _renderPagedMediaBatchGrid(gridId, items) {
    const gridEl = document.getElementById(gridId);
    if (!gridEl) return;
    const rawList = Array.isArray(items) ? items : [];
    const list = typeof applyInteriorCustomOrder === 'function' ? applyInteriorCustomOrder(rawList) : rawList;
    currentGalleryItems = list;
    const firstChunk = list.slice(0, _GRID_PAGE_CHUNK);
    appendMediaBatchToContainer(gridId, firstChunk, 0, true);
    let shown = firstChunk.length;
    const ensureLoadMore = () => {
        const old = document.getElementById(`${gridId}-load-more`);
        if (old) old.remove();
        if (shown >= list.length) return;
        const wrap = document.createElement('div');
        wrap.id = `${gridId}-load-more`;
        wrap.className = 'flex justify-center pt-4 pb-2';
        const rem = list.length - shown;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ui-pill hover:bg-[var(--bg-hover)] px-6 py-2.5 rounded-full text-xs font-extrabold shadow-sm cursor-pointer';
        btn.textContent = `Afficher plus (+${rem} restant${rem > 1 ? 's' : ''})`;
        btn.onclick = () => {
            const nextEnd = Math.min(list.length, shown + _GRID_PAGE_CHUNK);
            if (nextEnd > shown) {
                appendMediaBatchToContainer(gridId, list.slice(shown, nextEnd), shown, false);
                shown = nextEnd;
            }
            ensureLoadMore();
        };
        wrap.appendChild(btn);
        gridEl.appendChild(wrap);
    };
    ensureLoadMore();
}

function _renderPersonTimelineGrid() {
    const gridEl = document.getElementById('tl-faces-grid');
    const editBar = document.getElementById('tl-face-edit-bar');
    const editBtn = document.getElementById('btn-toggle-person-face-edit');
    if (!gridEl || !_personTimelineData) return;

    if (editBar) editBar.classList.toggle('hidden', !_personFaceEditMode);
    if (editBtn) {
        editBtn.classList.toggle('nav-item-active', _personFaceEditMode);
        editBtn.classList.toggle('ui-card', !_personFaceEditMode);
    }

    if (_personFaceEditMode) {
        gridEl.className = 'grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-3.5';
        const faces = _personTimelineData.faces || [];
        if (!faces.length) {
            gridEl.innerHTML = `<div class="col-span-full ui-card rounded-3xl p-8 text-center text-sm font-semibold opacity-60">Aucun visage détecté.</div>`;
            return;
        }
        gridEl.innerHTML = '';
        let shown = 0;
        const renderFaceCard = f => {
            const sEnc = typeof encodeSafeArg === 'function' ? encodeSafeArg(f.source_path || f.dest_path) : encodeURIComponent(f.source_path || f.dest_path).replace(/'/g, '%27');
            const dEnc = typeof encodeSafeArg === 'function' ? encodeSafeArg(f.dest_path) : encodeURIComponent(f.dest_path).replace(/'/g, '%27');
            const isChk = selectedFaceIds.has(f.face_id);
            return `
            <div class="group flex flex-col">
                <div class="ui-card rounded-[20px] overflow-hidden relative aspect-square shadow-sm group-hover:shadow-lg transition-all duration-150">
                    <label class="face-edit-check opacity-0 group-hover:opacity-100 has-[:checked]:opacity-100 bg-black/45 backdrop-blur-md text-white/85 border border-white/25 absolute top-2 left-2 w-6 h-6 rounded-full flex items-center justify-center cursor-pointer z-10 transition-all shadow-md"
                           onclick="event.stopPropagation()">
                        <input type="checkbox" ${isChk ? 'checked' : ''} onchange="if(this.checked) selectedFaceIds.add(${f.face_id}); else selectedFaceIds.delete(${f.face_id}); document.getElementById('tl-sel-count').textContent=selectedFaceIds.size+' sélectionné(s)';"
                               class="sr-only"/>
                        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2.6" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>
                    </label>
                    <div onclick="openLightboxForCustomItem('${sEnc}', '${dEnc}', ${f.timestamp || 0})" class="w-full h-full cursor-pointer">
                        <img src="/media?path=${encodeURIComponent(f.thumb_path)}" loading="lazy" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"/>
                    </div>
                </div>
                <div class="text-[11px] opacity-60 font-semibold text-center pt-1.5 truncate">${formatDate(f.timestamp)}</div>
            </div>`;
        };
        const appendFaceChunk = () => {
            const old = document.getElementById('tl-faces-load-more');
            if (old) old.remove();
            const nextEnd = Math.min(faces.length, shown + _GRID_PAGE_CHUNK);
            if (nextEnd > shown) {
                gridEl.insertAdjacentHTML('beforeend', faces.slice(shown, nextEnd).map(renderFaceCard).join(''));
                shown = nextEnd;
            }
            if (shown < faces.length) {
                const rem = faces.length - shown;
                const wrap = document.createElement('div');
                wrap.id = 'tl-faces-load-more';
                wrap.className = 'col-span-full flex justify-center pt-3';
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'ui-pill hover:bg-[var(--bg-hover)] px-6 py-2 rounded-full text-xs font-extrabold cursor-pointer';
                btn.textContent = `Afficher plus (+${rem} restant${rem > 1 ? 's' : ''})`;
                btn.onclick = appendFaceChunk;
                wrap.appendChild(btn);
                gridEl.appendChild(wrap);
            }
        };
        appendFaceChunk();
        return;
    }

    const items = _personTimelineData.items || _personTimelineData.faces || [];
    currentGalleryItems = items;
    lightboxIsCustomItem = false;
    gridEl.className = 'space-y-6';
    _renderPagedMediaBatchGrid('tl-faces-grid', items);
    if (typeof updateFloatingGroupPill === 'function') updateFloatingGroupPill();
}

function togglePersonFaceEditMode() {
    _personFaceEditMode = !_personFaceEditMode;
    selectedGalleryPaths.clear();
    updateGalleryBatchBar();
    _renderPersonTimelineGrid();
}

async function openTimeline(pid) {
    currentTimelinePersonId = pid;
    _personFaceEditMode = false;
    selectedFaceIds.clear();
    selectedGalleryPaths.clear();
    updateGalleryBatchBar();
    toggleFacesFilterMenu(false);
    if (typeof _setOptionsDrawerState === 'function') _setOptionsDrawerState('faces-options-drawer', 'faces-options-btn', false);
    if (typeof _syncTopbarOptionsButton === 'function') _syncTopbarOptionsButton();

    const pRes = await fetch('/api/persons');
    if (!pRes.ok) {
        if (typeof showAppToast === 'function') showAppToast("Impossible de charger la liste des personnes.", 'error');
        return;
    }
    const pData = await pRes.json();
    document.getElementById('tl-target-person-select').innerHTML = '<option value="">-- Choisir une personne --</option>' +
        (pData.persons||[]).filter(x => x.person_id !== pid).map(x => `<option value="${x.person_id}">${escapeHtml(x.name)}</option>`).join('');

    const sortBy = document.getElementById('gal-sort-by')?.value || 'date';
    const sortOrd = document.getElementById('gal-sort-order')?.value || 'desc';
    const res = await fetch(`/api/person/${pid}/timeline?sort_by=${encodeURIComponent(sortBy)}&sort_order=${encodeURIComponent(sortOrd)}`);
    if (!res.ok) {
        if (typeof showAppToast === 'function') showAppToast("Impossible de charger la chronologie de cette personne.", 'error');
        return;
    }
    const d = await res.json();
    if (currentTab !== 'faces' || currentTimelinePersonId !== pid) return;
    _personTimelineData = d;
    const photos = d.items || d.faces || [];

    document.getElementById('persons-overview-panel').classList.add('hidden');
    document.getElementById('person-timeline-modal').classList.remove('hidden');
    document.getElementById('tl-person-name').textContent = d.person.name || 'Inconnu';
    const tlCntEl = document.getElementById('tl-person-count');
    if (tlCntEl) {
        const cnt = photos.length;
        tlCntEl.textContent = `${cnt} élément${cnt > 1 ? 's' : ''}`;
    }
    const selCntEl = document.getElementById('tl-sel-count');
    if (selCntEl) selCntEl.textContent = '0 sélectionné(s)';
    _renderPersonTimelineGrid();
}

function closeTimeline() {
    currentTimelinePersonId = null;
    _personTimelineData = null;
    _personFaceEditMode = false;
    selectedFaceIds.clear();
    selectedGalleryPaths.clear();
    updateGalleryBatchBar();
    if (typeof _mountFilterDrawerForActiveView === 'function') _mountFilterDrawerForActiveView(false);
    document.getElementById('person-timeline-modal').classList.add('hidden');
    document.getElementById('persons-overview-panel').classList.remove('hidden');
    if (typeof _syncTopbarOptionsButton === 'function') _syncTopbarOptionsButton();
    if (typeof updateFloatingGroupPill === 'function') updateFloatingGroupPill();
    loadPersons();
}

async function reassignSelectedFaces(action) {
    if (!selectedFaceIds.size) return;
    const tPid = document.getElementById('tl-target-person-select').value;
    const res = await fetch('/api/faces/reassign', {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({face_ids:Array.from(selectedFaceIds), action, target_person_id: tPid ? parseInt(tPid,10) : null})
    });
    if (!res.ok) {
        if (typeof showAppToast === 'function') showAppToast("Échec de la réassignation des visages.", 'error');
        return;
    }
    openTimeline(currentTimelinePersonId);
}

async function syncExifNow() {
    const res = await fetch('/api/faces/sync_exif', {method:'POST'});
    if (!res.ok) {
        if (typeof showAppToast === 'function') showAppToast("Échec de la synchronisation EXIF.", 'error');
        return;
    }
    const d = await res.json();
    showAppToast(`${d.synced_photos} fichiers synchronisés dans l'EXIF/XMP.`, 'success');
}

// ==================== LIEUX ====================

let leafletMap = null, markerCluster = null;
let _placesBucketsList = [];
let _allPlacesBucketsList = [];
let _openedPlaceBucketIdx = -1;
let _openedPlaceBucketKey = '';
let placesLayout = localStorage.getItem('phototo_places_layout') || 'GRID';
let placesSize = localStorage.getItem('phototo_places_size') || 'MD';
let placesShowCityShapeGrid = localStorage.getItem('phototo_places_shape_grid') !== '0';
let placesShowCityShapeBanner = localStorage.getItem('phototo_places_shape_banner') !== '0';
let mapHeightMode = ['SM', 'MD', 'LG'].includes(localStorage.getItem('phototo_map_height'))
    ? localStorage.getItem('phototo_map_height')
    : 'MD';
let mapFilterByViewport = false;
let selectedPlacesYears = [];
let selectedPlacesMonths = [];
let selectedPlacesContents = [];
let selectedPlacesPeriods = [];
let _lastMapPointsForFit = [];
let _lastZonePlacesForMap = [];
let _mapBoundaryMode = 'AUTO'; // 'AUTO' | 'countries' | 'regions' | 'departements'
let _mapAdminLayer = null;
let _mapSelectionHighlightLayer = null;
let _selectedMapZone = null; // { id, name, level, iso, feature }
let _mapActiveBoundaryLevel = 'countries';
let _mapBoundaryFetchTimer = null;
let _mapBoundaryReqSeq = 0;
const _MAP_BOUNDARY_CACHE_MAX = 24;
const _mapBoundaryGeoCache = new Map();

function _pointInRing(x, y, ring) {
    if (!Array.isArray(ring) || ring.length < 3) return false;
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const xi = ring[i][0], yi = ring[i][1];
        const xj = ring[j][0], yj = ring[j][1];
        const intersect = ((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-12) + xi);
        if (intersect) inside = !inside;
    }
    return inside;
}

function _pointInPolygonCoords(x, y, rings) {
    if (!Array.isArray(rings) || !rings.length || !_pointInRing(x, y, rings[0])) return false;
    for (let r = 1; r < rings.length; r++) {
        if (_pointInRing(x, y, rings[r])) return false;
    }
    return true;
}

function _pointInGeoJsonFeature(lat, lon, feature) {
    if (!feature || !feature.geometry) return false;
    const x = Number(lon), y = Number(lat);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    const bbox = feature.properties?.bbox;
    if (Array.isArray(bbox) && bbox.length >= 4) {
        if (x < bbox[0] || x > bbox[2] || y < bbox[1] || y > bbox[3]) return false;
    }
    const geom = feature.geometry;
    if (geom.type === 'Polygon') {
        return _pointInPolygonCoords(x, y, geom.coordinates);
    }
    if (geom.type === 'MultiPolygon') {
        for (let p = 0; p < (geom.coordinates || []).length; p++) {
            if (_pointInPolygonCoords(x, y, geom.coordinates[p])) return true;
        }
    }
    return false;
}

function _ringBbox(ring) {
    let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
    for (let i = 0; i < ring.length; i++) {
        const lon = Number(ring[i][0]);
        const lat = Number(ring[i][1]);
        if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
    }
    if (!Number.isFinite(minLon)) return null;
    return { minLon, minLat, maxLon, maxLat };
}

function _getSmartFeatureBounds(feature, fallbackLayer = null) {
    if (typeof L === 'undefined') return null;
    const geom = feature?.geometry;
    if (geom && geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates) && geom.coordinates.length > 1) {
        const boxes = [];
        for (let i = 0; i < geom.coordinates.length; i++) {
            const outer = geom.coordinates[i]?.[0];
            if (!Array.isArray(outer) || outer.length < 3) continue;
            const b = _ringBbox(outer);
            if (!b) continue;
            const spanLon = b.maxLon - b.minLon;
            const spanLat = b.maxLat - b.minLat;
            if (spanLon > 180) continue;
            boxes.push({ ...b, area: Math.max(0.01, spanLon) * Math.max(0.01, spanLat) });
        }
        if (boxes.length) {
            boxes.sort((a, b) => b.area - a.area);
            const primary = boxes[0];
            const cLon = (primary.minLon + primary.maxLon) / 2;
            const cLat = (primary.minLat + primary.maxLat) / 2;
            // Inclut les îles proches (ex. Corse) sans dilater la vue avec les DROM-COM lointains
            let uMinLon = primary.minLon, uMinLat = primary.minLat, uMaxLon = primary.maxLon, uMaxLat = primary.maxLat;
            for (let i = 1; i < boxes.length; i++) {
                const cand = boxes[i];
                const mLon = (cand.minLon + cand.maxLon) / 2;
                const mLat = (cand.minLat + cand.maxLat) / 2;
                if (Math.abs(mLon - cLon) <= 12 && Math.abs(mLat - cLat) <= 10) {
                    uMinLon = Math.min(uMinLon, cand.minLon);
                    uMinLat = Math.min(uMinLat, cand.minLat);
                    uMaxLon = Math.max(uMaxLon, cand.maxLon);
                    uMaxLat = Math.max(uMaxLat, cand.maxLat);
                }
            }
            return new L.LatLngBounds([uMinLat, uMinLon], [uMaxLat, uMaxLon]);
        }
    }
    if (fallbackLayer?.getBounds) {
        const b = fallbackLayer.getBounds();
        if (b && b.isValid && b.isValid()) return b;
    }
    const bb = feature?.properties?.bbox;
    if (Array.isArray(bb) && bb.length >= 4) {
        return new L.LatLngBounds([bb[1], bb[0]], [bb[3], bb[2]]);
    }
    return null;
}

function _getMapAccentColor() {
    const cssAcc = getComputedStyle(document.documentElement).getPropertyValue('--sel-color').trim();
    return cssAcc || '#10b981';
}

function _isViewportInFrance(bounds) {
    if (!bounds || !bounds.isValid || !bounds.isValid()) return false;
    const c = bounds.getCenter();
    if (c.lat >= 41.0 && c.lat <= 51.5 && c.lng >= -5.5 && c.lng <= 10.0) return true;
    return false;
}

function _resolveEffectiveBoundaryLevel() {
    if (_mapBoundaryMode !== 'AUTO') return _mapBoundaryMode;
    if (!leafletMap) return 'countries';
    const z = leafletMap.getZoom();
    if (z <= 4) return 'countries';
    if (z >= 9) return 'cities';
    const bounds = leafletMap.getBounds();
    if (z >= 7 && (_isViewportInFrance(bounds) || _selectedMapZone?.iso === 'FR')) {
        return 'departements';
    }
    return 'regions';
}

function syncMapBoundaryLevelButtons() {
    ['AUTO', 'countries', 'regions', 'departements', 'cities'].forEach(lvl => {
        const b = document.getElementById(`map-level-btn-${lvl}`);
        if (b) {
            b.classList.toggle('nav-item-active', lvl === _mapBoundaryMode);
            b.classList.toggle('ui-pill', lvl !== _mapBoundaryMode);
        }
    });
}

function setMapBoundaryLevel(mode) {
    _mapBoundaryMode = ['AUTO', 'countries', 'regions', 'departements', 'cities'].includes(mode) ? mode : 'AUTO';
    syncMapBoundaryLevelButtons();
    if (_mapBoundaryMode === 'cities' && leafletMap && leafletMap.getZoom() < 9) {
        const center = _selectedMapZone?.feature
            ? (_getSmartFeatureBounds(_selectedMapZone.feature)?.getCenter() || leafletMap.getCenter())
            : leafletMap.getCenter();
        leafletMap.setView(center, 10);
    } else if (_mapBoundaryMode === 'departements' && leafletMap) {
        const b = leafletMap.getBounds();
        if (!_isViewportInFrance(b) || leafletMap.getZoom() < 5) {
            leafletMap.setView([46.6, 2.2], 6);
        }
    } else if (_mapBoundaryMode === 'regions' && leafletMap && leafletMap.getZoom() < 4) {
        const center = _selectedMapZone?.feature
            ? (_getSmartFeatureBounds(_selectedMapZone.feature)?.getCenter() || leafletMap.getCenter())
            : leafletMap.getCenter();
        leafletMap.setView(center, 4);
    }
    _refreshMapAdminBoundaries(true);
}

function _getAdminLayerStyle(feature, isHover = false) {
    const offline = typeof isOfflineModeEnabled === 'function' && isOfflineModeEnabled();
    const theme = document.documentElement.getAttribute('data-theme') || 'light';
    const isDark = theme === 'dark' || theme === 'oled';
    const accent = _getMapAccentColor();
    const fId = feature?.properties?.id;
    const isSel = Boolean(_selectedMapZone && fId && _selectedMapZone.id === fId);

    if (isSel) {
        return {
            color: accent,
            weight: 2.5,
            opacity: 1,
            fillColor: accent,
            fillOpacity: offline ? 0.34 : 0.22,
        };
    }
    if (isHover) {
        return {
            color: accent,
            weight: 1.8,
            opacity: 0.9,
            fillColor: accent,
            fillOpacity: offline ? 0.18 : 0.14,
        };
    }
    if (offline) {
        return {
            color: isDark ? '#334155' : '#94a3b8',
            weight: 0.9,
            opacity: 0.9,
            fillColor: isDark ? '#1e293b' : '#f1f5f9',
            fillOpacity: 1,
        };
    }
    return {
        color: isDark ? '#64748b' : '#475569',
        weight: 0.85,
        opacity: 0.38,
        fillColor: isDark ? '#94a3b8' : '#334155',
        fillOpacity: 0.02,
    };
}

function _renderSelectedZoneHighlightLayer() {
    if (!leafletMap) return;
    if (_mapSelectionHighlightLayer) {
        leafletMap.removeLayer(_mapSelectionHighlightLayer);
        _mapSelectionHighlightLayer = null;
    }
    if (!_selectedMapZone || !_selectedMapZone.feature) return;
    const accent = _getMapAccentColor();
    _mapSelectionHighlightLayer = new L.GeoJSON(_selectedMapZone.feature, {
        interactive: false,
        style: () => ({
            color: accent,
            weight: 2.8,
            opacity: 1,
            fillColor: accent,
            fillOpacity: 0.18,
        }),
    }).addTo(leafletMap);
}

function refreshMapAdminBoundaryStyles() {
    if (_mapAdminLayer) {
        _mapAdminLayer.setStyle(feat => _getAdminLayerStyle(feat, false));
    }
    _renderSelectedZoneHighlightLayer();
}

function _selectMapAdminZone(feature, layer) {
    const props = feature?.properties || {};
    const zId = props.id || `${props.level || 'zone'}:${props.name || ''}`;
    if (_selectedMapZone && _selectedMapZone.id === zId) {
        clearMapZoneSelection();
        return;
    }
    _selectedMapZone = {
        id: zId,
        name: props.name || 'Zone',
        level: props.level || _mapActiveBoundaryLevel,
        iso: props.iso || '',
        country: props.country || (props.level === 'country' ? props.name : ''),
        feature,
    };
    refreshMapAdminBoundaryStyles();
    renderPlacesOverviewFromCache(true);

    if (props.level === 'country' && _mapBoundaryMode === 'AUTO' && leafletMap) {
        const z = leafletMap.getZoom();
        if (z <= 4) {
            const b = _getSmartFeatureBounds(feature, layer);
            if (b && b.isValid && b.isValid()) {
                leafletMap.fitBounds(b, { padding: [20, 20], maxZoom: 6 });
                if (leafletMap.getZoom() <= 4) {
                    leafletMap.setView(b.getCenter(), 5);
                }
            }
        }
    }
}

function clearMapZoneSelection(reRender = true) {
    _selectedMapZone = null;
    _renderSelectedZoneHighlightLayer();
    if (_mapAdminLayer) {
        _mapAdminLayer.setStyle(feat => _getAdminLayerStyle(feat, false));
    }
    if (reRender) {
        renderPlacesOverviewFromCache(true);
    } else {
        const banner = document.getElementById('map-selected-zone-banner');
        if (banner) banner.classList.add('hidden');
    }
}

function _getFilteredPlacesWithZone(filteredBase) {
    if (!_selectedMapZone || !_selectedMapZone.feature) {
        return filteredBase || [];
    }
    const out = [];
    (filteredBase || []).forEach(pl => {
        const matchedItems = (pl.items || []).filter(pt =>
            _pointInGeoJsonFeature(pt.latitude, pt.longitude, _selectedMapZone.feature)
        );
        if (matchedItems.length > 0) {
            let latestTs = 0;
            let hasFav = false;
            matchedItems.forEach(pt => {
                if ((pt.timestamp || 0) > latestTs) latestTs = pt.timestamp || 0;
                if (pt.is_favorite) hasFav = true;
            });
            out.push({
                ...pl,
                lat: matchedItems[0].latitude,
                lon: matchedItems[0].longitude,
                items: matchedItems,
                count: matchedItems.length,
                recent_ts: latestTs || pl.recent_ts,
                has_favorite: hasFav,
            });
        }
    });
    return out;
}

function _updateSelectedZoneBanner(zonePlaces, totalMediaCount) {
    const banner = document.getElementById('map-selected-zone-banner');
    if (!banner) return;
    if (!_selectedMapZone) {
        banner.classList.add('hidden');
        return;
    }
    banner.classList.remove('hidden');
    const lvlLabels = { country: 'Pays', region: 'Région / État', departement: 'Département' };
    const badgeEl = document.getElementById('map-selected-zone-badge');
    const titleEl = document.getElementById('map-selected-zone-title');
    const statsEl = document.getElementById('map-selected-zone-stats');
    const photosBtn = document.getElementById('map-selected-zone-photos-btn');
    if (badgeEl) badgeEl.textContent = lvlLabels[_selectedMapZone.level] || 'Zone';
    if (titleEl) titleEl.textContent = _selectedMapZone.name || 'Zone sélectionnée';
    const cityCnt = (zonePlaces || []).length;
    if (statsEl) {
        statsEl.textContent = `${cityCnt} ville${cityCnt > 1 ? 's' : ''} · ${totalMediaCount} média${totalMediaCount > 1 ? 's' : ''}`;
    }
    if (photosBtn) {
        photosBtn.classList.toggle('hidden', totalMediaCount <= 0);
        photosBtn.textContent = `Voir les ${totalMediaCount} photo${totalMediaCount > 1 ? 's' : ''}`;
    }
}

function openSelectedMapZonePhotos() {
    if (!_selectedMapZone || !_selectedMapZone.feature) return;
    const groupFiltered = typeof filterItemsByActiveCustomGroup === 'function'
        ? filterItemsByActiveCustomGroup('places', _allPlacesBucketsList, pl => pl.bucket_key)
        : _allPlacesBucketsList;
    const filteredBase = _filterPlacesList(groupFiltered);
    const zonePlaces = _getFilteredPlacesWithZone(filteredBase);
    const seen = new Set();
    const rawItems = [];
    zonePlaces.forEach(pl => {
        (pl.items || []).forEach(pt => {
            const k = pt.source_path || pt.dest_path;
            if (!k || seen.has(k)) return;
            seen.add(k);
            rawItems.push(pt);
        });
    });
    if (!rawItems.length) return;

    _openedPlaceBucketIdx = -1;
    _openedPlaceBucketKey = `zone:${_selectedMapZone.id}`;
    selectedGalleryPaths.clear();
    if (typeof updateGalleryBatchBar === 'function') updateGalleryBatchBar();
    togglePlacesFilterMenu(false);
    if (typeof _setOptionsDrawerState === 'function') _setOptionsDrawerState('places-options-drawer', 'places-options-btn', false);
    if (typeof applyPageDefaultOptions === 'function') applyPageDefaultOptions('place_single', false);

    const overview = document.getElementById('map-overview-panel');
    const single = document.getElementById('place-single-panel');
    if (overview) overview.classList.add('hidden');
    if (single) single.classList.remove('hidden');
    if (typeof _syncTopbarOptionsButton === 'function') _syncTopbarOptionsButton();

    const titleEl = document.getElementById('single-place-title');
    const subEl = document.getElementById('single-place-subtitle');
    const cntEl = document.getElementById('single-place-count');
    if (titleEl) titleEl.textContent = _selectedMapZone.name || 'Zone';
    if (subEl) {
        const subParts = [`${zonePlaces.length} ville${zonePlaces.length > 1 ? 's' : ''}`];
        if (_selectedMapZone.country && _selectedMapZone.country !== _selectedMapZone.name) {
            subParts.push(_selectedMapZone.country);
        }
        subEl.textContent = subParts.join(' · ');
        subEl.classList.remove('hidden');
    }

    const sortedItems = _sortSinglePlaceItems(rawItems);
    if (cntEl) cntEl.textContent = `${sortedItems.length} élément${sortedItems.length > 1 ? 's' : ''}`;
    currentGalleryItems = sortedItems;
    lightboxIsCustomItem = false;
    const gridEl = document.getElementById('place-single-grid');
    if (gridEl) {
        gridEl.className = 'space-y-6';
        _renderPagedMediaBatchGrid('place-single-grid', sortedItems);
    }
    if (typeof updateFloatingGroupPill === 'function') updateFloatingGroupPill();
}

async function _fetchBoundaryGeoJson(level, bboxStr) {
    const key = level === 'countries' ? 'countries' : `${level}|${bboxStr}`;
    if (_mapBoundaryGeoCache.has(key)) {
        const hit = _mapBoundaryGeoCache.get(key);
        _mapBoundaryGeoCache.delete(key);
        _mapBoundaryGeoCache.set(key, hit);
        return hit;
    }
    const url = level === 'countries'
        ? '/static/vendor/map/world_countries.geojson'
        : `/api/map/boundaries?level=${encodeURIComponent(level)}&bbox=${encodeURIComponent(bboxStr)}`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    if (_mapBoundaryGeoCache.size >= _MAP_BOUNDARY_CACHE_MAX) {
        const oldestKey = _mapBoundaryGeoCache.keys().next().value;
        if (oldestKey !== undefined) _mapBoundaryGeoCache.delete(oldestKey);
    }
    _mapBoundaryGeoCache.set(key, data);
    return data;
}

function _scheduleMapBoundaryRefresh(immediate = false) {
    clearTimeout(_mapBoundaryFetchTimer);
    if (immediate) {
        _refreshMapAdminBoundaries(false);
    } else {
        _mapBoundaryFetchTimer = setTimeout(() => _refreshMapAdminBoundaries(false), 140);
    }
}

async function _refreshMapAdminBoundaries(force = false) {
    if (!leafletMap || typeof L === 'undefined') return;
    const effLevel = _resolveEffectiveBoundaryLevel();
    _mapActiveBoundaryLevel = effLevel;

    let bboxStr = '';
    if (effLevel !== 'countries') {
        const b = leafletMap.getBounds();
        if (b && b.isValid && b.isValid()) {
            if (effLevel === 'cities') {
                const minLon = Math.max(-180, +(b.getWest() - 0.15).toFixed(2));
                const minLat = Math.max(-90, +(b.getSouth() - 0.15).toFixed(2));
                const maxLon = Math.min(180, +(b.getEast() + 0.15).toFixed(2));
                const maxLat = Math.min(90, +(b.getNorth() + 0.15).toFixed(2));
                bboxStr = `${minLon},${minLat},${maxLon},${maxLat}`;
            } else {
                const minLon = Math.max(-180, Math.floor((b.getWest() - 2) * 2) / 2);
                const minLat = Math.max(-90, Math.floor((b.getSouth() - 2) * 2) / 2);
                const maxLon = Math.min(180, Math.ceil((b.getEast() + 2) * 2) / 2);
                const maxLat = Math.min(90, Math.ceil((b.getNorth() + 2) * 2) / 2);
                bboxStr = `${minLon},${minLat},${maxLon},${maxLat}`;
            }
        }
    }

    const reqKey = effLevel === 'countries' ? 'countries' : `${effLevel}|${bboxStr}`;
    if (!force && _mapAdminLayer && _mapAdminLayer._phototoReqKey === reqKey) {
        return;
    }

    const seq = ++_mapBoundaryReqSeq;
    const geo = await _fetchBoundaryGeoJson(effLevel, bboxStr);
    if (seq !== _mapBoundaryReqSeq || !geo || !leafletMap) return;

    if (_mapAdminLayer) {
        leafletMap.removeLayer(_mapAdminLayer);
        _mapAdminLayer = null;
    }

    _mapAdminLayer = new L.GeoJSON(geo, {
        smoothFactor: 1.0,
        style: feat => _getAdminLayerStyle(feat, false),
        onEachFeature: (feat, layer) => {
            const props = feat?.properties || {};
            const labelName = props.name || '';
            if (labelName) {
                const extra = ((props.level === 'region' || props.level === 'city') && props.country && props.country !== labelName)
                    ? `${labelName} · ${props.country}`
                    : labelName;
                layer.bindTooltip(escapeHtml(extra), { sticky: true, direction: 'top', className: 'phototo-offline-country-tip' });
            }
            layer.on({
                mouseover: (ev) => {
                    const target = ev.target;
                    target.setStyle(_getAdminLayerStyle(feat, true));
                    if (target.bringToFront) target.bringToFront();
                },
                mouseout: (ev) => {
                    if (_mapAdminLayer) _mapAdminLayer.resetStyle(ev.target);
                    if (_mapSelectionHighlightLayer && _mapSelectionHighlightLayer.bringToFront) {
                        _mapSelectionHighlightLayer.bringToFront();
                    }
                },
                click: (ev) => {
                    L.DomEvent.stopPropagation(ev);
                    _selectMapAdminZone(feat, ev.target);
                },
            });
        },
    }).addTo(leafletMap);
    _mapAdminLayer._phototoReqKey = reqKey;
    if (_mapAdminLayer.bringToBack) {
        _mapAdminLayer.bringToBack();
    }
    _renderSelectedZoneHighlightLayer();
}

function syncPlacesLayoutSizeButtons() {
    ['GRID', 'POSTER', 'LIST'].forEach(l => {
        const b = document.getElementById(`places-layout-btn-${l}`);
        if (b) {
            b.classList.toggle('nav-item-active', l === placesLayout);
            b.classList.toggle('ui-pill', l !== placesLayout);
        }
    });
    const sl = document.getElementById('places-size-slider');
    if (sl) {
        sl.value = String(typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(placesSize) : 3);
        if (typeof syncSizeSliderTrack === 'function') syncSizeSliderTrack(sl);
    }
    if (typeof syncListColsUI === 'function' && typeof getListColsPref === 'function') {
        syncListColsUI('places-list-cols-wrap', placesLayout === 'LIST', getListColsPref('places', 2));
    }
    const shapeWrap = document.getElementById('places-city-shape-wrap');
    if (shapeWrap) {
        const showOpt = placesLayout === 'GRID' || placesLayout === 'POSTER';
        shapeWrap.classList.toggle('hidden', !showOpt);
        shapeWrap.classList.toggle('flex', showOpt);
        const active = placesLayout === 'POSTER' ? placesShowCityShapeBanner : placesShowCityShapeGrid;
        const onBtn = document.getElementById('places-shape-on-btn');
        const offBtn = document.getElementById('places-shape-off-btn');
        if (onBtn) {
            onBtn.classList.toggle('nav-item-active', active);
            onBtn.classList.toggle('opacity-55', !active);
        }
        if (offBtn) {
            offBtn.classList.toggle('nav-item-active', !active);
            offBtn.classList.toggle('opacity-55', active);
        }
    }
}

let _worldMapExpanded = false;

function _ensureLeafletMapInitialized() {
    if (leafletMap || typeof L === 'undefined') return false;
    const mapEl = document.getElementById('world-map');
    if (!mapEl) return false;
    leafletMap = new L.Map('world-map').setView([46.6, 1.88], 5);
    phototoAttachMapBaseLayers(leafletMap, { interactive: false, skipVector: true });
    markerCluster = new L.MarkerClusterGroup({ chunkedLoading: true });
    leafletMap.addLayer(markerCluster);
    leafletMap.on('moveend zoomend', () => {
        _scheduleMapBoundaryRefresh(false);
        if (mapFilterByViewport) renderPlacesOverviewFromCache(false);
    });
    return true;
}

function toggleWorldMapExpanded(forceState = null) {
    const next = forceState === null ? !_worldMapExpanded : !!forceState;
    _worldMapExpanded = next;
    const card = document.getElementById('world-map-card');
    if (_worldMapExpanded && mapHeightMode === 'HIDE') {
        mapHeightMode = 'MD';
        localStorage.setItem('phototo_map_height', mapHeightMode);
        syncMapHeightButtons();
    }
    if (card) {
        card.classList.toggle('hidden', !_worldMapExpanded);
    }
    if (typeof renderPlacesOverviewFromCache === 'function') {
        renderPlacesOverviewFromCache(false);
    }
    if (_worldMapExpanded) {
        const created = _ensureLeafletMapInitialized();
        if (created) {
            _syncMapMarkersToPlaces(_lastZonePlacesForMap);
        } else if (typeof refreshLeafletOfflineLayers === 'function') {
            refreshLeafletOfflineLayers();
        }
        if (leafletMap && mapHeightMode !== 'HIDE') {
            setTimeout(() => {
                leafletMap.invalidateSize();
                _scheduleMapBoundaryRefresh(true);
            }, 140);
        }
        if (_allPlacesBucketsList.length === 0 && typeof loadWorldMap === 'function') {
            loadWorldMap(false);
        }
    }
}

function syncMapHeightButtons() {
    const heights = { 1: 220, 2: 295, 3: 380, 4: 470, 5: 560, SM: 220, MD: 380, LG: 540 };
    const cardEl = document.getElementById('world-map-card');
    if (cardEl) {
        cardEl.classList.toggle('hidden', !_worldMapExpanded);
    }
    const mapEl = document.getElementById('world-map');
    const savedPx = Number(localStorage.getItem('phototo_map_height_px'));
    const lvl = typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(mapHeightMode) : 3;
    const heightPx = (Number.isFinite(savedPx) && savedPx >= 180 && savedPx <= 760)
        ? savedPx
        : (heights[mapHeightMode] || heights[lvl] || 380);
    if (mapEl) {
        mapEl.classList.remove('hidden');
        mapEl.style.height = `${heightPx}px`;
    }
    const vpBtn = document.getElementById('map-viewport-filter-btn');
    if (vpBtn) {
        vpBtn.classList.toggle('nav-item-active', mapFilterByViewport);
        vpBtn.classList.toggle('ui-pill', !mapFilterByViewport);
    }
}

function _initMapResizeHandle() {
    const handle = document.getElementById('map-resize-handle');
    const mapEl = document.getElementById('world-map');
    if (!handle || !mapEl || handle.dataset.bound === '1') return;
    handle.dataset.bound = '1';

    let dragging = false;
    let startY = 0;
    let startH = 380;

    const onMove = (clientY) => {
        if (!dragging) return;
        const nextH = Math.max(180, Math.min(760, Math.round(startH + (clientY - startY))));
        mapEl.style.height = `${nextH}px`;
        if (leafletMap) leafletMap.invalidateSize({ animate: false });
    };

    const onEnd = () => {
        if (!dragging) return;
        dragging = false;
        document.body.style.userSelect = '';
        const finalH = parseInt(mapEl.style.height, 10);
        if (Number.isFinite(finalH) && finalH >= 180 && finalH <= 760) {
            localStorage.setItem('phototo_map_height_px', String(finalH));
        }
        if (leafletMap) leafletMap.invalidateSize();
    };

    handle.addEventListener('mousedown', (e) => {
        e.preventDefault();
        dragging = true;
        startY = e.clientY;
        startH = mapEl.getBoundingClientRect().height || 380;
        document.body.style.userSelect = 'none';
    });
    window.addEventListener('mousemove', (e) => onMove(e.clientY));
    window.addEventListener('mouseup', onEnd);

    handle.addEventListener('touchstart', (e) => {
        if (!e.touches || !e.touches.length) return;
        dragging = true;
        startY = e.touches[0].clientY;
        startH = mapEl.getBoundingClientRect().height || 380;
    }, { passive: true });
    window.addEventListener('touchmove', (e) => {
        if (dragging && e.touches && e.touches.length) onMove(e.touches[0].clientY);
    }, { passive: true });
    window.addEventListener('touchend', onEnd);
}

function setMapHeightMode(mode) {
    mapHeightMode = String(typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(mode) : 3);
    localStorage.setItem('phototo_map_height', mapHeightMode);
    _worldMapExpanded = true;
    syncMapHeightButtons();
    if (_ensureLeafletMapInitialized()) {
        _syncMapMarkersToPlaces(_lastZonePlacesForMap);
        _scheduleMapBoundaryRefresh(true);
    }
    if (typeof renderPlacesOverviewFromCache === 'function') {
        renderPlacesOverviewFromCache(false);
    }
    if (leafletMap) {
        setTimeout(() => leafletMap.invalidateSize(), 140);
    }
}

function toggleMapViewportFilter() {
    mapFilterByViewport = !mapFilterByViewport;
    syncMapHeightButtons();
    renderPlacesOverviewFromCache(false);
}

function fitWorldMapToMarkers() {
    if (!leafletMap) toggleWorldMapExpanded(true);
    if (!leafletMap) return;
    if (mapHeightMode === 'HIDE') {
        setMapHeightMode('MD');
    }
    const pts = _lastMapPointsForFit.length ? _lastMapPointsForFit : [];
    setTimeout(() => {
        leafletMap.invalidateSize();
        if (pts.length === 1) {
            leafletMap.setView([pts[0].latitude, pts[0].longitude], 11);
        } else if (pts.length > 1) {
            const bounds = new L.LatLngBounds(pts.map(p => [p.latitude, p.longitude]));
            if (bounds.isValid()) leafletMap.fitBounds(bounds, { padding: [32, 32], maxZoom: 13 });
        } else {
            leafletMap.setView([46.6, 1.88], 5);
        }
    }, 100);
}

function setPlacesLayout(layout) {
    placesLayout = layout;
    localStorage.setItem('phototo_places_layout', layout);
    syncPlacesLayoutSizeButtons();
    renderPlacesOverviewFromCache(false);
}

function setPlacesSize(size) {
    placesSize = String(typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(size) : 3);
    localStorage.setItem('phototo_places_size', placesSize);
    syncPlacesLayoutSizeButtons();
    renderPlacesOverviewFromCache(false);
}

function setPlacesCityShapeEnabled(enabled) {
    const val = !!enabled;
    if (placesLayout === 'POSTER') {
        placesShowCityShapeBanner = val;
        localStorage.setItem('phototo_places_shape_banner', val ? '1' : '0');
    } else if (placesLayout === 'GRID') {
        placesShowCityShapeGrid = val;
        localStorage.setItem('phototo_places_shape_grid', val ? '1' : '0');
    }
    syncPlacesLayoutSizeButtons();
    renderPlacesOverviewFromCache(false);
}

function togglePlacesSortOrder() {
    _toggleSortOrderInput('places-sort-order', 'places-sort-dir-btn', 'places-sort-arrow', onPlacesControlsChanged);
}

function onPlacesControlsChanged() {
    renderPlacesOverviewFromCache(true);
}

document.addEventListener('DOMContentLoaded', () => {
    syncPlacesLayoutSizeButtons();
    syncMapHeightButtons();
    _initMapResizeHandle();
});

function togglePlacesFilterMenu(forceState) {
    const pop = document.getElementById('places-filter-popover');
    if (!pop) return;
    const willOpen = typeof forceState === 'boolean' ? forceState : pop.classList.contains('hidden');
    pop.classList.toggle('hidden', !willOpen);
}

function _getActivePlacesPeriodsList() {
    const list = selectedPlacesPeriods.slice();
    const df = document.getElementById('places-date-from')?.value || '';
    const dt = document.getElementById('places-date-to')?.value || '';
    if (df || dt) {
        if (!list.some(p => p.from === df && p.to === dt)) list.push({ from: df, to: dt });
    }
    return list;
}

function populatePlacesYearFilterOptions() {
    const ySel = document.getElementById('places-year');
    if (!ySel) return;
    const yearsSet = new Set();
    (_allPlacesBucketsList || []).forEach(pl => {
        if (pl.recent_ts > 0) yearsSet.add(String(new Date(pl.recent_ts * 1000).getFullYear()));
    });
    const years = Array.from(yearsSet).sort((a, b) => b.localeCompare(a));
    ySel.innerHTML = `<option value="">Années</option>` + years.map(y => `<option value="${y}">${y}</option>`).join('');
}

function togglePlacesMultiFilterValue(kind, selectEl) {
    if (!selectEl || !selectEl.value) return;
    const val = selectEl.value;
    selectEl.value = '';
    const map = { year: selectedPlacesYears, month: selectedPlacesMonths, content: selectedPlacesContents };
    const arr = map[kind];
    if (!arr) return;
    const idx = arr.indexOf(val);
    if (idx >= 0) arr.splice(idx, 1);
    else arr.push(val);
    renderPlacesOverviewFromCache(true);
}

function addPlacesPeriodFromInputs() {
    const dfEl = document.getElementById('places-date-from');
    const dtEl = document.getElementById('places-date-to');
    const df = dfEl?.value || '';
    const dt = dtEl?.value || '';
    if (!df && !dt) return;
    if (!selectedPlacesPeriods.some(p => p.from === df && p.to === dt)) {
        selectedPlacesPeriods.push({ from: df, to: dt });
    }
    if (dfEl) dfEl.value = '';
    if (dtEl) dtEl.value = '';
    renderPlacesOverviewFromCache(true);
}

function removePlacesFilterChip(kind, idx) {
    if (kind === 'year') selectedPlacesYears.splice(idx, 1);
    else if (kind === 'month') selectedPlacesMonths.splice(idx, 1);
    else if (kind === 'content') selectedPlacesContents.splice(idx, 1);
    else if (kind === 'period') selectedPlacesPeriods.splice(idx, 1);
    renderPlacesOverviewFromCache(true);
}

function resetAllPlacesFilters() {
    selectedPlacesYears = [];
    selectedPlacesMonths = [];
    selectedPlacesContents = [];
    selectedPlacesPeriods = [];
    const dfEl = document.getElementById('places-date-from');
    const dtEl = document.getElementById('places-date-to');
    if (dfEl) dfEl.value = '';
    if (dtEl) dtEl.value = '';
    renderPlacesOverviewFromCache(true);
}

function _renderPlacesFilterChipsAndBadge() {
    const contentLabels = {
        DOMESTIC: "Pays d'origine",
        FOREIGN: 'Étranger',
        HAS_FAVORITES: 'Avec favoris',
        MULTI_MEDIA: 'Plusieurs médias (2+)',
        SINGLE_MEDIA: '1 seul média'
    };
    const chips = [];
    selectedPlacesYears.forEach((y, i) => chips.push({ kind: 'year', idx: i, label: y }));
    selectedPlacesMonths.forEach((m, i) => chips.push({ kind: 'month', idx: i, label: (typeof SHORT_MONTHS_FR !== 'undefined' ? SHORT_MONTHS_FR[parseInt(m, 10)] : m) || m }));
    selectedPlacesPeriods.forEach((p, i) => chips.push({ kind: 'period', idx: i, label: `${p.from || '…'} → ${p.to || '…'}` }));
    selectedPlacesContents.forEach((c, i) => chips.push({ kind: 'content', idx: i, label: contentLabels[c] || c }));

    const container = document.getElementById('places-active-filter-chips');
    if (container) {
        if (!chips.length) {
            container.innerHTML = '';
            container.classList.add('hidden');
        } else {
            container.classList.remove('hidden');
            container.innerHTML = chips.map(c =>
                `<span class="plum-btn px-2 py-0.5 rounded-full text-[10px] font-extrabold inline-flex items-center gap-1">
                    <span>${c.label}</span>
                    <button type="button" onclick="event.stopPropagation(); removePlacesFilterChip('${c.kind}', ${c.idx})" class="hover:text-rose-200 font-bold">✕</button>
                </span>`
            ).join('');
        }
    }

    const totalCount = chips.length + ((document.getElementById('places-date-from')?.value || document.getElementById('places-date-to')?.value) ? 1 : 0);
    const countBadge = document.getElementById('places-filter-count');
    if (countBadge) {
        countBadge.textContent = String(totalCount);
        countBadge.classList.toggle('hidden', totalCount <= 0);
    }
    const filterBadge = document.getElementById('places-active-filter-badge');
    const filterText = document.getElementById('places-active-filter-text');
    if (filterBadge && filterText) {
        if (totalCount > 0) {
            filterText.textContent = `${totalCount} filtre${totalCount > 1 ? 's' : ''}`;
            filterBadge.classList.remove('hidden');
            filterBadge.classList.add('inline-flex');
        } else {
            filterBadge.classList.add('hidden');
            filterBadge.classList.remove('inline-flex');
        }
    }
    return totalCount;
}

function _filterPlacesList(places) {
    const periods = _getActivePlacesPeriodsList();
    const locFilters = selectedPlacesContents.filter(c => c === 'DOMESTIC' || c === 'FOREIGN');
    const countFilters = selectedPlacesContents.filter(c => c === 'MULTI_MEDIA' || c === 'SINGLE_MEDIA');
    const needFavorites = selectedPlacesContents.includes('HAS_FAVORITES');

    return (places || []).filter(pl => {
        const ts = pl.recent_ts || 0;
        const dt = ts > 0 ? new Date(ts * 1000) : null;
        const yr = dt ? String(dt.getFullYear()) : '';
        const mo = dt ? String(dt.getMonth() + 1).padStart(2, '0') : '';

        const hasYM = selectedPlacesYears.length > 0 || selectedPlacesMonths.length > 0;
        const hasPer = periods.length > 0;
        if (hasYM || hasPer) {
            let matchYM = false;
            if (hasYM && dt) {
                const okY = !selectedPlacesYears.length || selectedPlacesYears.includes(yr);
                const okM = !selectedPlacesMonths.length || selectedPlacesMonths.includes(mo);
                matchYM = okY && okM;
            }
            let matchPer = false;
            if (hasPer && ts > 0) {
                matchPer = periods.some(per => {
                    let ok = true;
                    if (per.from) ok = ok && ts >= Math.floor(new Date(per.from + 'T00:00:00').getTime() / 1000);
                    if (per.to) ok = ok && ts <= Math.floor(new Date(per.to + 'T23:59:59').getTime() / 1000);
                    return ok;
                });
            }
            if (!(matchYM || matchPer)) return false;
        }

        if (locFilters.length > 0) {
            const okLoc = locFilters.some(c => (c === 'FOREIGN' && pl.is_foreign) || (c === 'DOMESTIC' && !pl.is_foreign));
            if (!okLoc) return false;
        }
        if (needFavorites && !pl.has_favorite) return false;
        if (countFilters.length > 0) {
            const cnt = Number(pl.count) || 0;
            const okCnt = countFilters.some(c => (c === 'MULTI_MEDIA' && cnt >= 2) || (c === 'SINGLE_MEDIA' && cnt === 1));
            if (!okCnt) return false;
        }
        return true;
    });
}

function _comparePlaceItems(a, b, sortBy = 'content', sortOrder = 'desc') {
    const dir = sortOrder === 'asc' ? 1 : -1;
    const nameA = (a.city || a.label || '').trim();
    const nameB = (b.city || b.label || '').trim();
    if (sortBy === 'name') {
        const diff = nameA.localeCompare(nameB, 'fr', { sensitivity: 'base' });
        if (diff !== 0) return dir * diff;
        return dir * ((Number(a.count) || 0) - (Number(b.count) || 0));
    }
    if (sortBy === 'recent') {
        const diff = (a.recent_ts || 0) - (b.recent_ts || 0);
        if (diff !== 0) return dir * diff;
    } else {
        const diff = (Number(a.count) || 0) - (Number(b.count) || 0);
        if (diff !== 0) return dir * diff;
        const rDiff = (a.recent_ts || 0) - (b.recent_ts || 0);
        if (rDiff !== 0) return dir * rDiff;
    }
    return nameA.localeCompare(nameB, 'fr', { sensitivity: 'base' });
}

function getPlacesGridClass() {
    const lvl = typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(placesSize) : 3;
    if (placesLayout === 'LIST') {
        if (typeof getListGridClassForCols === 'function' && typeof getListColsPref === 'function') {
            return getListGridClassForCols(getListColsPref('places', 2), '', 'gap-2.5');
        }
        return 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3';
    }
    if (placesLayout === 'POSTER') {
        if (lvl <= 1) return 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3';
        if (lvl === 2) return 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5';
        if (lvl === 4) return 'grid grid-cols-1 md:grid-cols-2 gap-5';
        if (lvl >= 5) return 'grid grid-cols-1 gap-5';
        return 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4';
    }
    if (lvl <= 1) return 'grid grid-cols-5 sm:grid-cols-7 md:grid-cols-9 lg:grid-cols-12 gap-2';
    if (lvl === 2) return 'grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 gap-2.5';
    if (lvl === 4) return 'grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-5';
    if (lvl >= 5) return 'grid grid-cols-1 sm:grid-cols-2 md:grid-cols-2 lg:grid-cols-3 gap-6';
    return 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4';
}

function _placeGroupKeyAndLabel(pl, groupBy) {
    if (groupBy === 'COUNTRY') {
        const grp = (pl.country || '').trim() || (pl.place_subtitle || '').trim() || 'Localisé';
        return { key: grp.toLowerCase(), label: grp };
    }
    if (groupBy === 'LETTER') {
        const raw = (pl.city || pl.label || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const ch = raw.charAt(0).toUpperCase();
        if (!ch || !/[A-Z]/.test(ch)) return { key: '#', label: '#' };
        return { key: ch, label: ch };
    }
    const ts = pl.recent_ts || 0;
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

let _cityOutlinePaths = {};

function _getPlaceOutlineSvgPath(pl) {
    if (!_cityOutlinePaths || !pl) return '';
    const city = String(pl.city || '').trim().toLowerCase();
    if (!city) return '';
    const country = String(pl.country || '').trim().toLowerCase();
    const exactKey = `${city}|${country}`;
    if (_cityOutlinePaths[exactKey]) return _cityOutlinePaths[exactKey];
    const prefix = `${city}|`;
    for (const [k, v] of Object.entries(_cityOutlinePaths)) {
        if (k.startsWith(prefix) && v) return v;
    }
    return '';
}

function renderPlaceCardHTML(pl) {
    const idx = pl._idx;
    const titleTxt = escapeHtml(pl.city || pl.label || 'Lieu localisé');
    const subTxt = escapeHtml(pl.is_foreign && pl.place_subtitle ? pl.place_subtitle : (pl.country || ''));
    const cnt = Number(pl.count) || 0;
    const pinSvg = `<svg class="w-2.5 h-2.5 shrink-0 opacity-90" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>`;

    const pSzLvl = typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(placesSize) : 3;
    if (placesLayout === 'LIST') {
        const thumbCls = pSzLvl <= 2 ? 'w-10 h-10 rounded-xl' : (pSzLvl >= 4 ? 'w-24 h-24 rounded-2xl' : 'w-16 h-16 rounded-2xl');
        const padCls = pSzLvl <= 2 ? 'p-2 gap-2.5 rounded-2xl' : (pSzLvl >= 4 ? 'p-3.5 gap-4 rounded-3xl' : 'p-2.5 gap-3.5 rounded-2xl');
        const titleCls = pSzLvl <= 2 ? 'text-xs' : (pSzLvl >= 4 ? 'text-base' : 'text-sm');
        const dateStr = pl.recent_ts ? new Date(pl.recent_ts * 1000).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' }) : '';
        const metaParts = [`${cnt} élément${cnt > 1 ? 's' : ''}`, subTxt, dateStr].filter(Boolean).join(' · ');

        return `
        <div onclick="openSinglePlaceView(${idx})" class="place-card ui-card ${padCls} flex items-center cursor-pointer group shadow-sm hover:shadow-lg transition-all duration-150">
            <div class="shrink-0 ${thumbCls} overflow-hidden ui-pill">
                ${renderMediaPreview(pl.cover, "w-full h-full object-cover group-hover:scale-105 transition-transform duration-300")}
            </div>
            <div class="flex-1 min-w-0">
                <div id="place-card-label-${idx}" class="font-extrabold ${titleCls} truncate leading-tight">${titleTxt}</div>
                <div id="place-card-meta-${idx}" class="text-[11px] opacity-60 font-semibold truncate mt-0.5">${metaParts}</div>
            </div>
        </div>`;
    }

    if (placesLayout === 'POSTER') {
        const bannerHeights = { 1: 116, 2: 134, 3: 152, 4: 184, 5: 220 };
        const heightPx = bannerHeights[pSzLvl] || 152;
        const countLabel = `${cnt} élément${cnt > 1 ? 's' : ''}`;
        const outlinePath = placesShowCityShapeBanner ? _getPlaceOutlineSvgPath(pl) : '';
        const outlineSize = Math.round(heightPx * 0.84);
        const outlineSvg = outlinePath
            ? `<svg viewBox="0 0 100 100" aria-hidden="true" class="opacity-80 group-hover:opacity-100 transition-opacity duration-300"
                    style="position:absolute;right:12px;top:50%;transform:translateY(-50%);width:${outlineSize}px;height:${outlineSize}px;z-index:3;pointer-events:none;filter:drop-shadow(0 1px 6px rgba(0,0,0,0.32));">
                   <path d="${outlinePath}" fill="rgba(255,255,255,0.08)" stroke="rgba(255,255,255,0.34)" stroke-width="1.5" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/>
               </svg>`
            : '';
        const overlayBg = outlinePath
            ? 'linear-gradient(to top,rgba(0,0,0,0.84) 0%,rgba(0,0,0,0.28) 54%,transparent 100%),linear-gradient(to left,rgba(0,0,0,0.44) 0%,rgba(0,0,0,0.14) 30%,transparent 56%)'
            : 'linear-gradient(to top,rgba(0,0,0,0.82) 0%,rgba(0,0,0,0.28) 52%,transparent 100%)';
        return `
        <div onclick="openSinglePlaceView(${idx})" class="place-card cursor-pointer group">
            <div class="place-banner-box ui-card w-full overflow-hidden relative shadow-md group-hover:shadow-xl transition-all duration-200"
                 style="height:${heightPx}px;border-radius:22px;">
                ${renderMediaPreview(pl.cover, "w-full h-full object-cover group-hover:scale-105 transition-transform duration-300", { absCover: true })}
                <div style="position:absolute;inset:0;background:${overlayBg};pointer-events:none;z-index:2;"></div>
                ${outlineSvg}
                <div style="position:absolute;left:16px;right:16px;bottom:12px;z-index:5;pointer-events:none;display:flex;align-items:flex-end;justify-content:space-between;gap:12px;">
                    <div class="min-w-0 flex-1">
                        <div id="place-card-label-${idx}" class="text-base font-extrabold text-white truncate" style="text-shadow:0 1px 6px rgba(0,0,0,0.55);">${titleTxt}</div>
                        ${subTxt ? `<div id="place-card-meta-${idx}" class="text-xs font-semibold truncate mt-0.5" style="color:rgba(255,255,255,0.78);text-shadow:0 1px 4px rgba(0,0,0,0.55);">${subTxt}</div>` : ''}
                    </div>
                    <div class="shrink-0 text-[11px] font-medium whitespace-nowrap" style="color:rgba(255,255,255,0.75);text-shadow:0 1px 4px rgba(0,0,0,0.6);">${countLabel}</div>
                </div>
            </div>
        </div>`;
    }

    const radiusCls = pSzLvl >= 4 ? 'rounded-[24px]' : (pSzLvl <= 2 ? 'rounded-[16px]' : 'rounded-[20px]');
    const nameTxtCls = pSzLvl >= 4 ? 'text-sm' : (pSzLvl <= 2 ? 'text-[11px]' : 'text-xs');
    const gridOutlinePath = placesShowCityShapeGrid ? _getPlaceOutlineSvgPath(pl) : '';
    const gridMediaHtml = gridOutlinePath
        ? `<div style="position:absolute;inset:0;background:radial-gradient(circle at center,rgba(255,255,255,0.04) 0%,rgba(0,0,0,0.2) 100%);pointer-events:none;z-index:1;"></div>
           <div style="position:absolute;inset:0;clip-path:url(#place-grid-clip-${idx});-webkit-clip-path:url(#place-grid-clip-${idx});z-index:2;">
               ${renderMediaPreview(pl.cover, "w-full h-full object-cover group-hover:scale-105 transition-transform duration-300")}
           </div>
           <svg viewBox="0 0 100 100" aria-hidden="true" class="opacity-80 group-hover:opacity-100 transition-opacity duration-300"
                style="position:absolute;inset:0;width:100%;height:100%;z-index:3;pointer-events:none;filter:drop-shadow(0 2px 8px rgba(0,0,0,0.35));">
               <defs>
                   <clipPath id="place-grid-clip-${idx}" clipPathUnits="objectBoundingBox">
                       <path d="${gridOutlinePath}" transform="scale(0.01)"/>
                   </clipPath>
               </defs>
               <path d="${gridOutlinePath}" fill="none" stroke="rgba(255,255,255,0.3)" stroke-width="1.5" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/>
           </svg>`
        : `${renderMediaPreview(pl.cover, "w-full h-full object-cover group-hover:scale-105 transition-transform duration-300")}`;

    return `
    <div onclick="openSinglePlaceView(${idx})" class="place-card cursor-pointer group flex flex-col">
        <div class="ui-card aspect-square ${radiusCls} overflow-hidden relative shadow-sm group-hover:shadow-lg transition-all duration-200">
            ${gridMediaHtml}
            <div class="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/45 via-black/10 to-transparent opacity-70 group-hover:opacity-90 transition-opacity z-[4]"></div>
            <span class="pointer-events-none absolute bottom-2 left-2 bg-black/45 backdrop-blur-md border border-white/15 text-white text-[10px] font-bold px-2 py-0.5 rounded-full inline-flex items-center gap-1 z-10">
                ${pinSvg}<span>${cnt}</span>
            </span>
        </div>
        <div class="pt-1.5 px-1">
            <div id="place-card-label-${idx}" class="${nameTxtCls} font-extrabold truncate leading-tight" title="${escapeHtml(pl.label)}">${titleTxt}</div>
            <div id="place-card-meta-${idx}" class="text-[10px] opacity-60 font-semibold mt-0.5 truncate">${subTxt || `${cnt} élément${cnt > 1 ? 's' : ''}`}</div>
        </div>
    </div>`;
}

function _syncMapMarkersToPlaces(filteredPlaces) {
    _lastZonePlacesForMap = filteredPlaces || [];
    const pts = [];
    _lastZonePlacesForMap.forEach(pl => {
        (pl.items || []).forEach(pt => pts.push({ pt, pl }));
    });
    _lastMapPointsForFit = pts.map(x => x.pt);
    const _MAX_MAP_MARKERS = 4000;
    let displayPts = pts;
    if (pts.length > _MAX_MAP_MARKERS) {
        const step = pts.length / _MAX_MAP_MARKERS;
        displayPts = [];
        for (let i = 0; i < _MAX_MAP_MARKERS; i++) {
            displayPts.push(pts[Math.floor(i * step)]);
        }
    }
    const sumEl = document.getElementById('map-toolbar-summary');
    if (sumEl) {
        sumEl.textContent = 'Carte interactive';
    }
    if (!leafletMap || !markerCluster) return;
    markerCluster.clearLayers();
    const markerIcon = typeof phototoCreateModernMarkerIcon === 'function' ? phototoCreateModernMarkerIcon() : undefined;
    const markers = displayPts.map(({ pt, pl }) => {
        const sEnc = typeof encodeSafeArg === 'function' ? encodeSafeArg(pt.source_path || pt.dest_path) : encodeURIComponent(pt.source_path || pt.dest_path).replace(/'/g, '%27');
        const dEnc = typeof encodeSafeArg === 'function' ? encodeSafeArg(pt.dest_path) : encodeURIComponent(pt.dest_path).replace(/'/g, '%27');
        const placeName = escapeHtml(pl.city || pl.label || 'Lieu localisé');
        const popupHtml = `
            <div class="space-y-1.5 w-44">
                <div onclick="openLightboxForCustomItem('${sEnc}', '${dEnc}', ${pt.timestamp || 0})" class="cursor-pointer rounded-xl overflow-hidden">
                    ${renderMediaPreview(pt.dest_path, "w-44 h-28 object-cover rounded-xl")}
                </div>
                <div class="flex items-center justify-between gap-2 text-[11px] font-bold">
                    <span class="truncate">${placeName}</span>
                    <button type="button" onclick="openSinglePlaceView(${pl._idx})" class="text-[10px] underline shrink-0 cursor-pointer">Ouvrir</button>
                </div>
            </div>`;
        return new L.Marker([pt.latitude, pt.longitude], markerIcon ? { icon: markerIcon } : {}).bindPopup(popupHtml);
    });
    markerCluster.addLayers(markers);
}

function renderWorldMapCompactCardHTML(placesCount, mediaCount) {
    const subText = `${placesCount} lieu${placesCount > 1 ? 'x' : ''} · ${mediaCount} média${mediaCount > 1 ? 's' : ''}`;
    const pSzLvl = typeof normalizeSizeLevel === 'function' ? normalizeSizeLevel(placesSize) : 3;
    if (placesLayout === 'LIST') {
        const thumbCls = pSzLvl <= 2 ? 'w-10 h-10 rounded-xl' : (pSzLvl >= 4 ? 'w-24 h-24 rounded-2xl' : 'w-16 h-16 rounded-2xl');
        const padCls = pSzLvl <= 2 ? 'p-2 gap-2.5 rounded-2xl' : (pSzLvl >= 4 ? 'p-3.5 gap-4 rounded-3xl' : 'p-2.5 gap-3.5 rounded-2xl');
        const titleCls = pSzLvl <= 2 ? 'text-xs' : (pSzLvl >= 4 ? 'text-base' : 'text-sm');
        return `
        <div id="world-map-compact-card" onclick="toggleWorldMapExpanded(true)"
             class="ui-card flex items-center ${padCls} cursor-pointer transition-all hover:bg-[var(--bg-hover)] group">
            <div class="relative ${thumbCls} shrink-0 overflow-hidden bg-gradient-to-br from-sky-500/20 via-emerald-500/15 to-indigo-500/20 border border-[var(--border-subtle)] flex items-center justify-center">
                <svg class="w-1/2 h-1/2 text-sky-400 group-hover:scale-110 transition-transform" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                    <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/>
                    <circle cx="12" cy="10" r="3"/>
                </svg>
            </div>
            <div class="min-w-0 flex-1">
                <p class="font-extrabold ${titleCls} truncate">Carte interactive</p>
                <p class="text-[11px] opacity-60 font-medium truncate">${subText}</p>
            </div>
        </div>`;
    }

    if (placesLayout === 'POSTER') {
        const bannerHeights = { 1: 116, 2: 134, 3: 152, 4: 184, 5: 220 };
        const heightPx = bannerHeights[pSzLvl] || 152;
        return `
        <div id="world-map-compact-card" onclick="toggleWorldMapExpanded(true)" class="place-card cursor-pointer group">
            <div class="place-banner-box ui-card w-full overflow-hidden relative shadow-md group-hover:shadow-xl transition-all duration-200 bg-gradient-to-br from-sky-500/25 via-emerald-500/20 to-indigo-500/25 flex items-center justify-center"
                 style="height:${heightPx}px;border-radius:22px;">
                <svg class="w-12 h-12 text-sky-400 opacity-85 group-hover:scale-110 transition-transform duration-300" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24">
                    <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>
                </svg>
                <div style="position:absolute;inset:0;background:linear-gradient(to top,rgba(0,0,0,0.75) 0%,rgba(0,0,0,0.18) 55%,transparent 100%);pointer-events:none;z-index:2;"></div>
                <div style="position:absolute;left:16px;right:16px;bottom:12px;z-index:5;pointer-events:none;">
                    <div class="text-base font-extrabold text-white truncate" style="text-shadow:0 1px 6px rgba(0,0,0,0.55);">Carte interactive</div>
                    <div class="text-xs font-semibold truncate mt-0.5" style="color:rgba(255,255,255,0.82);text-shadow:0 1px 4px rgba(0,0,0,0.5);">${subText}</div>
                </div>
            </div>
        </div>`;
    }

    const radiusCls = pSzLvl >= 4 ? 'rounded-[24px]' : (pSzLvl <= 2 ? 'rounded-[16px]' : 'rounded-[20px]');
    const nameTxtCls = pSzLvl >= 4 ? 'text-sm' : (pSzLvl <= 2 ? 'text-[11px]' : 'text-xs');
    const placesCountLabel = `${placesCount} lieu${placesCount > 1 ? 'x' : ''}`;
    return `
    <div id="world-map-compact-card" onclick="toggleWorldMapExpanded(true)"
         class="place-card cursor-pointer group flex flex-col">
        <div class="ui-card aspect-square ${radiusCls} overflow-hidden relative shadow-sm group-hover:shadow-lg transition-all duration-200 bg-gradient-to-br from-sky-500/20 via-emerald-500/15 to-indigo-500/20 flex items-center justify-center">
            <svg class="absolute inset-0 w-full h-full p-5 opacity-15 pointer-events-none" fill="none" stroke="currentColor" stroke-width="1" viewBox="0 0 24 24">
                <polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6"/>
                <line x1="8" y1="2" x2="8" y2="18"/>
                <line x1="16" y1="6" x2="16" y2="22"/>
            </svg>
            <div class="relative z-10 w-12 h-12 rounded-2xl bg-[var(--bg-card)]/90 border border-[var(--border-subtle)] shadow-md flex items-center justify-center group-hover:scale-110 transition-transform duration-300">
                <svg class="w-6 h-6 text-sky-400" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24">
                    <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/>
                    <circle cx="12" cy="10" r="3"/>
                </svg>
            </div>
        </div>
        <div class="pt-1.5 px-1">
            <div class="${nameTxtCls} font-extrabold truncate leading-tight">Carte interactive</div>
            <div class="text-[10px] opacity-60 font-semibold mt-0.5 truncate">${placesCountLabel}</div>
        </div>
    </div>`;
}

function renderPlacesOverviewFromCache(syncMarkers = true) {
    const grid = document.getElementById('places-cards-grid');
    if (!grid) return;

    const activeFilterCount = _renderPlacesFilterChipsAndBadge();
    const sortBy = document.getElementById('places-sort-by')?.value || 'content';
    const sortOrder = document.getElementById('places-sort-order')?.value || 'desc';
    const groupBy = document.getElementById('places-group-by')?.value || 'NONE';

    const groupFiltered = typeof filterItemsByActiveCustomGroup === 'function'
        ? filterItemsByActiveCustomGroup('places', _allPlacesBucketsList, pl => pl.bucket_key)
        : _allPlacesBucketsList;
    const filteredBase = _filterPlacesList(groupFiltered);
    const zoneFiltered = _getFilteredPlacesWithZone(filteredBase);
    _lastZonePlacesForMap = zoneFiltered;

    if (syncMarkers) {
        _syncMapMarkersToPlaces(zoneFiltered);
    }

    let viewportFiltered = zoneFiltered;
    if (mapFilterByViewport && leafletMap && mapHeightMode !== 'HIDE') {
        const bounds = leafletMap.getBounds();
        if (bounds && bounds.isValid()) {
            viewportFiltered = zoneFiltered.filter(pl =>
                (pl.items || []).some(pt => bounds.contains([pt.latitude, pt.longitude]))
                || bounds.contains([pl.lat, pl.lon])
            );
        }
    }

    const totalMediaCount = viewportFiltered.reduce((acc, pl) => acc + (Number(pl.count) || 0), 0);
    _updateSelectedZoneBanner(viewportFiltered, totalMediaCount);
    const statsEl = document.getElementById('map-stats-label');
    if (statsEl) {
        statsEl.textContent = `${viewportFiltered.length} lieu${viewportFiltered.length > 1 ? 'x' : ''} · ${totalMediaCount} média${totalMediaCount > 1 ? 's' : ''}`;
    }

    const sorted = [...viewportFiltered].sort((a, b) => _comparePlaceItems(a, b, sortBy, sortOrder));
    const gridCls = getPlacesGridClass();
    const mapCompactCardHtml = !_worldMapExpanded
        ? renderWorldMapCompactCardHTML(viewportFiltered.length, totalMediaCount)
        : '';

    if (!sorted.length) {
        const hasGrp = typeof activeCustomGroupId !== 'undefined' && activeCustomGroupId.places !== null;
        let emptyMsg = 'Aucun média géolocalisé pour le moment. Cliquez sur « Ajouter » pour localiser vos photos.';
        if (_selectedMapZone) {
            const safeZoneName = typeof escapeHtml === 'function' ? escapeHtml(_selectedMapZone.name) : String(_selectedMapZone.name || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
            emptyMsg = `Aucun média géolocalisé dans « ${safeZoneName} ».`;
        }
        else if (mapFilterByViewport && zoneFiltered.length > 0) emptyMsg = 'Aucun lieu dans la zone actuellement visible sur la carte.';
        else if (activeFilterCount > 0) emptyMsg = 'Aucun lieu ne correspond aux filtres sélectionnés.';
        else if (hasGrp) emptyMsg = 'Aucun lieu dans ce groupe.';
        grid.className = `${gridCls} pb-10`;
        grid.innerHTML = `${mapCompactCardHtml}<div class="col-span-full ui-card rounded-3xl p-8 text-center text-sm font-semibold opacity-60">${emptyMsg}</div>`;
        if (typeof updateFloatingGroupPill === 'function') updateFloatingGroupPill();
        return;
    }

    if (groupBy !== 'NONE') {
        const groups = [];
        const groupMap = new Map();
        sorted.forEach(pl => {
            const { key, label } = _placeGroupKeyAndLabel(pl, groupBy);
            if (!groupMap.has(key)) {
                const g = { key, label, items: [] };
                groupMap.set(key, g);
                groups.push(g);
            }
            groupMap.get(key).items.push(pl);
        });
        grid.className = 'space-y-6 pb-10';
        const compactWrapperHtml = mapCompactCardHtml
            ? `<div class="${gridCls}">${mapCompactCardHtml}</div>`
            : '';
        grid.innerHTML = compactWrapperHtml + groups.map(g => `
            <section class="space-y-3 group-section">
                <div class="flex items-center justify-between">
                    <h3 class="group-section-title text-sm font-extrabold tracking-tight">${escapeHtml(g.label)}</h3>
                    <span class="text-[11px] font-bold opacity-55">${g.items.length} lieu${g.items.length > 1 ? 'x' : ''}</span>
                </div>
                <div class="${gridCls}">
                    ${g.items.map(renderPlaceCardHTML).join('')}
                </div>
            </section>
        `).join('');
        if (typeof updateFloatingGroupPill === 'function') updateFloatingGroupPill();
        return;
    }

    grid.className = `${gridCls} pb-10`;
    grid.innerHTML = mapCompactCardHtml + sorted.map(renderPlaceCardHTML).join('');
    if (typeof updateFloatingGroupPill === 'function') updateFloatingGroupPill();
}

function closeSinglePlaceView() {
    _openedPlaceBucketIdx = -1;
    _openedPlaceBucketKey = '';
    selectedGalleryPaths.clear();
    if (typeof updateGalleryBatchBar === 'function') updateGalleryBatchBar();
    if (typeof _mountFilterDrawerForActiveView === 'function') _mountFilterDrawerForActiveView(false);
    const single = document.getElementById('place-single-panel');
    const overview = document.getElementById('map-overview-panel');
    if (single) single.classList.add('hidden');
    if (overview) overview.classList.remove('hidden');
    if (typeof _syncTopbarOptionsButton === 'function') _syncTopbarOptionsButton();
    if (typeof updateFloatingGroupPill === 'function') updateFloatingGroupPill();
    if (leafletMap && mapHeightMode !== 'HIDE') setTimeout(() => leafletMap.invalidateSize(), 120);
}

function focusOpenedPlaceOnMap() {
    const pl = _placesBucketsList[_openedPlaceBucketIdx];
    const zone = _selectedMapZone;
    if (!pl && !zone) return;
    closeSinglePlaceView();
    toggleWorldMapExpanded(true);
    const scroller = document.getElementById('main-scroll-container');
    if (scroller) scroller.scrollTop = 0;
    if (leafletMap) {
        setTimeout(() => {
            leafletMap.invalidateSize();
            if (pl) {
                leafletMap.setView([pl.lat, pl.lon], 12);
            } else if (zone?.feature) {
                const sb = _getSmartFeatureBounds(zone.feature);
                if (sb && sb.isValid && sb.isValid()) {
                    leafletMap.fitBounds(sb, { padding: [20, 20], maxZoom: 10 });
                }
            }
        }, 160);
    }
}

function _sortSinglePlaceItems(rawItems) {
    const sortBy = document.getElementById('gal-sort-by')?.value || 'date';
    const sortOrd = (document.getElementById('gal-sort-order')?.value || 'desc').toLowerCase();
    const dir = sortOrd === 'asc' ? 1 : -1;
    return [...(rawItems || [])].sort((a, b) => {
        if (sortBy === 'name') {
            return dir * (a.dest_path || a.source_path || '').localeCompare(b.dest_path || b.source_path || '', 'fr', { sensitivity: 'base' });
        }
        if (sortBy === 'modified') {
            return dir * ((a.modified_at || a.timestamp || 0) - (b.modified_at || b.timestamp || 0));
        }
        if (sortBy === 'added') {
            return dir * ((a.added_id || 0) - (b.added_id || 0));
        }
        return dir * ((a.timestamp || 0) - (b.timestamp || 0));
    });
}

function openSinglePlaceView(idx) {
    const pl = _placesBucketsList[idx];
    if (!pl) return;
    const isSamePlace = (_openedPlaceBucketIdx === idx && _openedPlaceBucketKey === pl.bucket_key);
    _openedPlaceBucketIdx = idx;
    _openedPlaceBucketKey = pl.bucket_key || '';
    if (!isSamePlace) {
        selectedGalleryPaths.clear();
        if (typeof updateGalleryBatchBar === 'function') updateGalleryBatchBar();
        togglePlacesFilterMenu(false);
        if (typeof _setOptionsDrawerState === 'function') _setOptionsDrawerState('places-options-drawer', 'places-options-btn', false);
        if (typeof applyPageDefaultOptions === 'function') applyPageDefaultOptions('place_single', false);
    }

    const overview = document.getElementById('map-overview-panel');
    const single = document.getElementById('place-single-panel');
    if (overview) overview.classList.add('hidden');
    if (single) single.classList.remove('hidden');
    if (typeof _syncTopbarOptionsButton === 'function') _syncTopbarOptionsButton();

    const titleEl = document.getElementById('single-place-title');
    const subEl = document.getElementById('single-place-subtitle');
    const cntEl = document.getElementById('single-place-count');

    if (titleEl) titleEl.textContent = pl.city || pl.label || 'Lieu localisé';
    if (subEl) {
        const foreignTxt = pl.is_foreign && pl.place_subtitle ? pl.place_subtitle : (pl.country && pl.country !== pl.city ? pl.country : '');
        subEl.textContent = foreignTxt;
        subEl.classList.toggle('hidden', !foreignTxt);
    }

    const sortedItems = _sortSinglePlaceItems(pl.items);
    if (cntEl) cntEl.textContent = `${sortedItems.length} élément${sortedItems.length > 1 ? 's' : ''}`;

    currentGalleryItems = sortedItems;
    lightboxIsCustomItem = false;
    const gridEl = document.getElementById('place-single-grid');
    if (gridEl) {
        gridEl.className = 'space-y-6';
        _renderPagedMediaBatchGrid('place-single-grid', sortedItems);
    }
    if (typeof updateFloatingGroupPill === 'function') updateFloatingGroupPill();
}

function _normalizePlaceKeyPart(val) {
    return String(val || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function _reindexPlacesBuckets(list) {
    list.sort((a, b) => b.count - a.count);
    list.forEach((pl, i) => { pl._idx = i; });
    _placesBucketsList = list;
    _allPlacesBucketsList = list;
    if (_openedPlaceBucketKey) {
        const match = list.find(p => p.bucket_key === _openedPlaceBucketKey);
        _openedPlaceBucketIdx = match ? match._idx : -1;
    }
}

let _worldMapLoadSeq = 0;

async function loadWorldMap(force) {
    const mapSeq = ++_worldMapLoadSeq;
    closeSinglePlaceView();
    syncPlacesLayoutSizeButtons();
    syncMapHeightButtons();
    syncMapBoundaryLevelButtons();
    if (force) {
        clearMapZoneSelection(false);
    }
    if (_worldMapExpanded) {
        if (!leafletMap) {
            _ensureLeafletMapInitialized();
        } else if (typeof refreshLeafletOfflineLayers === 'function') {
            refreshLeafletOfflineLayers();
        }
        _scheduleMapBoundaryRefresh(true);
        if (leafletMap && mapHeightMode !== 'HIDE') {
            setTimeout(() => leafletMap.invalidateSize(), 150);
        }
    } else if (leafletMap && typeof refreshLeafletOfflineLayers === 'function') {
        refreshLeafletOfflineLayers();
    }
    const res = await fetch('/api/map/points');
    if (mapSeq !== _worldMapLoadSeq) return;
    const d = await res.json();
    if (mapSeq !== _worldMapLoadSeq) return;
    const pts = d.points || [];
    _cityOutlinePaths = d.city_outlines || {};

    const bucketsMap = new Map();
    pts.forEach(pt => {
        const hasCachedCity = Boolean(pt.city && String(pt.city).trim());
        const cityNorm = _normalizePlaceKeyPart(pt.city);
        const countryNorm = _normalizePlaceKeyPart(pt.country);
        const key = hasCachedCity && cityNorm
            ? `city:${cityNorm}|${countryNorm}`
            : `coord:${pt.latitude.toFixed(2)}, ${pt.longitude.toFixed(2)}`;
        if (!bucketsMap.has(key)) {
            const sub = (pt.is_foreign && pt.place_subtitle) ? String(pt.place_subtitle).trim() : '';
            const cName = hasCachedCity ? String(pt.city).trim() : (pt.album_name || 'Lieu localisé');
            const dispLbl = hasCachedCity
                ? ((cName && sub) ? `${cName} · ${sub}` : (cName || pt.place_label || 'Lieu localisé'))
                : (pt.album_name || 'Lieu localisé');
            bucketsMap.set(key, {
                bucket_key: key,
                label: dispLbl,
                city: cName,
                country: hasCachedCity ? String(pt.country || '').trim() : '',
                place_subtitle: sub,
                is_foreign: Boolean(hasCachedCity && pt.is_foreign),
                _geocoded: hasCachedCity,
                count: 0,
                recent_ts: 0,
                has_favorite: false,
                cover: pt.dest_path,
                lat: pt.latitude,
                lon: pt.longitude,
                items: [],
            });
        }
        const b = bucketsMap.get(key);
        b.count++;
        if ((pt.timestamp || 0) > b.recent_ts) {
            b.recent_ts = pt.timestamp || 0;
        }
        if (pt.is_favorite) b.has_favorite = true;
        b.items.push(pt);
    });
    const allPlaces = Array.from(bucketsMap.values());
    _reindexPlacesBuckets(allPlaces);
    populatePlacesYearFilterOptions();
    if (typeof loadCustomGroups === 'function') await loadCustomGroups('places');
    renderPlacesOverviewFromCache(true);

    let reRenderTimer = null;
    const schedulePlacesMergeRender = () => {
        clearTimeout(reRenderTimer);
        reRenderTimer = setTimeout(() => {
            if (mapSeq !== _worldMapLoadSeq) return;
            _reindexPlacesBuckets(allPlaces);
            populatePlacesYearFilterOptions();
            renderPlacesOverviewFromCache(true);
            if (_openedPlaceBucketIdx >= 0) {
                openSinglePlaceView(_openedPlaceBucketIdx);
            }
        }, 140);
    };

    const queue = allPlaces.filter(pl => !pl._geocoded);
    const worker = async () => {
        while (queue.length && mapSeq === _worldMapLoadSeq) {
            const pl = queue.shift();
            if (!pl) break;
            try {
                const gRes = await fetch(`/api/map/reverse?lat=${encodeURIComponent(pl.lat)}&lon=${encodeURIComponent(pl.lon)}`);
                if (mapSeq !== _worldMapLoadSeq) return;
                if (!gRes.ok) continue;
                const geo = await gRes.json();
                if (mapSeq !== _worldMapLoadSeq) return;
                const city = (geo.city || '').trim();
                const country = (geo.country || '').trim();
                const sub = (geo.is_foreign && geo.place_subtitle) ? geo.place_subtitle.trim() : '';
                const displayLabel = (city && sub) ? `${city} · ${sub}` : (city || geo.label || pl.label);

                const cityNorm = _normalizePlaceKeyPart(city);
                const countryNorm = _normalizePlaceKeyPart(country);
                const targetKey = cityNorm ? `city:${cityNorm}|${countryNorm}` : pl.bucket_key;

                const existing = (targetKey !== pl.bucket_key) ? bucketsMap.get(targetKey) : null;
                if (existing && existing !== pl) {
                    existing.items.push(...pl.items);
                    existing.count += pl.count;
                    if (pl.recent_ts > existing.recent_ts) existing.recent_ts = pl.recent_ts;
                    if (pl.has_favorite) existing.has_favorite = true;
                    const rmIdx = allPlaces.indexOf(pl);
                    if (rmIdx >= 0) allPlaces.splice(rmIdx, 1);
                    if (_openedPlaceBucketKey === pl.bucket_key) {
                        _openedPlaceBucketKey = targetKey;
                    }
                    schedulePlacesMergeRender();
                    continue;
                }

                if (targetKey !== pl.bucket_key) {
                    bucketsMap.delete(pl.bucket_key);
                    if (_openedPlaceBucketKey === pl.bucket_key) {
                        _openedPlaceBucketKey = targetKey;
                    }
                    pl.bucket_key = targetKey;
                    bucketsMap.set(targetKey, pl);
                }

                pl.city = city || pl.label;
                pl.country = country;
                pl.place_subtitle = sub;
                pl.is_foreign = Boolean(geo.is_foreign);
                pl.label = displayLabel;
                pl._geocoded = true;
                schedulePlacesMergeRender();
            } catch (e) {}
        }
    };
    if (queue.length) {
        Promise.all([0, 1, 2, 3].map(() => worker()));
    }
}

