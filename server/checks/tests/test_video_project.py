"""server.checks.video_project: a video editor's saved project / exported timeline as the checks read it. Fixtures
under fixtures/video follow what Shotcut 24.06, Kdenlive 23.08, OpenShot 3.1, Final Cut Pro (FCPXML 1.11), Resolve
(FCPXML 1.10 bundle, CMX3600 EDL) and Premiere (Final Cut Pro XML export, .prproj) write. The live tests make real MLT
files with melt when it is installed."""
from __future__ import annotations

import gzip
import re
import shutil
import subprocess
from pathlib import Path

import pytest

from server.checks import video_project as vp

FIX = Path(__file__).parent / "fixtures" / "video"


def _has(view: str, *patterns: str) -> None:
    for pat in patterns:
        assert re.search(pat, view, re.M), f"{pat!r} not in view:\n{view}"


def test_time_format():
    assert vp.tc(0) == "00:00:00.000"
    assert vp.tc(12.5) == "00:00:12.500"
    assert vp.tc(3723.0456) == "01:02:03.046"
    assert vp.tc(-1) == "00:00:00.000"
    assert vp.fps_text(30000 / 1001) == "29.97"
    assert vp.fps_text(24000 / 1001) == "23.976"
    assert vp.fps_text(25.0) == "25"


def test_shotcut():
    v = vp.view(FIX / "shotcut.mlt")
    assert v.splitlines()[:2] == ["format: Shotcut (MLT)", "project: 1920x1080, 30 fps"]
    _has(v,
         r"^media: intro\.mp4$", r"^media: song\.mp3$",
         r"^timeline main: 2 video tracks, 1 audio track, duration 00:00:12\.500$",
         r"^track V1: video, 2 clips$",
         r"^clip V1 #1: intro\.mp4, in 00:00:00\.000, out 00:00:04\.000, at 00:00:00\.000, duration 00:00:04\.000$",
         r"^effect on clip V1 #1: brightness$",
         r"^effect setting on clip V1 #1: brightness level = 1\.5$",
         r"^clip V1 #2: beach\.mov, in 00:00:02\.000, out 00:00:09\.500, at 00:00:05\.000, duration 00:00:07\.500$",
         r"^transition V1: dissolve 00:00:01\.000 between clip 1 and 2 \(lumaMix\)$",
         r'^track V2: video, 1 clip, name "Titles"$',
         r"^clip V2 #1: title, .*at 00:00:01\.000, duration 00:00:03\.000$",
         r'^title "Hello world" on clip V2 #1$',
         r"^track A1: audio, 1 clip$",
         r"^effect on track A1: audioGain \(volume\)$",
         r"^effect setting on track A1: audioGain level = -6$",
         r"^effect on timeline: frei0r\.cartoon$",
         r'^marker 00:00:03\.000 "Cut here"$')
    # the background track and Shotcut's always-on track compositing are not the learner's
    assert "black" not in v and "cairoblend" not in v and "qtblend" not in v
    assert "/Users/sam" not in v  # basenames only


def test_kdenlive():
    v = vp.view(FIX / "kdenlive.kdenlive")
    _has(v,
         r"^format: Kdenlive \(MLT\)$", r"^project: 1920x1080, 25 fps$",
         r"^timeline Sequence 1: 2 video tracks, 2 audio tracks, duration 00:00:12\.000$",
         r"^clip V1 #1: intro\.mp4, in 00:00:00\.000, out 00:00:04\.000, at 00:00:00\.000",
         r"^effect on clip V1 #1: avfilter\.hflip$",
         r"^clip V1 #2: waves\.mp4, in 00:00:09\.000, out 00:00:18\.000, at 00:00:03\.000, duration 00:00:09\.000$",
         r"^transition V1: dissolve 00:00:01\.000 between clip 1 and 2$",
         r'^title "Our trip / to the sea" on clip V2 #1$',
         r'^track A1: audio, 1 clip, name "Dialog"$',  # Kdenlive saves A2 before A1
         r'^track A2: audio, 0 clips, name "Music"$',
         r"^transition V2 over V1: composite 00:00:02\.000 at 00:00:01\.000 \(qtblend\)$",
         r'^marker 00:00:03\.000 "Cut here"$', r'^marker 00:00:11\.000 "End"$')
    assert "internal" not in v and "black" not in v and "volume" not in v


