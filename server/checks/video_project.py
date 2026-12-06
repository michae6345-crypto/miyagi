"""Video-editor projects as the checks read them (Dec 6, integrations). A lesson done in Shotcut, Kdenlive, OpenShot,
Final Cut Pro, DaVinci Resolve or Premiere is graded on what the learner saved (the project / timeline file, or a
timeline the app exported), not guessed from OCR of the timeline panel. Nothing runs, the app is never touched.

Every format is written out as the same plain view, one fact per line:

    format: Shotcut (MLT)
    project: 1920x1080, 30 fps
    media: intro.mp4
    timeline main: 2 video tracks, 1 audio track, duration 00:00:12.500
    track V1: video, 2 clips
    clip V1 #1: intro.mp4, in 00:00:00.000, out 00:00:05.000, at 00:00:00.000, duration 00:00:05.000
    effect on clip V1 #1: brightness
    effect setting on clip V1 #1: brightness level = 1.5
    clip V1 #2: beach.mov, in 00:00:02.000, out 00:00:09.500, at 00:00:04.000, duration 00:00:07.500
    transition V1: dissolve 00:00:01.000 between clip 1 and 2 (luma)
    track V2: video, 1 clip, name "Titles"
    clip V2 #1: title, in 00:00:00.000, out 00:00:03.000, at 00:00:01.000, duration 00:00:03.000
    title "Hello world" on clip V2 #1
    transition V2 over V1: composite 00:00:01.000 at 00:00:04.000 (qtblend)
    track A1: audio, 1 clip
    clip A1 #1: music.mp3, in ..., out ..., at ..., duration ...
    effect on track A1: volume
    effect on timeline: ...
    marker 00:00:03.000 "Cut here"

  - times are HH:MM:SS.mmm; "in"/"out" are the source in/out points (out exclusive, so out - in = duration), "at" is
    the clip's start on the timeline
  - a clip is named by its media file's basename (never its folder); a title clip is "title", a solid colour
    "color <value>", a compound / nested timeline by its name
  - tracks are V1, V2 ... (bottom up) and A1, A2 ...; clips are numbered per track in timeline order from 1
  - "transition V1: ... between clip i and j" is a transition on one track; "transition V2 over V1: ... at <time>" is
    one between two tracks. The generic kind (dissolve, wipe, crossfade, composite, ...) comes first, the app's own
    name last in parentheses
  - every title / text clip's text reads as its own `title "<text>"` line (its lines joined by " / ")
  - a project with several timelines (Kdenlive sequences, FCPXML projects, Premiere sequences) has one "timeline"
    block each

so a check can say `clip V1 #2: beach\\.mov`, `transition V1: dissolve`, `title "Hello world"`, `marker .*"Cut here"`
or `timeline .*: 2 video tracks`.

Formats (EXTS): MLT XML (.mlt from Shotcut / melt, .kdenlive), OpenShot (.osp, JSON), FCPXML (.fcpxml, and the
.fcpxmld bundle with Info.fcpxml inside: Final Cut Pro, also what Resolve exports), Final Cut Pro 7 XML (xmeml: what
Premiere and Resolve export as "Final Cut Pro XML", read when a .xml is one), Premiere .prproj (gzip XML, best effort:
sequences, tracks, clip names / media, effects), CMX3600 .edl (fps not in the file: 30, or 29.97 for drop frame).

view(path) is the whole API: the view, or "" when the file is not one it can read. Pure, stdlib only, never raises.
XML with a DOCTYPE internal subset, an ENTITY or an external DTD is refused (no entity expansion), and nothing over
MAX_BYTES (uncompressed) is read.
"""
from __future__ import annotations

import gzip
import json
import os
import re
import urllib.parse
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from pathlib import Path, PureWindowsPath
from xml.parsers import expat

EXTS = (".mlt", ".kdenlive", ".osp", ".fcpxml", ".fcpxmld", ".prproj", ".edl")
MAX_BYTES = 50 * 1024 * 1024
MAX_LINES = 20000
MAX_PARAMS = 12


# ---------------------------------------------------------------- the shared model and its rendering

@dataclass
class Clip:
    name: str
    at: float
    dur: float
    src_in: float | None = None
    texts: list[str] = field(default_factory=list)
    effects: list[tuple[str, list[tuple[str, str]]]] = field(default_factory=list)


@dataclass
class Trans:
    kind: str
    raw: str
    at: float
    dur: float
    b: int = -1  # the other track's index (a two-track transition), -1 on one track


@dataclass
class Track:
    kind: str = "video"
    name: str = ""
    clips: list[Clip] = field(default_factory=list)
    trans: list[Trans] = field(default_factory=list)
    effects: list[tuple[str, list[tuple[str, str]]]] = field(default_factory=list)
    label: str = ""


@dataclass
class Timeline:
    name: str
    tracks: list[Track] = field(default_factory=list)
    trans: list[tuple[int, Trans]] = field(default_factory=list)  # (track index, transition with .b)
    markers: list[tuple[float, str]] = field(default_factory=list)
    effects: list[tuple[str, list[tuple[str, str]]]] = field(default_factory=list)
    duration: float | None = None


@dataclass
class Project:
    fmt: str
    width: int = 0
    height: int = 0
    fps: float = 0.0
    media: list[str] = field(default_factory=list)
    timelines: list[Timeline] = field(default_factory=list)
    extra: list[str] = field(default_factory=list)


def tc(sec: float | None) -> str:
    """Seconds as HH:MM:SS.mmm (negative clamps to 0)."""
    ms = max(0, int(round((sec or 0.0) * 1000)))
    h, ms = divmod(ms, 3_600_000)
    m, ms = divmod(ms, 60_000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d}.{ms:03d}"


def fps_text(f: float) -> str:
    if abs(f - round(f)) < 0.005:
        return str(int(round(f)))
    return f"{f:.3f}".rstrip("0").rstrip(".")


def _n(count: int, word: str) -> str:
    return f"{count} {word}" + ("" if count == 1 else "s")


def _q(text: str) -> str:
    return '"' + re.sub(r"\s*\n\s*", " / ", text.strip()).replace('"', "'")[:300] + '"'


