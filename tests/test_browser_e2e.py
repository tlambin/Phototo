import json
import socket
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import uvicorn
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT_DIR = Path(__file__).resolve().parents[1]
for sub in ("backend/core", "backend/engines", "backend/routers"):
    p = str(ROOT_DIR / sub)
    if p not in sys.path:
        sys.path.insert(0, p)

import main
import database
import library_manager
import offline_geo
import prompt_translator
import settings_manager
import faces_router
import gallery_router
import groups_router
import libraries_router
import metadata_studio_router
import search_map_router
import system_router
from backend.routers import metadata_studio_router as pkg_metadata_studio_router


def _pick_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class TestBrowserE2EEdge(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.tmp_path = Path(cls.tmp.name)
        cls.db_path = cls.tmp_path / "e2e_lib.db"
        cls.dest_dir = cls.tmp_path / "dest"
        cls.dest_dir.mkdir(parents=True, exist_ok=True)
        cls.cfg_dir = cls.tmp_path / "_e2e_cfg"
        cls.cfg_dir.mkdir(parents=True, exist_ok=True)
        database._INITIALIZED_DBS.clear()

        def _fake_active():
            return cls.db_path, cls.dest_dir

        cls.patchers = [
            patch.object(database, "get_active_db_and_dest", side_effect=_fake_active),
            patch.object(system_router, "get_active_db_and_dest", side_effect=_fake_active),
            patch.object(gallery_router, "get_active_db_and_dest", side_effect=_fake_active),
            patch.object(search_map_router, "get_active_db_and_dest", side_effect=_fake_active),
            patch.object(faces_router, "get_active_db_and_dest", side_effect=_fake_active),
            patch.object(libraries_router, "get_active_db_and_dest", side_effect=_fake_active),
            patch.object(metadata_studio_router, "get_active_db_and_dest", side_effect=_fake_active),
            patch.object(pkg_metadata_studio_router, "get_active_db_and_dest", side_effect=_fake_active),
            patch.object(metadata_studio_router, "LAYER_TEMPLATES_FILE", cls.cfg_dir / "studio_layer_templates.json"),
            patch.object(pkg_metadata_studio_router, "LAYER_TEMPLATES_FILE", cls.cfg_dir / "studio_layer_templates.json"),
            patch.object(settings_manager, "CONFIG_DIR", cls.cfg_dir),
            patch.object(settings_manager, "SETTINGS_FILE", cls.cfg_dir / "app_settings.json"),
            patch.object(settings_manager, "LEGACY_SETTINGS_FILE", cls.tmp_path / "legacy_app_settings.json"),
            patch.object(library_manager, "CONFIG_DIR", cls.cfg_dir),
            patch.object(library_manager, "CONFIG_FILE", cls.cfg_dir / "libraries_config.json"),
            patch.object(library_manager, "LEGACY_CONFIG_FILE", cls.tmp_path / "legacy_libraries_config.json"),
            patch.object(offline_geo, "MAP_TILES_CACHE_DIR", cls.tmp_path / "map_tiles_cache"),
            patch.object(prompt_translator, "CUSTOM_LEXICON_FILE", cls.cfg_dir / "custom_lexicon.json"),
        ]
        for pt in cls.patchers:
            pt.start()

        # Paramètres hors-ligne pour tester la carte locale sans appels réseau externes
        settings_manager.save_settings({
            **settings_manager.DEFAULT_SETTINGS,
            "offline_mode": True,
            "home_country": "France",
        })
        xss_lib_name = "XSS'Lib\"<img src=x onerror=\"window.__xssFired=1\">"
        library_manager.save_libraries({
            "active_library": "E2ELib",
            "libraries": {
                "E2ELib": {
                    "name": "E2ELib",
                    "source_paths": [str(cls.dest_dir)],
                    "dest_dir": str(cls.dest_dir),
                    "db_path": str(cls.db_path),
                },
                xss_lib_name: {
                    "name": xss_lib_name,
                    "source_paths": [str(cls.dest_dir)],
                    "dest_dir": str(cls.dest_dir),
                    "db_path": str(cls.db_path),
                },
            },
        })

        # Création de médias réels sur disque
        cls.photo_paris = cls.dest_dir / "2024" / "paris_shot.jpg"
        cls.photo_paris.parent.mkdir(parents=True, exist_ok=True)
        Image.new("RGB", (640, 480), color=(40, 120, 210)).save(cls.photo_paris, format="JPEG")

        cls.photo_blur = cls.dest_dir / "2024" / "blur_shot.jpg"
        Image.new("RGB", (320, 240), color=(180, 90, 40)).save(cls.photo_blur, format="JPEG")

        cls.photo_trash = cls.dest_dir / "2024" / "trash_shot.jpg"
        Image.new("RGB", (320, 240), color=(70, 70, 70)).save(cls.photo_trash, format="JPEG")

        xss_album = "Voyage'\"><img src=x onerror=\"window.__xssFired=2\">"
        conn = database.get_db()
        try:
            conn.execute(
                """
                INSERT INTO processed_files
                (source_path, dest_path, status, timestamp, modified_at, file_size, width, height,
                 album_name, latitude, longitude, is_favorite, is_duplicate, is_trashed, blur_score)
                VALUES (?, ?, 'ok', ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 0, 85.0)
                """,
                (
                    "src/paris_shot.jpg",
                    str(cls.photo_paris),
                    1715000000,
                    1715000000,
                    cls.photo_paris.stat().st_size,
                    640,
                    480,
                    xss_album,
                    48.8566,
                    2.3522,
                ),
            )
            conn.execute(
                """
                INSERT INTO geocode_cache (lat_key, lon_key, city, region, country, display_label, source)
                VALUES (48.86, 2.35, 'Paris', 'Île-de-France', 'France', 'Paris, France', 'offline')
                """
            )
            conn.execute(
                """
                INSERT INTO processed_files
                (source_path, dest_path, status, timestamp, modified_at, file_size, width, height,
                 album_name, is_favorite, is_duplicate, is_trashed, blur_score)
                VALUES (?, ?, 'ok', ?, ?, ?, ?, ?, '', 0, 0, 0, 5.0)
                """,
                (
                    "src/blur_shot.jpg",
                    str(cls.photo_blur),
                    1714000000,
                    1714000000,
                    cls.photo_blur.stat().st_size,
                    320,
                    240,
                ),
            )
            conn.execute(
                """
                INSERT INTO processed_files
                (source_path, dest_path, status, timestamp, modified_at, file_size, width, height,
                 is_favorite, is_duplicate, is_trashed)
                VALUES (?, ?, 'ok', ?, ?, ?, ?, ?, 0, 0, 1)
                """,
                (
                    "src/trash_shot.jpg",
                    str(cls.photo_trash),
                    1713000000,
                    1713000000,
                    cls.photo_trash.stat().st_size,
                    320,
                    240,
                ),
            )
            conn.commit()
        finally:
            conn.close()

        cls.port = _pick_free_port()
        cls.base_url = f"http://127.0.0.1:{cls.port}"
        config = uvicorn.Config(main.app, host="127.0.0.1", port=cls.port, log_level="warning")
        cls.server = uvicorn.Server(config)
        cls.server_thread = threading.Thread(target=cls.server.run, daemon=True)
        cls.server_thread.start()

        deadline = time.time() + 15.0
        while not cls.server.started and time.time() < deadline:
            time.sleep(0.05)
        if not cls.server.started:
            raise RuntimeError("Le serveur Uvicorn de test ne s'est pas démarré à temps.")

    @classmethod
    def tearDownClass(cls):
        if getattr(cls, "server", None) is not None:
            cls.server.should_exit = True
        if getattr(cls, "server_thread", None) is not None:
            cls.server_thread.join(timeout=5.0)
        for pt in getattr(cls, "patchers", []):
            pt.stop()
        database._INITIALIZED_DBS.clear()
        cls.tmp.cleanup()

    def test_edge_full_ui_flows_xss_map_lightbox_studio_and_o1_selection(self):
        page_errors = []
        console_errors = []
        http_failures = []

        with sync_playwright() as pw:
            try:
                browser = pw.chromium.launch(channel="msedge", headless=True)
            except Exception:
                browser = pw.chromium.launch(headless=True)
            context = browser.new_context(viewport={"width": 1360, "height": 900})
            page = context.new_page()

            page.on("pageerror", lambda exc: page_errors.append(str(exc)))
            page.on(
                "console",
                lambda msg: console_errors.append(f"{msg.text} ({(msg.location or {}).get('url', '')})")
                if msg.type == "error"
                else None,
            )

            def _on_response(resp):
                if resp.status >= 400:
                    http_failures.append(f"{resp.status} {resp.url}")

            page.on("response", _on_response)

            # 1. Chargement initial de l'UI & contrôle des bibliothèques / XSS
            page.goto(self.base_url, wait_until="domcontentloaded", timeout=20000)
            page.wait_for_selector("#media-tile-0", timeout=15000)
            page.wait_for_function("() => document.querySelectorAll('#library-selector option').length >= 2", timeout=10000)

            xss_flag = page.evaluate("() => window.__xssFired || null")
            self.assertIsNone(xss_flag)

            selector_texts = page.locator("#library-selector option").all_text_contents()
            self.assertTrue(any("XSS'Lib" in t for t in selector_texts))

            # 2. Ouverture Lightbox -> Volet Infos + Mini-carte Leaflet -> Studio -> Fermeture sans fuite Leaflet
            page.click("#media-tile-0")
            page.wait_for_selector("#lightbox-modal:not(.hidden)", timeout=10000)
            page.click("#lb-btn-info")
            page.wait_for_selector("#lb-info-drawer:not(.hidden)", timeout=10000)
            page.wait_for_function("() => typeof lbMiniMap !== 'undefined' && lbMiniMap !== null", timeout=10000)
            self.assertIsNone(page.evaluate("() => window.__xssFired || null"))
            lb_img_ok = page.evaluate(
                "() => { const im = document.getElementById('lb-img'); return Boolean(im && im.complete && im.naturalWidth > 0); }"
            )
            self.assertTrue(lb_img_ok, "L'image dans la Lightbox doit être chargée")

            page.click("#lb-btn-edit")
            page.wait_for_selector("#studio-modal:not(.hidden)", timeout=10000)
            page.wait_for_function(
                "() => (document.getElementById('studio-dims-pill')?.textContent || '').includes('640')",
                timeout=10000,
            )
            # Rotation + création d'une copie depuis le Studio (ferme Studio & Lightbox et détruit lbMiniMap)
            page.evaluate("() => studioRotate(90)")
            page.click("#studio-save-copy-btn")
            page.wait_for_selector("#studio-modal.hidden", state="attached", timeout=15000)
            page.wait_for_selector("#lightbox-modal.hidden", state="attached", timeout=10000)
            self.assertIsNone(page.evaluate("() => lbMiniMap"))
            edit_copies = list((self.dest_dir / "2024").glob("paris_shot_edit*.jpg"))
            self.assertTrue(len(edit_copies) >= 1, "La sauvegarde copie Studio doit créer un fichier sur disque")

            # Réouverture depuis la galerie -> contrôle bordure Studio hors #studio-stage & pile Échap sur modale imbriquée
            page.wait_for_selector("#media-tile-0", timeout=10000)
            page.click("#media-tile-0")
            page.wait_for_selector("#lightbox-modal:not(.hidden)", timeout=10000)
            page.click("#lb-btn-edit")
            page.wait_for_selector("#studio-modal:not(.hidden)", timeout=10000)
            page.evaluate("() => setStudioBorderStyle('polaroid')")
            border_check = page.evaluate("""() => {
                const fr = document.getElementById('studio-border-frame');
                const st = document.getElementById('studio-stage');
                return { framePad: fr ? fr.style.padding : '', stagePad: st ? st.style.padding : 'err' };
            }""")
            self.assertTrue(len(border_check["framePad"]) > 0)
            self.assertEqual(border_check["stagePad"], "")
            page.click("#studio-btn-close")
            page.wait_for_selector("#studio-modal.hidden", state="attached", timeout=10000)
            # Vérifie que Échap ferme d'abord la modale d'album sans fermer la Lightbox, puis ferme la Lightbox au second appui
            page.click("#lb-btn-add-album")
            page.wait_for_selector("#lb-albums-edit-modal:not(.hidden)", timeout=10000)
            page.keyboard.press("Escape")
            page.wait_for_selector("#lb-albums-edit-modal.hidden", state="attached", timeout=10000)
            self.assertFalse(page.locator("#lightbox-modal").evaluate("el => el.classList.contains('hidden')"))
            page.keyboard.press("Escape")
            page.wait_for_selector("#lightbox-modal.hidden", state="attached", timeout=10000)
            self.assertEqual(page.evaluate("() => _studioEraserPreviewUrl"), "")
            self.assertIsNone(page.evaluate("() => lbMiniMap"))

            # 2a. Studio Vidéo : création MP4 valide -> ouverture timeline/filmstrip -> fermeture propre
            import shutil
            import subprocess
            e2e_vid_path = self.dest_dir / "2024" / "e2e_clip.mp4"
            ffmpeg_bin = shutil.which("ffmpeg")
            ffmpeg_mp4_ready = False
            if ffmpeg_bin:
                proc_vid = subprocess.run(
                    [
                        ffmpeg_bin, "-y", "-f", "lavfi", "-i", "color=c=plum:s=64x64:d=0.6",
                        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(e2e_vid_path),
                    ],
                    capture_output=True,
                    text=True,
                )
                ffmpeg_mp4_ready = proc_vid.returncode == 0 and e2e_vid_path.exists()
            if not ffmpeg_mp4_ready:
                import cv2
                import numpy as np
                vw = cv2.VideoWriter(str(e2e_vid_path), cv2.VideoWriter_fourcc(*"mp4v"), 5.0, (64, 64))
                for _ in range(4):
                    vw.write(np.full((64, 64, 3), 120, dtype=np.uint8))
                vw.release()
            page.evaluate(
                "([src, dst]) => openStudioModal(encodeURIComponent(src), encodeURIComponent(dst))",
                ["src/e2e_clip.mp4", str(e2e_vid_path)],
            )
            page.wait_for_selector("#studio-modal:not(.hidden)", timeout=10000)
            page.wait_for_selector("#studio-video:not(.hidden)", timeout=10000)
            page.wait_for_selector("#studio-video-timeline-dock:not(.hidden)", timeout=10000)
            page.wait_for_selector("#studio-vid-timecode", timeout=10000)
            if ffmpeg_mp4_ready:
                page.wait_for_function(
                    "() => { const v = document.getElementById('studio-video'); return Boolean(v && v.readyState >= 1 && Number(v.duration) > 0); }",
                    timeout=10000,
                )
                page.wait_for_selector("#studio-tl-filmstrip img", timeout=10000)
            page.click("#studio-btn-close")
            page.wait_for_selector("#studio-modal.hidden", state="attached", timeout=10000)
            self.assertTrue(page.evaluate("() => Boolean(document.getElementById('studio-video')?.paused)"))

            # 2b. Vue Albums : création -> ouverture -> renommage -> sous-album -> suppression via modales UI
            self.assertTrue(page.evaluate("() => Boolean(document.querySelector('#gallery-content-area .gp-inline-container'))"))
            page.evaluate("() => { setGalleryViewMode('DYNAMIC'); setGalleryLayout('GRID'); setGallerySize(3); }")
            page.wait_for_selector("#media-tile-0:not(.gp-inline-tile):not(.masonry-item)", timeout=10000)
            gal_tile_w = page.evaluate("() => Math.round(document.getElementById('media-tile-0').getBoundingClientRect().width)")
            page.click("#tab-btn-albums")
            page.wait_for_selector("#tab-albums:not(.hidden)", timeout=10000)
            page.click("#alb-new-btn")
            page.wait_for_selector("#album-form-modal:not(.hidden)", timeout=10000)
            page.fill("#album-form-name-input", "Album E2E 2026")
            page.click("#album-form-submit-btn")
            page.wait_for_selector("#album-form-modal.hidden", state="attached", timeout=10000)
            page.wait_for_function(
                "() => (document.getElementById('albums-grid')?.textContent || '').includes('Album E2E 2026')",
                timeout=10000,
            )
            alb_tile_w = page.evaluate("() => Math.round(document.querySelector('#albums-grid .album-card > div').getBoundingClientRect().width)")
            self.assertLessEqual(abs(alb_tile_w - gal_tile_w), 12)

            page.locator("#albums-grid .album-card", has_text="Album E2E 2026").click()
            page.wait_for_selector("#album-single-panel:not(.hidden)", timeout=10000)
            page.wait_for_function(
                "() => (document.getElementById('single-album-title')?.textContent || '').trim() === 'Album E2E 2026'",
                timeout=10000,
            )

            page.click("#alb-more-menu-btn")
            page.wait_for_selector("#alb-more-popover:not(.hidden)", timeout=10000)
            page.click("#alb-more-popover button[onclick*='promptRenameCurrentAlbum']")
            page.wait_for_selector("#album-form-modal:not(.hidden)", timeout=10000)
            page.fill("#album-form-name-input", "Album E2E Renommé")
            page.click("#album-form-submit-btn")
            page.wait_for_selector("#album-form-modal.hidden", state="attached", timeout=10000)
            page.wait_for_function(
                "() => (document.getElementById('single-album-title')?.textContent || '').trim() === 'Album E2E Renommé'",
                timeout=10000,
            )

            page.click("#alb-more-menu-btn")
            page.click("button[onclick*='promptCreateSubalbumForCurrent()']")
            page.wait_for_selector("#album-form-modal:not(.hidden)", timeout=10000)
            page.fill("#album-form-name-input", "Sous-Album E2E")
            page.click("#album-form-submit-btn")
            page.wait_for_selector("#album-form-modal.hidden", state="attached", timeout=10000)
            page.wait_for_selector("#subalbums-section:not(.hidden)", timeout=10000)
            page.wait_for_function(
                "() => (document.getElementById('subalbums-grid')?.textContent || '').includes('Sous-Album E2E')",
                timeout=10000,
            )
            # Sous-albums affichés en bannières (.album-card) et retour depuis un sous-album vers l'album parent
            self.assertGreaterEqual(page.locator("#subalbums-grid .album-card").count(), 1)
            page.locator("#subalbums-grid .album-card", has_text="Sous-Album E2E").click()
            page.wait_for_function(
                "() => (document.getElementById('single-album-title')?.textContent || '').trim() === 'Sous-Album E2E'",
                timeout=10000,
            )
            self.assertEqual(page.inner_text("#album-single-back-label").strip(), "Album E2E Renommé")
            page.click("#album-single-back-btn")
            page.wait_for_function(
                "() => (document.getElementById('single-album-title')?.textContent || '').trim() === 'Album E2E Renommé'",
                timeout=10000,
            )
            self.assertEqual(page.inner_text("#album-single-back-label").strip(), "Tous les albums")

            # Vérifier que la pilule nom + flèche retour remplace la grande recherche en haut (et que la recherche rétrécit après le bouton réglage)
            page.evaluate("""() => {
                const area = document.getElementById('album-single-content-area');
                if (area) area.style.minHeight = '1600px';
                const scroller = document.getElementById('main-scroll-container');
                if (scroller) {
                    scroller.scrollTop = 400;
                    scroller.dispatchEvent(new Event('scroll'));
                }
            }""")
            page.wait_for_selector("#floating-topbar.has-detail-pill", timeout=10000)
            page.wait_for_function(
                "() => document.getElementById('topbar-search-wrap').getBoundingClientRect().width <= 400",
                timeout=10000,
            )
            self.assertTrue(page.locator("#topbar-detail-pill").is_visible())
            self.assertTrue(page.locator("#topbar-detail-back-btn").is_visible())
            self.assertEqual(page.inner_text("#topbar-detail-title").strip(), "Album E2E Renommé")
            geom = page.evaluate("""() => {
                const pill = document.getElementById('topbar-detail-pill').getBoundingClientRect();
                const opts = document.getElementById('topbar-options-btn').getBoundingClientRect();
                const search = document.getElementById('topbar-search-wrap').getBoundingClientRect();
                return {
                    pillLeft: pill.left,
                    pillHeight: Math.round(pill.height),
                    optsLeft: opts.left,
                    optsHeight: Math.round(opts.height),
                    searchLeft: search.left,
                    searchWidth: search.width,
                    searchHeight: Math.round(search.height),
                };
            }""")
            self.assertLess(geom["pillLeft"], geom["optsLeft"])
            self.assertLess(geom["optsLeft"], geom["searchLeft"])
            self.assertLessEqual(geom["searchWidth"], 400)
            self.assertLessEqual(geom["optsHeight"], geom["pillHeight"])
            self.assertEqual(geom["pillHeight"], geom["searchHeight"])
            page.click("#topbar-detail-back-btn")
            page.wait_for_selector("#albums-overview-panel:not(.hidden)", timeout=10000)
            page.wait_for_selector("#topbar-detail-pill.hidden", state="attached", timeout=10000)
            page.locator("#albums-grid .album-card", has_text="Album E2E Renommé").click()
            page.wait_for_selector("#album-single-panel:not(.hidden)", timeout=10000)

            page.click("#alb-more-menu-btn")
            page.wait_for_selector("#alb-more-popover:not(.hidden)", timeout=10000)
            page.click("#alb-more-popover button[onclick*='confirmDeleteCurrentAlbum']")
            page.wait_for_selector("#album-delete-modal:not(.hidden)", timeout=10000)
            page.click("#album-delete-modal button[onclick='confirmDeleteAlbumModal()']")
            page.wait_for_selector("#album-delete-modal.hidden", state="attached", timeout=10000)
            page.wait_for_selector("#albums-overview-panel:not(.hidden)", timeout=10000)
            page.wait_for_function(
                "() => !(document.getElementById('albums-grid')?.textContent || '').includes('Album E2E Renommé')",
                timeout=10000,
            )

            # 3. Carte interactive hors-ligne (Lieux) + affichage des polygones Départements FR
            page.click("#tab-btn-map")
            page.wait_for_selector("#tab-map:not(.hidden)", timeout=10000)
            page.evaluate("() => toggleWorldMapExpanded(true)")
            page.wait_for_selector("#world-map-card:not(.hidden)", timeout=10000)
            page.wait_for_selector("#map-offline-badge:not(.hidden)", timeout=10000)
            page.wait_for_selector("#world-map.leaflet-container", timeout=10000)
            page.wait_for_function(
                "() => typeof leafletMap !== 'undefined' && leafletMap !== null && document.querySelectorAll('#world-map .leaflet-pane').length > 0",
                timeout=10000,
            )
            page.click("#map-level-btn-departements")
            page.wait_for_selector("#world-map path.leaflet-interactive", timeout=10000)

            # 4. Suggestions (Outils -> Photos floues) & sélection O(1) + pagination par lots
            page.evaluate("() => switchTab('sug-blurry')")
            page.wait_for_selector("#sug-page-grid [data-sug-idx='0']", timeout=10000)
            page.click("#sug-page-grid [data-sug-idx='0'] .tile-select-btn")
            self.assertIn("1 sélectionné", page.inner_text("#sug-batch-count"))

            page.evaluate("""() => {
                _sugPageState.items = Array.from({ length: 145 }, (_, i) => ({
                    source_path: 'src/bulk_' + i + '.jpg',
                    dest_path: _sugPageState.items[0]?.dest_path || '',
                    timestamp: 1714000000 + i,
                    file_size: 2048,
                    blur_score: 5.0
                }));
                _sugPageState.renderLimit = 120;
                renderSugPageFromCache();
            }""")
            page.wait_for_selector("#sug-load-more-bar", timeout=10000)
            self.assertEqual(page.locator("#sug-page-grid [data-sug-idx]").count(), 120)
            page.click("#sug-load-more-bar button >> nth=0")
            self.assertEqual(page.locator("#sug-page-grid [data-sug-idx]").count(), 145)
            self.assertEqual(page.locator("#sug-load-more-bar").count(), 0)

            # 5. Corbeille & sélection O(1) + pagination par lots
            page.click("#tab-btn-trash")
            page.wait_for_selector("#tab-trash:not(.hidden)", timeout=10000)
            page.wait_for_selector("#trash-grid [data-trash-idx='0']", timeout=10000)
            page.click("#trash-grid [data-trash-idx='0'] .tile-select-btn")
            self.assertIn("1 sélectionné", page.inner_text("#trash-batch-count"))

            page.evaluate("""() => {
                const sampleDest = _trashViewState.cache[0]?.dest_path || '';
                _trashViewState.cache = Array.from({ length: 145 }, (_, i) => ({
                    source_path: 'src/trash_bulk_' + i + '.jpg',
                    dest_path: sampleDest,
                    timestamp: 1713000000 + i,
                    file_size: 1024
                }));
                _trashViewState.renderLimit = 120;
                renderTrashFromCache();
            }""")
            page.wait_for_selector("#trash-load-more-bar", timeout=10000)
            self.assertEqual(page.locator("#trash-grid [data-trash-idx]").count(), 120)
            page.click("#trash-load-more-bar button >> nth=0")
            self.assertEqual(page.locator("#trash-grid [data-trash-idx]").count(), 145)
            self.assertEqual(page.locator("#trash-load-more-bar").count(), 0)

            # 6. Recherche avec guillemets/chevrons (anti-XSS dans le rendu vide)
            page.fill("#global-search-input", '<img src=x onerror="window.__xssFired=3">')
            page.press("#global-search-input", "Enter")
            page.wait_for_timeout(400)
            self.assertIsNone(page.evaluate("() => window.__xssFired || null"))

            # 8. Onglet Activités : hub (activité en cours + console au clic + boutons vers sous-pages dédiées)
            page.click("#tab-btn-activities")
            page.wait_for_selector("#tab-activities:not(.hidden)", timeout=10000)
            page.wait_for_selector("#activities-hub-view:not(.hidden)", timeout=10000)
            self.assertTrue(page.evaluate("() => document.getElementById('activities-current-section').classList.contains('hidden')"))
            self.assertTrue(page.evaluate("() => document.getElementById('activities-subpage-corrupted').classList.contains('hidden')"))
            self.assertTrue(page.evaluate("() => document.getElementById('activities-subpage-history').classList.contains('hidden')"))
            self.assertTrue(page.evaluate("() => document.getElementById('activities-subpage-errors').classList.contains('hidden')"))
            live_check = page.evaluate("""() => {
                latestPipelineState = {
                    is_running: true,
                    active_task: 'INGEST',
                    current_step: 'Test en cours',
                    percent: 50,
                    processed_items: 5,
                    total_items: 10,
                    logs: ['[16:00:01] Début test console', '[16:00:02] Traitement OK'],
                    failed_files: [],
                    missing_meta_files: [],
                };
                renderCurrentOrPendingActivity(latestPipelineState, []);
                const hiddenBeforeClick = document.getElementById('activities-live-console-panel').classList.contains('hidden');
                toggleActivitiesLiveConsole(true);
                const hiddenAfterClick = document.getElementById('activities-live-console-panel').classList.contains('hidden');
                const consoleTxt = document.getElementById('activities-console-box').innerText;
                toggleActivitiesLiveConsole(false);
                latestPipelineState = { is_running: false, active_task: 'IDLE', logs: [] };
                renderCurrentOrPendingActivity(latestPipelineState, []);
                return { hiddenBeforeClick, hiddenAfterClick, consoleTxt };
            }""")
            self.assertTrue(live_check["hiddenBeforeClick"])
            self.assertFalse(live_check["hiddenAfterClick"])
            self.assertIn("Début test console", live_check["consoleTxt"])
            page.click("#btn-corrupted-activities")
            page.wait_for_selector("#activities-subpage-corrupted:not(.hidden)", timeout=10000)
            page.click("#btn-back-from-corrupted")
            page.wait_for_selector("#activities-hub-view:not(.hidden)", timeout=10000)
            page.click("#btn-history-activities")
            page.wait_for_selector("#activities-subpage-history:not(.hidden)", timeout=10000)
            page.click("#btn-back-from-history")
            page.wait_for_selector("#activities-hub-view:not(.hidden)", timeout=10000)
            page.click("#btn-errors-activities")
            page.wait_for_selector("#activities-subpage-errors:not(.hidden)", timeout=10000)
            page.click("#act-err-tab-failed")
            page.click("#act-err-tab-all")
            page.click("#btn-back-from-errors")
            page.wait_for_selector("#activities-hub-view:not(.hidden)", timeout=10000)

            # 7. Paramètres (hub + sous-pages + lexique personnalisé hors-ligne + pilule titre en scroll) & changement de bibliothèque (switchLibrary)
            page.click("#tab-btn-settings")
            page.wait_for_selector("#tab-settings:not(.hidden)", timeout=10000)
            page.wait_for_selector("#settings-hub-view:not(.hidden)", timeout=10000)
            page.evaluate("""() => {
                const hub = document.getElementById('settings-hub-view');
                if (hub) hub.style.minHeight = '1400px';
                const scroller = document.getElementById('main-scroll-container');
                if (scroller) {
                    scroller.scrollTop = 320;
                    scroller.dispatchEvent(new Event('scroll'));
                }
            }""")
            page.wait_for_selector("#floating-topbar.has-detail-pill", timeout=10000)
            self.assertEqual(page.inner_text("#topbar-detail-title").strip(), "Paramètres")
            self.assertFalse(page.locator("#topbar-detail-back-btn").is_visible())
            self.assertEqual(
                page.evaluate("() => Math.round(document.getElementById('topbar-detail-pill').getBoundingClientRect().height)"),
                page.evaluate("() => Math.round(document.getElementById('topbar-search-wrap').getBoundingClientRect().height)"),
            )
            page.evaluate("""() => {
                const hub = document.getElementById('settings-hub-view');
                if (hub) hub.style.minHeight = '';
                const scroller = document.getElementById('main-scroll-container');
                if (scroller) {
                    scroller.scrollTop = 0;
                    scroller.dispatchEvent(new Event('scroll'));
                }
            }""")
            page.wait_for_selector("#topbar-detail-pill.hidden", state="attached", timeout=10000)

            for sub_btn, sub_page, back_btn in (
                ("#btn-settings-appearance", "#settings-subpage-appearance", "#btn-back-from-appearance"),
                ("#btn-settings-takeout", "#settings-subpage-takeout", "#btn-back-from-takeout"),
                ("#btn-settings-hardware", "#settings-subpage-hardware", "#btn-back-from-hardware"),
                ("#btn-settings-ai", "#settings-subpage-ai", "#btn-back-from-ai"),
                ("#btn-settings-maintenance", "#settings-subpage-maintenance", "#btn-back-from-maintenance"),
            ):
                page.click(sub_btn)
                page.wait_for_selector(f"{sub_page}:not(.hidden)", timeout=10000)
                page.click(back_btn)
                page.wait_for_selector("#settings-hub-view:not(.hidden)", timeout=10000)

            page.click("#btn-settings-region")
            page.wait_for_selector("#settings-subpage-region:not(.hidden)", timeout=10000)
            page.wait_for_selector("#settings-categories-card:not(.hidden)", timeout=10000)
            page.wait_for_function(
                "() => (document.getElementById('settings-categories-list')?.textContent || '').includes('Personnes & Portraits')",
                timeout=10000,
            )
            page.fill("#cat-settings-name", "parapente_e2e")
            page.fill("#cat-settings-prompt-en", "paragliding_e2e")
            page.click("#cat-settings-add-btn")
            page.wait_for_function(
                "() => (document.getElementById('settings-categories-list')?.textContent || '').includes('parapente_e2e')",
                timeout=10000,
            )
            page.click("#settings-categories-list button[onclick*=\"deleteCategoryFromSettings\"]")
            page.wait_for_function(
                "() => !(document.getElementById('settings-categories-list')?.textContent || '').includes('parapente_e2e')",
                timeout=10000,
            )
            page.click("#btn-back-from-region")
            page.wait_for_selector("#settings-hub-view:not(.hidden)", timeout=10000)

            # 8. Sliders de taille, Catégories hiérarchiques, Studio vide depuis Outils & Album Picker pré-sélectionné
            page.click("#tab-btn-gallery")
            page.wait_for_selector("#tab-gallery:not(.hidden)", timeout=10000)
            page.click("#gal-options-btn")
            page.wait_for_selector("#gal-size-slider", timeout=10000)
            page.evaluate("""() => {
                const sl = document.getElementById('gal-size-slider');
                sl.value = '5';
                sl.dispatchEvent(new Event('input', { bubbles: true }));
            }""")
            self.assertEqual(page.evaluate("() => normalizeSizeLevel(gallerySize)"), 5)

            page.click("#tab-btn-types")
            page.wait_for_selector("#tab-types:not(.hidden)", timeout=10000)
            page.wait_for_function("() => document.querySelectorAll('#smart-categories-grid .album-card').length >= 10", timeout=10000)
            page.locator("#smart-categories-grid .album-card").first.click()
            page.wait_for_selector("#single-category-subbar:not(.hidden)", timeout=10000)
            page.click("#category-single-panel button[onclick*='closeSingleCategoryView']")

            page.click("#tab-btn-tools")
            page.wait_for_selector("#tab-tools:not(.hidden)", timeout=10000)
            page.evaluate("() => openEditorFromTools('PHOTO')")
            page.wait_for_selector("#studio-empty-launcher:not(.hidden)", timeout=10000)
            page.click("#studio-btn-close")
            page.wait_for_selector("#studio-modal.hidden", state="attached", timeout=10000)

            page.click("#lib-avatar-btn")
            page.wait_for_selector("#lib-menu-popover:not(.hidden)", timeout=10000)
            xss_lib_val = page.evaluate("""() => {
                const opts = Array.from(document.querySelectorAll('#library-selector option'));
                const found = opts.find(o => o.value && o.value !== 'E2ELib');
                return found ? found.value : '';
            }""")
            self.assertTrue(xss_lib_val.startswith("XSS'Lib"))
            page.select_option("#library-selector", xss_lib_val)
            page.wait_for_function(
                "() => (document.getElementById('lib-avatar-letter')?.textContent || '').trim() === 'X'",
                timeout=10000,
            )
            self.assertIsNone(page.evaluate("() => window.__xssFired || null"))
            page.click("#lib-avatar-btn")
            page.wait_for_selector("#lib-menu-popover:not(.hidden)", timeout=10000)
            page.select_option("#library-selector", "E2ELib")
            page.wait_for_function(
                "() => (document.getElementById('lib-avatar-letter')?.textContent || '').trim() === 'E'",
                timeout=10000,
            )

            context.close()
            browser.close()

        self.assertEqual(page_errors, [], msg=f"Erreurs JS non gérées détectées: {page_errors}")
        self.assertEqual(console_errors, [], msg=f"console.error détectés dans Edge: {console_errors}")
        self.assertEqual(http_failures, [], msg=f"Erreurs HTTP détectées: {http_failures}")


if __name__ == "__main__":
    unittest.main()
