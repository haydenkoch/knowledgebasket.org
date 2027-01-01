"""Rebuild src/lib/assets/fonts/kb-sans-*.woff2 from the open-source Josefin Sans release.

Josefin Sans places capitals well below (Adobe's build) or above (Google's build) the middle of
its line box, so labels look off-centre in every button, tag and input. This sets the line box so
that capitals sit in the middle. The letterforms are untouched. The new name is required by the
font's licence, which reserves "Josefin Sans" for unmodified copies.

Usage: npm pack @fontsource-variable/josefin-sans && tar xzf *.tgz
       uv run --with fonttools --with brotli scripts/build-sans-font.py package/files
"""

import sys
from pathlib import Path

from fontTools.ttLib import TTFont

# Chosen by measuring rendered capitals at 11-18px: browsers round both values to whole pixels.
ASCENT, DESCENT = 1050, 280
NAME = "Knowledge Basket Sans"
OUT = Path(__file__).parent.parent / "src/lib/assets/fonts"

for subset in ("latin", "latin-ext", "vietnamese"):
    for style in ("normal", "italic"):
        font = TTFont(Path(sys.argv[1]) / f"josefin-sans-{subset}-wght-{style}.woff2")
        hhea, os2 = font["hhea"], font["OS/2"]
        hhea.ascent, hhea.descent, hhea.lineGap = ASCENT, -DESCENT, 0
        os2.sTypoAscender, os2.sTypoDescender, os2.sTypoLineGap = ASCENT, -DESCENT, 0
        os2.usWinAscent, os2.usWinDescent = ASCENT, DESCENT
        for record in list(font["name"].names):
            if record.nameID in (1, 4, 16):
                font["name"].setName(NAME, record.nameID, record.platformID, record.platEncID, record.langID)
            elif record.nameID in (3, 6, 25):
                font["name"].setName(NAME.replace(" ", ""), record.nameID, record.platformID, record.platEncID, record.langID)
        font.flavor = "woff2"
        font.save(OUT / f"kb-sans-{subset}-{style}.woff2")