def _basename(path: str) -> str:
    p = (path or "").strip()
    if p.startswith("file:"):
        p = urllib.parse.unquote(urllib.parse.urlparse(p).path)
    p = p.rstrip("/\\")
    return PureWindowsPath(p).name if "\\" in p else os.path.basename(p)


def _kind(raw: str) -> str:
    r = raw.lower()
    for words, kind in ((("dissolve", "luma", "fade", "cross"), "dissolve"), (("wipe", "slide", "push", "iris"), "wipe"),
                        (("mix", "crossfade", "audio"), "crossfade"),
                        (("composite", "blend", "qtblend", "cairoblend", "affine"), "composite")):
        if any(w in r for w in words):
            return kind
    return re.sub(r"\s+", " ", raw.strip()).lower() or "transition"


def _effect_lines(where: str, effects: list[tuple[str, list[tuple[str, str]]]]) -> list[str]:
    out = []
    for name, params in effects:
        out.append(f"effect on {where}: {name}")
        short = name.split(" (")[0]  # settings read under the app's name, without "(service)" / "(disabled)"
        out += [f"effect setting on {where}: {short} {k} = {v}" for k, v in params[:MAX_PARAMS]]
    return out


def render(p: Project) -> str:
    lines = [f"format: {p.fmt}"]
    bits = []
    if p.width and p.height:
        bits.append(f"{p.width}x{p.height}")
    if p.fps:
        bits.append(f"{fps_text(p.fps)} fps")
    if bits:
        lines.append("project: " + ", ".join(bits))
    seen: set[str] = set()
    for m in p.media:
        if m and m not in seen:
            seen.add(m)
            lines.append(f"media: {m}")
    for tl in p.timelines:
        nv = na = 0
        for t in tl.tracks:
            if t.kind == "audio":
                na += 1
                t.label = f"A{na}"
            else:
                nv += 1
                t.label = f"V{nv}"
        end = max([c.at + c.dur for t in tl.tracks for c in t.clips] or [0.0])
        dur = end if end > 0 or tl.duration is None else tl.duration
        lines.append(f"timeline {tl.name}: {_n(nv, 'video track')}, {_n(na, 'audio track')}, duration {tc(dur)}")
        for t in sorted(tl.tracks, key=lambda t: t.kind == "audio"):
            t.clips.sort(key=lambda c: c.at)
            name = f', name "{t.name}"' if t.name and t.name != t.label else ""
            lines.append(f"track {t.label}: {t.kind}, {_n(len(t.clips), 'clip')}{name}")
            for i, c in enumerate(t.clips, 1):
                ref = f"{t.label} #{i}"
                src = f"in {tc(c.src_in)}, out {tc((c.src_in or 0) + c.dur)}, " if c.src_in is not None else ""
                lines.append(f"clip {ref}: {c.name}, {src}at {tc(c.at)}, duration {tc(c.dur)}")
                lines += [f"title {_q(x)} on clip {ref}" for x in c.texts if x.strip()]
                lines += _effect_lines(f"clip {ref}", c.effects)
            for tr in sorted(t.trans, key=lambda x: x.at):
                lines.append(f"transition {t.label}: {tr.kind} {tc(tr.dur)} {_between(t.clips, tr)}{_raw(tr)}")
            lines += _effect_lines(f"track {t.label}", t.effects)
        for ti, tr in tl.trans:
            if 0 <= ti < len(tl.tracks) and 0 <= tr.b < len(tl.tracks):
                lo, hi = sorted((ti, tr.b))
                pair = f"{tl.tracks[hi].label} over {tl.tracks[lo].label}"
            else:
                pair = "tracks"
            lines.append(f"transition {pair}: {tr.kind} {tc(tr.dur)} at {tc(tr.at)}{_raw(tr)}")
        lines += _effect_lines("timeline", tl.effects)
        for t_, text in sorted(tl.markers, key=lambda m: m[0]):
            lines.append(f"marker {tc(t_)}" + (f" {_q(text)}" if text.strip() else ""))
    lines += p.extra
    return "\n".join(lines[:MAX_LINES])


def _raw(tr: Trans) -> str:
    return f" ({tr.raw})" if tr.raw and tr.raw.lower() != tr.kind else ""


def _between(clips: list[Clip], tr: Trans) -> str:
    """'between clip i and j': i is the last clip starting before the transition does, j the one after it."""
    i = 0
    for k, c in enumerate(clips, 1):
        if c.at < tr.at - 1e-6:
            i = k
    if i and i < len(clips):
        return f"between clip {i} and {i + 1}"
    if i == 0 and clips:
        return "before clip 1"
    return f"after clip {i}" if i else f"at {tc(tr.at)}"


# ---------------------------------------------------------------- safe reading

class _Refused(Exception):
    pass


def _check_prolog(data: bytes) -> bool:
    """False when the XML declares entities or a DTD subset (billion laughs, external entities). Only the prolog is
    read: parsing stops at the root element."""
    p = expat.ParserCreate()
    state = {"bad": False}

    def doctype(_name, system_id, public_id, has_internal):
        if has_internal or system_id or public_id:
            state["bad"] = True
            raise _Refused

    def entity(*_a):
        state["bad"] = True
        raise _Refused

    def start(*_a):
        raise StopIteration

    p.StartDoctypeDeclHandler = doctype
    p.EntityDeclHandler = entity
    p.StartElementHandler = start
    try:
        for i in range(0, len(data), 65536):
            p.Parse(data[i:i + 65536], False)
        p.Parse(b"", True)
    except StopIteration:
        return True
    except (_Refused, expat.ExpatError):
        return False
    return not state["bad"]


def parse_xml(data: bytes | str) -> ET.Element | None:
    """A safe ElementTree root, or None (refused, too big, not XML)."""
    if isinstance(data, str):
        data = data.encode("utf-8")
    if len(data) > MAX_BYTES or b"<!ENTITY" in data[:1_000_000] or not _check_prolog(data):
        return None
    try:
        return ET.fromstring(data)
    except (ET.ParseError, ValueError):
        return None


