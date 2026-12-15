"""A beginner's donut in REAL Blender, headless, through the miyagi bridge. Test driver; the test is test_blender_journey.py.

    blender --background --factory-startup --python blender_journey_driver.py -- <repo>/blender-addon <out.json> <work_dir> journey|extras|heavy|serve

What is real: Blender 5.x, the bridge package (server.py with its change handlers, scene_dump.py) and bpy.ops for what
runs without a window. What is not: `blender --background` has no timer loop and no window loop, so (1) this script
plays bpy.app.timers by calling server.pump() while a client thread does a real HTTP GET on the bridge's own port, and
(2) it plays the window loop's depsgraph evaluation after each action with view_layer.update() (the same
BKE_scene_graph_update_tagged call, which fires depsgraph_update_post); a property a learner drags is only noticed by
that evaluation. Operators that need a window (ed.undo: its poll fails headless) are replaced by their data effect,
and the step is named "(emulated)". Transforms a learner drags are set as the values the drag ends on.

After EVERY action /state is read, its dump compared with a fresh scene_dump.dump() of the same scene, and written to
out.json with how long it took and whether the bridge built or served the dump.
"""
import http.client
import json
import os
import sys
import threading
import time

import bmesh
import bpy

argv = sys.argv[sys.argv.index("--") + 1:]
ADDON, OUT, WORK, MODE = argv[0], argv[1], argv[2], argv[3]
sys.path.insert(0, ADDON)
import miyagi_bridge
from miyagi_bridge import scene_dump, server

REC: list[dict] = []
PORT = 0


def loop_eval():
    """What Blender's window loop does after an event: evaluate the tagged depsgraph (fires depsgraph_update_post)."""
    bpy.context.view_layer.update()


def http_get(path):
    """A real GET against the bridge; this thread plays the timer (server.pump) until the client thread is done."""
    box = {}

    def client():
        c = http.client.HTTPConnection("127.0.0.1", PORT, timeout=60)
        t0 = time.perf_counter()
        c.request("GET", path)
        r = c.getresponse()
        box["status"], box["body"], box["s"] = r.status, json.loads(r.read()), time.perf_counter() - t0

    t = threading.Thread(target=client)
    t.start()
    while t.is_alive():
        server.pump()
        t.join(0.005)
    return box


def norm(doc):
    return json.loads(json.dumps(doc))


def observe(name, loop=True, again=True, note=""):
    """Read /state as the engine does, compare with a fresh full dump. `again`: ask a second time, nothing changed."""
    if loop:
        loop_eval()
    built0, served0 = server._dump_stats["built"], server._dump_stats["served"]
    r = http_get("/state")
    fresh = norm(scene_dump.dump(bpy.context))
    dump = r["body"].get("dump") if r["status"] == 200 else None
    rec = {
        "step": name, "note": note, "status": r["status"], "seconds": round(r["s"], 4),
        "built": server._dump_stats["built"] - built0, "served": server._dump_stats["served"] - served0,
        "stale": dump != fresh, "mode": bpy.context.mode,
        "diff": sorted(k for k in set(fresh) | set(dump or {}) if (dump or {}).get(k) != fresh.get(k)),
        "dump": dump, "fresh": fresh,
    }
    if again and r["status"] == 200:
        built1, served1 = server._dump_stats["built"], server._dump_stats["served"]
        r2 = http_get("/state")
        rec["again"] = {"seconds": round(r2["s"], 4), "built": server._dump_stats["built"] - built1,
                       "served": server._dump_stats["served"] - served1, "stale": r2["body"].get("dump") != fresh}
    REC.append(rec)
    return rec


def select_only(ob):
    for o in bpy.context.view_layer.objects:
        o.select_set(o == ob)
    bpy.context.view_layer.objects.active = ob


def start_bridge():
    global PORT
    miyagi_bridge.register()
    PORT = server.port()
    assert PORT, "the bridge found no free port"
    assert server._handlers_on, "the change handlers did not install"


def finish(extra=None):
    out = {"blender": bpy.app.version_string, "records": REC, "port": PORT, **(extra or {})}
    miyagi_bridge.unregister()
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f)


