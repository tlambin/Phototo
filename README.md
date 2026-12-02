# 📸 Phototo — Galerie & Studio IA Haute Performance

**Phototo** est une application locale de gestion, d'indexation et d'enrichissement de médiathèque conçue pour traiter des dizaines de milliers de photos et vidéos (notamment les exports **Google Takeout**).

---

## ✨ Fonctionnalités Principales

* **📦 Ingestion & Réconciliation Google Takeout** : Décompression parallèle des archives `.zip`, association automatique des fichiers `.json` avec les médias, correction des dates EXIF/QuickTime et classement chronologique (`Année/Mois`).
* **🖼️ Galerie Fluide & Chronologie** :
  * Défilement infini (*Infinite Scroll*) et miniatures WebP mises en cache.
  * Barre de navigation chronologique interactive (*Timeline Scrubber* par années et mois).
  * Dispositions **Grille**, **Mosaïque / Masonry** et **Liste**, regroupement dynamique par **Jour, Semaine, Mois ou Année** et groupes personnalisés.
* **🧠 Moteurs d'Intelligence Artificielle Locaux** (configurables et installables depuis **Paramètres > IA Locale**) :
  * **Reconnaissance Faciale (`InsightFace`)** : Détection, clustering HDBSCAN automatique des visages, fusion, suggestions de similarité, ajout manuel et synchronisation directe des noms dans les tags EXIF/XMP.
  * **Recherche Sémantique (`CLIP`)** : Recherche de photos en langage naturel et catégories intelligentes.
  * **Extraction de Texte (`PaddleOCR` / `RapidOCR` / `EasyOCR`)** : Indexation plein texte (SQLite FTS5) des écritures présentes sur les images et vidéos.
  * **Déduplication & Similarités (`BLAKE3` & `pHash`)** : Élimination des doublons bit-à-bit avec mise en quarantaine et détection des photos/vidéos visuellement proches.
* **🗺️ Carte Interactive & Studio EXIF** : Visualisation géographique via Leaflet/OpenStreetMap (avec alternative hors-ligne intégrée : carte vectorielle mondiale, cache de tuiles et base GeoNames locale), géolocalisation par lot et recalage séquentiel des horodatages.
* **🎨 Studio d'Édition Photo & Vidéo** : Recadrage, rotation, ajustements colorimétriques, gomme magique (*LaMa ONNX*), détourage (*U2-Netp ONNX*), calques/filigranes réutilisables, découpe vidéo et gestion audio via FFmpeg.

---

## 🏗️ Architecture du Projet

```text
Phototo/
├── main.py                         # Point d'entrée FastAPI / Uvicorn (Port 8000)
├── start.bat                       # Lanceur rapide Windows
├── requirements.txt                # Dépendances complètes (socle + IA + tests)
├── config/                         # Modèles *.example.json (les configs locales sont ignorées par Git)
├── setup/
│   ├── requirements-core.txt       # Socle Python minimal sans les frameworks IA lourds
│   └── check_system.py             # Script de diagnostic matériel, Python, ExifTool & FFmpeg
├── backend/
│   ├── core/
│   │   ├── database.py             # Gestion SQLite (WAL, FTS5) & journal d'activités
│   │   ├── library_manager.py      # Gestion multi-bibliothèques & dialogues natifs
│   │   ├── offline_geo.py          # Géocodage mondial hors-ligne (GeoNames) & cache de tuiles
│   │   ├── pipeline_runner.py      # Orchestrateur des tâches IA (Pause/Reprise/ETA)
│   │   ├── prompt_translator.py    # Traduction FR -> EN (lexique local + repli optionnel en ligne)
│   │   └── settings_manager.py     # Paramètres globaux, mode hors-ligne & profils GPU (CUDA/DirectML/CPU)
│   ├── data/
│   │   └── cities_offline.tsv.gz   # Base mondiale GeoNames (>15k hab.) pour mode hors-ligne
│   ├── engines/
│   │   ├── fusion_takeout_complet.py
│   │   ├── deduplicateur.py
│   │   ├── indexeur_similaires.py
│   │   ├── indexeur_visages.py
│   │   ├── sync_visages_exif.py
│   │   ├── indexeur_ocr.py
│   │   ├── indexeur_semantique_gps.py
│   │   ├── suggestions_engine.py
│   │   ├── media_editor.py
│   │   ├── media_frames.py
│   │   ├── ai_inpaint.py
│   │   └── ai_bg_remove.py
│   └── routers/
│       ├── api_routes.py           # Agrégation des routeurs FastAPI & lifespan
│       ├── system_router.py        # Stats, streaming médias/miniatures, pipeline, IA & outils
│       ├── libraries_router.py     # Bibliothèques, sources, fusion & preflight disque
│       ├── gallery_router.py       # Galerie, albums, catégories, doublons, corbeille, suggestions
│       ├── faces_router.py         # Personnes, fusion, réassignation & sync EXIF
│       ├── search_map_router.py    # Recherche métadonnées/OCR/CLIP & carte GPS
│       ├── metadata_studio_router.py # Inspecteur EXIF, Studio & modèles de calques
│       └── groups_router.py        # Groupes personnalisés multi-vues
├── frontend/
│   ├── static/
│   │   ├── css/theme.css           # Thèmes Clair / Sombre / OLED & styles personnalisés
│   │   ├── js/                     # app, libraries, import_wizard, gallery, ai_views, groups, studio_exif
│   │   └── vendor/                 # Assets embarqués 100 % locaux (Tailwind, polices, Leaflet, carte GeoJSON)
│   └── templates/
│       ├── index.html              # Squelette principal
│       └── components/             # Composants Jinja2 (topbar, sidebar, views, modals/)
└── tests/                          # Suite de tests unittest
```

## 🚀 Installation & Démarrage

1. **Prérequis Système**
   - Python 3.10+
   - **ExifTool** et **FFmpeg** (installables automatiquement depuis **Paramètres** dans l'application, ou via `winget` / PATH système).

2. **Installation des dépendances**
   - Démarrage léger (recommandé, les moteurs IA s'installent ensuite à la demande depuis **Paramètres > IA Locale**) :
     ```text
     python -m pip install -r setup/requirements-core.txt
     ```
   - Ou installation complète (avec support NVIDIA CUDA) :
     ```text
     python -m pip install -r requirements.txt --extra-index-url https://download.pytorch.org/whl/cu128
     ```

3. **Lancement de l'application**
   Double-cliquez sur `start.bat` ou exécutez :
   ```text
   python main.py
   ```
   Puis ouvrez votre navigateur sur `http://127.0.0.1:8000`.

4. **Diagnostic & Tests**
   ```text
   python setup/check_system.py
   python -m unittest discover -s tests -v
   ```