def _read(path: Path) -> bytes | None:
    try:
        if not path.is_file() or path.stat().st_size > MAX_BYTES:
            return None
        with open(path, "rb") as f:
            head = f.read(2)
            f.seek(0)
            if head == b"\x1f\x8b":
                with gzip.GzipFile(fileobj=f) as g:
                    data = g.read(MAX_BYTES + 1)
                return data if len(data) <= MAX_BYTES else None
            return f.read(MAX_BYTES + 1)
    except (OSError, EOFError, gzip.BadGzipFile, ValueError):
        return None


def _num(v, default: float = 0.0) -> float:
    try:
        return float(str(v).strip().replace(",", "."))
    except (TypeError, ValueError):
        return default


# ---------------------------------------------------------------- MLT (Shotcut, Kdenlive, melt)

_BACKGROUND_IDS = ("background", "black_track", "black")
_TEXT_SERVICES = ("dynamictext", "qtext", "richtext", "kdenlivetitle", "text")


def _props(el: ET.Element) -> dict[str, str]:
    return {p.get("name", ""): (p.text or "") for p in el.findall("property")}


def _mlt_frames(v: str | None, fps: float) -> int | None:
    if v is None or str(v).strip() == "":
        return None
    s = str(v).strip().replace(",", ".")
    if re.fullmatch(r"-?\d+", s):
        return int(s)
    m = re.fullmatch(r"(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)", s)
    if m:
        return int(round(((int(m.group(1) or 0) * 60 + int(m.group(2))) * 60 + float(m.group(3))) * fps))
    m = re.fullmatch(r"(\d+):(\d+):(\d+)[:;](\d+)", s)
    if m:
        h, mi, se, fr = map(int, m.groups())
        return int(round((h * 3600 + mi * 60 + se) * fps)) + fr
    return None


def _strip_html(s: str) -> str:
    s = re.sub(r"(?is)<(style|head)[^>]*>.*?</\1>", "", s)
    s = re.sub(r"(?i)<br\s*/?>|</p>", "\n", s)
    s = re.sub(r"<[^>]+>", "", s)
    return re.sub(r"&nbsp;", " ", re.sub(r"\n\s*\n+", "\n", s)).strip()


def _kdenlive_title(xmldata: str) -> list[str]:
    root = parse_xml(xmldata) if xmldata.strip().startswith("<") else None
    if root is None:
        return []
    return [c.text.strip() for c in root.iter("content") if c.text and c.text.strip()]


_SKIP_PARAM = re.compile(r"^(_|shotcut:|kdenlive[:_]|mlt_|meta\.|in$|out$|factory$|version$|start$|disable$)")


def _mlt_filters(el: ET.Element) -> tuple[list[tuple[str, list[tuple[str, str]]]], list[str]]:
    effects, texts = [], []
    for f in el.findall("filter"):
        pr = _props(f)
        if any(k in pr for k in ("_loader", "loader", "internal_added")) or pr.get("kdenlive:hide") == "1":
            continue
        service = pr.get("mlt_service", "")
        name = pr.get("shotcut:filter") or pr.get("kdenlive_id") or service or "filter"
        params = [(k, v.strip()) for k, v in pr.items()
                  if not _SKIP_PARAM.match(k) and v.strip() and "\n" not in v.strip() and len(v.strip()) <= 80]
        display = f"{name} ({service})" if service and service.lower() not in name.lower() else name
        effects.append((display + (" (disabled)" if pr.get("disable") == "1" else ""), params))
        if service in _TEXT_SERVICES or pr.get("shotcut:filter", "").lower().startswith(("dynamictext", "richtext", "text")):
            for k in ("argument", "text"):
                if pr.get(k, "").strip():
                    texts.append(pr[k].strip())
            if pr.get("html", "").strip():
                texts.append(_strip_html(pr["html"]))
    return effects, texts