# ------------------------------------------------------------------ the donut, the way a learner does it
def journey():
    other = os.path.join(WORK, "other.blend")
    donut = os.path.join(WORK, "donut.blend")
    start_bridge()
    observe("factory scene", note="Blender opened with the bridge")
    observe("handlers present", loop=False, again=False)

    # 1. delete the default cube
    select_only(bpy.data.objects["Cube"])
    bpy.ops.object.delete()
    observe("delete Cube")

    # 2. Shift+A > Mesh > Torus, then Adjust Last Operation: a fatter ring, the radius dragged to 0.4137
    bpy.ops.mesh.primitive_torus_add(major_radius=1.0, minor_radius=0.25)
    observe("add Torus")
    old = bpy.context.active_object
    mesh_old = old.data
    bpy.data.objects.remove(old, do_unlink=True)  # Adjust Last Operation undoes the add and redoes it with the new values
    bpy.data.meshes.remove(mesh_old)
    bpy.ops.mesh.primitive_torus_add(major_radius=1.0, minor_radius=0.4137)
    torus = bpy.context.active_object
    observe("adjust last operation: minor radius 0.4137")

    # 3. S: scale dragged, nothing exact
    bpy.ops.transform.resize(value=(0.9871, 0.9871, 0.9871))
    observe("scale (S, dragged)")

    # 4. G Z: move up dragged
    bpy.ops.transform.translate(value=(0.0, 0.0, 0.0212))
    observe("move (G Z, dragged)")

    # 5. Shade Smooth
    bpy.ops.object.shade_smooth()
    observe("shade smooth")

    # 6. Subdivision Surface modifier, level 2
    bpy.ops.object.modifier_add(type="SUBSURF")
    observe("add Subdivision modifier")
    torus.modifiers["Subdivision"].levels = 2
    observe("subdivision levels = 2")

    # 7. Solidify modifier, thickness dragged
    bpy.ops.object.modifier_add(type="SOLIDIFY")
    observe("add Solidify modifier")
    torus.modifiers["Solidify"].thickness = 0.0234
    observe("solidify thickness dragged")

    # 8. New material with a dragged colour
    bpy.ops.material.new()
    mat = bpy.data.materials[-1]
    observe("material.new (not on the object yet)", note="the New button also fills the slot; headless it only makes it")
    torus.active_material = mat
    observe("material on the donut")
    mat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.9137, 0.3071, 0.5218, 1.0)
    observe("material colour dragged")
    mat.name = "Icing"
    observe("rename material")

    # 9. rename the object (F2)
    torus.name = "Donut"
    observe("rename object")

    # 10. delete, then undo (ed.undo's poll fails headless: the data effect stands in)
    mesh, loc, scale = torus.data, tuple(torus.location), tuple(torus.scale)
    bpy.ops.object.delete()
    observe("delete the donut")
    torus = bpy.data.objects.new("Donut", mesh)  # what undo brings back: the same mesh, modifiers and material
    bpy.context.scene.collection.objects.link(torus)
    torus.location, torus.scale = loc, scale
    torus.modifiers.new("Subdivision", "SUBSURF").levels = 2
    torus.modifiers.new("Solidify", "SOLIDIFY").thickness = 0.0234
    select_only(torus)
    observe("undo (emulated)", note="ed.undo cannot run without a window; the restored object stands in")

    # 11. Edit Mode: Tab, subdivide, drag the selection, Tab
    bpy.ops.object.mode_set(mode="EDIT")
    observe("enter Edit Mode")
    bpy.ops.mesh.select_all(action="SELECT")
    observe("edit: select all")
    bpy.ops.mesh.subdivide(number_cuts=1)
    observe("edit: subdivide")
    bpy.ops.transform.translate(value=(0.0, 0.0, 0.0371))
    observe("edit: move selection")
    bpy.ops.object.mode_set(mode="OBJECT")
    observe("leave Edit Mode")

    # 12. a few scene settings: Cycles, 1920 x 1080
    bpy.context.scene.render.engine = "CYCLES"
    observe("render engine Cycles")
    bpy.context.scene.render.resolution_x = 1920
    bpy.context.scene.render.resolution_y = 1080
    observe("resolution 1920 x 1080")

    # 13. save as donut.blend, then open another file and come back
    bpy.ops.wm.save_as_mainfile(filepath=donut)
    observe("save as donut.blend", note="the file name and is_dirty move without a scene change")
    bpy.ops.wm.read_factory_settings(use_empty=True)  # make "other.blend": an empty scene with one cube
    bpy.ops.mesh.primitive_cube_add()
    bpy.ops.wm.save_as_mainfile(filepath=other)
    observe("(setup) other.blend made", note="read_factory_settings drops handlers; the bridge must notice")
    bpy.ops.wm.open_mainfile(filepath=donut)
    observe("open donut.blend again", note="File > Open: load_post")
    bpy.ops.wm.open_mainfile(filepath=other)
    observe("open other.blend", note="File > Open another file")
    bpy.ops.wm.open_mainfile(filepath=donut)
    observe("back to donut.blend")
    finish({"handlers_after_loads": all(server.mark_dirty in getattr(bpy.app.handlers, n)
                                        for n in server._HANDLER_NAMES)})