def test_openshot():
    v = vp.view(FIX / "openshot.osp")
    _has(v,
         r"^format: OpenShot$", r"^project: 1920x1080, 30 fps$",
         r"^timeline main: 2 video tracks, 0 audio tracks, duration 00:00:11\.500$",
         r"^clip V1 #1: intro\.mp4, in 00:00:00\.000, out 00:00:05\.000, at 00:00:00\.000, duration 00:00:05\.000$",
         r"^effect on clip V1 #1: Brightness$",
         r"^clip V1 #2: beach\.mov, in 00:00:02\.000, out 00:00:09\.500, at 00:00:04\.000",
         r"^transition V1: dissolve 00:00:01\.000 between clip 1 and 2 \(fade\)$",
         r'^track V2: video, 1 clip, name "Titles"$',
         r'^title "Summer 2026" on clip V2 #1$',  # read from the title's SVG in <project>_assets
         r"^marker 00:00:03\.000$")
    assert "track V3" not in v  # an empty OpenShot track is not listed


def test_fcpxml_final_cut():
    v = vp.view(FIX / "finalcut.fcpxml")
    _has(v,
         r"^format: FCPXML 1\.11$", r"^project: 1920x1080, 29\.97 fps$",
         r"^media: intro\.mp4$",  # file:// URL decoded to the basename
         r"^timeline Trip Edit: 2 video tracks, 1 audio track, duration 00:00:12\.045$",
         r"^clip V1 #1: intro\.mp4, in 00:00:00\.000, out 00:00:05\.005, at 00:00:00\.000, duration 00:00:05\.005$",
         r"^effect setting on clip V1 #1: adjust-volume amount = -6dB$",
         r"^clip V1 #2: beach\.mov, in 00:00:02\.002, .*at 00:00:04\.50[45], duration 00:00:07\.50[78]$",
         r"^effect on clip V1 #2: Gaussian Blur$",
         r"^transition V1: dissolve 00:00:01\.001 between clip 1 and 2 \(Cross Dissolve\)$",
         r"^clip V2 #1: title, .*at 00:00:01\.001, duration 00:00:03\.003$",  # connected: parent time mapped
         r'^title "Hello world" on clip V2 #1$',
         r"^clip A1 #1: song\.m4a, ",
         r'^marker 00:00:03\.003 "Cut here"$')


@pytest.mark.parametrize("name", ["bundle.fcpxmld", "bundle.fcpxmld/Info.fcpxml"])
def test_fcpxml_bundle_and_resolve_timecode_start(name):
    v = vp.view(FIX / name)
    _has(v, r"^format: FCPXML 1\.10$", r"^project: 1920x1080, 25 fps$",
         r"^timeline Timeline 1 \(Resolve\): 2 video tracks, 0 audio tracks, duration 00:00:10\.000$",
         r"^clip V1 #1: clip_a\.mov, in 00:00:00\.000, out 00:00:05\.000, at 00:00:00\.000",  # tcStart 01:00:00:00
         r"^clip V2 #1: title, .*at 00:00:05\.000",  # a title connected to a gap
         r'^title "The End" on clip V2 #1$')
    assert "Gap" not in v


def test_final_cut_pro_7_xml_from_premiere():
    v = vp.view(FIX / "premiere_export.xml")
    _has(v, r"^format: Final Cut Pro XML$", r"^project: 1920x1080, 30 fps$",
         r"^timeline Main Edit: 2 video tracks, 1 audio track, duration 00:00:12\.000$",
         r"^clip V1 #1: intro\.mp4, in 00:00:00\.000, out 00:00:05\.000, at 00:00:00\.000",
         r"^effect on clip V1 #1: Gaussian Blur$",
         r"^clip V1 #2: beach\.mov, in 00:00:02\.000, out 00:00:09\.000, at 00:00:05\.000",
         r"^transition V1: dissolve 00:00:01\.000 between clip 1 and 2 \(Cross Dissolve\)$",
         r'^title "Hello world" on clip V2 #1$',
         r"^clip A1 #1: intro\.mp4, ",  # <file id="file-1"/> refers back to the full definition
         r'^marker 00:00:03\.000 "Cut here"$')


def test_premiere_prproj_is_gzip_xml(tmp_path):
    p = tmp_path / "Trip.prproj"
    p.write_bytes(gzip.compress((FIX / "premiere_prproj.xml").read_bytes()))
    v = vp.view(p)
    _has(v, r"^format: Premiere Pro$", r"^project: 1920x1080, 29\.97 fps$",
         r"^media: intro\.mp4$", r"^media: beach\.mov$",  # Windows paths, basenames
         r"^timeline Sequence 01: 2 video tracks, 1 audio track, duration 00:00:12\.500$",
         r"^clip V1 #1: intro\.mp4, in 00:00:00\.000, out 00:00:05\.000, at 00:00:00\.000",
         r"^effect on clip V1 #1: Gaussian Blur$",
         r"^clip V1 #2: beach\.mov, in 00:00:02\.000, out 00:00:09\.500, at 00:00:05\.000",
         r"^transition V1: dissolve 00:00:01\.000 between clip 1 and 2",
         r"^track V2: video, 0 clips$", r"^clip A1 #1: intro\.mp4, ")
    assert "Motion" not in v  # intrinsic components are not effects the learner added


