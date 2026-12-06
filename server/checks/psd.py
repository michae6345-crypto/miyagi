"""Photoshop documents as the checks read them (Dec 6, integrations). A Photoshop lesson was graded only from what OCR
read off the screen; this reads the .psd (or the large-document .psb) the learner saved, so a check can ask whether
the layer is there, what it is called, where it sits, whether it is hidden, what the text says.

A .psd is binary, so a `file_contains` pattern has nothing to match in the raw bytes. view(path) writes the document
out as text, the layers top first as the Layers panel lists them, a group's layers under its name:

    document: 1200x800 px, RGB, 8-bit, 3 channels
    layers: 6
    layer Header: group (open), opacity 100%, pass through, visible
    layer Header/Title: text "Summer Sale", at (100, 40) size 600 x 120, opacity 100%, normal, visible, fonts: Arial-BoldMT
    layer Header/Badge: shape, solid color fill, at (900, 30) size 200 x 200, opacity 80%, multiply, visible
    layer Brightness/Contrast 1: adjustment brightness/contrast, opacity 100%, normal, visible
    layer Photo: smart object, at (0, 200) size 1200 x 600, opacity 100%, normal, visible, effects: drop shadow, stroke
    layer Background: pixel, at (0, 0) size 1200 x 800, opacity 100%, normal, hidden

so a check can say `layer Header/Title: text "Summer Sale"`, `layer Photo: .*effects: .*drop shadow` or
`layer Background: .*hidden`. Each layer line is

    layer <path>: <kind>[ "<text>"][, <fill>][, at (x, y) size w x h], opacity N%, <blend mode>, visible|hidden
        [, clipped][, fill N%][, layer mask][, effects: a, b][, fonts: a, b]

<kind> is pixel, text, shape, fill, adjustment <what>, smart object or group (open) / group (closed). `at ... size`
is left out when the layer has no pixels of its own (a group, most adjustments). A text layer's line breaks read as
one space. The view is parsed with struct and seeks: the image data (the merged picture and every layer's pixels) is
never read. PSB (version 2) is read too, and a 16/32-bit document whose layers sit in an Lr16/Lr32 block.

Pure, stdlib only, never raises.
"""
from __future__ import annotations

import os
import re
import struct
from typing import BinaryIO

EXTS = (".psd", ".psb")
MAX_LAYERS = 2000            # a real document has far fewer; a broken count should not loop for long
MAX_BLOCK = 4 * 1024 * 1024  # an additional-info block bigger than this is skipped, not read (embedded pixels, files)
MAX_TEXT = 500               # characters of a text layer's string shown

COLOR_MODES = {0: "Bitmap", 1: "Grayscale", 2: "Indexed", 3: "RGB", 4: "CMYK", 7: "Multichannel", 8: "Duotone",
               9: "Lab"}

BLEND_MODES = {
    b"pass": "pass through", b"norm": "normal", b"diss": "dissolve", b"dark": "darken", b"mul ": "multiply",
    b"idiv": "color burn", b"lbrn": "linear burn", b"dkCl": "darker color", b"lite": "lighten", b"scrn": "screen",
    b"div ": "color dodge", b"lddg": "linear dodge", b"lgCl": "lighter color", b"over": "overlay",
    b"sLit": "soft light", b"hLit": "hard light", b"vLit": "vivid light", b"lLit": "linear light",
    b"pLit": "pin light", b"hMix": "hard mix", b"diff": "difference", b"smud": "exclusion", b"fsub": "subtract",
    b"fdiv": "divide", b"hue ": "hue", b"sat ": "saturation", b"colr": "color", b"lum ": "luminosity",
}

ADJUSTMENTS = {
    b"levl": "levels", b"curv": "curves", b"brit": "brightness/contrast", b"hue2": "hue/saturation",
    b"hue ": "hue/saturation", b"blnc": "color balance", b"blwh": "black & white", b"phfl": "photo filter",
    b"mixr": "channel mixer", b"clrL": "color lookup", b"nvrt": "invert", b"post": "posterize", b"thrs": "threshold",
    b"grdm": "gradient map", b"selc": "selective color", b"expA": "exposure", b"vibA": "vibrance",
}