def _mlt(root: ET.Element, ext: str) -> Project:
    prof = root.find("profile")
    fps = 25.0
    p = Project("MLT")
    if prof is not None:
        num, den = _num(prof.get("frame_rate_num"), 25), _num(prof.get("frame_rate_den"), 1) or 1
        fps = num / den if num > 0 else 25.0
        p.width, p.height, p.fps = int(_num(prof.get("width"))), int(_num(prof.get("height"))), fps
    all_props = {k for el in root.iter() for k in _props(el)}
    kden = ext == ".kdenlive" or any(k.startswith("kdenlive") for k in all_props)
    shotcut = "Shotcut" in (root.get("title") or "") or any(k.startswith("shotcut") for k in all_props)
    p.fmt = "Kdenlive (MLT)" if kden else "Shotcut (MLT)" if shotcut else "MLT"
    elems = {el.get("id"): el for el in root if el.get("id") and el.tag in ("producer", "chain", "playlist", "tractor")}

    def frames(v):
        return _mlt_frames(v, fps)

    def secs(fr: int | None) -> float:
        return (fr or 0) / fps

    referenced: set[str] = set()
    for el in root.iter():
        if el.tag == "playlist" and el.get("id") == "main_bin":
            continue
        for ch in el:
            if ch.tag in ("track", "entry") and ch.get("producer"):
                referenced.add(ch.get("producer"))

    def is_transition_tractor(t: ET.Element) -> bool:
        tracks = t.findall("track") + t.findall("multitrack/track")
        if not t.findall("transition") or len(tracks) != 2:
            return False
        if "shotcut:transition" in _props(t):
            return True
        return all((elems.get(x.get("producer") or "") is None
                    or elems[x.get("producer")].tag not in ("playlist", "tractor")) for x in tracks)

    def length(el: ET.Element, node: ET.Element | None = None) -> tuple[int, int]:
        """(in, out inclusive) frames for an entry/track node over the producer el."""
        src = node if node is not None else el
        fin = frames(src.get("in"))
        fout = frames(src.get("out"))
        if fin is None:
            fin = frames(el.get("in")) or 0
        if fout is None:
            fout = frames(el.get("out"))
        if fout is None:
            ln = frames(_props(el).get("length"))
            fout = (ln - 1) if ln else fin
        return fin, fout

    def clip_of(prod: ET.Element, node: ET.Element, at: float) -> Clip:
        pr = _props(prod)
        fin, fout = length(prod, node)
        service = pr.get("mlt_service", "")
        res = pr.get("resource", "")
        texts: list[str] = []
        if prod.tag == "tractor":
            name = pr.get("kdenlive:clipname") or pr.get("shotcut:caption") or prod.get("title") or "nested timeline"
        elif service == "kdenlivetitle":
            name = "title"
            texts += _kdenlive_title(pr.get("xmldata", ""))
        elif service in ("color", "colour"):
            name = f"color {res or 'black'}"
        elif service == "qtext":
            name = "title"
        elif res and res not in ("<producer>", "<tractor>"):
            name = _basename(res) or res
        else:
            name = pr.get("kdenlive:clipname") or pr.get("shotcut:caption") or service or prod.get("id") or "clip"
        if service == "qtext" and pr.get("text", "").strip():
            texts.append(pr["text"].strip())
        effects, ftexts = _mlt_filters(prod)
        e2, t2 = _mlt_filters(node)
        texts += ftexts + t2
        if texts and name.startswith("color "):
            name = "title"
        if res and service not in ("color", "colour", "kdenlivetitle") and prod.tag != "tractor":
            p.media.append(_basename(res))
        return Clip(name, at, max(0, fout - fin + 1) / fps, fin / fps, texts, effects + e2)

    def transition_of(t: ET.Element) -> tuple[str, str]:
        services = [_props(x) for x in t.findall("transition")]
        names = [s.get("kdenlive_id") or s.get("mlt_service", "") for s in services]
        raw = _props(t).get("shotcut:transition") or "+".join(n for n in names if n) or "transition"
        luma = next((s for s in services if s.get("mlt_service") == "luma"), None)
        if luma is not None:
            kind = "wipe" if luma.get("resource", "").strip() else "dissolve"
        elif all(s.get("mlt_service") == "mix" for s in services):
            kind = "crossfade"
        else:
            kind = _kind(raw)
        return kind, raw

    def walk_playlist(pl: ET.Element, track: Track) -> None:
        pos = 0
        for ch in pl:
            if ch.tag == "blank":
                pos += frames(ch.get("length")) or 0
            elif ch.tag == "entry":
                prod = elems.get(ch.get("producer") or "")
                if prod is None:
                    continue
                fin, fout = length(prod, ch)
                n = max(0, fout - fin + 1)
                if prod.tag == "tractor" and is_transition_tractor(prod):
                    kind, raw = transition_of(prod)
                    if track.kind == "audio" and kind == "dissolve":
                        kind = "crossfade"
                    track.trans.append(Trans(kind, raw, secs(pos), n / fps))
                else:
                    track.clips.append(clip_of(prod, ch, secs(pos)))
                pos += n

    def timeline_of(t: ET.Element, name: str) -> Timeline:
        tl = Timeline(name)
        tprops = _props(t)
        index_map: dict[int, int] = {}
        audio_idx: list[int] = []
        for i, tr in enumerate(t.findall("track") + t.findall("multitrack/track")):
            prod = elems.get(tr.get("producer") or "")
            if prod is None:
                continue
            pid = prod.get("id", "")
            pls: list[ET.Element]
            mixes: list[ET.Element] = []
            if prod.tag == "playlist":
                pls = [prod]
                pr = _props(prod)
            elif prod.tag == "tractor" and not is_transition_tractor(prod):
                pls = [elems[x.get("producer")] for x in prod.findall("track")
                       if x.get("producer") in elems and elems[x.get("producer")].tag == "playlist"]
                pr = {**{k: v for pl in pls for k, v in _props(pl).items()}, **_props(prod)}
                mixes = prod.findall("transition")
            else:
                pls, pr = [], _props(prod)
            if pid in _BACKGROUND_IDS or (i == 0 and _all_black(prod, elems)):
                continue
            audio = (pr.get("kdenlive:audio_track") == "1" or pr.get("shotcut:audio") == "1"
                     or (tr.get("hide") == "video" and pr.get("shotcut:video") != "1"))
            track = Track("audio" if audio else "video", pr.get("shotcut:name") or pr.get("kdenlive:track_name") or "")
            for pl in pls:
                walk_playlist(pl, track)
                e, _ = _mlt_filters(pl)
                track.effects += e
            if prod.tag == "tractor":
                e, _ = _mlt_filters(prod)
                track.effects += e
            if not pls:
                track.clips.append(clip_of(prod, tr, 0.0))
            for m in mixes:
                mp = _props(m)
                if "internal_added" in mp:
                    continue
                fin, fout = frames(m.get("in")) or 0, frames(m.get("out")) or 0
                raw = mp.get("kdenlive_id") or mp.get("mlt_service") or "mix"
                kind = "crossfade" if audio else ("wipe" if mp.get("resource", "").strip() else _kind(raw))
                track.trans.append(Trans(kind, raw, secs(fin), (fout - fin + 1) / fps))
            index_map[i] = len(tl.tracks)
            if audio:
                audio_idx.append(len(tl.tracks))
            tl.tracks.append(track)
        if kden and len(audio_idx) > 1:  # Kdenlive lists audio tracks bottom (A2) to top (A1)
            order = list(range(len(tl.tracks)))
            for a, b in zip(audio_idx, reversed(audio_idx)):
                order[a] = b
            reorder = {old: new for new, old in enumerate(order)}
            tl.tracks = [tl.tracks[i] for i in order]
            index_map = {k: reorder[v] for k, v in index_map.items()}
        for tr in t.findall("transition") + t.findall("multitrack/transition"):
            mp = _props(tr)
            if "internal_added" in mp or mp.get("mlt_service") in ("mix",) and "kdenlive_id" not in mp and kden:
                continue
            a, b = int(_num(mp.get("a_track"), -1)), int(_num(mp.get("b_track"), -1))
            spans = any(x is not None for x in (tr.get("in"), tr.get("out"), mp.get("in"), mp.get("out")))
            if a not in index_map or b not in index_map or not spans or mp.get("always_active") == "1":
                continue  # the always-on compositing between tracks (Shotcut), not a transition the learner placed
            fin, fout = frames(tr.get("in") or mp.get("in")) or 0, frames(tr.get("out") or mp.get("out")) or 0
            raw = mp.get("kdenlive_id") or mp.get("mlt_service") or "transition"
            kind = "wipe" if mp.get("mlt_service") == "luma" and mp.get("resource", "").strip() else _kind(raw)
            tl.trans.append((index_map.get(a, -1), Trans(kind, raw, secs(fin), (fout - fin + 1) / fps,
                                                         index_map.get(b, -1))))
        tl.effects, _ = _mlt_filters(t)
        tl.markers += _mlt_markers(t, tprops, fps)
        return tl

    tops = [el for el in root if el.tag == "tractor" and el.get("id") not in referenced and not is_transition_tractor(el)]
    timelines: list[Timeline] = []
    for t in tops:
        # A wrapper (Kdenlive 23+ project tractor) with one track that is itself a timeline: read that one.
        seen = 0
        while seen < 5:
            tracks = t.findall("track")
            inner = elems.get(tracks[0].get("producer") or "") if len(tracks) == 1 else None
            if inner is None or inner.tag != "tractor" or is_transition_tractor(inner):
                break
            t, seen = inner, seen + 1
        pr = _props(t)
        name = pr.get("kdenlive:clipname") or ("main" if len(tops) == 1 else t.get("title") or t.get("id") or "main")
        timelines.append(timeline_of(t, name))
    if not timelines:
        loose = [el for el in root if el.tag in ("playlist", "producer", "chain")
                 and el.get("id") not in referenced and el.get("id") != "main_bin"]
        if loose:
            tl = Timeline("main")
            for el in loose:
                track = Track()
                if el.tag == "playlist":
                    walk_playlist(el, track)
                else:
                    track.clips.append(clip_of(el, el, 0.0))
                tl.tracks.append(track)
            timelines.append(tl)
    # Kdenlive keeps the project's guides on the bin when the timeline has none of its own.
    bin_ = elems.get("main_bin")
    if bin_ is not None and timelines and not timelines[0].markers:
        timelines[0].markers += _mlt_markers(bin_, _props(bin_), fps)
    p.timelines = timelines
    return p