def test_premiere_unparsable_falls_back_to_media_list(tmp_path):
    text = (FIX / "premiere_prproj.xml").read_text()[:-200]  # cut short: not well-formed any more
    p = tmp_path / "cut.prproj"
    p.write_bytes(gzip.compress(text.encode()))
    v = vp.view(p)
    _has(v, r"^format: Premiere Pro$", r"^media: intro\.mp4$", r"^sequence: Sequence 01$")


def test_edl():
    v = vp.view(FIX / "resolve.edl")
    _has(v, r"^format: CMX3600 EDL$", r"^project: 30 fps$",
         r"^timeline Timeline 1: 1 video track, 1 audio track, duration 00:00:13\.500$",
         r"^clip V1 #1: intro\.mp4, in 00:00:00\.000, out 00:00:05\.000, at 00:00:00\.000",  # record 01:00:00:00 = 0
         r"^clip V1 #2: beach\.mov, in 00:00:02\.000, out 00:00:09\.500, at 00:00:05\.000",
         r"^clip V1 #3: black, ",
         r"^transition V1: dissolve 00:00:01\.000 between clip 1 and 2 \(D\)$",
         r"^clip A1 #1: song\.wav, ",
         r'^marker 00:00:03\.000 "Cut here"$',
         r"^event 002: reel AX, V, D 30$")
    assert "media: AX" not in v


def test_drop_frame_edl(tmp_path):
    p = tmp_path / "df.edl"
    p.write_text("TITLE: DF\nFCM: DROP FRAME\n\n001  AX V C 00:00:00;00 00:00:01;00 00:00:00;00 00:00:01;00\n")
    _has(vp.view(p), r"^project: 29\.97 fps$", r"^clip V1 #1: AX, ")


def test_entities_and_dtds_are_refused(tmp_path):
    laughs = ('<?xml version="1.0"?>\n<!DOCTYPE mlt [\n <!ENTITY a "aaaaaaaaaa">\n <!ENTITY b "&a;&a;&a;&a;&a;&a;">\n'
              ' <!ENTITY c "&b;&b;&b;&b;&b;&b;">\n]>\n<mlt><producer id="p"><property name="resource">&c;</property>'
              '</producer></mlt>\n')
    p = tmp_path / "bomb.mlt"
    p.write_text(laughs)
    assert vp.view(p) == ""
    ext = tmp_path / "ext.fcpxml"
    ext.write_text('<?xml version="1.0"?>\n<!DOCTYPE fcpxml SYSTEM "file:///etc/passwd">\n<fcpxml version="1.10"/>\n')
    assert vp.view(ext) == ""
    assert vp.parse_xml(laughs) is None
    # the bare DOCTYPE every FCPXML / xmeml file starts with is fine
    assert vp.parse_xml('<!DOCTYPE fcpxml>\n<fcpxml version="1.11"/>') is not None


def test_size_cap(tmp_path, monkeypatch):
    p = tmp_path / "big.mlt"
    p.write_bytes((FIX / "shotcut.mlt").read_bytes())
    assert vp.view(p)
    monkeypatch.setattr(vp, "MAX_BYTES", 1000)
    assert vp.view(p) == ""
    gz = tmp_path / "bomb.prproj"  # small on disk, over the cap once inflated
    gz.write_bytes(gzip.compress(b"<PremiereData>" + b" " * 5000 + b"</PremiereData>"))
    assert gz.stat().st_size < 1000
    assert vp.view(gz) == ""


@pytest.mark.parametrize("name,data", [
    ("x.mlt", b"\x00\x01garbage"), ("x.mlt", b"<mlt><unclosed>"), ("x.osp", b"{not json"),
    ("x.osp", b'{"clips": [1, {"layer": "x"}], "effects": [null]}'), ("x.fcpxml", b"<other/>"),
    ("x.prproj", b"\x1f\x8b\x08\x00broken"), ("x.edl", b"just words\n"), ("x.kdenlive", b""),
])
def test_unreadable_is_empty_never_raises(tmp_path, name, data):
    p = tmp_path / name
    p.write_bytes(data)
    assert vp.view(p) == "" or vp.view(p).startswith("format:")
    assert vp.view(tmp_path / "missing.mlt") == ""
    assert vp.view(tmp_path) == ""  # a folder that is not an .fcpxmld bundle


