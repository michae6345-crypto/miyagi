"""An exported video as the checks read it (Dec 6, integrations). A video-editing lesson often ends with "export your
movie": the check reads the file the learner exported (.mp4 / .mov / .m4v, all ISO base media / QuickTime) and says
what is in it, so a check can ask for 1080p, H.264, an audio track or a length, instead of OCR of an export dialog.

view(path) parses the box tree in pure Python, reading only the boxes it needs (it seeks past the media data, so a
multi-gigabyte file costs a few reads), and writes:

    file: mp4, duration 00:00:12.500 (12.5 s), 2 tracks, fast start
    video: 1920x1080, h264 (avc1), 30 fps, duration 00:00:12.500
    audio: aac (mp4a), 2 channels, 48000 Hz, duration 00:00:12.500

  - "file:" is the container (mp4, mov, m4v ... from the ftyp brand), the movie's duration, the track count, and
    "fast start" when the index (moov) comes before the media data (an export "optimized for web")
  - one line per track: video / audio / subtitles / timecode / <handler>; video has size, codec, frame rate when the
    sample table gives one; audio has codec, channels and sample rate
  - codec names: h264 (avc1/avc3), hevc (hvc1/hev1), prores (apch/apcn/...), av1 (av01), vp9 (vp09), mpeg4 (mp4v),
    aac (mp4a), alac, ac3, eac3, opus, pcm ... always followed by the fourcc in parentheses

so a check can say `video: 1920x1080`, `video: .*h264`, `audio: aac`, `, 30 fps` or `file: .*duration 00:00:1[0-5]`.
"" when the file is not one it can read (truncated before the index, garbage, a fragmented file with no tracks).
Pure, stdlib only, never raises.
"""
from __future__ import annotations

import os
import struct
from pathlib import Path

EXTS = (".mp4", ".mov", ".m4v")
MAX_MOOV = 64 * 1024 * 1024
MAX_BOXES = 100_000

_CONTAINERS = {b"moov", b"trak", b"mdia", b"minf", b"stbl", b"edts", b"mvex", b"udta"}
_CODECS = {
    "avc1": "h264", "avc3": "h264", "hvc1": "hevc", "hev1": "hevc", "dvh1": "hevc", "dvhe": "hevc",
    "av01": "av1", "vp09": "vp9", "vp08": "vp8", "mp4v": "mpeg4", "jpeg": "mjpeg", "mjpa": "mjpeg",
    "apch": "prores", "apcn": "prores", "apcs": "prores", "apco": "prores", "ap4h": "prores", "ap4x": "prores",
    "mp4a": "aac", "alac": "alac", "ac-3": "ac3", "ec-3": "eac3", "Opus": "opus", "fLaC": "flac", ".mp3": "mp3",
    "lpcm": "pcm", "sowt": "pcm", "twos": "pcm", "in24": "pcm", "in32": "pcm", "fl32": "pcm", "fl64": "pcm",
    "raw ": "pcm", "ipcm": "pcm", "tx3g": "text", "c608": "cea608", "wvtt": "webvtt", "tmcd": "timecode",
}
_KINDS = {"vide": "video", "soun": "audio", "text": "subtitles", "sbtl": "subtitles", "subt": "subtitles",
          "clcp": "captions", "tmcd": "timecode", "meta": "metadata", "hint": "hint"}
_BRANDS = {"qt  ": "mov", "M4V ": "m4v", "M4VH": "m4v", "M4VP": "m4v", "M4A ": "m4a"}


def tc(sec: float) -> str:
    ms = max(0, int(round(sec * 1000)))
    h, ms = divmod(ms, 3_600_000)
    m, ms = divmod(ms, 60_000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d}.{ms:03d}"


def _short(x: float) -> str:
    return f"{x:.3f}".rstrip("0").rstrip(".")


def _boxes(data: bytes, start: int = 0, end: int | None = None):
    """(type, payload start, payload end) of the boxes in data[start:end]; stops at the first bad header."""
    end = len(data) if end is None else end
    pos = start
    n = 0
    while pos + 8 <= end and n < MAX_BOXES:
        size, typ = struct.unpack_from(">I4s", data, pos)
        head = 8
        if size == 1:
            if pos + 16 > end:
                return
            size = struct.unpack_from(">Q", data, pos + 8)[0]
            head = 16
        elif size == 0:
            size = end - pos
        if size < head or pos + size > end:
            return
        yield typ, pos + head, pos + size
        pos += size
        n += 1