FILLS = {b"SoCo": "solid color fill", b"GdFl": "gradient fill", b"PtFl": "pattern fill"}

# lfx2 descriptor keys (and their *Multi lists) -> the names the Layer Style dialog uses
EFFECTS = {
    "DrSh": "drop shadow", "dropShadowMulti": "drop shadow", "IrSh": "inner shadow", "innerShadowMulti": "inner shadow",
    "OrGl": "outer glow", "IrGl": "inner glow", "ebbl": "bevel & emboss", "ChFX": "satin", "SoFi": "color overlay",
    "solidFillMulti": "color overlay", "GrFl": "gradient overlay", "gradientFillMulti": "gradient overlay",
    "patternFill": "pattern overlay", "FrFX": "stroke", "frameFXMulti": "stroke",
}
# lrFX (the older effects block): key -> (name, offset of its "enabled" byte in the effect's data)
LEGACY_EFFECTS = {b"dsdw": ("drop shadow", 38), b"isdw": ("inner shadow", 38), b"oglw": ("outer glow", 30),
                  b"iglw": ("inner glow", 30), b"bevl": ("bevel & emboss", 55), b"sofi": ("color overlay", 23)}

# additional-info keys whose length is 8 bytes in a PSB
_BIG_KEYS = {b"LMsk", b"Lr16", b"Lr32", b"Layr", b"Mt16", b"Mt32", b"Mtrn", b"Alph", b"FMsk", b"lnk2", b"lnk3",
             b"lnkE", b"FEid", b"FXid", b"PxSD", b"pths", b"extd", b"extn", b"cinf", b"artd"}
_SIGS = (b"8BIM", b"8B64")


class _Bad(Exception):
    pass


def is_psd(path: str | os.PathLike) -> bool:
    return os.fspath(path).lower().endswith(EXTS)


# ---------------------------------------------------------------- reading


def _read(f: BinaryIO, n: int) -> bytes:
    b = f.read(n)
    if len(b) != n:
        raise _Bad("short read")
    return b


def _u(f: BinaryIO, fmt: str) -> int:
    return struct.unpack(">" + fmt, _read(f, struct.calcsize(fmt)))[0]


def _len(f: BinaryIO, big: bool) -> int:
    return _u(f, "Q" if big else "I")


def _blocks(f: BinaryIO, end: int, psb: bool, pad: int) -> list[tuple[bytes, bytes | None]]:
    """Additional-info blocks from here to end: [(key, data or None when too big to read)]."""
    out: list[tuple[bytes, bytes | None]] = []
    while f.tell() + 12 <= end:
        sig = f.read(4)
        if sig not in _SIGS:
            break
        key = _read(f, 4)
        n = _len(f, psb and key in _BIG_KEYS)
        start = f.tell()
        if n > end - start:
            break
        out.append((key, _read(f, n) if n <= MAX_BLOCK else None))
        n2 = n + (-n % pad) if pad > 1 else n
        f.seek(start + n2)
    return out


