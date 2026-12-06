"""server.checks.godot: a Godot project's saved scenes and settings as the checks read them. Fixtures follow what
Godot 4.3 (format=3) and Godot 3.5 (format=2) write."""
from __future__ import annotations

from server.checks import evaluate_step, godot
from server.checks.evaluator import RunContext, read_for_scan

MAIN_TSCN = '''[gd_scene load_steps=5 format=3 uid="uid://c4l3qk2b8x1yd"]

[ext_resource type="Script" path="res://player.gd" id="1_x7k2p"]
[ext_resource type="Texture2D" uid="uid://b0vn3ljk1qf8x" path="res://icon.svg" id="2_m3q1a"]
[ext_resource type="PackedScene" uid="uid://dq2l5" path="res://enemy.tscn" id="3_en"]

[sub_resource type="RectangleShape2D" id="RectangleShape2D_ab12c"]
size = Vector2(32, 48)

[node name="Main" type="Node2D"]

[node name="Player" type="CharacterBody2D" parent="." groups=["players"]]
position = Vector2(100, 200)
script = ExtResource("1_x7k2p")
speed = 300.0

[node name="Sprite2D" type="Sprite2D" parent="Player"]
texture = ExtResource("2_m3q1a")

[node name="CollisionShape2D" type="CollisionShape2D" parent="Player"]
shape = SubResource("RectangleShape2D_ab12c")

[node name="Enemy" parent="." instance=ExtResource("3_en")]
position = Vector2(400, 200)

[node name="Button" type="Button" parent="."]
offset_right = 8.0
text = "Start
again"

[connection signal="pressed" from="Button" to="." method="_on_button_pressed"]
[connection signal="body_entered" from="Player/Area" to="Player" method="_on_hit"]
'''

GODOT3 = '''[gd_scene load_steps=3 format=2]

[ext_resource path="res://Player.gd" type="Script" id=1]

[node name="World" type="Spatial"]

[node name="Player" type="KinematicBody" parent="."]
script = ExtResource( 1 )
'''

PROJECT = '''; Engine configuration file.
config_version=5

[application]

config/name="Dodge the Creeps"
run/main_scene="res://main.tscn"
config/features=PackedStringArray("4.3", "Forward Plus")

[autoload]

Global="*res://global.gd"

[display]

window/size/viewport_width=480

[input]

jump={
"deadzone": 0.5,
"events": [Object(InputEventKey,"resource_local_to_scene":false,"physical_keycode":32,"key_label":0,"unicode":32)]
}
'''


def test_scene_tree_resolved():
    v = godot.scene_view(MAIN_TSCN, "main.tscn")
    lines = v.splitlines()
    assert lines[0] == "scene main.tscn (root Main: Node2D)"
    for want in ["node Main: Node2D", "node Main/Player: CharacterBody2D", "Main/Player.position = Vector2(100, 200)",
                 "Main/Player.script = res://player.gd", "node Main/Player/Sprite2D: Sprite2D",
                 "Main/Player/Sprite2D.texture = res://icon.svg",
                 "Main/Player/CollisionShape2D.shape = RectangleShape2D RectangleShape2D_ab12c",
                 "node Main/Enemy: instance of res://enemy.tscn", "Main/Enemy.position = Vector2(400, 200)",
                 'Main/Player.groups = ["players"]',
                 "connection Main/Button.pressed -> Main._on_button_pressed",
                 "connection Main/Player/Area.body_entered -> Main/Player._on_hit",
                 "resource RectangleShape2D_ab12c: RectangleShape2D", "RectangleShape2D_ab12c.size = Vector2(32, 48)"]:
        assert want in lines, want
    assert 'Main/Button.text = "Start\nagain"' in v  # a multi-line string stays one property


def test_godot3_scene():
    v = godot.scene_view(GODOT3, "world.tscn")
    assert "node World/Player: KinematicBody" in v and "World/Player.script = res://Player.gd" in v


def test_project_settings():
    v = godot.project_view(PROJECT).splitlines()
    for want in ["project name: Dodge the Creeps", "main scene: res://main.tscn", "autoload Global: res://global.gd",
                 "window viewport_width = 480", "input action: jump", "input jump: key 32"]:
        assert want in v, want


def test_not_godot_text():
    assert godot.scene_view("hello = 1\n", "x.tscn") == ""
    assert not godot.is_godot("main.gd") and godot.is_godot("a/project.godot") and godot.is_godot("b.TRES")


def test_checks_read_the_view(tmp_path):
    (tmp_path / "main.tscn").write_text(MAIN_TSCN)
    (tmp_path / "project.godot").write_text(PROJECT)
    text = read_for_scan(tmp_path / "main.tscn")
    assert text.startswith("[gd_scene") and godot.VIEW_MARK in text  # the raw file first, then the view
    step = {"id": "s3", "checks": [
        {"id": "c1", "type": "file_contains", "file": "main.tscn", "pattern": r"^node Main/Player: CharacterBody2D$"},
        {"id": "c2", "type": "file_contains", "file": "main.tscn", "pattern": r"Player\.script = res://player\.gd"},
        {"id": "c3", "type": "file_contains", "file": "main.tscn", "pattern": r"connection .*pressed -> .*_on_button_pressed"},
        {"id": "c4", "type": "file_contains", "file": "project.godot", "pattern": r"^main scene: res://main\.tscn$"},
        {"id": "c5", "type": "file_contains", "file": "main.tscn", "pattern": r"node Main/Player/Camera2D: Camera2D"},
    ]}
    got = {r["checkId"]: r["status"] for r in evaluate_step(step, RunContext(workdir=str(tmp_path)))}
    assert got == {"c1": "pass", "c2": "pass", "c3": "pass", "c4": "pass", "c5": "fail"}


def test_new_project_never_overwrites(tmp_path):
    p = godot.new_project(tmp_path, 'My "Pong"')
    assert p is not None and 'config/name="My Pong"' in p.read_text() and "config_version=5" in p.read_text()
    p.write_text("mine")
    assert godot.new_project(tmp_path, "x").read_text() == "mine"
    assert "project name: My Pong" in godot.project_view(godot.new_project(tmp_path / "b", 'My "Pong"').read_text())
