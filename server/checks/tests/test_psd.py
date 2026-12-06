"""server.checks.psd: a Photoshop document as the checks read it.

Three kinds of input:
- committed fixtures (fixtures/psd/): gimp_layers.psd, written by GIMP 2.10.36's PSD export (GIMP_SCRIPT below: nested
  groups, a closed group, a hidden layer, opacity, blend modes, a layer mask, a Unicode name), and imagemagick.psb,
  written by ImageMagick 6.9.12 (`convert ... -depth 8 -compress RLE imagemagick.psb`, layer names from `label`);
- the same tools run live when installed (skipped otherwise), with psd-tools as an oracle when installed;
- synthetic documents from the byte builder below, for what GIMP and ImageMagick never write: text (TySh), shapes,
  fill and adjustment layers, smart objects, layer effects (lfx2 / lrFX), clipping, PSB, Lr16 layer info.
"""
from __future__ import annotations

import shutil
import struct
import subprocess
from pathlib import Path

import pytest

from server.checks import psd

FIX = Path(__file__).parent / "fixtures" / "psd"

try:
    import psd_tools  # noqa: F401
    HAVE_PSD_TOOLS = True
except Exception:  # noqa: BLE001
    HAVE_PSD_TOOLS = False

CONVERT = shutil.which("convert") or shutil.which("magick")
GIMP = shutil.which("gimp-console") or shutil.which("gimp")

# ------------------------------------------------------------------ a byte builder for synthetic documents


def ustr(s: str) -> bytes:
    return struct.pack(">I", len(s)) + s.encode("utf-16-be")


def key(k: str) -> bytes:
    b = k.encode("latin-1")
    return struct.pack(">I", 0) + b if len(b) == 4 else struct.pack(">I", len(b)) + b


def desc(cls: str, items: list[tuple[str, bytes, bytes]]) -> bytes:
    """An action descriptor: items are (key, OSType, encoded value)."""
    out = ustr("") + key(cls) + struct.pack(">I", len(items))
    for k, t, v in items:
        out += key(k) + t + v
    return out


def b_bool(v: bool) -> bytes:
    return b"\x01" if v else b"\x00"


def block(k: bytes, data: bytes, big: bool = False, pad: int = 2) -> bytes:
    data = data + b"\x00" * (-len(data) % pad)
    return b"8BIM" + k + struct.pack(">Q" if big else ">I", len(data)) + data


def luni(name: str) -> bytes:
    return block(b"luni", ustr(name), pad=4)


def lsct(kind: int) -> bytes:
    return block(b"lsct", struct.pack(">I", kind) + b"8BIMpass")


def tysh(text: str, fonts: tuple[str, ...] = ("Arial-BoldMT",), with_txt: bool = True) -> bytes:
    font_set = b"".join(b"<< /Name (\xfe\xff" + f.encode("utf-16-be") + b") /Type 0 >>" for f in fonts)
    def esc(s: str) -> bytes:  # EngineData escapes \\ ( ) bytes, as Photoshop writes them
        return s.encode("utf-16-be").replace(b"\\", b"\\\\").replace(b"(", b"\\(").replace(b")", b"\\)")
    engine = (b"<< /EngineDict << /Editor << /Text (\xfe\xff" + esc(text) + b") >> >> "
              b"/ResourceDict << /FontSet [ " + font_set + b" ] >> >>")
    items = [("Txt ", b"TEXT", ustr(text))] if with_txt else []
    items.append(("EngineData", b"tdta", struct.pack(">I", len(engine)) + engine))
    data = (struct.pack(">H6dH", 1, 1, 0, 0, 1, 100, 40, 50) + struct.pack(">I", 16) + desc("TxLr", items)
            + struct.pack(">H", 1) + struct.pack(">I", 16) + desc("warp", []) + struct.pack(">4i", 0, 0, 0, 0))
    return block(b"TySh", data)


def lfx2(effects: dict[str, bool], master: bool = True) -> bytes:
    items = [("Scl ", b"UntF", b"#Prc" + struct.pack(">d", 100.0)), ("masterFXSwitch", b"bool", b_bool(master))]
    items += [(k, b"Objc", desc(k, [("enab", b"bool", b_bool(on)), ("Md  ", b"enum", key("BlnM") + key("Nrml"))]))
              for k, on in effects.items()]
    return block(b"lfx2", struct.pack(">II", 0, 16) + desc("null", items))