def _view(f: BinaryIO, size: int) -> str:
    if _read(f, 4) != b"8BPS":
        return ""
    version = _u(f, "H")
    if version not in (1, 2):
        return ""
    psb = version == 2
    f.seek(6, 1)
    channels, height, width, depth, mode = struct.unpack(">HIIHH", _read(f, 14))
    lines = [f"document: {width}x{height} px, {COLOR_MODES.get(mode, f'mode {mode}')}, {depth}-bit, "
             f"{channels} channels"]
    if psb:
        lines.append("format: PSB (large document)")
    f.seek(_u(f, "I"), 1)  # color mode data
    f.seek(_u(f, "I"), 1)  # image resources
    lmi_len = _len(f, psb)
    lmi_end = f.tell() + lmi_len
    if lmi_end > size:
        lmi_end = size
    records: list[dict] = []
    if lmi_len:
        li_len = _len(f, psb)
        li_start = f.tell()
        if li_len:
            records = _records(f, li_start + li_len, psb)
        if not records and li_start + li_len + 4 <= lmi_end:
            # 16/32-bit documents keep the layer info in an Lr16 / Lr32 block after the global mask info
            f.seek(li_start + li_len)
            f.seek(_u(f, "I"), 1)
            for _ in range(64):
                if f.tell() + 12 > lmi_end:
                    break
                sig = f.read(4)
                if sig not in _SIGS:
                    break
                key = _read(f, 4)
                n = _len(f, psb and key in _BIG_KEYS)
                start = f.tell()
                if key in (b"Lr16", b"Lr32", b"Layr") and n:
                    records = _records(f, start + n, psb)
                    break
                f.seek(start + n + (-n % 4))
    layer_lines = _layer_lines(records)
    lines.append(f"layers: {len(layer_lines)}")
    return "\n".join(lines + layer_lines)


def _pascal(raw: bytes) -> str:
    """A layer's legacy name: Photoshop writes Mac Roman (and the real name in luni); ImageMagick writes UTF-8."""
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return raw.decode("mac_roman", "replace")


def _records(f: BinaryIO, end: int, psb: bool) -> list[dict]:
    count = abs(struct.unpack(">h", _read(f, 2))[0])
    out: list[dict] = []
    for _ in range(min(count, MAX_LAYERS)):
        top, left, bottom, right = struct.unpack(">iiii", _read(f, 16))
        nch = _u(f, "H")
        if nch > 64:
            raise _Bad("channels")
        f.seek(nch * (10 if psb else 6), 1)
        if _read(f, 4) != b"8BIM":
            raise _Bad("record signature")
        blend = _read(f, 4)
        opacity, clipping, flags, _filler = _read(f, 4)
        extra = _u(f, "I")
        x_end = f.tell() + extra
        if x_end > end:
            raise _Bad("record overruns layer info")
        mask_len = _u(f, "I")
        f.seek(mask_len, 1)
        f.seek(_u(f, "I"), 1)  # blending ranges
        nlen = _read(f, 1)[0]
        pname = _pascal(_read(f, nlen))
        f.seek((-(nlen + 1)) % 4, 1)
        blocks = _blocks(f, x_end, psb, 1)
        f.seek(x_end)
        out.append({"top": top, "left": left, "bottom": bottom, "right": right, "blend": blend,
                    "opacity": opacity, "clipping": clipping, "flags": flags, "name": pname,
                    "mask": mask_len > 0, "blocks": blocks})
    return out


# ---------------------------------------------------------------- descriptors (best effort)