def _find_top(f, file_size: int) -> tuple[str, bytes | None, bool]:
    """(brand, moov bytes or None, moov before mdat) walking the top-level boxes with seeks."""
    pos, brand, seen_mdat, n = 0, "", False, 0
    while pos + 8 <= file_size and n < MAX_BOXES:
        f.seek(pos)
        head = f.read(16)
        if len(head) < 8:
            break
        size, typ = struct.unpack_from(">I4s", head)
        hl = 8
        if size == 1:
            if len(head) < 16:
                break
            size, hl = struct.unpack_from(">Q", head, 8)[0], 16
        elif size == 0:
            size = file_size - pos
        if size < hl or not all(32 <= c < 127 for c in typ):
            break
        if typ == b"ftyp" and size <= 4096:
            f.seek(pos + hl)
            body = f.read(min(size - hl, 4096))
            brand = body[:4].decode("latin-1") if len(body) >= 4 else ""
        elif typ == b"mdat":
            seen_mdat = True
        elif typ == b"moov":
            if size > MAX_MOOV or pos + size > file_size:
                return brand, None, False
            f.seek(pos + hl)
            body = f.read(size - hl)
            return brand, body if len(body) == size - hl else None, not seen_mdat
        pos += size
        n += 1
    return brand, None, False


def _child(data: bytes, start: int, end: int, *path: bytes) -> tuple[int, int] | None:
    for want in path:
        for typ, s, e in _boxes(data, start, end):
            if typ == want:
                start, end = s, e
                break
        else:
            return None
    return start, end


def _time_box(data: bytes, rng: tuple[int, int] | None) -> tuple[int, int]:
    """(timescale, duration) from an mvhd / mdhd full box."""
    if not rng:
        return 0, 0
    s, e = rng
    if e - s < 24:
        return 0, 0
    if data[s] == 1:
        if e - s < 36:
            return 0, 0
        ts, dur = struct.unpack_from(">IQ", data, s + 20)
    else:
        ts, dur = struct.unpack_from(">II", data, s + 12)
    if dur in (0xFFFFFFFF, 0xFFFFFFFFFFFFFFFF):
        dur = 0
    return ts, dur


