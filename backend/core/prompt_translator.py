from collections import OrderedDict
import json
import re
import threading
import time
import unicodedata
import urllib.parse
import urllib.request
from pathlib import Path

from settings_manager import is_online_translate_enabled, _atomic_write_json

ROOT_DIR = Path(__file__).resolve().parents[2]
CUSTOM_LEXICON_FILE = ROOT_DIR / "config" / "custom_lexicon.json"

_FR_EN_CACHE_MAX = 2048
_CACHE_LOCK = threading.Lock()
_FR_EN_CACHE: OrderedDict[tuple[str, bool], str] = OrderedDict()
_OFFLINE_UNTIL: float = 0.0
_CUSTOM_LOCK = threading.RLock()
_CUSTOM_CACHE: dict = {"mtime": None, "raw": {}, "phrases": [], "words": {}}

_FR_PHRASES: list[tuple[str, str]] = [
    ("coucher de soleil", "sunset"),
    ("lever de soleil", "sunrise"),
    ("feu d artifice", "fireworks"),
    ("feux d artifice", "fireworks"),
    ("capture d ecran", "screenshot"),
    ("captures d ecran", "screenshots"),
    ("bord de mer", "seaside"),
    ("au bord de la mer", "by the sea"),
    ("pique nique", "picnic"),
    ("pique-nique", "picnic"),
    ("fete des meres", "mothers day"),
    ("fete des peres", "fathers day"),
    ("sapin de noel", "christmas tree"),
    ("pere noel", "santa claus"),
    ("nouvel an", "new year"),
    ("saint valentin", "valentines day"),
    ("parc d attractions", "amusement park"),
    ("plein air", "outdoors"),
    ("centre ville", "city center"),
    ("centre-ville", "city center"),
    ("vue aerienne", "aerial view"),
    ("noir et blanc", "black and white"),
    ("gros plan", "close up"),
    ("contre jour", "backlight silhouette"),
    ("contre-jour", "backlight silhouette"),
    ("arc en ciel", "rainbow"),
    ("arc-en-ciel", "rainbow"),
    ("en famille", "with family"),
    ("entre amis", "with friends"),
    ("soiree entre amis", "party with friends"),
    ("sport d hiver", "winter sports"),
    ("sports d hiver", "winter sports"),
    ("gateau d anniversaire", "birthday cake"),
    ("fete d anniversaire", "birthday party"),
    ("feu de camp", "campfire"),
    ("tour eiffel", "eiffel tower"),
    ("bord de lac", "lakeside"),
    ("bord de riviere", "riverside"),
    ("station de ski", "ski resort"),
    ("piste de ski", "ski slope"),
    ("coupe de champagne", "champagne glass"),
    ("tasse de cafe", "coffee cup"),
    ("carte d identite", "id card"),
    ("passeport", "passport"),
    ("ticket de caisse", "receipt"),
    ("billet d avion", "boarding pass"),
]

_FR_STOPWORDS = {
    "le", "la", "les", "l", "un", "une", "des", "du", "de", "d", "au", "aux",
    "et", "ou", "a", "en", "dans", "sur", "sous", "avec", "sans", "pour", "par",
    "mon", "ma", "mes", "ton", "ta", "tes", "son", "sa", "ses", "nos", "vos",
    "photo", "photos", "image", "images",
}