class _Desc:
    """A minimal reader for Photoshop's action descriptors (Txt of a text layer, the effects of lfx2)."""

    def __init__(self, data: bytes, pos: int = 0):
        self.d, self.p, self.steps = data, pos, 0

    def take(self, n: int) -> bytes:
        if n < 0 or self.p + n > len(self.d):
            raise _Bad("descriptor overrun")
        b = self.d[self.p:self.p + n]
        self.p += n
        return b

    def u32(self) -> int:
        return struct.unpack(">I", self.take(4))[0]

    def ustr(self) -> str:
        n = self.u32()
        return self.take(n * 2).decode("utf-16-be", "replace").rstrip("\x00")

    def key(self) -> str:
        n = self.u32()
        return self.take(n or 4).decode("latin-1")

    def descriptor(self) -> dict:
        self.ustr()
        self.key()
        out: dict = {}
        for _ in range(min(self.u32(), 10000)):
            k = self.key()
            out[k] = self.value(self.take(4))
        return out

    def value(self, t: bytes):
        self.steps += 1
        if self.steps > 100000:
            raise _Bad("descriptor too deep")
        if t in (b"Objc", b"GlbO"):
            return self.descriptor()
        if t == b"VlLs":
            return [self.value(self.take(4)) for _ in range(min(self.u32(), 100000))]
        if t == b"TEXT":
            return self.ustr()
        if t == b"doub":
            return struct.unpack(">d", self.take(8))[0]
        if t == b"UntF":
            self.take(4)
            return struct.unpack(">d", self.take(8))[0]
        if t == b"UnFl":
            self.take(4)
            return [struct.unpack(">d", self.take(8))[0] for _ in range(min(self.u32(), 100000))]
        if t == b"long":
            return struct.unpack(">i", self.take(4))[0]
        if t == b"comp":
            return struct.unpack(">q", self.take(8))[0]
        if t == b"bool":
            return self.take(1) != b"\x00"
        if t == b"enum":
            self.key()
            return self.key()
        if t in (b"type", b"GlbC"):
            self.ustr()
            return self.key()
        if t in (b"alis", b"tdta", b"Pth "):
            return self.take(self.u32())
        if t == b"obj ":
            for _ in range(min(self.u32(), 1000)):
                rt = self.take(4)
                if rt == b"prop":
                    self.ustr(), self.key(), self.key()
                elif rt == b"Clss":
                    self.ustr(), self.key()
                elif rt == b"Enmr":
                    self.ustr(), self.key(), self.key(), self.key()
                elif rt == b"rele":
                    self.ustr(), self.key(), self.take(4)
                elif rt in (b"Idnt", b"indx"):
                    self.take(4)
                elif rt == b"name":
                    self.ustr(), self.key(), self.ustr()
                else:
                    raise _Bad("reference")
            return None
        raise _Bad(f"descriptor type {t!r}")  # ObAr and the rare others: stop here


def _desc_at(data: bytes, pos: int) -> dict:
    try:
        return _Desc(data, pos).descriptor()
    except (_Bad, struct.error, UnicodeError, ValueError):
        return {}


def _text(data: bytes) -> tuple[str, list[str]]:
    """TySh: (the layer's text, the fonts it uses)."""
    # version 2, transform 6 doubles, text version 2, descriptor version 4, then the text descriptor
    d = _desc_at(data, 2 + 48 + 2 + 4)
    txt = d.get("Txt ") if isinstance(d.get("Txt "), str) else ""
    engine = d.get("EngineData") if isinstance(d.get("EngineData"), bytes) else data
    if not txt:  # EngineData: /Text (\xfe\xff<utf-16 with \-escapes>)
        m = re.search(rb"/Text \(\xfe\xff((?:[^\\)]|\\.)*)\)", engine, re.S)
        if m:
            txt = re.sub(rb"\\(.)", rb"\1", m.group(1), flags=re.S).decode("utf-16-be", "replace")
    fonts: list[str] = []
    for m in re.finditer(rb"/Name \(\xfe\xff((?:[^\\)]|\\.)*)\)", engine, re.S):
        name = re.sub(rb"\\(.)", rb"\1", m.group(1), flags=re.S).decode("utf-16-be", "replace").strip()
        if name and name != "AdobeInvisFont" and name not in fonts:
            fonts.append(name)
    txt = re.sub(r"[\r\n\u0003]+", " ", txt.replace("\x00", "")).strip()
    return txt[:MAX_TEXT], fonts[:8]


def _effects(blocks: dict[bytes, bytes | None]) -> list[str]:
    out: list[str] = []
    data = blocks.get(b"lfx2") or blocks.get(b"lmfx")
    if data:
        d = _desc_at(data, 8)
        if d.get("masterFXSwitch", True) is not False:
            for k, v in d.items():
                name = EFFECTS.get(k)
                items = v if isinstance(v, list) else [v]
                if name and any(isinstance(i, dict) and i.get("enab", True) is not False for i in items):
                    if name not in out:
                        out.append(name)
        return out
    data = blocks.get(b"lrFX")
    if data and len(data) >= 4:
        p, n = 4, struct.unpack(">H", data[2:4])[0]
        for _ in range(min(n, 16)):
            if p + 12 > len(data):
                break
            key = data[p + 4:p + 8]
            sz = struct.unpack(">I", data[p + 8:p + 12])[0]
            body = data[p + 12:p + 12 + sz]
            if key in LEGACY_EFFECTS:
                name, at = LEGACY_EFFECTS[key]
                if (len(body) <= at or body[at]) and name not in out:
                    out.append(name)
            p += 12 + sz
    return out


