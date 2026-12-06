"""server.checks.app_files: the registry routes each app file to its reader, and a file no reader can read is read as
before."""
from __future__ import annotations

from server.checks import app_files
from server.checks.evaluator import read_for_scan


def test_every_reader_is_registered():
    assert {"godot", "unity", "xcode", "video_project", "media", "psd"} <= set(app_files.READERS)
    for f, name in [("a/main.tscn", "godot"), ("Assets/Main.unity", "unity"), ("A.xcodeproj/project.pbxproj", "xcode"),
                    ("cut.mlt", "video_project"), ("out.mp4", "media"), ("poster.psd", "psd")]:
        assert app_files.reader_for(f)[0] == name, f
    assert app_files.reader_for("main.py") is None


def test_unreadable_binary_reads_as_before(tmp_path):
    p = tmp_path / "data.mat"  # a MATLAB file, not a Unity material
    p.write_bytes(b"MATLAB 5.0 MAT-file\x00\x01\x02 binary")
    assert app_files.scan_text(p) is None
    assert "MATLAB 5.0" in read_for_scan(p)


def test_state_files():
    assert app_files.is_state_file("docker-state.txt") and app_files.is_state_file("sub/figma-state.txt")
    assert not app_files.is_state_file("notes.txt")
