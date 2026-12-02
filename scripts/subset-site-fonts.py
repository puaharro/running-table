"""Build Noto Sans HK subsets from a production export.

Use FontTools with WOFF2 support and provide NotoSansHK[wght].ttf from
https://github.com/google/fonts/tree/main/ofl/notosanshk (version 2.004-H2).
Run: python scripts/subset-site-fonts.py /path/to/NotoSansHK.ttf out
"""

import sys
from hashlib import sha256
from html.parser import HTMLParser
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont


class PageText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.characters = set()
        self.raw = False

    def handle_starttag(self, tag, attrs):
        if tag in {"script", "style"}:
            self.raw = True
        for key, value in attrs:
            if key in {"alt", "aria-label", "placeholder", "title"} and value:
                self.characters.update(value)

    def handle_endtag(self, tag):
        if tag in {"script", "style"}:
            self.raw = False

    def handle_data(self, data):
        if not self.raw:
            self.characters.update(data)


source_sha256 = "76098ee78ec234cd4f8c950742b3f766fea2f8b43d5180d901048f4fc86c6849"
font_path, export = map(Path, sys.argv[1:])
if sha256(font_path.read_bytes()).hexdigest() != source_sha256:
    raise SystemExit("Use the pinned Noto Sans HK source matching the installed family.")

def write_subset(pages, filename):
    text = PageText()
    for page in sorted(pages):
        text.feed(page.read_text(encoding="utf-8"))

    options = subset.Options()
    options.layout_features = ["*"]
    font = TTFont(font_path, recalcTimestamp=False)
    font.flavor = "woff2"
    subsetter = subset.Subsetter(options=options)
    codepoints = {ord(character) for character in text.characters if ord(character) > 127}
    subsetter.populate(unicodes=codepoints)
    subsetter.subset(font)
    font.save(Path(__file__).resolve().parents[1] / "public/fonts" / filename)


write_subset([export / "index.html", export / "en/index.html"], "nxtgo-home-hk.woff2")
public_pages = []
for root in (export, export / "en"):
    for section in ("races", "guides", "about", "privacy"):
        public_pages.extend((root / section).rglob("index.html"))
    for section in ("process", "feedback", "notebook"):
        public_pages.append(root / "ratings" / section / "index.html")
write_subset(public_pages, "nxtgo-pages-hk.woff2")
