"""server.checks.unity: a Unity project's saved scenes, prefabs, assets and settings as the checks read them. The
fixtures in fixtures/unity/ are hand-modelled on what Unity 2022.3 LTS writes with Force Text serialization (no Unity
here to save them): a scene with a camera, a light, a nested hierarchy, a Rigidbody and a script resolved through its
.meta, a prefab instance with an added child; the project's ProjectVersion.txt and settings."""
from __future__ import annotations

import shutil
from pathlib import Path

import pytest

from server.checks import unity

FIX = Path(__file__).parent / "fixtures" / "unity"
SCENE = FIX / "Assets" / "Scenes" / "Main.unity"


def _registered() -> bool:
    try:
        from server.checks import app_files
    except ImportError:
        return False
    return "unity" in getattr(app_files, "READERS", {})


def _lines(path: Path) -> list[str]:
    return unity.read_view(path).splitlines()


def test_scene_hierarchy_resolved():
    v = _lines(SCENE)
    assert v[0] == "scene Main.unity"
    for want in [
        "gameobject Main Camera (path Main Camera)", "Main Camera: tag MainCamera",
        "Main Camera: Transform position (0, 6, -10) scale (1, 1, 1)", "Main Camera: rotation (20, 0, 0)",
        "Main Camera: component Camera", "Main Camera: Camera.field of view = 60", "Main Camera: component AudioListener",
        "gameobject Directional Light (path Directional Light)", "Directional Light: component Light",
        "Directional Light: Light.m_Type = 1", "Directional Light: rotation (50, -30, 0)",
        "Directional Light: Light.m_Shadows.m_Type = 2",
        "gameobject Ground (path Level/Ground)", "Level/Ground: layer 6", "Level/Ground: component MeshCollider",
        "Level/Ground: Transform position (0, 0, 0) scale (2, 1, 2)", "Level/Ground: MeshFilter.m_Mesh = builtin Plane",
        "gameobject Player (path Player)", "Player: tag Player", "Player: Transform position (0, 1, 0) scale (1, 1, 1)",
        "Player: component Rigidbody", "Player: Rigidbody.m_Mass = 1", "Player: Rigidbody.m_UseGravity = 1",
        "Player: component SphereCollider", "Player: component PlayerController",
        "Player: script Assets/Scripts/PlayerController.cs", "Player: script field speed = 5",
        "Player: PlayerController.jumpForce = 7.5", "Player: script field cameraTarget = Main Camera (Transform)",
        "Player: script field spawnPoint = (0, 1, 0)",
        "gameobject Body (path Player/Body)", "Player/Body: Transform position (0, 0.5, 0) scale (1, 1, 1)",
        "Player/Body: MeshFilter.m_Mesh = builtin Sphere",
        "Player/Body: MeshRenderer.m_Materials = [Assets/Materials/Red.mat]",
        "prefab instance of Assets/Prefabs/Coin.prefab at (2, 0, 0)", "gameobject Coin (path Coin)",
        "Coin: prefab Assets/Prefabs/Coin.prefab", "Coin: prefab override m_LocalPosition.x = 2",
        "gameobject Sparkle (path Coin/Sparkle)", "Coin/Sparkle: inactive", "Coin/Sparkle: component ParticleSystem",
    ]:
        assert want in v, want
    # the Inspector's order: SceneRoots for the roots, m_Component for the components, children after their parent
    order = [v.index(x) for x in ["gameobject Main Camera (path Main Camera)", "gameobject Directional Light (path Directional Light)",
                                  "gameobject Level (path Level)", "gameobject Ground (path Level/Ground)",
                                  "gameobject Player (path Player)", "Player: component Rigidbody",
                                  "Player: component SphereCollider", "Player: component PlayerController",
                                  "gameobject Body (path Player/Body)", "prefab instance of Assets/Prefabs/Coin.prefab at (2, 0, 0)",
                                  "gameobject Sparkle (path Coin/Sparkle)"]]
    assert order == sorted(order)
    # boilerplate is left out of the component lines
    assert not any("m_ObjectHideFlags" in x or "m_CorrespondingSourceObject" in x for x in v)


def test_scene_without_project_keeps_guids(tmp_path):
    shutil.copy(SCENE, tmp_path / "Main.unity")
    v = _lines(tmp_path / "Main.unity")  # no Assets/ + ProjectSettings/ above it: nothing to resolve guids with
    assert "Player: script guid 3f9a2c1b7e6d4a5b8c0d1e2f3a4b5c6d" in v
    assert "Player: component MonoBehaviour" in v and "Player: script field speed = 5" in v
    assert "prefab instance of guid 9b1e7c4d2a3f45e6b7c8d9e0f1a2b3c4 at (2, 0, 0)" in v