_FR_EN_WORDS: dict[str, str] = {
    # Personnes & événements
    "famille": "family", "amis": "friends", "ami": "friend", "copains": "friends",
    "personne": "person", "personnes": "people", "gens": "people", "groupe": "group",
    "portrait": "portrait", "portraits": "portrait", "visage": "face", "visages": "faces",
    "sourire": "smile", "bebe": "baby", "bebes": "baby", "enfant": "child", "enfants": "children",
    "garcon": "boy", "fille": "girl", "homme": "man", "femme": "woman", "couple": "couple",
    "maman": "mother", "mere": "mother", "papa": "father", "pere": "father",
    "grandpere": "grandfather", "grandmere": "grandmother", "frere": "brother", "soeur": "sister",
    "anniversaire": "birthday", "mariage": "wedding", "bapteme": "baptism", "naissance": "birth",
    "fete": "party", "fetes": "party", "soiree": "evening party", "vacances": "vacation",
    "noel": "christmas", "paques": "easter", "halloween": "halloween", "carnaval": "carnival",
    "cadeau": "gift", "cadeaux": "gifts", "bougie": "candle", "bougies": "candles",
    "diplome": "graduation", "reunion": "meeting", "concert": "concert", "festival": "festival",
    "spectacle": "show", "theatre": "theater", "cinema": "cinema", "exposition": "exhibition",
    "selfie": "selfie", "foule": "crowd", "equipe": "team",
    # Lieux & nature
    "nature": "nature", "paysage": "landscape", "montagne": "mountain", "montagnes": "mountains",
    "sommet": "summit", "vallee": "valley", "falaise": "cliff", "grotte": "cave", "volcan": "volcano",
    "glacier": "glacier", "desert": "desert", "dune": "sand dune", "ile": "island",
    "mer": "sea", "ocean": "ocean", "plage": "beach", "sable": "sand", "vague": "wave", "vagues": "waves",
    "lac": "lake", "riviere": "river", "fleuve": "river", "cascade": "waterfall", "eau": "water",
    "piscine": "swimming pool", "foret": "forest", "bois": "woods", "arbre": "tree", "arbres": "trees",
    "feuille": "leaf", "feuilles": "leaves", "cerisier": "cherry blossom", "palmier": "palm tree",
    "fleur": "flower", "fleurs": "flowers", "rose": "rose", "plante": "plant", "plantes": "plants",
    "jardin": "garden", "parc": "park", "campagne": "countryside", "champ": "field", "champs": "fields",
    "ciel": "sky", "nuage": "cloud", "nuages": "clouds", "soleil": "sun", "lune": "moon", "etoile": "star", "etoiles": "stars",
    "pluie": "rain", "orage": "storm", "eclair": "lightning", "neige": "snow", "glace": "ice", "brouillard": "fog",
    "arc": "rainbow", "nuit": "night", "matin": "morning", "soir": "evening", "aube": "dawn", "crepuscule": "dusk",
    "printemps": "spring", "ete": "summer", "automne": "autumn", "hiver": "winter",
    "reflet": "reflection", "ombre": "shadow", "lumiere": "light",
    # Ville & bâtiments
    "ville": "city", "rue": "street", "rues": "streets", "place": "square", "quartier": "neighborhood",
    "maison": "house", "appartement": "apartment", "chambre": "bedroom", "salon": "living room",
    "cuisine": "kitchen", "salle": "room", "bureau": "office", "ecole": "school",
    "balcon": "balcony", "terrasse": "terrace", "toit": "roof", "escalier": "stairs", "fenetre": "window", "porte": "door",
    "eglise": "church", "cathedrale": "cathedral", "chateau": "castle", "monument": "monument", "statue": "statue",
    "musee": "museum", "restaurant": "restaurant", "cafe": "cafe", "bar": "bar", "hotel": "hotel",
    "magasin": "shop", "marche": "market", "pont": "bridge", "tour": "tower", "phare": "lighthouse", "port": "harbor",
    "immeuble": "building", "batiment": "building", "gratte": "skyscraper", "stade": "stadium", "fontaine": "fountain",
    # Animaux
    "animal": "animal", "animaux": "animals", "chien": "dog", "chiens": "dogs", "chiot": "puppy",
    "chat": "cat", "chats": "cats", "chaton": "kitten", "oiseau": "bird", "oiseaux": "birds",
    "cheval": "horse", "chevaux": "horses", "poisson": "fish", "papillon": "butterfly",
    "vache": "cow", "mouton": "sheep", "lapin": "rabbit", "lion": "lion", "ours": "bear",
    "canard": "duck", "cygne": "swan", "cerf": "deer", "renard": "fox", "dauphin": "dolphin",
    "tortue": "turtle", "abeille": "bee", "poule": "chicken",
    # Nourriture & boissons
    "nourriture": "food", "repas": "meal", "plat": "dish", "plats": "dishes", "petit": "breakfast",
    "dejeuner": "lunch", "diner": "dinner", "apero": "aperitif", "barbecue": "barbecue", "grillade": "grill",
    "gateau": "cake", "gateaux": "cakes", "dessert": "dessert", "tarte": "pie", "crepe": "crepe", "croissant": "croissant",
    "pain": "bread", "fromage": "cheese", "viande": "meat", "legume": "vegetable", "legumes": "vegetables",
    "fruit": "fruit", "fruits": "fruits", "chocolat": "chocolate", "pizza": "pizza", "burger": "burger",
    "pates": "pasta", "salade": "salad", "soupe": "soup", "sushi": "sushi", "glaces": "ice cream",
    "vin": "wine", "biere": "beer", "cocktail": "cocktail", "verre": "glass", "boisson": "drink",
    "the": "tea", "bouteille": "bottle", "assiette": "plate",
    # Transports & sports & loisirs
    "voiture": "car", "voitures": "cars", "moto": "motorcycle", "motos": "motorcycles",
    "velo": "bicycle", "velos": "bicycles", "trottinette": "scooter", "scooter": "scooter",
    "train": "train", "metro": "subway", "tramway": "tram", "avion": "airplane",
    "bateau": "boat", "bateaux": "boats", "voilier": "sailboat", "bus": "bus", "camion": "truck", "route": "road",
    "voyage": "travel", "voyages": "travel", "aeroport": "airport", "gare": "train station", "camping": "camping", "tente": "tent",
    "sport": "sport", "football": "soccer", "foot": "soccer", "basket": "basketball", "rugby": "rugby",
    "tennis": "tennis", "natation": "swimming", "plongee": "diving", "surf": "surfing", "kayak": "kayak",
    "ski": "skiing", "snowboard": "snowboarding", "randonnee": "hiking", "course": "running",
    "cyclisme": "cycling", "escalade": "climbing", "yoga": "yoga", "danse": "dance", "gym": "gym",
    "musique": "music", "guitare": "guitar", "piano": "piano", "batterie": "drums", "micro": "microphone",
    "jeu": "game", "jeux": "games", "carte": "card", "cartes": "cards",
    "livre": "book", "livres": "books", "peinture": "painting", "dessin": "drawing", "sculpture": "sculpture",
    # Objets, documents, photo & couleurs
    "document": "document", "documents": "documents", "facture": "invoice", "papier": "paper", "lettre": "letter",
    "contrat": "contract", "recu": "receipt", "ticket": "ticket", "note": "note",
    "texte": "text", "ecran": "screen", "capture": "screenshot", "telephone": "phone", "ordinateur": "computer",
    "clavier": "keyboard", "appareil": "camera", "objectif": "lens",
    "lunettes": "glasses", "chapeau": "hat", "casquette": "cap", "robe": "dress", "costume": "suit",
    "vetement": "clothing", "vetements": "clothes", "chaussures": "shoes", "sac": "bag", "valise": "suitcase",
    "montre": "watch", "bijou": "jewelry", "bague": "ring", "collier": "necklace",
    "fauteuil": "armchair", "chaise": "chair", "table": "table", "lit": "bed", "lampe": "lamp", "miroir": "mirror",
    "drapeau": "flag", "panneau": "sign", "horloge": "clock", "cle": "key", "cles": "keys",
    "noir": "black", "noire": "black", "blanc": "white", "blanche": "white",
    "rouge": "red", "bleu": "blue", "bleue": "blue", "vert": "green", "verte": "green",
    "jaune": "yellow", "orange": "orange", "violet": "purple", "gris": "gray", "grise": "gray",
    "dore": "golden", "argente": "silver", "colore": "colorful", "sombre": "dark", "lumineux": "bright",
    "flou": "blurry", "floue": "blurry", "net": "sharp", "macro": "macro closeup", "panoramique": "panoramic",
    "ancien": "vintage", "ancienne": "vintage", "moderne": "modern",
}

