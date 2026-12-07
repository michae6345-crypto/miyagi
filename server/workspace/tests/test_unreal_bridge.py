"""server/workspace/unreal_bridge/miyagi_unreal.py, the script that runs inside the Unreal Editor (MIC-144), against a
fake `unreal` module that answers the calls it makes the way Unreal 5.4's Python API does. Not run inside Unreal:
the first Mac run is the real test. What it builds goes through unreal_state.record(), like the real POST would."""
from __future__ import annotations

import importlib.util
import json
import sys
import types
from pathlib import Path

import pytest

from server.workspace import unreal_state as us

SCRIPT = Path(__file__).resolve().parents[1] / "unreal_bridge" / "miyagi_unreal.py"


# ---------------------------------------------------------------- a small fake of Unreal's Python API
class V:
    def __init__(self, x=0.0, y=0.0, z=0.0):
        self.x, self.y, self.z = x, y, z


class R:
    def __init__(self, pitch=0.0, yaw=0.0, roll=0.0):
        self.pitch, self.yaw, self.roll = pitch, yaw, roll


class Color:
    def __init__(self, r, g, b, a=255):
        self.r, self.g, self.b, self.a = r, g, b, a


class Obj:
    """Any UObject: a name, a class name, a path, editor properties."""

    def __init__(self, name, cls, path=None, **props):
        self._name, self._cls, self._path, self._props = name, cls, path or f"/Game/{name}.{name}", props

    def get_name(self):
        return self._name

    def get_class(self):
        return Obj(self._cls, self._cls, path=self._props.get("_class_path", f"/Script/Engine.{self._cls}"))

    def get_path_name(self):
        return self._path

    def get_editor_property(self, k):
        if k not in self._props:
            raise AttributeError(k)
        return self._props[k]

    def get_materials(self):
        return self._props.get("_materials", [])


class Actor(Obj):
    def __init__(self, label, cls, loc, rot=None, scale=None, comps=(), folder="", name=None, **props):
        super().__init__(name or label, cls, **props)
        self.label, self.loc, self.comps, self.folder = label, loc, list(comps), folder
        self.rot, self.scale = rot or R(), scale or V(1, 1, 1)

    def get_actor_label(self):
        return self.label

    def get_actor_location(self):
        return self.loc

    def get_actor_rotation(self):
        return self.rot

    def get_actor_scale3d(self):
        return self.scale

    def get_folder_path(self):
        return self.folder

    def get_components_by_class(self, _cls):
        return self.comps


def _fake_unreal(world_actors, game=None, dirty=(), assets=(), loaded=None, config_dir=""):
    u = types.ModuleType("unreal")
    for n in ("ActorComponent", "SceneComponent", "Actor", "UnrealEditorSubsystem", "EditorActorSubsystem",
              "SubobjectDataSubsystem"):
        setattr(u, n, type(n, (), {}))
    state = {"game": game, "ticks": [], "unregistered": []}

    class EditorSub:
        def get_editor_world(self):
            return Obj("Intro", "World", path="/Game/Maps/Intro.Intro")

        def get_game_world(self):
            return state["game"]

    class ActorSub:
        def get_all_level_actors(self):
            return world_actors

        def get_selected_level_actors(self):
            return world_actors[-1:]

    u.get_editor_subsystem = lambda cls: EditorSub() if cls is u.UnrealEditorSubsystem else ActorSub()
    u.get_engine_subsystem = lambda cls: None  # no subobject data: Blueprint components come from the level instead
    u.EditorLoadingAndSavingUtils = types.SimpleNamespace(get_dirty_map_packages=lambda: [Obj(d, "Package") for d in dirty])
    u.Paths = types.SimpleNamespace(project_config_dir=lambda: config_dir)
    u.SystemLibrary = types.SimpleNamespace(get_game_name=lambda: "MyFirstLevel", get_engine_version=lambda: "5.4.4")

    class Data:
        def __init__(self, cls, pkg):
            self.asset_class_path = types.SimpleNamespace(asset_name=cls)
            self.package_name = pkg

        def get_tag_value(self, _k):
            return "/Script/CoreUObject.Class'/Script/Engine.Actor'"

    u.AssetRegistryHelpers = types.SimpleNamespace(get_asset_registry=lambda: types.SimpleNamespace(
        get_assets_by_path=lambda path, recursive=True: [Data(c, p) for c, p in assets]))
    u.EditorAssetLibrary = types.SimpleNamespace(load_asset=lambda p: (loaded or {}).get(p))
    u.MaterialProperty = types.SimpleNamespace(MP_BASE_COLOR="base")
    u.MaterialEditingLibrary = types.SimpleNamespace(
        get_material_property_input_node=lambda m, prop: m.get_editor_property("_base"),
        get_vector_parameter_names=lambda m: list(m.get_editor_property("_vectors")),
        get_material_instance_vector_parameter_value=lambda m, n: m.get_editor_property("_vectors")[n],
        get_scalar_parameter_names=lambda m: [],
        get_material_instance_scalar_parameter_value=lambda m, n: 0.0)
    u.GameplayStatics = types.SimpleNamespace(
        get_player_pawn=lambda w, i: w.pawn, get_all_actors_of_class=lambda w, cls: w.actors)
    u.register_slate_post_tick_callback = lambda fn: (state["ticks"].append(fn), len(state["ticks"]))[1]
    u.unregister_slate_post_tick_callback = lambda h: state["unregistered"].append(h)
    u.log = u.log_warning = lambda msg: None
    u._state = state
    return u


