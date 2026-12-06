"""server.checks.media: an exported .mp4 / .mov / .m4v as the checks read it. The box-tree parser is tested on
hand-built files (no ffmpeg needed) and, when ffmpeg / ffprobe are installed, on real exports compared with ffprobe."""
from __future__ import annotations

import json
import shutil
import struct
import subprocess

import pytest

from server.checks import media


def box(typ: bytes, *payload: bytes) -> bytes:
    body = b"".join(payload)
    return struct.pack(">I4s", 8 + len(body), typ) + body


def big_box(typ: bytes, body: bytes) -> bytes:
    """A box written with the 64-bit size form (size == 1, then largesize)."""
    return struct.pack(">I4sQ", 1, typ, 16 + len(body)) + body


def full(typ: bytes, version: int, body: bytes) -> bytes:
    return box(typ, bytes([version, 0, 0, 0]), body)


def mvhd(ts: int, dur: int, v1: bool = False) -> bytes:
    if v1:
        return full(b"mvhd", 1, struct.pack(">QQIQ", 0, 0, ts, dur) + b"\0" * 80)
    return full(b"mvhd", 0, struct.pack(">IIII", 0, 0, ts, dur) + b"\0" * 80)


def tkhd(dur: int, w: int = 0, h: int = 0, v1: bool = False) -> bytes:
    head = struct.pack(">QQIIQ", 0, 0, 1, 0, dur) if v1 else struct.pack(">IIIII", 0, 0, 1, 0, dur)
    return full(b"tkhd", 1 if v1 else 0, head + b"\0" * 16 + b"\0" * 36 + struct.pack(">II", w << 16, h << 16))


def mdhd(ts: int, dur: int, v1: bool = False) -> bytes:
    if v1:
        return full(b"mdhd", 1, struct.pack(">QQIQ", 0, 0, ts, dur) + b"\0" * 4)
    return full(b"mdhd", 0, struct.pack(">IIII", 0, 0, ts, dur) + b"\0" * 4)


def hdlr(kind: bytes) -> bytes:
    return full(b"hdlr", 0, b"\0" * 4 + kind + b"\0" * 12 + b"Handler\0")


def visual_entry(fourcc: bytes, w: int, h: int) -> bytes:
    return box(fourcc, b"\0" * 6 + struct.pack(">H", 1) + b"\0" * 16 + struct.pack(">HH", w, h) + b"\0" * 50)


def sound_entry(fourcc: bytes, channels: int, rate: int) -> bytes:
    return box(fourcc, b"\0" * 6 + struct.pack(">H", 1) + b"\0" * 8 + struct.pack(">HHHHI", channels, 16, 0, 0, rate << 16))


def stbl(entry: bytes, stts: list[tuple[int, int]]) -> bytes:
    sd = full(b"stsd", 0, struct.pack(">I", 1) + entry)
    st = full(b"stts", 0, struct.pack(">I", len(stts)) + b"".join(struct.pack(">II", c, d) for c, d in stts))
    return box(b"stbl", sd, st)


def trak(kind: bytes, entry: bytes, ts: int, dur: int, stts, movie_dur: int, w=0, h=0, v1=False) -> bytes:
    return box(b"trak", tkhd(movie_dur, w, h, v1),
               box(b"mdia", mdhd(ts, dur, v1), hdlr(kind), box(b"minf", stbl(entry, stts))))


def movie(fast: bool = False, v1: bool = False, big_mdat: bool = False, brand: bytes = b"isom") -> bytes:
    ftyp = box(b"ftyp", brand, struct.pack(">I", 512), b"isomiso2avc1mp41")
    video = trak(b"vide", visual_entry(b"avc1", 1920, 1080), 15360, 15360 * 12 + 7680, [(375, 512)], 12500,
                 1920, 1080, v1)  # 375 frames of 512 / 15360 s: 30 fps, 12.5 s
    audio = trak(b"soun", sound_entry(b"mp4a", 2, 48000), 48000, 600000, [(586, 1024)], 12500, v1=v1)
    moov = box(b"moov", mvhd(1000, 12500, v1), video, audio)
    payload = b"\0" * 4096
    mdat = big_box(b"mdat", payload) if big_mdat else box(b"mdat", payload)
    return ftyp + (moov + mdat if fast else box(b"free") + mdat + moov)


def test_hand_built_mp4_moov_at_end(tmp_path):
    p = tmp_path / "export.mp4"
    p.write_bytes(movie())
    assert media.view(p).splitlines() == [
        "file: mp4, duration 00:00:12.500 (12.5 s), 2 tracks",
        "video: 1920x1080, h264 (avc1), 30 fps, duration 00:00:12.500",
        "audio: aac (mp4a), 2 channels, 48000 Hz, duration 00:00:12.500",
    ]


def test_fast_start_64bit_sizes_and_version1_boxes(tmp_path):
    p = tmp_path / "web.mp4"
    p.write_bytes(movie(fast=True, v1=True, big_mdat=True))
    v = media.view(p)
    assert v.startswith("file: mp4, duration 00:00:12.500 (12.5 s), 2 tracks, fast start\n")
    assert "video: 1920x1080, h264 (avc1), 30 fps, duration 00:00:12.500" in v


def test_quicktime_brand_reads_as_mov(tmp_path):
    p = tmp_path / "clip.mov"
    p.write_bytes(movie(brand=b"qt  "))
    assert media.view(p).startswith("file: mov, ")