def _all_black(prod: ET.Element, elems: dict[str, ET.Element]) -> bool:
    def black(el: ET.Element | None) -> bool:
        if el is None:
            return False
        pr = _props(el)
        return (pr.get("mlt_service") in ("color", "colour")
                and pr.get("resource", "").lower() in ("0", "black", "#000000", "#ff000000", "0x000000ff", "#000000ff"))
    if prod.tag == "playlist":
        entries = prod.findall("entry")
        return bool(entries) and all(black(elems.get(e.get("producer") or "")) for e in entries)
    return black(prod)


def _mlt_markers(el: ET.Element, props: dict[str, str], fps: float) -> list[tuple[float, str]]:
    out: list[tuple[float, str]] = []
    for ps in el.findall("properties"):
        if ps.get("name") == "shotcut:markers":
            for m in ps.findall("properties"):
                mp = _props(m)
                fr = _mlt_frames(mp.get("start"), fps)
                if fr is not None:
                    out.append((fr / fps, mp.get("text", "")))
    for k, v in props.items():
        if k.endswith(".guides") and v.strip().startswith("["):
            try:
                guides = json.loads(v)
            except ValueError:
                continue
            for g in guides if isinstance(guides, list) else []:
                if isinstance(g, dict) and "pos" in g:
                    out.append((_num(g.get("pos")) / fps, str(g.get("comment", ""))))
    return out


# ---------------------------------------------------------------- OpenShot (.osp, JSON)

def _openshot(data: bytes, path: Path) -> Project | None:
    try:
        doc = json.loads(data.decode("utf-8", errors="replace"))
    except ValueError:
        return None
    if not isinstance(doc, dict) or not isinstance(doc.get("clips"), list):
        return None
    p = Project("OpenShot")
    fps = doc.get("fps") if isinstance(doc.get("fps"), dict) else {}
    p.fps = _num(fps.get("num"), 0) / (_num(fps.get("den"), 1) or 1)
    p.width, p.height = int(_num(doc.get("width"))), int(_num(doc.get("height")))
    files = {f.get("id"): f for f in doc.get("files") or [] if isinstance(f, dict)}
    p.media = [_basename(str(f.get("path"))) for f in files.values() if f.get("path")]
    layers = sorted({int(_num(lay.get("number"))): lay for lay in doc.get("layers") or [] if isinstance(lay, dict)}.items())
    numbers = [n for n, _ in layers]
    for c in list(doc["clips"]) + list(doc.get("effects") or []):
        if isinstance(c, dict) and int(_num(c.get("layer"))) not in numbers:
            numbers.append(int(_num(c.get("layer"))))
    numbers.sort()
    names = dict(layers)
    tl = Timeline(str(doc.get("name") or "main"))
    by_layer: dict[int, Track] = {}
    for n in numbers:
        lay = names.get(n) or {}
        by_layer[n] = Track("video", str(lay.get("label") or ""))
        tl.tracks.append(by_layer[n])
    for c in doc["clips"]:
        if not isinstance(c, dict):
            continue
        reader = c.get("reader") if isinstance(c.get("reader"), dict) else {}
        src = str(reader.get("path") or (files.get(c.get("file_id")) or {}).get("path") or "")
        start, end = _num(c.get("start")), _num(c.get("end"))
        name = _basename(src) or str(c.get("title") or "clip")
        texts: list[str] = []
        if src.lower().endswith(".svg"):
            texts = _svg_texts(src, path)
            name = "title"
        effects = [(str(e.get("class_name") or e.get("type") or e.get("name") or "effect"), [])
                   for e in c.get("effects") or [] if isinstance(e, dict)]
        by_layer[int(_num(c.get("layer")))].clips.append(Clip(name, _num(c.get("position")), max(0.0, end - start),
                                                              start, texts, effects))
    for e in doc.get("effects") or []:
        if not isinstance(e, dict):
            continue
        reader = e.get("reader") if isinstance(e.get("reader"), dict) else {}
        raw = Path(_basename(str(reader.get("path") or ""))).stem or str(e.get("type") or "transition")
        kind = "dissolve" if "fade" in raw.lower() else "wipe"
        by_layer[int(_num(e.get("layer")))].trans.append(
            Trans(kind, raw, _num(e.get("position")), max(0.0, _num(e.get("end")) - _num(e.get("start")))))
    tl.markers = [(_num(m.get("position")), str(m.get("comment") or m.get("name") or ""))
                  for m in doc.get("markers") or [] if isinstance(m, dict)]
    tl.tracks = [t for t in tl.tracks if t.clips or t.trans]
    p.timelines = [tl]
    return p


