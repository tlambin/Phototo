import sys
import tempfile
import unittest
from pathlib import Path
from datetime import datetime

ROOT_DIR = Path(__file__).resolve().parents[1]
for sub in ("backend/core", "backend/engines", "backend/routers"):
    p = str(ROOT_DIR / sub)
    if p not in sys.path:
        sys.path.insert(0, p)

import fusion_takeout_complet as fusion


class TestFusionTakeout(unittest.TestCase):
    def test_find_matching_json_variants(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)

            # 1. Standard .supplemental-metadata.json
            img1 = d / "IMG_001.jpg"
            img1.write_bytes(b"a")
            j1 = d / "IMG_001.jpg.supplemental-metadata.json"
            j1.write_text("{}", encoding="utf-8")
            self.assertEqual(fusion.find_matching_json(img1), j1)

            # 2. Duplicate (1) suffix
            img2 = d / "IMG_002(1).jpg"
            img2.write_bytes(b"a")
            j2 = d / "IMG_002.jpg(1).json"
            j2.write_text("{}", encoding="utf-8")
            self.assertEqual(fusion.find_matching_json(img2), j2)

            # 3. Edited suffix (-modifié)
            img3 = d / "IMG_003-modifié.jpg"
            img3.write_bytes(b"a")
            j3 = d / "IMG_003.jpg.json"
            j3.write_text("{}", encoding="utf-8")
            self.assertEqual(fusion.find_matching_json(img3), j3)

            # 4. Long truncated filename (>= 44 chars)
            long_stem = "A" * 46
            img4 = d / f"{long_stem}_extra.jpg"
            img4.write_bytes(b"a")
            j4 = d / f"{long_stem[:44]}.json"
            j4.write_text("{}", encoding="utf-8")
            self.assertEqual(fusion.find_matching_json(img4), j4)

            # 5. Truncated .supplemental-metadata on medium filename (< 44 chars)
            img_trunc = d / "vacances_corse_photo_01.jpg"
            img_trunc.write_bytes(b"a")
            j_trunc = d / "vacances_corse_photo_01.jpg.supplem.json"
            j_trunc.write_text("{}", encoding="utf-8")
            self.assertEqual(fusion.find_matching_json(img_trunc), j_trunc)

            # 6. Edited + duplicate (1) + brackets in filename
            img_edit_dup = d / "photo_[hdr]-edited(2).jpg"
            img_edit_dup.write_bytes(b"a")
            j_edit_dup = d / "photo_[hdr].jpg.supplemental-metadata(2).json"
            j_edit_dup.write_text('{"photoTakenTime":{"timestamp":"1700000000"}}', encoding="utf-8")
            self.assertEqual(fusion.find_matching_json(img_edit_dup), j_edit_dup)

            # 7. Live Photo video paired with HEIC JSON
            vid_live = d / "IMG_LIVE_99.MP4"
            vid_live.write_bytes(b"a")
            j_live = d / "IMG_LIVE_99.HEIC.supplemental-metadata.json"
            j_live.write_text('{"photoTakenTime":{"timestamp":"1700000123"}}', encoding="utf-8")
            self.assertEqual(fusion.find_matching_json(vid_live), j_live)

            # 8. Cross-root split Takeout archives (mirror folder + global fallback)
            t1_year = d / "takeout-001" / "Google Photos" / "Photos from 2022"
            t2_year = d / "takeout-002" / "Takeout" / "Google Photos" / "Photos from 2022"
            t3_other = d / "takeout-003" / "Google Photos" / "Vacances"
            t1_year.mkdir(parents=True)
            t2_year.mkdir(parents=True)
            t3_other.mkdir(parents=True)

            split_img = t1_year / "SPLIT_001.jpg"
            split_img.write_bytes(b"a")
            split_json = t2_year / "SPLIT_001.jpg.supplemental-metadata.json"
            split_json.write_text('{"photoTakenTime":{"timestamp":"1700001000"}}', encoding="utf-8")
            self.assertEqual(
                fusion.find_matching_json(split_img, extra_roots=[d / "takeout-001", d / "takeout-002", d / "takeout-003"]),
                split_json,
            )

            other_img = t1_year / "CROSS_ALBUM_002.jpg"
            other_img.write_bytes(b"a")
            other_json = t3_other / "CROSS_ALBUM_002.jpg.json"
            other_json.write_text('{"photoTakenTime":{"timestamp":"1700002000"}}', encoding="utf-8")
            self.assertEqual(
                fusion.find_matching_json(other_img, extra_roots=[d / "takeout-001", d / "takeout-002", d / "takeout-003"]),
                other_json,
            )

            # 9. Emojis, accents NFD vs NFC, et caractères spéciaux dans "title"
            emoji_nfd = "E\u0301te\u0301_🌴_photo_12_30_.jpg"
            img_emoji = d / emoji_nfd
            img_emoji.write_bytes(b"a")
            j_emoji = d / "Été_🌴_photo_12_30_weird.json"
            j_emoji.write_text('{"title":"Été_🌴_photo_12:30?.jpg","photoTakenTime":{"timestamp":"1700003000"}}', encoding="utf-8")
            self.assertEqual(fusion.find_matching_json(img_emoji), j_emoji)

            # 10. No match
            img5 = d / "no_meta.png"
            img5.write_bytes(b"a")
            self.assertIsNone(fusion.find_matching_json(img5))

    def test_long_filename_and_emoji_tag_sanitization(self):
        with tempfile.TemporaryDirectory() as tmp:
            src_dir = Path(tmp) / "src"
            dst_dir = Path(tmp) / "2024" / "01 - Janvier"
            src_dir.mkdir(parents=True)
            src = src_dir / "original.jpg"
            src.write_bytes(b"abc")

            long_stem = "2024-01-15_12-00-00_" + ("Vacances_🌴_Soleil_" * 15)
            out = fusion.atomic_transfer(src, dst_dir, long_stem, ".jpg")
            self.assertTrue(out.exists())
            self.assertLessEqual(len(str(out)), 245)

            ti = fusion.resolve_datetime_with_dst(1705320000, 48.8566, 2.3522)
            tags = fusion.build_exiftool_tags(
                ti, is_video=False,
                description="Ligne 1 🌴\nLigne 2\r\nFin",
                album_name="Été ☀️\nFamille",
            )
            self.assertEqual(tags["ImageDescription"], "Ligne 1 🌴 Ligne 2 Fin")
            self.assertEqual(tags["Keywords"], "Été ☀️ Famille")

    def test_extract_takeout_json_metadata_and_gps_fallback(self):
        with tempfile.TemporaryDirectory() as tmp:
            j = Path(tmp) / "meta.json"
            j.write_text(
                '{"photoTakenTime":{"timestamp":"0"},"creationTime":{"timestamp":"1705320000"},'
                '"geoData":{"latitude":0.0,"longitude":0.0,"altitude":0.0},'
                '"geoDataExif":{"latitude":48.8566,"longitude":2.3522,"altitude":35.5},'
                '"description":"Tour Eiffel","favorited":true,"trashed":false}',
                encoding="utf-8",
            )
            parsed = fusion.extract_takeout_json_metadata(j)
            self.assertEqual(parsed["timestamp"], 1705320000)
            self.assertAlmostEqual(parsed["lat"], 48.8566, places=4)
            self.assertAlmostEqual(parsed["lon"], 2.3522, places=4)
            self.assertAlmostEqual(parsed["alt"], 35.5, places=1)
            self.assertEqual(parsed["description"], "Tour Eiffel")
            self.assertTrue(parsed["is_favorite"])
            self.assertFalse(parsed["is_trashed"])

    def test_extract_date_from_filename(self):
        ts1 = fusion.extract_date_from_filename("IMG_20230714_153045.jpg")
        self.assertIsNotNone(ts1)
        dt1 = datetime.fromtimestamp(ts1)
        self.assertEqual((dt1.year, dt1.month, dt1.day, dt1.hour, dt1.minute, dt1.second), (2023, 7, 14, 15, 30, 45))

        ts2 = fusion.extract_date_from_filename("photo_2020-03-15.jpg")
        self.assertIsNotNone(ts2)
        dt2 = datetime.fromtimestamp(ts2)
        self.assertEqual((dt2.year, dt2.month, dt2.day, dt2.hour), (2020, 3, 15, 12))

        ts_ms = fusion.extract_date_from_filename("signal-1705320000123.jpg")
        self.assertEqual(ts_ms, 1705320000)

        self.assertIsNone(fusion.extract_date_from_filename("random_wallpaper.png"))

    def test_exif_utc_and_resilient_write(self):
        # QuickTime UTC tag parsed as UTC (12:00:00 UTC)
        qt_ts = fusion._parse_exif_datetime_str("2024:01:15 12:00:00", is_utc_tag=True)
        self.assertEqual(qt_ts, 1705320000)

        with tempfile.TemporaryDirectory() as tmp:
            # PNG bytes saved under .jpg extension -> alias retry succeeds
            disguised = Path(tmp) / "shot.jpg"
            disguised.write_bytes(b"\x89PNG\r\n\x1a\n" + b"\x00" * 16)
            self.assertEqual(fusion.detect_real_media_extension(disguised), ".png")

            calls = []

            class FakeET:
                def set_tags(self, paths, tags=None, params=None):
                    p = Path(paths[0])
                    calls.append(p.suffix.lower())
                    if p.suffix.lower() == ".jpg":
                        raise RuntimeError("Not a valid JPG (looks more like a PNG)")

            ti = fusion.resolve_datetime_with_dst(1705320000, 48.8566, 2.3522)
            tags = fusion.build_exiftool_tags(ti, is_video=False, lat=48.8566, lon=2.3522, alt=-3.0, description="Note", is_favorite=True, album_name="Paris")
            self.assertEqual(tags["GPSAltitudeRef"], 1)
            self.assertEqual(tags["XMP:Description"], "Note")
            self.assertEqual(tags["XMP:Rating"], 5)

            ok, err = fusion.write_tags_resilient(FakeET(), disguised, tags, is_video=False)
            self.assertTrue(ok)
            self.assertIsNone(err)
            self.assertEqual(calls, [".jpg", ".png"])
            self.assertTrue(disguised.exists())

    def test_detect_custom_album(self):
        self.assertIsNone(fusion.detect_custom_album(Path("/takeout/Google Photos/IMG.jpg")))
        self.assertIsNone(fusion.detect_custom_album(Path("/takeout/Photos from 2022/IMG.jpg")))
        self.assertIsNone(fusion.detect_custom_album(Path("/takeout/Photos de 2021/IMG.jpg")))
        self.assertIsNone(fusion.detect_custom_album(Path("/takeout/2023/IMG.jpg")))
        self.assertEqual(fusion.detect_custom_album(Path("/takeout/Vacances Corse/IMG.jpg")), "Vacances Corse")

    def test_resolve_takeout_album_name(self):
        year_p = Path("/takeout/Photos from 2022/IMG.jpg")
        custom_p = Path("/takeout/Vacances Corse/IMG.jpg")
        ti = {"dt_local": datetime(2021, 6, 1)}

        # Option 1 (KEEP_ORIGINAL): keep_structure=True, wrap_google_album=False
        self.assertIsNone(fusion.resolve_takeout_album_name(year_p, ti, keep_structure=True, wrap_google_album=False))
        self.assertEqual(fusion.resolve_takeout_album_name(custom_p, ti, keep_structure=True, wrap_google_album=False), "Vacances Corse")

        # Option 3 (NONE): keep_structure=False, wrap_google_album=False
        self.assertIsNone(fusion.resolve_takeout_album_name(custom_p, ti, keep_structure=False, wrap_google_album=False))

        # Option 2 (GOOGLE_ALBUM): Google Photos/<year>, Google Photos/Albums/<custom>, Google Photos/Favoris, Google Photos/Corbeille
        self.assertEqual(fusion.resolve_takeout_album_name(year_p, ti, keep_structure=True, wrap_google_album=True), "Google Photos/2022")
        self.assertEqual(
            fusion.resolve_takeout_album_name(year_p, ti, keep_structure=True, wrap_google_album=True, is_favorite=True),
            "Google Photos/2022, Google Photos/Favoris",
        )
        self.assertEqual(
            fusion.resolve_takeout_album_name(custom_p, ti, keep_structure=True, wrap_google_album=True),
            "Google Photos/2021, Google Photos/Albums/Vacances Corse",
        )
        self.assertEqual(
            fusion.resolve_takeout_album_name(custom_p, ti, keep_structure=True, wrap_google_album=True, is_trashed=True),
            "Google Photos/Corbeille",
        )

    def test_resolve_datetime_with_dst(self):
        # Winter (Jan 15 2024 12:00 UTC) -> +01:00 in Europe/Paris
        ts_winter = 1705320000
        res_w = fusion.resolve_datetime_with_dst(ts_winter)
        self.assertEqual(res_w["offset_str"], "+01:00")

        # Summer (Jul 15 2024 12:00 UTC) -> +02:00 in Europe/Paris
        ts_summer = 1721044800
        res_s = fusion.resolve_datetime_with_dst(ts_summer)
        self.assertEqual(res_s["offset_str"], "+02:00")

    def test_pillow_fast_exif_and_photos_first_pipeline_prep(self):
        import json
        from PIL import Image
        import pipeline_runner

        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            src_dir = root / "src"
            dest_dir = root / "dest"
            (src_dir / "Takeout1").mkdir(parents=True, exist_ok=True)
            (src_dir / "Takeout2").mkdir(parents=True, exist_ok=True)
            dest_dir.mkdir(parents=True, exist_ok=True)

            big_photo = src_dir / "Takeout1" / "big_photo.jpg"
            small_photo = src_dir / "Takeout1" / "small_photo.jpg"
            vid_file = src_dir / "Takeout1" / "clip.mp4"
            Image.new("RGB", (64, 64), color=(10, 20, 30)).save(small_photo, format="JPEG")
            img_big = Image.new("RGB", (200, 200), color=(40, 50, 60))
            exif = img_big.getexif()
            exif[36867] = "2024:05:10 14:30:00"
            img_big.save(big_photo, format="JPEG", exif=exif.tobytes())
            vid_file.write_bytes(b"\x00" * 50)

            json_cross = src_dir / "Takeout2" / "small_photo.jpg.supplemental-metadata.json"
            json_cross.write_text(json.dumps({"photoTakenTime": {"timestamp": "1715340000"}}), encoding="utf-8")

            ts_fast, _, _, _ = fusion._extract_exif_pillow_fast(big_photo)
            self.assertIsNotNone(ts_fast)
            self.assertGreater(ts_fast, 0)

            entries, jsons = pipeline_runner._scan_unprocessed_media_with_meta(
                [src_dir], set(), collect_jsons=True
            )
            tasks, sizes = pipeline_runner._prepare_ingestion_tasks(
                entries, jsons, is_takeout=True, takeout_roots=[src_dir]
            )
            # Photos d'abord par taille croissante, puis vidéos
            names = [Path(t[0]).name for t in tasks]
            self.assertEqual(names, ["small_photo.jpg", "big_photo.jpg", "clip.mp4"])
            self.assertEqual(sizes[0], min(sizes[0], sizes[1]))
            self.assertTrue(tasks[0][1].endswith("small_photo.jpg.supplemental-metadata.json"))

    def test_exiftool_helpers_use_utf8_encoding(self):
        from unittest.mock import patch
        with patch("exiftool.ExifToolHelper.run", return_value=None):
            et = fusion._create_exiftool_helper()
            self.assertEqual((et.encoding or "").lower(), "utf-8")

    def test_extract_zip_interruptible_aborts_immediately_on_stop(self):
        import zipfile
        import pipeline_runner
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            zpath = tmp_path / "test_abort.zip"
            buf_dir = tmp_path / "buf"
            buf_dir.mkdir()
            with zipfile.ZipFile(zpath, "w") as zf:
                zf.writestr("Takeout/a.bin", b"A" * (256 * 1024))
                zf.writestr("Takeout/b.bin", b"B" * (256 * 1024))

            prev_stop = pipeline_runner.STATE.stop_requested
            try:
                pipeline_runner.STATE.stop_requested = False

                def _cb(_bytes, _cnt, _lbl=""):
                    pipeline_runner.STATE.stop_requested = True

                zp, ok_flag, cnt, msg = pipeline_runner.extract_zip_interruptible(
                    zpath, buf_dir, _cb, copy_buf_bytes=65536
                )
                self.assertEqual(zp, zpath)
                self.assertFalse(ok_flag)
                self.assertEqual(msg, "PAUSED")
                self.assertEqual(cnt, 1)
                self.assertFalse((buf_dir / "Takeout" / "b.bin").exists())
            finally:
                pipeline_runner.STATE.stop_requested = prev_stop

    def test_write_tags_resilient_skips_readonly_bmp_and_surfaces_stderr(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            bmp_file = tmp_path / "img.bmp"
            bmp_file.write_bytes(b"BM" + b"\x00" * 30)
            jpg_file = tmp_path / "bad.jpg"
            jpg_file.write_bytes(b"\xff\xd8\xff\xe0" + b"\x00" * 20)

            class FakeErr(Exception):
                def __init__(self, msg, stderr=""):
                    super().__init__(msg)
                    self.stderr = stderr

            class FakeET:
                last_stderr = ""
                def set_tags(self, files, tags=None, params=None):
                    raise FakeErr("execute returned a non-zero exit status: 1", "Error: Corrupted JPEG header")

            ok_bmp, err_bmp = fusion.write_tags_resilient(FakeET(), bmp_file, {"DateTimeOriginal": "2024:01:01 12:00:00"})
            self.assertTrue(ok_bmp)
            self.assertIsNone(err_bmp)

            ok_jpg, err_jpg = fusion.write_tags_resilient(FakeET(), jpg_file, {"XMP:CreateDate": "2024:01:01 12:00:00"})
            self.assertFalse(ok_jpg)
            self.assertEqual(err_jpg, "Error: Corrupted JPEG header")

    def test_prepare_ingestion_tasks_collapses_takeout_favorite_and_album_duplicates(self):
        import json
        import pipeline_runner
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "Photos from 2023").mkdir()
            (root / "Favoris").mkdir()
            (root / "Vacances").mkdir()
            payload = b"\xff\xd8\xff\xe0" + b"X" * 2048
            p_main = root / "Photos from 2023" / "fav.jpg"
            p_fav = root / "Favoris" / "fav.jpg"
            p_alb = root / "Vacances" / "fav.jpg"
            p_main.write_bytes(payload)
            p_fav.write_bytes(payload)
            p_alb.write_bytes(payload)
            (root / "Photos from 2023" / "fav.jpg.supplemental-metadata.json").write_text(
                json.dumps({"photoTakenTime": {"timestamp": "1700000000"}, "favorited": True}),
                encoding="utf-8",
            )

            entries, jsons = pipeline_runner._scan_unprocessed_media_with_meta([root], set(), collect_jsons=True)
            tasks, sizes = pipeline_runner._prepare_ingestion_tasks(
                entries, jsons, is_takeout=True, takeout_roots=[root]
            )
            self.assertEqual(len(tasks), 1)
            self.assertEqual(Path(tasks[0][0]), p_main)
            meta = tasks[0][2]
            self.assertTrue(meta["force_favorite"])
            self.assertIn("Vacances", meta["extra_albums"])
            self.assertEqual(len(meta["skipped_sources"]), 2)
            self.assertEqual(fusion._extract_primary_album_folder("Google Photos/2022, Google Photos/Albums/Vacances"), "Vacances")
            self.assertIsNone(fusion._extract_primary_album_folder("Google Photos/2022, Google Photos/Favoris"))

    def test_write_video_tags_preserves_original_on_truncation(self):
        import subprocess
        import media_frames
        ff = media_frames._find_ffmpeg_binary()
        with tempfile.TemporaryDirectory() as tmp:
            vid = Path(tmp) / "clip.mp4"
            if ff:
                subprocess.run(
                    [
                        ff, "-y", "-f", "lavfi", "-i", "testsrc=duration=2:size=160x120:rate=10",
                        "-c:v", "libx264", "-pix_fmt", "yuv420p", str(vid),
                    ],
                    check=True,
                    capture_output=True,
                )
            else:
                vid.write_bytes(b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 4096)
            orig_bytes = vid.read_bytes()

            class TruncatingET:
                last_stderr = ""
                def set_tags(self, files, tags=None, params=None):
                    # Simule un ExifTool qui tronque la fin de la vidéo
                    self.called_params = list(params or [])
                    p = Path(files[0])
                    p.write_bytes(orig_bytes[: len(orig_bytes) // 2])

            et = TruncatingET()
            ti = fusion.resolve_datetime_with_dst(1705320000)
            tags = fusion.build_exiftool_tags(ti, is_video=True, ext_lower=".mp4", description="Test")
            self.assertNotIn("DateTimeOriginal", tags)
            self.assertEqual(tags.get("XMP:Description"), "Test")
            ok, err = fusion.write_tags_resilient(et, vid, tags, is_video=True)
            self.assertFalse(ok)
            self.assertIn("original conservé", err or "")
            self.assertNotIn("-m", et.called_params)
            self.assertNotIn("-F", et.called_params)
            self.assertEqual(vid.read_bytes(), orig_bytes)

    def test_metadata_audit_avif_iso_dates_equator_pre1970_and_corbeille_scan(self):
        import pipeline_runner
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            avif_p = root / "pic.avif"
            avif_p.write_bytes(b"\x00\x00\x00\x1cftypavif" + b"\x00" * 16)
            self.assertEqual(fusion.detect_real_media_extension(avif_p), ".avif")

            ts_frac = fusion._parse_exif_datetime_str("2023-07-15T14:30:00.123+02:00")
            self.assertEqual(ts_frac, fusion._parse_exif_datetime_str("2023:07:15 12:30:00Z"))

            pre1970 = fusion.resolve_datetime_with_dst(-86400, lat=0.0, lon=-78.47)
            self.assertEqual(pre1970["dt_utc"].year, 1969)
            self.assertEqual(pre1970["offset_str"], "-05:00")
            self.assertIn("T", pre1970["iso_local_with_tz"])

            self.assertIsNone(fusion.detect_custom_album(root / "corbeille" / "a.jpg"))
            self.assertIsNone(fusion.detect_custom_album(root / "Favoris" / "a.jpg"))

            (root / "Corbeille").mkdir()
            (root / "Corbeille" / "trashed.jpg").write_bytes(b"\xff\xd8\xff\xe0" + b"\x00" * 32)
            (root / "Corbeille" / "ignored.aae").write_text("<plist/>", encoding="utf-8")
            entries, _ = pipeline_runner._scan_unprocessed_media_with_meta([root], set(), collect_jsons=False)
            names = {p.name for p, _, _ in entries}
            self.assertIn("trashed.jpg", names)
            self.assertNotIn("ignored.aae", names)


if __name__ == "__main__":
    unittest.main()