def lrfx(effects: dict[bytes, bool]) -> bytes:
    body = b"8BIMcmnS" + struct.pack(">I", 7) + b"\x00\x00\x00\x00\x01\x00\x00"
    for k, on in effects.items():
        if k == b"dsdw":
            data = (struct.pack(">IIIII", 2, 5, 75, 120, 5) + b"\x00" * 10 + b"8BIMmul " + b_bool(on) + b"\x01\xbf"
                    + b"\x00" * 10)
        else:  # sofi
            data = struct.pack(">I", 2) + b"8BIMnorm" + b"\x00" * 10 + b"\xff" + b_bool(on) + b"\x00" * 10
        body += b"8BIM" + k + struct.pack(">I", len(data)) + data
    return block(b"lrFX", struct.pack(">HH", 0, len(effects) + 1) + body)


SOLD = block(b"SoLd", b"soLD" + struct.pack(">II", 4, 16) + desc("null", [("Idnt", b"TEXT", ustr("abc"))]))
SOCO = block(b"SoCo", struct.pack(">I", 16) + desc("null", [("Clr ", b"Objc", desc("RGBC", [
    ("Rd  ", b"doub", struct.pack(">d", 255.0)), ("Grn ", b"doub", struct.pack(">d", 0.0)),
    ("Bl  ", b"doub", struct.pack(">d", 0.0))]))]))
VMSK = block(b"vmsk", struct.pack(">II", 3, 0))
BRIT = block(b"brit", struct.pack(">hhH", 10, 20, 127) + b"\x00")


def record(name: str, bounds=(0, 0, 0, 0), blend=b"norm", opacity=255, clipping=0, hidden=False,
           blocks: bytes = b"", psb: bool = False, nch: int = 3) -> tuple[bytes, int]:
    """(layer record, channel count). bounds = (left, top, right, bottom) like psd-tools' bbox."""
    left, top, right, bottom = bounds
    rec = struct.pack(">iiiiH", top, left, bottom, right, nch)
    for cid in range(nch):
        rec += struct.pack(">hQ" if psb else ">hI", cid if cid < 3 else -1, 2)
    raw = name.encode("mac_roman", "replace")[:255]
    pname = bytes([len(raw)]) + raw
    pname += b"\x00" * (-len(pname) % 4)
    extra = struct.pack(">I", 0) + struct.pack(">I", 0) + pname + blocks
    rec += b"8BIM" + blend + bytes([opacity, clipping, 2 if hidden else 0, 0]) + struct.pack(">I", len(extra)) + extra
    return rec, nch


def layer_info(layers: list[tuple[bytes, int]]) -> bytes:
    """Layer info contents (count, records, channel data), layers given bottom first as the file stores them."""
    body = struct.pack(">h", len(layers)) + b"".join(r for r, _ in layers)
    body += b"\x00\x00" * sum(n for _, n in layers)  # each channel: compression 0, no pixels
    return body + b"\x00" * (-len(body) % 4)