# ---------------------------------------------------------------- the view


def _blend(key: bytes) -> str:
    if key in BLEND_MODES:
        return BLEND_MODES[key]
    if key[::-1] in BLEND_MODES:  # some ImageMagick 6 builds write the key byte-reversed ("mron")
        return BLEND_MODES[key[::-1]]
    return key.decode("latin-1", "replace").strip() or "?"


def _section(blocks: dict[bytes, bytes | None]) -> int:
    data = blocks.get(b"lsct") or blocks.get(b"lsdk")
    return struct.unpack(">I", data[:4])[0] if data and len(data) >= 4 else 0


def _layer_lines(records: list[dict]) -> list[str]:
    lines: list[str] = []
    stack: list[str] = []
    for r in reversed(records):  # the file lists the bottom layer first
        blocks = dict(r["blocks"])
        sec = _section(blocks)
        if sec == 3:  # the hidden divider that closes a group
            if stack:
                stack.pop()
            continue
        name = r["name"]
        luni = blocks.get(b"luni")
        if luni and len(luni) >= 4:
            n = struct.unpack(">I", luni[:4])[0]
            name = luni[4:4 + 2 * n].decode("utf-16-be", "replace").rstrip("\x00") or name
        name = name.replace("\r", " ").replace("\n", " ")
        path = "/".join(stack + [name])
        parts: list[str] = []
        has_pixels = r["right"] > r["left"] and r["bottom"] > r["top"]
        if sec in (1, 2):
            parts.append(f"group ({'open' if sec == 1 else 'closed'})")
            has_pixels = False
        elif b"TySh" in blocks:
            txt, fonts = _text(blocks[b"TySh"] or b"")
            parts.append(f'text "{txt}"')
        elif b"SoLd" in blocks or b"PlLd" in blocks or b"SoLE" in blocks:
            parts.append("smart object")
        elif b"vmsk" in blocks or b"vsms" in blocks:
            fill = next((v for k, v in FILLS.items() if k in blocks), "")
            parts.append("shape")
            if fill:
                parts.append(fill)
        elif any(k in blocks for k in FILLS):
            parts += ["fill", next(v for k, v in FILLS.items() if k in blocks)]
        elif adj := next((v for k, v in ADJUSTMENTS.items() if k in blocks), ""):
            parts.append(f"adjustment {adj}")
        else:
            parts.append("pixel")
        if has_pixels:
            parts.append(f"at ({r['left']}, {r['top']}) size {r['right'] - r['left']} x {r['bottom'] - r['top']}")
        parts.append(f"opacity {round(r['opacity'] * 100 / 255)}%")
        parts.append(_blend(r["blend"]))
        parts.append("hidden" if r["flags"] & 2 else "visible")
        if r["clipping"]:
            parts.append("clipped")
        iopa = blocks.get(b"iOpa")
        if iopa and iopa[0] != 255:
            parts.append(f"fill {round(iopa[0] * 100 / 255)}%")
        if r["mask"]:
            parts.append("layer mask")
        fx = _effects(blocks)
        if fx:
            parts.append("effects: " + ", ".join(fx))
        if b"TySh" in blocks and fonts:
            parts.append("fonts: " + ", ".join(fonts))
        lines.append(f"layer {path}: " + ", ".join(parts))
        if sec in (1, 2):
            stack.append(name)
    return lines


def view(path: str | os.PathLike) -> str:
    """The text view of a .psd / .psb (see the module doc); "" when it is not a readable Photoshop document."""
    try:
        size = os.path.getsize(path)
        with open(path, "rb") as f:
            return _view(f, size)
    except (OSError, _Bad, struct.error, ValueError, IndexError, UnicodeError, OverflowError):
        return ""