def _svg_texts(src: str, project: Path) -> list[str]:
    cands = []
    if src.startswith("@assets/"):
        cands.append(project.parent / (project.stem + "_assets") / src[len("@assets/"):])
    cands += [Path(src), project.parent / src]
    for c in cands:
        try:
            if c.is_file() and c.stat().st_size <= 2_000_000:
                root = parse_xml(c.read_bytes())
                if root is None:
                    return []
                texts = []
                for t in root.iter():
                    if t.tag.rsplit("}", 1)[-1] == "text":
                        s = " ".join(x.strip() for x in t.itertext() if x.strip())
                        if s:
                            texts.append(s)
                return texts
        except (OSError, ValueError):
            continue
    return []


# ---------------------------------------------------------------- FCPXML (Final Cut Pro X, Resolve, Premiere)

def _rt(v: str | None) -> float:
    """FCPXML rational time: '3003/30000s', '5s', '0s'."""
    if not v:
        return 0.0
    m = re.fullmatch(r"\s*(-?\d+)(?:/(\d+))?s?\s*", v)
    if not m:
        return 0.0
    return int(m.group(1)) / (int(m.group(2)) if m.group(2) else 1)


_FCP_CLIPS = ("asset-clip", "clip", "title", "ref-clip", "sync-clip", "mc-clip", "video", "audio", "gap")


def _fcpxml(root: ET.Element) -> Project:
    p = Project("FCPXML" + (f" {root.get('version')}" if root.get("version") else ""))
    formats = {f.get("id"): f for f in root.iter("format")}
    assets: dict[str, str] = {}
    for a in root.iter("asset"):
        src = a.get("src") or next((r.get("src") for r in a.iter("media-rep") if r.get("src")), "")
        assets[a.get("id", "")] = _basename(src or "") or a.get("name", "")
        if src:
            p.media.append(_basename(src))
    named = {e.get("id"): e.get("name", "") for e in root.iter() if e.tag in ("effect", "media") and e.get("id")}
    projects = list(root.iter("project"))
    if not projects:  # a timeline exported on its own: the sequence sits in the root
        projects = [root]
    for proj in projects:
        seq = proj.find("sequence")
        if seq is None:
            continue
        fmt = formats.get(seq.get("format"))
        if fmt is not None and not p.width:
            p.width, p.height = int(_num(fmt.get("width"))), int(_num(fmt.get("height")))
            fd = _rt(fmt.get("frameDuration"))
            p.fps = round(1 / fd, 3) if fd else 0.0
        tl = Timeline(proj.get("name") or seq.get("name") or "main", duration=_rt(seq.get("duration")))
        tracks: dict[str, Track] = {}

        def track(lane: int) -> Track:
            key = f"V{lane + 1}" if lane >= 0 else f"A{-lane}"
            if key not in tracks:
                tracks[key] = Track("video" if lane >= 0 else "audio")
            return tracks[key]

        def clip_name(el: ET.Element) -> tuple[str, list[str]]:
            if el.tag == "title":
                texts = [" ".join(x.strip() for x in t.itertext() if x.strip()) for t in el.findall("text")]
                return "title", [t for t in texts if t]
            if el.get("ref") in assets:
                return assets[el.get("ref")], []
            for ch in el:
                if ch.tag in ("video", "audio", "asset-clip") and ch.get("lane") is None and ch.get("ref") in assets:
                    return assets[ch.get("ref")], []
            return el.get("name") or el.tag, []

        def effects_of(el: ET.Element) -> list[tuple[str, list[tuple[str, str]]]]:
            out = []
            for ch in el:
                if ch.tag in ("filter-video", "filter-audio"):
                    out.append((ch.get("name") or named.get(ch.get("ref"), "") or ch.tag, []))
                elif ch.tag.startswith("adjust-"):
                    out.append((ch.tag, [(k, v) for k, v in ch.attrib.items()]))
            return out

        def spine(container: ET.Element, lane: int, t0: float, local_start: float, depth: int = 0) -> None:
            if depth > 20:
                return
            for el in container:
                at = t0 + _rt(el.get("offset")) - local_start
                if el.tag == "spine":
                    spine(el, int(_num(el.get("lane"), lane)), at, 0.0, depth + 1)
                elif el.tag == "transition":
                    raw = el.get("name") or next((f.get("name") for f in el.iter("filter-video")), "") or "transition"
                    track(lane).trans.append(Trans(_kind(raw), raw, at, _rt(el.get("duration"))))
                elif el.tag in _FCP_CLIPS:
                    attached(el, lane, at, depth)

        def attached(el: ET.Element, lane: int, at: float, depth: int) -> None:
            start = _rt(el.get("start"))
            if el.tag != "gap":
                name, texts = clip_name(el)
                track(lane).clips.append(Clip(name, at, _rt(el.get("duration")), start, texts, effects_of(el)))
            for ch in el:
                if ch.tag in ("marker", "chapter-marker"):
                    tl.markers.append((at + _rt(ch.get("start")) - start, ch.get("value", "")))
                elif ch.tag == "spine" and ch.get("lane") is not None:
                    spine(ch, int(_num(ch.get("lane"))), at + _rt(ch.get("offset")) - start, 0.0, depth + 1)
                elif ch.tag in _FCP_CLIPS and ch.get("lane") is not None:
                    attached(ch, int(_num(ch.get("lane"))), at + _rt(ch.get("offset")) - start, depth + 1)

        main = seq.find("spine")
        if main is not None:
            spine(main, 0, 0.0, _rt(seq.get("tcStart")))
        for key in sorted(tracks, key=lambda k: (k[0] != "V", int(k[1:]))):
            tl.tracks.append(tracks[key])
        p.timelines.append(tl)
    return p


# ---------------------------------------------------------------- Final Cut Pro 7 XML (xmeml)