@pytest.mark.parametrize("cut", [0, 7, 40, 200, -30])
def test_truncated_or_garbage_is_empty(tmp_path, cut):
    data = movie()  # moov at the end: any cut loses it
    p = tmp_path / "cut.mp4"
    p.write_bytes(data[:cut] if cut >= 0 else data[:cut])
    assert media.view(p) == ""


def test_garbage_and_missing(tmp_path):
    p = tmp_path / "x.mp4"
    p.write_bytes(b"this is not a video at all, just text pretending" * 100)
    assert media.view(p) == ""
    p.write_bytes(struct.pack(">I4s", 0xFFFFFFF0, b"moov") + b"\0" * 100)  # size past the end of the file
    assert media.view(p) == ""
    p.write_bytes(struct.pack(">I4s", 3, b"ftyp") + b"\0" * 100)  # size smaller than a header
    assert media.view(p) == ""
    assert media.view(tmp_path / "missing.mp4") == ""
    assert media.view(tmp_path) == ""


def test_huge_mdat_is_skipped_not_read(tmp_path):
    """A 64-bit mdat claiming 6 GB before the moov: the parser seeks (sparse file), it never reads it."""
    p = tmp_path / "huge.mp4"
    data = movie(fast=True)
    gap = 6 * 1024 ** 3
    with open(p, "wb") as f:
        f.write(data[:data.index(b"moov") - 4])
        f.write(struct.pack(">I4sQ", 1, b"mdat", 16 + gap))
        f.seek(gap, 1)
        f.write(data[data.index(b"moov") - 4:data.index(b"mdat") - 4])
    assert media.view(p).startswith("file: mp4, duration 00:00:12.500 (12.5 s), 2 tracks\n")


# ---------------------------------------------------------------- live: real exports from ffmpeg

FFMPEG, FFPROBE = shutil.which("ffmpeg"), shutil.which("ffprobe")
live = pytest.mark.skipif(not (FFMPEG and FFPROBE), reason="ffmpeg not installed")


def _ffmpeg(tmp_path, name, *args):
    out = tmp_path / name
    subprocess.run([FFMPEG, "-loglevel", "error", "-y", *args, str(out)], check=True, capture_output=True, timeout=120)
    return out


def _probe(path):
    r = subprocess.run([FFPROBE, "-v", "error", "-show_streams", "-show_format", "-of", "json", str(path)],
                       check=True, capture_output=True, text=True, timeout=60)
    return json.loads(r.stdout)


@live
@pytest.mark.parametrize("faststart", [False, True])
def test_live_h264_aac_mp4(tmp_path, faststart):
    extra = ["-movflags", "+faststart"] if faststart else []
    p = _ffmpeg(tmp_path, "x.mp4", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=25", "-f", "lavfi", "-i", "sine",
                "-t", "2", "-c:v", "libx264", "-c:a", "aac", *extra)
    lines = media.view(p).splitlines()
    assert lines == [
        "file: mp4, duration 00:00:02.000 (2 s), 2 tracks" + (", fast start" if faststart else ""),
        "video: 640x360, h264 (avc1), 25 fps, duration 00:00:02.000",
        "audio: aac (mp4a), 1 channel, 44100 Hz, duration 00:00:02.000",
    ]
    probe = _probe(p)
    assert abs(float(probe["format"]["duration"]) - 2.0) < 0.001


@live
def test_live_mov_ntsc_rate_pcm(tmp_path):
    p = _ffmpeg(tmp_path, "q.mov", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=30000/1001", "-f", "lavfi", "-i",
                "sine=sample_rate=48000", "-t", "1.5", "-c:v", "mpeg4", "-c:a", "pcm_s16le")
    v = media.view(p)
    assert v.startswith("file: mov, duration 00:00:01.50")
    assert "video: 320x240, mpeg4 (mp4v), 29.97 fps" in v
    assert "audio: pcm (sowt), 1 channel, 48000 Hz" in v
    streams = {s["codec_type"]: s for s in _probe(p)["streams"]}
    assert streams["video"]["codec_tag_string"] in v and streams["audio"]["codec_tag_string"] in v


@live
def test_live_matches_ffprobe_for_several_exports(tmp_path):
    cases = [("h264_1080.mp4", ["-f", "lavfi", "-i", "testsrc=size=1920x1080:rate=30", "-t", "1", "-c:v", "libx264"]),
             ("m4v.m4v", ["-f", "lavfi", "-i", "testsrc=size=1280x720:rate=24", "-t", "1", "-c:v", "libx264"])]
    for name, args in cases:
        p = _ffmpeg(tmp_path, name, *args)
        s = _probe(p)["streams"][0]
        num, den = map(int, s["r_frame_rate"].split("/"))
        v = media.view(p)
        assert f"video: {s['width']}x{s['height']}, h264 ({s['codec_tag_string']}), {num // den} fps" in v, v


@live
def test_live_fragmented_mp4(tmp_path):
    p = _ffmpeg(tmp_path, "frag.mp4", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=25", "-t", "1",
                "-c:v", "libx264", "-movflags", "frag_keyframe+empty_moov")
    v = media.view(p)
    assert v.startswith("file: mp4, fragmented, 1 track")
    assert "video: 320x240, h264 (avc1)" in v


@live
def test_live_truncated_export_is_empty(tmp_path):
    p = _ffmpeg(tmp_path, "t.mp4", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=25", "-t", "1", "-c:v", "libx264")
    data = p.read_bytes()
    p.write_bytes(data[: len(data) // 2])  # an export cut off mid-write: no index yet
    assert media.view(p) == ""