def test_prefab_and_material():
    v = _lines(FIX / "Assets" / "Prefabs" / "Coin.prefab")
    assert v[0] == "prefab Coin.prefab"
    for want in ["gameobject Coin (path Coin)", "Coin: tag Coin", "Coin: Transform position (0, 0, 0) scale (0.5, 0.05, 0.5)",
                 "Coin: component BoxCollider", "Coin: BoxCollider.m_IsTrigger = 1",
                 "Coin: MeshRenderer.m_Materials = [Assets/Materials/Red.mat]", "Coin: MeshFilter.m_Mesh = builtin Cylinder"]:
        assert want in v, want
    m = _lines(FIX / "Assets" / "Materials" / "Red.mat")
    for want in ["asset Material Red", "material Red: shader builtin 46", "material Red: _Color = (1, 0, 0, 1)",
                 "material Red: _Glossiness = 0.5", "material Red: texture _MainTex = None"]:
        assert want in m, want


def test_project_settings():
    assert _lines(FIX / "ProjectSettings" / "ProjectVersion.txt") == [
        "unity version: 2022.3.10f1", "unity version with revision: 2022.3.10f1 (ff3792e53c62)"]
    assert _lines(FIX / "ProjectSettings" / "EditorBuildSettings.asset") == [
        "build scene: Assets/Scenes/Main.unity (enabled)", "build scene: Assets/Scenes/Credits.unity (disabled)"]
    ps = _lines(FIX / "ProjectSettings" / "ProjectSettings.asset")
    for want in ["product name: Roll a Ball", "company name: DefaultCompany", "bundle version: 0.1",
                 "application identifier Android: com.DefaultCompany.RollaBall", "default screen width: 1920"]:
        assert want in ps, want
    tm = _lines(FIX / "ProjectSettings" / "TagManager.asset")
    assert {"tag: Coin", "tag: Enemy", "layer 6: Ground", "layer 4: Water", "sorting layer: Default"} <= set(tm)
    assert not any(x.startswith("layer 3:") for x in tm)  # an empty layer slot


def test_with_view_and_predicates(tmp_path):
    raw = SCENE.read_text()
    text = unity.with_view(SCENE, raw)
    assert text.startswith("%YAML 1.1") and f"\n\n{unity.VIEW_MARK}\nscene Main.unity\n" in text
    assert text.endswith("\n")
    assert unity.is_unity("a/Main.unity") and unity.is_unity("B.PREFAB") and unity.is_unity("x/Red.mat")
    assert unity.is_unity("ProjectSettings/ProjectVersion.txt") and unity.is_unity("Ctl.controller")
    assert not unity.is_unity("PlayerController.cs") and not unity.is_unity("notes.txt")
    # a .mat that is not Unity YAML (MATLAB data, a binary-serialized asset) has no view: raw text only
    (tmp_path / "data.mat").write_bytes(b"MATLAB 5.0 MAT-file\x00\x01\x02")
    assert unity.read_view(tmp_path / "data.mat") == ""
    assert unity.with_view(tmp_path / "data.mat", "MATLAB") == "MATLAB"
    assert unity.read_view(tmp_path / "missing.unity") == ""
    assert unity.with_view("notes.txt", "hello") == "hello"


def test_size_cap(tmp_path, monkeypatch):
    shutil.copy(SCENE, tmp_path / "Main.unity")
    monkeypatch.setattr(unity, "MAX_BYTES", 100)
    assert unity.read_view(tmp_path / "Main.unity") == ""


def test_meta_scan_is_capped(tmp_path, monkeypatch):
    root = tmp_path / "proj"
    shutil.copytree(FIX, root)
    for n in range(30):  # metas sorted before Scripts/ that hold other guids
        (root / "Assets" / "Aaa").mkdir(exist_ok=True)
        (root / "Assets" / "Aaa" / f"f{n:02}.png.meta").write_text(f"fileFormatVersion: 2\nguid: {n:032x}\n")
    monkeypatch.setattr(unity, "MAX_METAS", 10)
    assert unity.resolve_guids(root, {"3f9a2c1b7e6d4a5b8c0d1e2f3a4b5c6d"}) == {}
    monkeypatch.setattr(unity, "MAX_METAS", 5000)
    assert unity.resolve_guids(root, {"3f9a2c1b7e6d4a5b8c0d1e2f3a4b5c6d"}) == {
        "3f9a2c1b7e6d4a5b8c0d1e2f3a4b5c6d": "Assets/Scripts/PlayerController.cs"}
    assert unity.project_root(root / "Assets" / "Scenes" / "Main.unity") == root