def _xmeml(root: ET.Element) -> Project:
    p = Project("Final Cut Pro XML")
    files: dict[str, str] = {}
    for f in root.iter("file"):
        name = _basename(f.findtext("pathurl") or "") or (f.findtext("name") or "")
        if f.get("id") and name:
            files[f.get("id")] = name
            p.media.append(name)
    for seq in root.iter("sequence"):
        tb = _num(seq.findtext("rate/timebase"), 30) or 30
        fps = tb * 1000 / 1001 if (seq.findtext("rate/ntsc") or "").upper() == "TRUE" else tb
        if not p.fps:
            p.fps = round(fps, 3)
            sc = seq.find("media/video/format/samplecharacteristics")
            if sc is not None:
                p.width, p.height = int(_num(sc.findtext("width"))), int(_num(sc.findtext("height")))
        tl = Timeline(seq.findtext("name") or "main")
        for kind, tracks in (("video", seq.findall("media/video/track")), ("audio", seq.findall("media/audio/track"))):
            for t in tracks:
                track = Track(kind)
                items = list(t)
                for i, it in enumerate(items):
                    if it.tag not in ("clipitem", "generatoritem", "transitionitem"):
                        continue
                    start, end = _num(it.findtext("start"), -1), _num(it.findtext("end"), -1)
                    if it.tag == "transitionitem":
                        raw = it.findtext("effect/name") or "transition"
                        track.trans.append(Trans(_kind(raw), raw, max(0, start) / fps, max(0, end - start) / fps))
                        continue
                    fin, fout = _num(it.findtext("in")), _num(it.findtext("out"))
                    dur = max(0.0, fout - fin) if fout > fin else max(0.0, end - start)
                    if start < 0:
                        prev = items[i - 1] if i else None
                        start = (end - dur) if end >= 0 else _num(prev.findtext("start")) if prev is not None else 0
                    f = it.find("file")
                    texts = []
                    if it.tag == "generatoritem":
                        name = it.findtext("name") or "generator"
                        for prm in it.iter("parameter"):
                            if prm.findtext("parameterid") in ("str", "text") and (prm.findtext("value") or "").strip():
                                texts.append(prm.findtext("value").strip())
                        if texts:
                            name = "title"
                    else:
                        name = (files.get(f.get("id")) if f is not None else None) or it.findtext("name") or "clip"
                    effects = [(e.findtext("name") or "effect", []) for e in it.findall("filter/effect")]
                    track.clips.append(Clip(name, start / fps, dur / fps, fin / fps, texts, effects))
                tl.tracks.append(track)
        tl.markers = [(_num(m.findtext("in")) / fps, m.findtext("comment") or m.findtext("name") or "")
                      for m in seq.findall("marker")]
        p.timelines.append(tl)
    return p


# ---------------------------------------------------------------- Premiere .prproj (gzip XML, best effort)

_TICKS = 254016000000
_INTRINSIC = {"motion", "opacity", "time remapping", "volume", "channel volume", "panner", "audio levels"}


def _premiere(root: ET.Element) -> Project:
    p = Project("Premiere Pro")
    objs: dict[str, ET.Element] = {}
    for el in root:
        for k in ("ObjectID", "ObjectUID"):
            if el.get(k):
                objs[el.get(k)] = el

    def refs(el: ET.Element, tag: str | None = None) -> list[ET.Element]:
        out = []
        for x in el.iter(tag) if tag else el.iter():
            r = x.get("ObjectRef") or x.get("ObjectURef")
            if r and r in objs:
                out.append(objs[r])
        return out

    def reach(el: ET.Element, want, limit: int = 60) -> list[ET.Element]:
        """Objects reachable from el (breadth first, by reference) that want() accepts."""
        seen, queue, found = {id(el)}, [el], []
        while queue and len(seen) < limit:
            cur = queue.pop(0)
            for o in refs(cur):
                if id(o) in seen:
                    continue
                seen.add(id(o))
                if want(o):
                    found.append(o)
                queue.append(o)
        return found

    for m in root.iter("Media"):
        path = m.findtext("FilePath") or m.findtext("ActualMediaFilePath") or ""
        if path.strip():
            p.media.append(_basename(path))
    for seq in [o for o in root if o.tag == "Sequence"]:
        tl = Timeline(seq.findtext("Name") or seq.findtext(".//Name") or "sequence")
        for grp in refs(seq, "Second"):
            gkind = "video" if grp.tag.startswith("Video") else "audio" if grp.tag.startswith("Audio") else ""
            if not gkind:
                continue
            if gkind == "video" and not p.fps:
                rate = _num(grp.findtext(".//FrameRate"))
                p.fps = round(_TICKS / rate, 3) if rate else 0.0
                rect = (grp.findtext(".//FrameRect") or "").split(",")
                if len(rect) == 4:
                    p.width, p.height = int(_num(rect[2])), int(_num(rect[3]))
            for trk in refs(grp, "Track"):
                track = Track(gkind)
                for item in refs(trk, "TrackItem"):
                    start = _num(item.findtext(".//TrackItem/Start")) / _TICKS
                    end = _num(item.findtext(".//TrackItem/End")) / _TICKS
                    if "Transition" in item.tag:
                        names = [o.findtext(".//MatchName") or o.findtext(".//DisplayName") or ""
                                 for o in reach(item, lambda o: "Transition" in o.tag and o is not item)]
                        raw = next((n for n in names if n), "transition")
                        track.trans.append(Trans(_kind(raw), raw.replace("AE.ADBE ", ""), start, end - start))
                        continue
                    sub = next(iter(refs(item, "SubClip")), None)
                    media = reach(item, lambda o: o.tag == "Media")
                    path = next((m.findtext("FilePath") or m.findtext("ActualMediaFilePath") or "" for m in media), "")
                    name = _basename(path) or (sub.findtext("Name") if sub is not None else "") or "clip"
                    fin = None
                    clip_objs = reach(item, lambda o: o.tag in ("VideoClip", "AudioClip"), 20)
                    if clip_objs and clip_objs[0].findtext(".//InPoint"):
                        fin = _num(clip_objs[0].findtext(".//InPoint")) / _TICKS
                    effects = []
                    for comp in reach(item, lambda o: o.tag.endswith("FilterComponent"), 80):
                        en = comp.findtext(".//DisplayName") or (comp.findtext(".//MatchName") or "").replace("AE.ADBE ", "")
                        if en and en.lower() not in _INTRINSIC and not en.lower().startswith(("motion", "opacity")):
                            effects.append((en, []))
                    track.clips.append(Clip(name, start, max(0.0, end - start), fin, [], effects))
                tl.tracks.append(track)
        p.timelines.append(tl)
    return p


