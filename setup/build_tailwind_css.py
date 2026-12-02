"""Précompile offline les classes Tailwind CSS utilisées par Phototo.

Lit `frontend/static/vendor/tailwindcss.js` local et tous les templates HTML / scripts JS
pour générer `frontend/static/css/tailwind.built.css` sans compilateur JIT au runtime.
"""

from __future__ import annotations

import html
import re
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT_DIR = Path(__file__).resolve().parents[1]
TEMPLATES_DIR = ROOT_DIR / "frontend" / "templates"
JS_DIR = ROOT_DIR / "frontend" / "static" / "js"
TAILWIND_VENDOR_JS = ROOT_DIR / "frontend" / "static" / "vendor" / "tailwindcss.js"
OUTPUT_CSS = ROOT_DIR / "frontend" / "static" / "css" / "tailwind.built.css"

_CLASS_TOKEN_RE = re.compile(r"^[a-zA-Z0-9_!:\-\[\]\(\)\/\.#%,@']+$")
_BARE_UTILITIES = {
    "hidden", "block", "inline", "flex", "grid", "table", "contents",
    "relative", "absolute", "fixed", "sticky", "static",
    "truncate", "rounded", "border", "shadow", "transition", "transform",
    "italic", "uppercase", "lowercase", "capitalize", "container",
    "group", "peer", "sr-only", "antialiased", "grow", "shrink",
    "underline", "visible", "invisible", "collapse", "isolate",
}


def _scan_text_for_classes(text: str, tokens: set[str]) -> None:
    for tok in re.split(r"[\s\"'=<>`]+", text):
        tok = tok.strip(";,'\"")
        if not tok or len(tok) > 96:
            continue
        if "://" in tok or tok.startswith(("/", "./", "../", "api/")):
            continue
        if not _CLASS_TOKEN_RE.match(tok):
            continue
        if "-" in tok or ":" in tok or tok.startswith(("!", "-")) or tok in _BARE_UTILITIES:
            tokens.add(tok)


def collect_candidate_tokens() -> list[str]:
    tokens: set[str] = set()

    for html_file in sorted(TEMPLATES_DIR.rglob("*.html")):
        raw = html_file.read_text(encoding="utf-8")
        cleaned = re.sub(r"\{[%#\{].*?[%#\}]\}", " ", raw, flags=re.S)
        for cls_attr in re.findall(r'class\s*=\s*"([^"]*)"', cleaned):
            for tok in cls_attr.split():
                if _CLASS_TOKEN_RE.match(tok):
                    tokens.add(tok)

    for js_file in sorted(JS_DIR.glob("*.js")):
        raw = js_file.read_text(encoding="utf-8")
        # 1. Capture tous les littéraux '...', "..." (y compris ternaires dans ${...})
        for lit in re.findall(r"""(?:'([^'\\\n]*(?:\\.[^'\\\n]*)*)'|"([^"\\\n]*(?:\\.[^"\\\n]*)*)")""", raw):
            _scan_text_for_classes(lit[0] or lit[1], tokens)
        # 2. Capture les fragments statiques des template literals `...`
        cleaned_tpl = raw
        for _ in range(4):
            cleaned_tpl = re.sub(r"\$\{[^{}]*\}", " ", cleaned_tpl)
        for tpl in re.findall(r"`([^`]*)`", cleaned_tpl, flags=re.S):
            _scan_text_for_classes(tpl, tokens)

    return sorted(tokens)


def build_tailwind_css() -> Path:
    tokens = collect_candidate_tokens()
    tailwind_src = TAILWIND_VENDOR_JS.read_text(encoding="utf-8")
    tailwind_src_safe = tailwind_src.replace("</script>", "<\\/script>")
    class_blob = html.escape(" ".join(tokens))

    build_html = f"""<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <script>{tailwind_src_safe}</script>
</head>
<body>
  <div class="{class_blob}"></div>
</body>
</html>"""

    with sync_playwright() as pw:
        try:
            browser = pw.chromium.launch(channel="msedge", headless=True)
        except Exception:
            browser = pw.chromium.launch(headless=True)
        try:
            page = browser.new_page()
            page.set_content(build_html, wait_until="load")
            page.wait_for_function(
                "() => Array.from(document.querySelectorAll('style')).some(s => (s.textContent || '').includes('--tw-'))",
                timeout=15000,
            )
            css_parts = page.evaluate(
                """() => Array.from(document.querySelectorAll('style'))
                    .map(s => s.textContent || '')
                    .filter(txt => txt.includes('--tw-') || txt.includes('::backdrop') || txt.includes('*, ::before'))"""
            )
        finally:
            browser.close()

    compiled = "\n".join(part.strip() for part in css_parts if part.strip())
    if len(compiled) < 2000:
        raise RuntimeError(f"Sortie Tailwind CSS inattendue ({len(compiled)} octets)")

    OUTPUT_CSS.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_CSS.write_text(compiled + "\n", encoding="utf-8")
    print(f"Generated {OUTPUT_CSS} ({len(tokens)} tokens -> {len(compiled) / 1024:.1f} KB)")
    return OUTPUT_CSS


if __name__ == "__main__":
    build_tailwind_css()