def _load(monkeypatch, fake):
    monkeypatch.setitem(sys.modules, "unreal", fake)
    monkeypatch.setenv("MIYAGI_UNREAL_NO_START", "1")
    spec = importlib.util.spec_from_file_location("miyagi_unreal_under_test", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _mesh(name, mesh, mats, rot=None, loc=None):
    return Obj(name, "StaticMeshComponent", static_mesh=Obj(mesh, "StaticMesh", path=f"{mesh}.{mesh.rsplit('/', 1)[-1]}"),
               relative_rotation=rot or R(), relative_location=loc or V(),
               _materials=[Obj(m, "Material", path=f"{m}.{m.rsplit('/', 1)[-1]}") for m in mats])


def _level():
    floor = Actor("Floor", "StaticMeshActor", V(), comps=[_mesh("StaticMeshComponent0", "/Engine/BasicShapes/Plane", [])])
    lamp = Actor("Lamp", "PointLight", V(200, 0, 250), comps=[
        Obj("LightComponent0", "PointLightComponent", intensity=8.0, light_color=Color(255, 160, 64),
            relative_rotation=R(), relative_location=V())])
    start = Actor("PlayerStart", "PlayerStart", V(-400, 0, 92))
    door = Actor("BP_Door", "BP_Door_C", V(400, 0, 0), name="BP_Door_C_0",
                 _class_path="/Game/Blueprints/BP_Door.BP_Door_C",
                 comps=[_mesh("DoorMesh", "/Engine/BasicShapes/Cube", [], loc=V(0, 0, 150)),
                        Obj("Trigger", "BoxComponent", relative_rotation=R(), relative_location=V(-150, 0, 100))])
    return [floor, lamp, start, door]


# ---------------------------------------------------------------- the tests
def test_collect_reads_the_level_and_the_engine_accepts_it(monkeypatch, tmp_path):
    (tmp_path / "DefaultEngine.ini").write_text("[/Script/EngineSettings.GameMapsSettings]\n"
                                                "GameDefaultMap=/Game/Maps/Intro.Intro\n")
    base = Obj("VP", "MaterialExpressionVectorParameter", parameter_name="Color", default_value=Color(0.75, 0.5, 0.25, 1.0))
    loaded = {"/Game/Materials/M_Crate": Obj("M_Crate", "Material", _base=base),
              "/Game/Materials/MI_Pillar": Obj("MI_Pillar", "MaterialInstanceConstant",
                                               parent=Obj("M_Crate", "Material", path="/Game/Materials/M_Crate.M_Crate"),
                                               _vectors={"Color": Color(0.125, 0.25, 1.0, 1.0)}),
              "/Game/Blueprints/BP_Door": Obj("BP_Door", "Blueprint")}
    assets = [("Material", "/Game/Materials/M_Crate"), ("MaterialInstanceConstant", "/Game/Materials/MI_Pillar"),
              ("Blueprint", "/Game/Blueprints/BP_Door"), ("Texture2D", "/Game/T_Wood")]
    fake = _fake_unreal(_level(), dirty=["/Game/Maps/Intro"], assets=assets, loaded=loaded, config_dir=str(tmp_path))
    m = _load(monkeypatch, fake)
    doc = m.collect(now=10.0)
    assert doc["format"] == us.FORMAT and doc["level"] == "/Game/Maps/Intro" and doc["dirty"] is True
    assert doc["maps"] == {"game_default": "/Game/Maps/Intro"} and doc["selected"] == ["BP_Door"]
    json.dumps(doc)  # what it POSTs is plain JSON
    assert us.record(doc)
    text = us.state_text()
    for line in [
        'unreal: connected, project "MyFirstLevel", level /Game/Maps/Intro (4 actors)',
        "unreal: level has unsaved changes",
        "Lamp: light intensity 8, color #FFA040",
        "actor BP_Door: blueprint /Game/Blueprints/BP_Door at (400, 0, 0) rotation (0, 0, 0) scale (1, 1, 1)",
        "BP_Door: component Trigger (BoxComponent)",
        "blueprint /Game/Blueprints/BP_Door: parent Actor",  # from the asset registry's ParentClass tag
        "material /Game/Materials/M_Crate: base color parameter Color #BF8040",
        "material instance /Game/Materials/MI_Pillar: parent /Game/Materials/M_Crate, Color #2040FF",
        "play: never run",
    ]:
        assert line in text.splitlines(), (line, text)
    assert "T_Wood" not in text  # only Blueprints and materials are read


def test_play_in_editor_sees_the_door_turn_and_keeps_it_after_stop(monkeypatch):
    level = _level()
    fake = _fake_unreal(level)
    m = _load(monkeypatch, fake)
    assert m.collect(now=1.0)["play"] == {"active": False, "sessions": 0, "player_start": False, "walked": 0.0,
                                          "changes": []}
    pawn = Actor("Pawn", "DefaultPawn", V(-400, 0, 92))
    pie_door = Actor("BP_Door", "BP_Door_C", V(400, 0, 0), name="BP_Door_C_0",
                     comps=[_mesh("DoorMesh", "/Engine/BasicShapes/Cube", [], rot=R(0, 0, 0), loc=V(0, 0, 150))])
    game = types.SimpleNamespace(pawn=pawn, actors=[pie_door])
    fake._state["game"] = game
    p = m.collect(now=2.0)["play"]
    assert p["active"] and p["sessions"] == 1 and p["player_start"] and p["changes"] == []
    pawn.loc = V(240, 0, 92)  # walked up to the door: the overlap turns it
    pie_door.comps[0]._props["relative_rotation"] = R(0, 90, 0)
    p = m.collect(now=3.0)["play"]
    assert p["walked"] == 640.0
    assert p["changes"] == [{"actor": "BP_Door", "component": "DoorMesh", "what": "turned", "from": [0, 0, 0],
                             "to": [0, 90, 0]}]
    fake._state["game"] = None  # Stop
    p = m.collect(now=4.0)["play"]
    assert not p["active"] and p["sessions"] == 1 and len(p["changes"]) == 1
    assert us.record(m.collect(now=5.0))
    assert "play: BP_Door DoorMesh turned (0, 0, 0 -> 0, 90, 0)" in us.state_text().splitlines()


def test_a_broken_api_call_is_left_out_not_fatal(monkeypatch):
    level = _level()

    def boom():
        raise RuntimeError("not in this engine version")

    level[0].get_folder_path = boom
    level[1].comps[0]._props.pop("light_color")
    m = _load(monkeypatch, _fake_unreal(level))
    doc = m.collect(now=1.0)
    assert doc["actors"][0]["folder"] == "" and doc["actors"][1]["components"][0]["color"] is None
    assert us.record(doc)


def test_the_post_goes_to_this_mac_with_the_engine_token(monkeypatch, tmp_path):
    monkeypatch.setenv("MIYAGI_ENGINE_TOKEN_DIR", str(tmp_path))
    (tmp_path / "8787.json").write_text(json.dumps({"token": "tok-123", "pid": 1}))
    m = _load(monkeypatch, _fake_unreal(_level()))
    sent = []
    s = m.Sender(opener=sent.append)
    doc = m.collect(now=1.0)
    assert s.offer(doc, now=1.0, wait=True) and s.ok
    req = sent[0]
    assert req.full_url == "http://127.0.0.1:8787/unreal/state" and req.get_method() == "POST"
    assert req.get_header("X-miyagi-token") == "tok-123" and req.get_header("Content-type") == "application/json"
    assert req.get_header("Origin") is None
    assert json.loads(req.data)["level"] == "/Game/Maps/Intro"
    assert not s.offer(doc, now=2.0, wait=True)  # unchanged: nothing sent...
    assert s.offer(doc, now=1.0 + m.HEARTBEAT_S, wait=True)  # ...until the heartbeat
    assert len(sent) == 2


def test_a_failed_post_is_quiet_and_the_next_change_tries_again(monkeypatch):
    m = _load(monkeypatch, _fake_unreal(_level()))

    def down(_req):
        raise ConnectionRefusedError

    s = m.Sender(opener=down)
    assert s.offer({"a": 1}, now=1.0, wait=True) and s.ok is False and not s.busy
    assert s.offer({"a": 2}, now=1.5, wait=True)


def test_running_the_script_twice_keeps_one_reader(monkeypatch):
    fake = _fake_unreal(_level())
    first = _load(monkeypatch, fake)
    assert first.start()
    second = _load(monkeypatch, fake)
    assert second.start()
    assert fake._state["unregistered"] == [1] and len(fake._state["ticks"]) == 2
    second.stop()
    assert fake._state["unregistered"] == [1, 2]


@pytest.fixture(autouse=True)
def _clean():
    us.reset()
    yield
    us.reset()