def document(layers: list[tuple[bytes, int]], w=200, h=100, psb=False, depth=8, lr16=False,
             image_data: bool = True) -> bytes:
    L = ">Q" if psb else ">I"
    out = b"8BPS" + struct.pack(">H", 2 if psb else 1) + b"\x00" * 6 + struct.pack(">HIIHH", 3, h, w, depth, 3)
    out += struct.pack(">I", 0) + struct.pack(">I", 0)
    li = layer_info(layers)
    if lr16:
        lmi = struct.pack(L, 0) + struct.pack(">I", 0) + block(b"Lr16", li, big=psb, pad=4)
    else:
        lmi = struct.pack(L, len(li)) + li + struct.pack(">I", 0)
    out += struct.pack(L, len(lmi)) + lmi
    if image_data:
        out += struct.pack(">H", 0) + b"\x7f" * (w * h * 3 * depth // 8)
    return out


def sample(psb: bool = False, lr16: bool = False) -> bytes:
    """Bottom first: Background (hidden), Photo (smart object + effects), Tint (clipped to Photo), Brightness/Contrast 1,
    divider, Badge (shape), Title (text), Header (open group)."""
    R = lambda *a, **k: record(*a, psb=psb, **k)  # noqa: E731
    layers = [
        R("Background", (0, 0, 1200, 800), hidden=True),
        R("Photo", (0, 200, 1200, 800), blocks=SOLD + lfx2({"DrSh": True, "FrFX": True, "IrSh": False})),
        R("Tint", (0, 200, 1200, 800), blend=b"mul ", clipping=1, opacity=128,
          blocks=block(b"iOpa", b"\x80\x00\x00\x00")),
        R("Brightness/Contrast 1", blocks=BRIT, nch=0),
        R("</Layer group>", blocks=lsct(3), nch=0),
        R("Badge", (900, 30, 1100, 230), blend=b"mul ", opacity=204, blocks=VMSK + SOCO),
        R("Title", (100, 40, 700, 160), blocks=luni("Titre été") + tysh("Summer\rSale")),
        R("Header", blocks=lsct(1) + luni("Header"), nch=0),
    ]
    return document(layers, 1200, 800, psb=psb, lr16=lr16, depth=16 if lr16 else 8, image_data=False) + \
        struct.pack(">H", 0)


SAMPLE_LINES = [
    "layers: 7",
    "layer Header: group (open), opacity 100%, normal, visible",
    'layer Header/Titre été: text "Summer Sale", at (100, 40) size 600 x 120, opacity 100%, normal, visible, '
    "fonts: Arial-BoldMT",
    "layer Header/Badge: shape, solid color fill, at (900, 30) size 200 x 200, opacity 80%, multiply, visible",
    "layer Brightness/Contrast 1: adjustment brightness/contrast, opacity 100%, normal, visible",
    "layer Tint: pixel, at (0, 200) size 1200 x 600, opacity 50%, multiply, visible, clipped, fill 50%",
    "layer Photo: smart object, at (0, 200) size 1200 x 600, opacity 100%, normal, visible, effects: drop shadow, stroke",
    "layer Background: pixel, at (0, 0) size 1200 x 800, opacity 100%, normal, hidden",
]


def write(tmp_path: Path, name: str, data: bytes) -> Path:
    p = tmp_path / name
    p.write_bytes(data)
    return p


# ------------------------------------------------------------------ synthetic documents


def test_sample_view(tmp_path):
    v = psd.view(write(tmp_path, "a.psd", sample()))
    assert v.splitlines() == ["document: 1200x800 px, RGB, 8-bit, 3 channels"] + SAMPLE_LINES


def test_psb_reads_the_same(tmp_path):
    v = psd.view(write(tmp_path, "a.psb", sample(psb=True)))
    assert v.splitlines() == ["document: 1200x800 px, RGB, 8-bit, 3 channels", "format: PSB (large document)"] + \
        SAMPLE_LINES


@pytest.mark.parametrize("psb", [False, True])
def test_16bit_layers_in_lr16(tmp_path, psb):
    v = psd.view(write(tmp_path, "a.psb" if psb else "a.psd", sample(psb=psb, lr16=True)))
    assert "16-bit" in v.splitlines()[0]
    assert v.splitlines()[-len(SAMPLE_LINES):] == SAMPLE_LINES


def test_text_from_engine_data_when_no_txt_key(tmp_path):
    data = document([record("T", (0, 0, 10, 10), blocks=tysh("Hello (world)", fonts=("AdobeInvisFont", "Helvetica"),
                                                              with_txt=False))])
    v = psd.view(write(tmp_path, "t.psd", data))
    assert 'layer T: text "Hello (world)"' in v
    assert v.endswith("fonts: Helvetica")


def test_closed_and_nested_groups(tmp_path):
    layers = [
        record("</Layer group>", blocks=lsct(3), nch=0),
        record("</Layer group>", blocks=lsct(3), nch=0),
        record("Leaf", (1, 2, 3, 4)),
        record("Inner", blocks=lsct(2), nch=0),
        record("Sibling", (0, 0, 5, 5)),
        record("Outer", blocks=lsct(1), nch=0, hidden=True),
        record("Top", (0, 0, 1, 1)),
    ]
    lines = psd.view(write(tmp_path, "g.psd", document(layers))).splitlines()
    assert lines[1:] == [
        "layers: 5",
        "layer Top: pixel, at (0, 0) size 1 x 1, opacity 100%, normal, visible",
        "layer Outer: group (open), opacity 100%, normal, hidden",
        "layer Outer/Sibling: pixel, at (0, 0) size 5 x 5, opacity 100%, normal, visible",
        "layer Outer/Inner: group (closed), opacity 100%, normal, visible",
        "layer Outer/Inner/Leaf: pixel, at (1, 2) size 2 x 2, opacity 100%, normal, visible",
    ]


def test_layer_kinds_and_effects(tmp_path):
    layers = [
        record("Fill", (0, 0, 200, 100), blocks=SOCO),
        record("Curves 1", blocks=block(b"curv", b"\x00" * 6), nch=0),
        record("Old fx", (0, 0, 2, 2), blocks=lrfx({b"dsdw": True, b"sofi": False})),
        record("Off fx", (0, 0, 2, 2), blocks=lfx2({"DrSh": True}, master=False)),
        record("Multi", (0, 0, 2, 2), blocks=lfx2({"OrGl": True, "ebbl": True, "SoFi": False})),
        record("Odd", (0, 0, 2, 2), blend=b"zzzz"),
    ]
    lines = psd.view(write(tmp_path, "k.psd", document(layers))).splitlines()
    assert lines[2:] == [
        "layer Odd: pixel, at (0, 0) size 2 x 2, opacity 100%, zzzz, visible",
        "layer Multi: pixel, at (0, 0) size 2 x 2, opacity 100%, normal, visible, effects: outer glow, bevel & emboss",
        "layer Off fx: pixel, at (0, 0) size 2 x 2, opacity 100%, normal, visible",
        "layer Old fx: pixel, at (0, 0) size 2 x 2, opacity 100%, normal, visible, effects: drop shadow",
        "layer Curves 1: adjustment curves, opacity 100%, normal, visible",
        "layer Fill: fill, solid color fill, at (0, 0) size 200 x 100, opacity 100%, normal, visible",
    ]


def test_reversed_blend_key_as_imagemagick_6_writes_it(tmp_path):
    v = psd.view(write(tmp_path, "r.psd", document([record("A", (0, 0, 1, 1), blend=b"mron"),
                                                     record("B", (0, 0, 1, 1), blend=b"nrcs")])))
    assert "layer A: pixel, at (0, 0) size 1 x 1, opacity 100%, normal" in v
    assert "layer B: pixel, at (0, 0) size 1 x 1, opacity 100%, screen" in v


def test_flat_document_has_no_layers(tmp_path):
    assert psd.view(write(tmp_path, "f.psd", document([]))).splitlines() == [
        "document: 200x100 px, RGB, 8-bit, 3 channels", "layers: 0"]


def test_image_data_is_never_read(tmp_path):
    """A huge document whose image data is missing (or sparse) reads as fast as a small one: only the header and the
    layer records are read."""
    p = write(tmp_path, "big.psb", sample(psb=True))
    with open(p, "r+b") as fh:  # a 3 GB sparse tail, as the merged image of a big PSB would be
        fh.seek(3 * 1024 ** 3)
        fh.write(b"\x00")
    assert psd.view(p).splitlines()[2:] == SAMPLE_LINES


def test_oversized_block_is_skipped_not_read(tmp_path):
    blob = block(b"PlLd", b"\x00" * (psd.MAX_BLOCK + 16))
    v = psd.view(write(tmp_path, "s.psd", document([record("Placed", (0, 0, 9, 9), blocks=blob + luni("Placed ✓"))])))
    assert "layer Placed ✓: smart object, at (0, 0) size 9 x 9" in v


@pytest.mark.parametrize("data", [
    b"", b"8BPS", b"not a psd at all" * 10, b"8BPS\x00\x03" + b"\x00" * 40,
])
def test_not_a_psd(tmp_path, data):
    assert psd.view(write(tmp_path, "x.psd", data)) == ""


def test_truncated_and_corrupt_never_raise(tmp_path):
    good = sample()
    for cut in range(0, len(good), 7):
        assert isinstance(psd.view(write(tmp_path, "c.psd", good[:cut])), str)
    corrupt = bytearray(good)
    for i in range(30, len(corrupt), 11):
        corrupt[i] ^= 0xA5
        assert isinstance(psd.view(write(tmp_path, "c.psd", bytes(corrupt))), str)
    assert psd.view(tmp_path / "missing.psd") == ""
    assert psd.view(tmp_path) == ""


def test_exts():
    assert psd.EXTS == (".psd", ".psb")
    assert psd.is_psd("Poster.PSD") and psd.is_psd("a.psb") and not psd.is_psd("a.png")


# ------------------------------------------------------------------ committed fixtures from real tools

GIMP_LINES = [
    "document: 320x240 px, RGB, 8-bit, 3 channels",
    "layers: 6",
    "layer Header: group (open), opacity 100%, normal, visible",
    "layer Header/Title: pixel, at (10, 20) size 100 x 60, opacity 75%, multiply, visible, layer mask",
    "layer Header/Icons: group (closed), opacity 100%, normal, visible",
    "layer Header/Icons/Café ★: pixel, at (5, 5) size 30 x 30, opacity 50%, overlay, visible",
    "layer Header/Hidden dot: pixel, at (200, 150) size 50 x 50, opacity 100%, screen, hidden",
    "layer Background: pixel, at (0, 0) size 320 x 240, opacity 100%, normal, visible",
]


def test_gimp_fixture():
    assert psd.view(FIX / "gimp_layers.psd").splitlines() == GIMP_LINES


def test_imagemagick_psb_fixture():
    assert psd.view(FIX / "imagemagick.psb").splitlines() == [
        "document: 120x80 px, RGB, 8-bit, 3 channels",
        "format: PSB (large document)",
        "layers: 2",
        "layer Blue: pixel, at (90, 50) size 16 x 16, opacity 100%, normal, visible",
        "layer Red box: pixel, at (10, 15) size 40 x 20, opacity 100%, normal, visible",
    ]


def test_fixtures_are_small():
    assert all(p.stat().st_size < 200_000 for p in FIX.iterdir())


def test_read_for_scan_uses_the_view():
    app_files = pytest.importorskip("server.checks.app_files")
    if "psd" not in getattr(app_files, "READERS", {}):
        pytest.skip("app_files does not register the psd reader")
    from server.checks.evaluator import read_for_scan
    text = read_for_scan(FIX / "gimp_layers.psd")
    assert "layer Header/Hidden dot: pixel" in text


# ------------------------------------------------------------------ live tools + psd-tools as the oracle

GIMP_SCRIPT = r"""
(let* ((img (car (gimp-image-new 320 240 RGB)))
       (bg (car (gimp-layer-new img 320 240 RGB-IMAGE "Background" 100 LAYER-MODE-NORMAL)))
       (grp (car (gimp-layer-group-new img)))
       (inner (car (gimp-layer-group-new img)))
       (a (car (gimp-layer-new img 100 60 RGBA-IMAGE "Title" 75 LAYER-MODE-MULTIPLY)))
       (u (car (gimp-layer-new img 30 30 RGBA-IMAGE "Café ★" 50 LAYER-MODE-OVERLAY)))
       (b (car (gimp-layer-new img 50 50 RGBA-IMAGE "Hidden dot" 100 LAYER-MODE-SCREEN))))
  (gimp-image-insert-layer img bg 0 0)
  (gimp-drawable-fill bg FILL-WHITE)
  (gimp-item-set-name grp "Header")
  (gimp-image-insert-layer img grp 0 0)
  (gimp-image-insert-layer img a grp 0)
  (gimp-layer-set-offsets a 10 20)
  (gimp-drawable-fill a FILL-FOREGROUND)
  (gimp-layer-add-mask a (car (gimp-layer-create-mask a ADD-MASK-WHITE)))
  (gimp-item-set-name inner "Icons")
  (gimp-image-insert-layer img inner grp 1)
  (gimp-item-set-expanded inner FALSE)
  (gimp-image-insert-layer img u inner 0)
  (gimp-layer-set-offsets u 5 5)
  (gimp-drawable-fill u FILL-FOREGROUND)
  (gimp-image-insert-layer img b grp 2)
  (gimp-layer-set-offsets b 200 150)
  (gimp-drawable-fill b FILL-FOREGROUND)
  (gimp-item-set-visible b FALSE)
  (file-psd-save RUN-NONINTERACTIVE img bg "OUT" "x.psd" 0 0)
  (gimp-quit 0))
"""


def oracle(path: Path) -> list[tuple[str, tuple, int, bool, str]]:
    """psd-tools' reading of a file, top layer first: (path, bbox, opacity %, visible, kind)."""
    from psd_tools import PSDImage
    data = path.read_bytes().replace(b"8BIMmron", b"8BIMnorm")  # psd-tools rejects ImageMagick 6's reversed key
    fixed = path.with_name("oracle-" + path.name)
    fixed.write_bytes(data)
    doc = PSDImage.open(fixed)
    out = []

    def walk(group, prefix):
        for layer in reversed(list(group)):
            p = prefix + layer.name
            out.append((p, layer.bbox, round(layer.opacity * 100 / 255), layer.visible, layer.kind))
            if layer.is_group():
                walk(layer, p + "/")
    walk(doc, "")
    for i, (name, *rest) in enumerate(out):  # psd-tools reads a Pascal name as Mac Roman; ImageMagick wrote UTF-8
        try:
            out[i] = (name.encode("mac_roman").decode("utf-8"), *rest)
        except (UnicodeError, ValueError):
            pass
    return out


def mine(path: Path) -> list[tuple[str, tuple, int, bool, str]]:
    import re
    out = []
    for line in psd.view(path).splitlines():
        m = re.match(r"layer (.*?): (\w+)(?: [^,]*)?(?:, [^,]*fill)?"
                     r"(?:, at \((-?\d+), (-?\d+)\) size (\d+) x (\d+))?, opacity (\d+)%, [^,]+, (visible|hidden)", line)
        if m:
            name, kind, x, y, w, h, op, vis = m.groups()
            bbox = (int(x), int(y), int(x) + int(w), int(y) + int(h)) if x is not None else None
            out.append((name, bbox, int(op), vis == "visible", kind))
    return out


def same(path: Path):
    ours, theirs = mine(path), oracle(path)
    assert [o[0] for o in ours] == [t[0] for t in theirs]
    for o, t in zip(ours, theirs):
        assert o[2:4] == t[2:4], (o, t)
        if o[4] == "group":
            assert t[4] == "group"
        elif o[1] is None:
            assert t[1][2] <= t[1][0] or t[1][3] <= t[1][1], (o, t)
        else:
            assert o[1] == t[1], (o, t)
    return ours


needs_oracle = pytest.mark.skipif(not HAVE_PSD_TOOLS, reason="psd-tools not installed")


@needs_oracle
def test_oracle_on_committed_fixtures():
    same(FIX / "gimp_layers.psd")
    same(FIX / "imagemagick.psb")


@needs_oracle
def test_oracle_on_synthetic_documents(tmp_path):
    for i, data in enumerate([sample(), sample(psb=True)]):
        ours = same(write(tmp_path, f"s{i}.ps{'b' if i else 'd'}", data))
        kinds = {o[0]: o[4] for o in ours}
        assert kinds["Header/Titre été"] == "text" and kinds["Photo"] == "smart"


@pytest.mark.skipif(not CONVERT, reason="ImageMagick not installed")
@pytest.mark.parametrize("ext", [".psd", ".psb"])
def test_imagemagick_live(tmp_path, ext):
    out = tmp_path / f"im{ext}"
    subprocess.run([CONVERT, "-size", "300x200", "xc:#ffeedd",
                    "(", "-size", "100x50", "xc:red", "-set", "label", "Red box", "-repage", "+20+30", ")",
                    "(", "-size", "40x40", "xc:blue", "-set", "label", "Blue", "-repage", "+150+100", ")",
                    "(", "-size", "10x10", "xc:green", "-set", "label", "Ünïcode tag", "-repage", "+0+0", ")",
                    "-depth", "8", str(out)], check=True, capture_output=True, timeout=60)
    v = psd.view(out)
    assert v.startswith("document: 300x200 px")
    assert "layer Red box: pixel, at (20, 30) size 100 x 50, opacity 100%, normal, visible" in v
    assert "layer Blue: pixel, at (150, 100) size 40 x 40" in v
    assert v.index("layer Blue") < v.index("layer Red box")  # top first
    assert "layer Ünïcode tag: pixel, at (0, 0) size 10 x 10" in v  # a UTF-8 Pascal name, no luni
    if HAVE_PSD_TOOLS:
        same(out)


@pytest.mark.skipif(not GIMP, reason="GIMP not installed")
def test_gimp_live(tmp_path):
    out = tmp_path / "gimp.psd"
    script = GIMP_SCRIPT.replace("OUT", str(out).replace("\\", "/"))
    try:
        subprocess.run([GIMP, "-i", "-d", "-f", "-b", "-"], input=script.encode("utf-8"), capture_output=True,
                       timeout=180)
    except subprocess.TimeoutExpired:
        pytest.skip("GIMP timed out")
    if not out.exists():
        pytest.skip("GIMP wrote no file")
    assert psd.view(out).splitlines() == GIMP_LINES
    if HAVE_PSD_TOOLS:
        same(out)
