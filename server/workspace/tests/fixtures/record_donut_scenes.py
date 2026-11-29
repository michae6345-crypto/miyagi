"""Record the donut lesson's scene after each step, the way a learner would leave it, with the real dumper.

    blender --background --factory-startup --python record_donut_scenes.py -- <repo>/blender-addon <out_dir>

Writes s0.scene.json (the factory scene, before step 1) to s6.scene.json (after step 6) into out_dir, each through
miyagi_bridge.scene_dump.dump, the same code the live bridge's /state and the headless dumper run. No window, no
render, no network. Re-run it (and commit the output) when the dump format changes; the tests read the JSON only.
"""
import os
import sys

import bmesh
import bpy

addon, out = sys.argv[sys.argv.index("--") + 1:][:2]
sys.path.insert(0, addon)
from miyagi_bridge import scene_dump  # noqa: E402

os.makedirs(out, exist_ok=True)


def save(name):
    doc = scene_dump.dump(bpy.context)
    doc["file"] = ""  # the recording machine's path is noise
    doc["blender"] = "recorded"  # so a re-record on another Blender version diffs only in the scene
    with open(os.path.join(out, name + ".scene.json"), "w", encoding="utf-8") as f:
        f.write(scene_dump.to_json(doc))


bpy.ops.wm.read_factory_settings(use_empty=False)
save("s0")

# s1: delete the default cube, Shift+A > Mesh > Torus
bpy.data.objects.remove(bpy.data.objects["Cube"], do_unlink=True)
bpy.ops.mesh.primitive_torus_add(major_radius=1.0, minor_radius=0.25)
save("s1")

# s2: Adjust Last Operation: Minor Radius 0.4 (a fatter donut)
torus = bpy.data.objects["Torus"]
old = torus.data
bpy.data.objects.remove(torus, do_unlink=True)
bpy.data.meshes.remove(old)  # Adjust Last Operation redoes the add: the name stays "Torus"
bpy.ops.mesh.primitive_torus_add(major_radius=1.0, minor_radius=0.4)
torus = bpy.context.active_object
save("s2")

# s3: Subdivision Surface level 2 (Ctrl+2), Shade Smooth
mod = torus.modifiers.new("Subdivision", "SUBSURF")
mod.levels = 2
mod.render_levels = 2
for p in torus.data.polygons:
    p.use_smooth = True
save("s3")

# s4: the icing: duplicate the top half's faces (Shift+D), separate them (P), Solidify
icing_mesh = torus.data.copy()
bm = bmesh.new()
bm.from_mesh(icing_mesh)
bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.calc_center_median().z < 0.0], context="FACES")
bm.to_mesh(icing_mesh)
bm.free()
icing_mesh.name = "Torus.001"
icing = bpy.data.objects.new("Torus.001", icing_mesh)
bpy.context.scene.collection.objects.link(icing)
icing.location = torus.location
sm = icing.modifiers.new("Subdivision", "SUBSURF")
sm.levels = 2
sol = icing.modifiers.new("Solidify", "SOLIDIFY")
sol.thickness = 0.02
save("s4")

# s5: a pink material on the icing
mat = bpy.data.materials.new("Icing")
if not mat.use_nodes:  # always on in Blender 5; the property goes away in 6
    mat.use_nodes = True
bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
bsdf.inputs["Base Color"].default_value = (0.9, 0.35, 0.55, 1.0)
bsdf.inputs["Roughness"].default_value = 0.3
icing.data.materials.append(mat)
save("s5")

# s6: render with Cycles at 1920 x 1080
bpy.context.scene.render.engine = "CYCLES"
bpy.context.scene.render.resolution_x = 1920
bpy.context.scene.render.resolution_y = 1080
save("s6")
