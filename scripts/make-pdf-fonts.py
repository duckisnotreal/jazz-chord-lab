"""The letters of the PDF download: Liberation Serif, whose shapes are as wide as those of Times New Roman, with
only what a sheet can need, and with a flat sign, which it does not have.

  python3 scripts/make-pdf-fonts.py /usr/share/fonts/truetype/liberation vendor/pdf-fonts      (needs fonttools)
"""
import json
import sys
from pathlib import Path

from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.ttLib.reorderGlyphs import reorderGlyphs

NAME = 'Noctave Serif'  # the licence keeps the name Liberation for the unchanged fonts
STYLES = {'regular': 'Regular', 'italic': 'Italic', 'bold': 'Bold', 'bolditalic': 'BoldItalic'}
FLAT = 0x266D
CHARS = sorted({
    *range(0x20, 0x7F), *range(0xA0, 0x180),  # Latin
    0x1A0, 0x1A1, 0x1AF, 0x1B0, *range(0x1EA0, 0x1EFA),  # Vietnamese
    0x2013, 0x2014, 0x2018, 0x2019, 0x201A, 0x201C, 0x201D, 0x201E, 0x2022, 0x2026, 0x394, 0x266F, FLAT,
})


def flat_sign():
    glyph = TTGlyphPen(None)
    pen = Cu2QuPen(glyph, max_err=1.0)
    pen.moveTo((100, 1450)); pen.lineTo((180, 1450)); pen.lineTo((180, 700))
    pen.curveTo((270, 800), (380, 850), (480, 850)); pen.curveTo((620, 850), (700, 760), (700, 630))
    pen.curveTo((700, 400), (420, 180), (100, -30)); pen.closePath()
    pen.moveTo((180, 590)); pen.lineTo((180, 140))
    pen.curveTo((380, 300), (520, 470), (520, 620)); pen.curveTo((520, 710), (480, 760), (410, 760))
    pen.curveTo((330, 760), (250, 690), (180, 590)); pen.closePath()
    return glyph.glyph()


source, target = map(Path, sys.argv[1:3])
target.mkdir(parents=True, exist_ok=True)
about = {'chars': ''.join(map(chr, CHARS)), 'styles': {}}
for style, file in STYLES.items():
    font = TTFont(source / f'LiberationSerif-{file}.ttf')
    whole = TTFont(source / f'LiberationSerif-{file}.ttf')
    glyph = flat_sign()
    glyph.recalcBounds(font['glyf'])
    font['glyf']['flat'] = glyph
    font['hmtx']['flat'] = (760, glyph.xMin)
    for table in font['cmap'].tables:
        if table.isUnicode():
            table.cmap[FLAT] = 'flat'
    options = Options(hinting=False, layout_features=[], notdef_outline=True, name_IDs=[0, 1, 2, 4, 6, 13, 14], drop_tables=['GPOS', 'GSUB', 'GDEF', 'kern', 'DSIG', 'OS/2', 'FFTM', 'gasp', 'PCLT'])
    subset = Subsetter(options)
    subset.populate(unicodes=CHARS)
    subset.subset(font)
    # The parts of an accented letter are known by their number until it is unpacked: unpack before renumbering.
    for g in font.getGlyphOrder():
        font['glyf'][g].expand(font['glyf'])
    # Glyph 1 is the first letter of `chars`, glyph 2 the next one, and so on; parts of letters come after them.
    cmap = font.getBestCmap()
    letters = []
    for c in CHARS:
        if cmap[c] in letters:  # a no-break space is a space: its own glyph, so that the counting stays simple
            font['glyf'][f'copy{c}'] = font['glyf'][cmap[c]]
            font['hmtx'][f'copy{c}'] = font['hmtx'][cmap[c]]
            letters.append(f'copy{c}')
        else:
            letters.append(cmap[c])
    font.setGlyphOrder(font['glyf'].glyphOrder)
    reorderGlyphs(font, ['.notdef', *letters, *(g for g in font.getGlyphOrder() if g != '.notdef' and g not in letters)])
    for record in font['name'].names:
        if record.nameID in (1, 4, 6):
            record.string = {1: NAME, 4: f'{NAME} {file}', 6: f'NoctaveSerif-{file}'}[record.nameID]
    head, hhea, scale = font['head'], font['hhea'], 1000 / font['head'].unitsPerEm
    thousandths = lambda x: round(x * scale)
    about['styles'][style] = {
        'name': f'NoctaveSerif-{file}', 'ascent': thousandths(hhea.ascent), 'descent': thousandths(hhea.descent), 'cap': 662,
        'box': [thousandths(x) for x in (head.xMin, head.yMin, head.xMax, head.yMax)], 'angle': round(font['post'].italicAngle, 1),
        'widths': [thousandths(font['hmtx'][g][0]) for g in letters],
    }
    for c, g in zip(CHARS, letters):  # the same outlines as before
        if c != FLAT:
            old, new = DecomposingRecordingPen(whole.getGlyphSet()), DecomposingRecordingPen(font.getGlyphSet())
            whole.getGlyphSet()[whole.getBestCmap()[c]].draw(old)
            font.getGlyphSet()[g].draw(new)
            assert old.value == new.value, (style, chr(c))
    del font['cmap']  # the PDF names the glyphs by their number
    font['post'].formatType = 3.0
    font.save(target / f'{style}.ttf')
(target / 'fonts.json').write_text(json.dumps(about, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