def _premiere_fallback(text: str) -> Project:
    p = Project("Premiere Pro")
    p.media = [_basename(x) for x in re.findall(r"<(?:Actual)?(?:Media)?FilePath>([^<]+)</", text)]
    p.extra = [f"sequence: {n}" for n in re.findall(r"<Sequence\b[^>]*>.*?<Name>([^<]+)</Name>", text, re.S)[:50]]
    return p


# ---------------------------------------------------------------- CMX3600 EDL

_EDL_EVENT = re.compile(r"^\s*(\d{1,6})\s+(\S+)\s+(\S+)\s+(C|D|W\d*|K[BO]?\d*)\s+(\d+)?\s*"
                        r"(\d\d:\d\d:\d\d[:;.]\d\d)\s+(\d\d:\d\d:\d\d[:;.]\d\d)\s+"
                        r"(\d\d:\d\d:\d\d[:;.]\d\d)\s+(\d\d:\d\d:\d\d[:;.]\d\d)\s*$")


def _edl(text: str) -> Project | None:
    drop = re.search(r"(?im)^FCM:\s*DROP", text) is not None
    fps = 30000 / 1001 if drop else 30.0
    base = round(fps)

    def t(s: str) -> float:
        h, m, se, fr = map(int, re.split(r"[:;.]", s))
        return (h * 3600 + m * 60 + se) + fr / base

    title = next(iter(re.findall(r"(?im)^TITLE:\s*(.+?)\s*$", text)), "") or "main"
    events: list[dict] = []
    markers: list[tuple[float, str]] = []
    for line in text.splitlines()[:200000]:
        m = _EDL_EVENT.match(line)
        if m:
            events.append({"num": m.group(1), "reel": m.group(2), "chan": m.group(3).upper(), "type": m.group(4).upper(),
                           "frames": int(m.group(5) or 0), "sin": t(m.group(6)), "sout": t(m.group(7)),
                           "rin": t(m.group(8)), "rout": t(m.group(9)), "names": []})
            continue
        s = line.strip()
        if events and (mm := re.match(r"\*\s*(FROM CLIP NAME|TO CLIP NAME|SOURCE FILE|CLIP NAME)\s*:\s*(.+)$", s, re.I)):
            events[-1]["names"].append((mm.group(1).upper(), mm.group(2).strip()))
        elif mm := re.match(r"\*\s*LOC:\s*(\d\d:\d\d:\d\d[:;.]\d\d)\s+(\S+)?\s*(.*)$", s, re.I):
            markers.append((t(mm.group(1)), mm.group(3).strip()))
    if not events:
        return None
    p = Project("CMX3600 EDL", fps=fps)
    origin = min(e["rin"] for e in events)
    tl = Timeline(title)
    tracks: dict[str, Track] = {}

    def track(key: str) -> Track:
        if key not in tracks:
            tracks[key] = Track("video" if key.startswith("V") else "audio")
        return tracks[key]

    for e in events:
        chan = e["chan"]
        keys = []
        if "V" in chan or chan == "B":
            keys.append("V1")
        if chan == "B" or chan.startswith("A"):
            nums = re.findall(r"\d+", chan) or (["1", "2"] if chan.startswith("AA") else ["1"])
            keys += [f"A{n}" for n in nums]
        names = dict(e["names"])
        name = names.get("TO CLIP NAME") or names.get("FROM CLIP NAME") or names.get("CLIP NAME") or ""
        name = _basename(names.get("SOURCE FILE", "")) or name or ("black" if e["reel"] in ("BL", "BLK") else e["reel"])
        if name != "black" and e["sout"] > e["sin"]:
            p.media.append(name)
        for k in keys:
            if e["type"] != "C" and e["frames"]:
                raw = "dissolve" if e["type"] == "D" else f"wipe {e['type']}" if e["type"].startswith("W") else "key"
                track(k).trans.append(Trans(_kind(raw), e["type"], e["rin"] - origin, e["frames"] / base))
                if e["sin"] == e["sout"]:
                    continue
            if e["sout"] > e["sin"]:
                track(k).clips.append(Clip(name, e["rin"] - origin, e["sout"] - e["sin"], e["sin"]))
    for k in sorted(tracks, key=lambda k: (k[0] != "V", int(k[1:]))):
        tl.tracks.append(tracks[k])
    tl.markers = [(m - origin, s) for m, s in markers]
    p.timelines.append(tl)
    p.extra = [f"event {e['num']}: reel {e['reel']}, {e['chan']}, {e['type']}"
               + (f" {e['frames']}" if e['frames'] else "") for e in events[:2000]]
    return p


# ---------------------------------------------------------------- entry point

def is_video_project(path: str | os.PathLike) -> bool:
    return os.fspath(path).lower().rstrip("/\\").endswith(EXTS)


def view(path: str | os.PathLike) -> str:
    """The text view of a video-editor project / timeline (see the module doc), "" when unreadable."""
    try:
        return _view(Path(path))
    except Exception:  # noqa: BLE001 - a check must never crash on a learner's file
        return ""


def _view(path: Path) -> str:
    if path.is_dir():
        if path.suffix.lower() != ".fcpxmld":
            return ""
        path = path / "Info.fcpxml"
    ext = path.suffix.lower()
    data = _read(path)
    if not data:
        return ""
    proj: Project | None = None
    if ext == ".osp":
        proj = _openshot(data, path)
    elif ext == ".edl":
        proj = _edl(data.decode("utf-8", errors="replace"))
    else:
        root = parse_xml(data)
        if root is None:
            if ext == ".prproj":
                proj = _premiere_fallback(data.decode("utf-8", errors="replace"))
        elif root.tag == "mlt":
            proj = _mlt(root, ext)
        elif root.tag == "fcpxml":
            proj = _fcpxml(root)
        elif root.tag == "xmeml":
            proj = _xmeml(root)
        elif root.tag == "PremiereData":
            proj = _premiere(root)
    return render(proj) if proj else ""