def _track(data: bytes, s: int, e: int) -> dict:
    t: dict = {}
    tkhd = _child(data, s, e, b"tkhd")
    if tkhd:
        a, b = tkhd
        off = a + (88 if data[a] == 1 else 76)
        if b - a >= 36:
            t["tkhd_dur"] = struct.unpack_from(">Q", data, a + 28)[0] if data[a] == 1 else struct.unpack_from(">I", data, a + 20)[0]
        if off + 8 <= b:
            w, h = struct.unpack_from(">II", data, off)
            t["w"], t["h"] = w >> 16, h >> 16
    mdia = _child(data, s, e, b"mdia")
    if not mdia:
        return t
    ts, dur = _time_box(data, _child(data, *mdia, b"mdhd"))
    t["ts"], t["dur"] = ts, dur
    hdlr = _child(data, *mdia, b"hdlr")
    if hdlr and hdlr[1] - hdlr[0] >= 12:
        t["handler"] = data[hdlr[0] + 8:hdlr[0] + 12].decode("latin-1")
    stbl = _child(data, *mdia, b"minf", b"stbl")
    if not stbl:
        return t
    stsd = _child(data, *stbl, b"stsd")
    if stsd and stsd[1] - stsd[0] >= 16:
        a, b = stsd
        efmt = struct.unpack_from(">4s", data, a + 12)[0]
        t["fourcc"] = efmt.decode("latin-1")
        body = a + 16  # after the entry's size/format; then reserved(6) + data_reference_index(2)
        if t.get("handler") == "vide" and body + 36 <= b:
            w, h = struct.unpack_from(">HH", data, body + 24)
            if w and h:
                t["sw"], t["sh"] = w, h
        elif t.get("handler") == "soun" and body + 28 <= b:
            ver = struct.unpack_from(">H", data, body + 8)[0]
            ch = struct.unpack_from(">H", data, body + 16)[0]
            rate = struct.unpack_from(">I", data, body + 24)[0] >> 16
            if ver == 2 and body + 56 <= b:  # QuickTime sound description v2 keeps them further on
                rate = int(struct.unpack_from(">d", data, body + 32)[0])
                ch = struct.unpack_from(">I", data, body + 40)[0]
            t["ch"], t["rate"] = ch, rate
    stts = _child(data, *stbl, b"stts")
    if stts and stts[1] - stts[0] >= 8:
        a, b = stts
        n = struct.unpack_from(">I", data, a + 4)[0]
        count = total = 0
        for i in range(min(n, (b - a - 8) // 8, 1_000_000)):
            c, d = struct.unpack_from(">II", data, a + 8 + 8 * i)
            count += c
            total += c * d
        t["samples"], t["sample_time"] = count, total
    return t


def read_info(path: str | os.PathLike) -> dict | None:
    """{'brand', 'duration' (s), 'fast_start', 'fragmented', 'ts' (movie timescale), 'tracks': [...]} or None."""
    p = Path(path)
    try:
        size = p.stat().st_size
        with open(p, "rb") as f:
            brand, moov, fast = _find_top(f, size)
    except OSError:
        return None
    if not moov:
        return None
    mvhd = _child(moov, 0, len(moov), b"mvhd")
    if not mvhd:
        return None
    ts, dur = _time_box(moov, mvhd)
    tracks = [_track(moov, s, e) for typ, s, e in _boxes(moov) if typ == b"trak"]
    if not dur:  # fragmented: the movie extends header may know
        mehd = _child(moov, 0, len(moov), b"mvex", b"mehd")
        if mehd:
            a, _b = mehd
            dur = struct.unpack_from(">Q" if moov[a] == 1 else ">I", moov, a + 4)[0]
    duration = dur / ts if ts else 0.0
    if not duration:
        duration = max([t["dur"] / t["ts"] for t in tracks if t.get("ts")] or [0.0])
    return {"brand": brand, "duration": duration, "fast_start": fast, "tracks": tracks, "ts": ts,
            "fragmented": _child(moov, 0, len(moov), b"mvex") is not None}


def _container(brand: str, path: Path) -> str:
    if brand in _BRANDS:
        return _BRANDS[brand]
    ext = path.suffix.lower().lstrip(".")
    return ext if ext in ("mp4", "mov", "m4v") else "mp4"


def view(path: str | os.PathLike) -> str:
    """The text view of an exported video (see the module doc), "" when it can't be read."""
    try:
        info = read_info(path)
        if not info or not info["tracks"]:
            return ""
        lines = []
        tracks = info["tracks"]
        d = info["duration"]
        bits = [_container(info["brand"], Path(path)),
                f"duration {tc(d)} ({_short(d)} s)" if d or not info["fragmented"] else "fragmented",
                f"{len(tracks)} track" + ("" if len(tracks) == 1 else "s")]
        if info["fast_start"]:
            bits.append("fast start")
        lines.append("file: " + ", ".join(bits))
        for t in tracks:
            kind = _KINDS.get(t.get("handler", ""), t.get("handler", "").strip() or "track")
            parts = []
            if kind == "video":
                w, h = t.get("w") or t.get("sw"), t.get("h") or t.get("sh")
                if w and h:
                    parts.append(f"{w}x{h}")
            cc = t.get("fourcc", "")
            if cc:
                parts.append(f"{_CODECS.get(cc, cc.strip().lower())} ({cc})")
            if kind == "video" and t.get("samples") and t.get("sample_time") and t.get("ts"):
                fps = t["samples"] * t["ts"] / t["sample_time"]
                parts.append(f"{_short(round(fps, 3))} fps")
            if kind == "audio":
                if t.get("ch"):
                    parts.append(f"{t['ch']} channel" + ("" if t["ch"] == 1 else "s"))
                if t.get("rate"):
                    parts.append(f"{t['rate']} Hz")
            if info["ts"] and t.get("tkhd_dur") and t["tkhd_dur"] < 0xFFFFFFFF:  # the edit list applied
                parts.append(f"duration {tc(t['tkhd_dur'] / info['ts'])}")
            elif t.get("ts") and t.get("dur"):
                parts.append(f"duration {tc(t['dur'] / t['ts'])}")
            lines.append(f"{kind}: " + ", ".join(parts))
        return "\n".join(lines)
    except Exception:  # noqa: BLE001 - a check must never crash on a learner's file
        return ""