def test_is_video_project():
    assert vp.is_video_project("a/Trip.KDENLIVE") and vp.is_video_project("x.fcpxmld/")
    assert not vp.is_video_project("notes.txt")


# ---------------------------------------------------------------- live: real files from melt (Shotcut's engine)

MELT = shutil.which("melt")
FFMPEG = shutil.which("ffmpeg")
live = pytest.mark.skipif(not (MELT and FFMPEG), reason="melt and ffmpeg not installed")


def _run(*args, cwd):
    subprocess.run(args, cwd=cwd, check=True, capture_output=True, timeout=120)


@pytest.mark.skipif(not MELT, reason="melt not installed")
def test_live_melt_colour_clip(tmp_path):
    _run(MELT, "colour:red", "out=49", "-consumer", "xml:one.mlt", cwd=tmp_path)
    v = vp.view(tmp_path / "one.mlt")
    _has(v, r"^format: MLT$", r"^project: \d+x\d+, 25 fps$",
         r"^timeline main: 1 video track, 0 audio tracks, duration 00:00:02\.000$",
         r"^clip V1 #1: color red, in 00:00:00\.000, out 00:00:02\.000, at 00:00:00\.000, duration 00:00:02\.000$")


@pytest.fixture(scope="module")
def clips(tmp_path_factory):
    d = tmp_path_factory.mktemp("clips")
    _run(FFMPEG, "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=25", "-f", "lavfi", "-i",
         "sine", "-t", "2", "-c:v", "libx264", "-c:a", "aac", "a.mp4", cwd=d)
    _run(FFMPEG, "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=25", "-t", "3",
         "-c:v", "libx264", "b.mp4", cwd=d)
    return d


@live
def test_live_melt_two_clips_with_luma_transition(clips):
    _run(MELT, "a.mp4", "out=49", "b.mp4", "-mix", "12", "-mixer", "luma", "-consumer", "xml:two.mlt", cwd=clips)
    v = vp.view(clips / "two.mlt")
    _has(v, r"^project: 640x360, 25 fps$", r"^media: a\.mp4$", r"^media: b\.mp4$",
         r"^timeline main: 1 video track, 0 audio tracks, duration 00:00:04\.520$",  # 50 + 75 - 13 frames
         r"^clip V1 #1: a\.mp4, in 00:00:00\.000, out 00:00:01\.520, at 00:00:00\.000",
         r"^clip V1 #2: b\.mp4, in 00:00:00\.480, out 00:00:03\.000, at 00:00:02\.000",
         r"^transition V1: dissolve 00:00:00\.480 between clip 1 and 2 \(luma\)$")


@live
def test_live_melt_tracks_filters_text_clock_time(clips):
    _run(MELT, "a.mp4", "out=49", "-attach-clip", "brightness", "level=1.5", "b.mp4", "-attach-clip", "dynamictext",
         "argument=Hello world", "-track", "-blank", "24", "colour:blue", "out=24",
         "-transition", "composite", "in=25", "out=49", "a_track=0", "b_track=1",
         "-consumer", "xml:multi.mlt", "time_format=clock", cwd=clips)
    assert "00:00:01.960" in (clips / "multi.mlt").read_text()  # really saved as clock time
    v = vp.view(clips / "multi.mlt")
    _has(v, r"^timeline main: 2 video tracks, 0 audio tracks, duration 00:00:05\.000$",
         r"^clip V1 #1: a\.mp4, in 00:00:00\.000, out 00:00:02\.000",
         r"^effect setting on clip V1 #1: brightness level = 1\.5$",
         r'^title "Hello world" on clip V1 #2$',
         r"^clip V2 #1: color blue, in 00:00:00\.000, out 00:00:01\.000, at 00:00:01\.000",
         r"^transition V2 over V1: composite 00:00:01\.000 at 00:00:01\.000$")


@live
def test_live_melt_renders_the_project_media_view_reads_it(clips):
    _run(MELT, "a.mp4", "out=49", "b.mp4", "-mix", "12", "-mixer", "luma", "-consumer", "xml:two.mlt", cwd=clips)
    _run(MELT, "two.mlt", "-consumer", "avformat:out.mp4", "vcodec=libx264", "acodec=aac", "-silent", cwd=clips)
    from server.checks import media
    _has(media.view(clips / "out.mp4"), r"^video: \d+x\d+, h264 \(avc1\), 25 fps, duration 00:00:04\.[45]\d\d$")