def test_yaml_subset():
    docs = unity.documents('''%YAML 1.1
%TAG !u! tag:unity3d.com,2011:
--- !u!114 &11
MonoBehaviour:
  m_GameObject: {fileID: 0}
  title: 'It''s: a title'
  quote: "line\\none"
  longText: This text is long enough that Unity wrapped
    it onto a second line
  waypoints:
  - {x: 0, y: 0, z: 0}
  - {x: 1, y: 2, z: 3}
  names:
  - Ann
  - Bo
  nested:
    inner:
      deep: 1
    list:
    - a: 1
      b: 2
    - a: 3
      b: 4
  empty:
  after: 1
--- !u!4 &12 stripped
Transform:
  m_PrefabInstance: {fileID: 99}
''')
    assert [(d.cls, d.file_id, d.stripped) for d in docs] == [("MonoBehaviour", "11", False), ("Transform", "12", True)]
    d = docs[0].data
    assert d["title"] == "It's: a title" and d["quote"] == "line\none"
    assert d["longText"] == "This text is long enough that Unity wrapped it onto a second line"
    assert d["waypoints"] == [{"x": "0", "y": "0", "z": "0"}, {"x": "1", "y": "2", "z": "3"}]
    assert d["names"] == ["Ann", "Bo"]
    assert d["nested"] == {"inner": {"deep": "1"}, "list": [{"a": "1", "b": "2"}, {"a": "3", "b": "4"}]}
    assert d["empty"] == "" and d["after"] == "1"


def test_garbage_never_raises(tmp_path):
    for n, text in enumerate([
        "%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n--- !u!1 &1\nGameObject:\n  m_Component:\n  - component: {fileID: \n",
        "--- !u!4 &5\nTransform:\n  m_Father: {fileID: 5}\n  m_GameObject: {fileID: 6}\n--- !u!1 &6\nGameObject:\n  m_Name: Loop\n",
        "%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n" + "--- !u!1 &1\nGameObject:\n" + "".join(
            "  " * k + "k:\n" for k in range(1, 200)),
        "--- !u!1 &1\nGameObject:\n  m_Name: 'unclosed\n  m_IsActive: 1\n",
        "not unity at all: {",
    ]):
        p = tmp_path / f"s{n}.unity"
        p.write_text(text)
        assert isinstance(unity.read_view(p), str)
    p = tmp_path / "loop.unity"
    p.write_text("--- !u!4 &5\nTransform:\n  m_Father: {fileID: 5}\n  m_GameObject: {fileID: 6}\n"
                 "--- !u!1 &6\nGameObject:\n  m_Name: Loop\n  m_Component:\n  - component: {fileID: 5}\n")
    assert "gameobject Loop (path Loop)" in unity.read_view(p)  # its own parent: written once, no endless path


# --- end to end: only once the evaluator reads Unity files (server/checks/app_files.READERS) ---------------------------

@pytest.mark.skipif(not _registered(), reason="unity is not registered in server.checks.app_files.READERS yet")
def test_checks_read_the_view(tmp_path):
    from server.checks import evaluate_step
    from server.checks.evaluator import RunContext
    shutil.copytree(FIX, tmp_path / "proj")
    step = {"id": "s1", "checks": [
        {"id": "c1", "type": "file_contains", "file": "Assets/Scenes/Main.unity", "pattern": r"^Player: component Rigidbody$"},
        {"id": "c2", "type": "file_contains", "file": "Assets/Scenes/Main.unity",
         "pattern": r"^Player: script Assets/Scripts/PlayerController\.cs$"},
        {"id": "c3", "type": "file_contains", "file": "Assets/Scenes/Main.unity", "pattern": r"script field speed = 5$"},
        {"id": "c4", "type": "file_contains", "file": "Assets/Scenes/Main.unity",
         "pattern": r"^prefab instance of Assets/Prefabs/Coin\.prefab at \(2, 0, 0\)$"},
        {"id": "c5", "type": "file_contains", "file": "ProjectSettings/ProjectVersion.txt", "pattern": r"^unity version: 2022\.3"},
        {"id": "c6", "type": "file_contains", "file": "ProjectSettings/EditorBuildSettings.asset",
         "pattern": r"^build scene: Assets/Scenes/Main\.unity \(enabled\)$"},
        {"id": "c7", "type": "file_contains", "file": "Assets/Scenes/Main.unity", "pattern": r"^Player: component BoxCollider$"},
    ]}
    got = {r["checkId"]: r["status"] for r in evaluate_step(step, RunContext(workdir=str(tmp_path / "proj")))}
    assert got == {"c1": "pass", "c2": "pass", "c3": "pass", "c4": "pass", "c5": "pass", "c6": "pass", "c7": "fail"}