# ------------------------------------------------------------------ what else a learner touches after the donut
def extras():
    start_bridge()
    observe("factory scene")
    cube = bpy.data.objects["Cube"]
    select_only(cube)
    bpy.ops.object.mode_set(mode="EDIT")
    observe("enter Edit Mode")
    bm = bmesh.from_edit_mesh(cube.data)  # a script (or an add-on) writing the edit mesh without any update call
    bm.verts.ensure_lookup_table()
    bm.verts[0].co.z += 0.3
    observe("edit: vertex moved straight in the edit mesh", loop=False, note="no operator, no update call")
    bpy.ops.object.mode_set(mode="OBJECT")
    observe("leave Edit Mode")
    cube.hide_set(True)
    observe("hide with the eye (hide_set)")
    cube.hide_set(False)
    observe("show again")
    cube.hide_viewport = True
    observe("monitor icon (hide_viewport)")
    cube.hide_viewport = False
    observe("monitor icon off")
    lc = bpy.context.view_layer.layer_collection.children[0]
    lc.exclude = True
    observe("exclude the collection (outliner checkbox)")
    lc.exclude = False
    observe("include the collection")
    select_only(cube)
    bpy.ops.object.modifier_add(type="SUBSURF")
    cube.modifiers[0].show_viewport = False
    observe("modifier viewport eye")
    cube.modifiers[0].show_render = False
    observe("modifier render camera")
    cube.modifiers.new("Array", "ARRAY").count = 3
    bev = cube.modifiers.new("Bevel", "BEVEL")
    bev.width, bev.segments = 0.0817, 3
    observe("array and bevel modifiers")
    con = cube.constraints.new("TRACK_TO")
    con.target = bpy.data.objects["Camera"]
    observe("track-to constraint")
    cube.keyframe_insert("location", frame=1)
    observe("insert keyframe")
    bpy.context.scene.frame_set(24)
    cube.location.x = 2.0137
    cube.keyframe_insert("location", frame=24)
    observe("second keyframe")
    cube.keyframe_insert("rotation_euler", frame=24)
    bpy.context.scene.frame_set(12)
    observe("scrub to frame 12")
    mat = bpy.data.materials.new("Spare")
    mat.use_fake_user = True
    observe("a material with a fake user and no object")
    mat.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.1234
    observe("its roughness dragged", note="a material no object uses is not in the depsgraph")
    bpy.ops.object.light_add(type="AREA")
    observe("add an area light")
    bpy.context.active_object.data.energy = 733.0
    observe("light power")
    bpy.context.scene.render.fps = 30
    observe("fps 30")
    bpy.context.scene.frame_end = 96
    observe("frame end 96")
    bpy.context.scene.render.filepath = "//out/frame_"
    observe("output path")
    bpy.context.scene.render.image_settings.file_format = "JPEG"
    observe("file format")
    bpy.context.scene.unit_settings.system = "IMPERIAL"
    observe("unit system")
    bpy.context.scene.world.node_tree.nodes["Background"].inputs[0].default_value = (0.1, 0.2, 0.3, 1.0)
    observe("world colour")
    img = bpy.data.images.new("tex", 8, 8)
    observe("a new image datablock")
    img.colorspace_settings.name = "Non-Color"
    observe("image colour space")
    finish()

# ------------------------------------------------------------------ a heavy scene (100k+ vertices)
def heavy():
    start_bridge()
    select_only(bpy.data.objects["Cube"])
    bpy.ops.object.delete()
    bpy.ops.mesh.primitive_uv_sphere_add(segments=420, ring_count=280)  # ~117k vertices
    ob = bpy.context.active_object
    nv = len(ob.data.vertices)
    observe("heavy: first /state", again=True, note=f"{nv} vertices")
    ob.scale = (1.1, 1.1, 1.1)
    observe("heavy: after a scale", again=True)
    ob.modifiers.new("Subdivision", "SUBSURF")
    observe("heavy: after a modifier", again=True)
    finish({"vertices": nv})


# ------------------------------------------------------------------ a finished donut, the bridge up, until told to stop
def serve():
    """Builds the finished donut, saves it, opens it, serves /health /state /ops /ui until WORK/stop exists (60 s at most)."""
    donut = os.path.join(WORK, "donut.blend")
    select_only(bpy.data.objects["Cube"])
    bpy.ops.object.delete()
    bpy.ops.mesh.primitive_torus_add(major_radius=1.0, minor_radius=0.4137)
    ob = bpy.context.active_object
    bpy.ops.object.shade_smooth()
    bpy.ops.object.modifier_add(type="SUBSURF")
    ob.modifiers["Subdivision"].levels = 2
    bpy.ops.object.modifier_add(type="SOLIDIFY")
    bpy.ops.material.new()
    ob.active_material = bpy.data.materials[-1]
    bpy.context.scene.render.engine = "CYCLES"
    bpy.ops.wm.save_as_mainfile(filepath=donut)
    bpy.ops.wm.open_mainfile(filepath=donut)
    start_bridge()
    bpy.context.view_layer.update()
    ready = {"pid": os.getpid(), "port": PORT, "dump": norm(scene_dump.dump(bpy.context))}
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(ready, f)
    end = time.monotonic() + 60
    while time.monotonic() < end and not os.path.exists(os.path.join(WORK, "stop")):
        server.pump()
        time.sleep(0.01)
    miyagi_bridge.unregister()


def main():
    {"journey": journey, "heavy": heavy, "extras": extras, "serve": serve}[MODE]()


try:
    main()
except BaseException:  # noqa: BLE001 - the test reads the traceback from stderr, and the exit code
    import traceback
    traceback.print_exc()
    try:
        miyagi_bridge.unregister()
    except Exception:  # noqa: BLE001, S110
        pass
    sys.exit(1)