_KNOWN_EN_HINT_WORDS = set(_FR_EN_WORDS.values()) | {
    "a", "an", "the", "of", "with", "in", "on", "at", "by", "and", "or",
    "photo", "picture", "image", "shot", "closeup", "outdoor", "indoor",
    "sunrise", "sunset", "screenshot", "selfie", "party", "travel", "food",
}


def _strip_accents(s: str) -> str:
    nfkd = unicodedata.normalize("NFKD", s)
    return "".join(ch for ch in nfkd if not unicodedata.combining(ch))


def _norm_lexicon_key(s: str) -> str:
    norm = _strip_accents(str(s or "").strip().lower()).replace("'", " ").replace("-", " ")
    return " ".join(norm.split())


def _read_raw_custom_lexicon() -> dict[str, str]:
    if not CUSTOM_LEXICON_FILE.is_file():
        return {}
    try:
        data = json.loads(CUSTOM_LEXICON_FILE.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            return {}
        out: dict[str, str] = {}
        for k, v in data.items():
            ks = str(k or "").strip()
            vs = str(v or "").strip()
            if ks and vs:
                out[ks] = vs
        return out
    except Exception:
        return {}


def _write_raw_custom_lexicon(entries: dict[str, str]) -> None:
    ordered = dict(sorted(entries.items(), key=lambda kv: _norm_lexicon_key(kv[0])))
    _atomic_write_json(CUSTOM_LEXICON_FILE, ordered)


def _get_custom_lexicon_compiled() -> tuple[list[tuple[str, str]], dict[str, str]]:
    try:
        mtime = CUSTOM_LEXICON_FILE.stat().st_mtime if CUSTOM_LEXICON_FILE.is_file() else -1.0
    except OSError:
        mtime = -1.0

    with _CUSTOM_LOCK:
        if _CUSTOM_CACHE["mtime"] == mtime:
            return _CUSTOM_CACHE["phrases"], _CUSTOM_CACHE["words"]
        raw = _read_raw_custom_lexicon()
        phrases: list[tuple[str, str]] = []
        words: dict[str, str] = {}
        for fr_k, en_v in raw.items():
            nk = _norm_lexicon_key(fr_k)
            ev = en_v.strip()
            if not nk or not ev:
                continue
            if " " in nk:
                phrases.append((nk, ev))
            else:
                words[nk] = ev
        phrases.sort(key=lambda pair: len(pair[0]), reverse=True)
        _CUSTOM_CACHE["mtime"] = mtime
        _CUSTOM_CACHE["raw"] = raw
        _CUSTOM_CACHE["phrases"] = phrases
        _CUSTOM_CACHE["words"] = words
        return phrases, words


def list_builtin_lexicon() -> list[dict[str, str]]:
    seen: set[str] = set()
    items: list[dict[str, str]] = []
    for fr_p, en_p in _FR_PHRASES:
        nk = _norm_lexicon_key(fr_p)
        if not nk or nk in seen:
            continue
        seen.add(nk)
        items.append({
            "fr": fr_p,
            "en": en_p,
            "kind": "phrase" if " " in nk else "word",
        })
    for fr_w, en_w in _FR_EN_WORDS.items():
        nk = _norm_lexicon_key(fr_w)
        if not nk or nk in seen:
            continue
        seen.add(nk)
        items.append({
            "fr": fr_w,
            "en": en_w,
            "kind": "word",
        })
    items.sort(key=lambda it: _norm_lexicon_key(it["fr"]))
    return items


def get_builtin_lexicon_count() -> int:
    return len(list_builtin_lexicon())


def list_custom_lexicon() -> list[dict[str, str]]:
    raw = _read_raw_custom_lexicon()
    return [
        {"fr": k, "en": v}
        for k, v in sorted(raw.items(), key=lambda kv: _norm_lexicon_key(kv[0]))
    ]


def upsert_custom_lexicon_entry(fr_term: str, en_term: str) -> list[dict[str, str]]:
    fr_clean = " ".join(str(fr_term or "").strip().split())
    en_clean = " ".join(str(en_term or "").strip().split())
    if not fr_clean or not en_clean:
        raise ValueError("Les champs français et anglais sont requis.")
    with _CUSTOM_LOCK:
        raw = _read_raw_custom_lexicon()
        target_norm = _norm_lexicon_key(fr_clean)
        for existing_k in list(raw.keys()):
            if _norm_lexicon_key(existing_k) == target_norm and existing_k != fr_clean:
                del raw[existing_k]
        raw[fr_clean] = en_clean
        _write_raw_custom_lexicon(raw)
        _CUSTOM_CACHE["mtime"] = None
    with _CACHE_LOCK:
        _FR_EN_CACHE.clear()
    return list_custom_lexicon()


def delete_custom_lexicon_entry(fr_term: str) -> list[dict[str, str]]:
    fr_clean = str(fr_term or "").strip()
    target_norm = _norm_lexicon_key(fr_clean)
    with _CUSTOM_LOCK:
        raw = _read_raw_custom_lexicon()
        removed = False
        if fr_clean in raw:
            del raw[fr_clean]
            removed = True
        else:
            for existing_k in list(raw.keys()):
                if _norm_lexicon_key(existing_k) == target_norm:
                    del raw[existing_k]
                    removed = True
                    break
        if removed:
            _write_raw_custom_lexicon(raw)
            _CUSTOM_CACHE["mtime"] = None
    with _CACHE_LOCK:
        _FR_EN_CACHE.clear()
    return list_custom_lexicon()


def _lookup_fr_word(tok: str, custom_words: dict[str, str] | None = None) -> str | None:
    cw = custom_words or {}
    for table in (cw, _FR_EN_WORDS):
        if tok in table:
            return table[tok]
        if len(tok) > 3 and tok.endswith(("s", "x")) and tok[:-1] in table:
            return table[tok[:-1]]
        if len(tok) > 4 and tok.endswith("aux"):
            singular = tok[:-3] + "al"
            if singular in table:
                return table[singular]
    return None


_FR_PHRASES_SORTED: list[tuple[str, str]] = sorted(_FR_PHRASES, key=lambda pair: len(pair[0]), reverse=True)


def _offline_translate_fr_en(text: str) -> tuple[str, bool]:
    """Traduit via le lexique local (personnalisé puis intégré). Retourne (texte_en, tous_mots_connus)."""
    custom_phrases, custom_words = _get_custom_lexicon_compiled()
    norm = _strip_accents(text.lower()).replace("'", " ").replace("-", " ")
    phrase_slots: dict[str, str] = {}
    for fr_p, en_p in [*custom_phrases, *_FR_PHRASES_SORTED]:
        if fr_p not in norm:
            continue
        pattern = re.compile(rf"(?<![a-z0-9]){re.escape(fr_p)}(?![a-z0-9])")
        if pattern.search(norm):
            slot = f"__enphrase{len(phrase_slots)}__"
            phrase_slots[slot] = en_p
            norm = pattern.sub(f" {slot} ", norm)

    tokens = re.findall(r"[a-z0-9_]+", norm)
    out_words: list[str] = []
    all_known = True
    for tok in tokens:
        if tok in phrase_slots:
            out_words.append(phrase_slots[tok])
        elif tok in _FR_STOPWORDS:
            continue
        else:
            mapped = _lookup_fr_word(tok, custom_words)
            if mapped is not None:
                out_words.append(mapped)
            elif tok in _KNOWN_EN_HINT_WORDS or tok.isdigit():
                out_words.append(tok)
            else:
                all_known = False
                out_words.append(tok)

    if not out_words:
        return text.strip(), False
    return " ".join(out_words), all_known


def _online_translate_fr_en(text: str, timeout: float = 1.5, force: bool = False) -> str | None:
    global _OFFLINE_UNTIL
    now = time.monotonic()
    if not force:
        with _CACHE_LOCK:
            if now < _OFFLINE_UNTIL:
                return None
    q = urllib.parse.quote(text)
    url = f"https://translate.googleapis.com/translate_a/single?client=gtx&sl=fr&tl=en&dt=t&q={q}"
    req = urllib.request.Request(url, headers={"User-Agent": "Phototo/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        parts = [seg[0] for seg in (data[0] or []) if seg and seg[0]]
        translated = "".join(parts).strip()
        return translated or None
    except Exception:
        with _CACHE_LOCK:
            _OFFLINE_UNTIL = time.monotonic() + 30.0
        return None


def translate_fr_to_en(text: str, allow_online: bool | None = None) -> str:
    """
    Traduit silencieusement un libellé/prompt français en anglais pour les modèles CLIP EN (vit-l-14 / vit-b-16).
    Utilise un lexique local instantané, et complète en ligne avec cache si autorisé hors mode hors-ligne.
    """
    raw = (text or "").strip()
    if not raw:
        return ""
    effective_online = is_online_translate_enabled() if allow_online is None else bool(allow_online)
    cache_key = (raw, effective_online)
    with _CACHE_LOCK:
        cached = _FR_EN_CACHE.get(cache_key)
        if cached is not None:
            _FR_EN_CACHE.move_to_end(cache_key)
            return cached

    offline_en, all_known = _offline_translate_fr_en(raw)
    result = offline_en
    if not all_known and effective_online:
        online = _online_translate_fr_en(raw)
        if online:
            result = online

    with _CACHE_LOCK:
        _FR_EN_CACHE[cache_key] = result
        _FR_EN_CACHE.move_to_end(cache_key)
        while len(_FR_EN_CACHE) > _FR_EN_CACHE_MAX:
            _FR_EN_CACHE.popitem(last=False)
    return result
