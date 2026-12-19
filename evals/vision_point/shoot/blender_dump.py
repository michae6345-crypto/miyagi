import json
import sys

import bpy

sys.path.insert(0, __import__("os").environ.get("MIYAGI_REPO", ".") + "/blender-addon/miyagi_bridge")
import ui_geom as G

OUT = sys.argv[sys.argv.index("--")+1]
def dump():
    win = bpy.context.window_manager.windows[0]
    H = win.height
    areas = []
    for a in win.screen.areas:
        regs = []
        for r in a.regions:
            regs.append({"type": r.type, "x": r.x, "y": H - (r.y + r.height), "w": r.width, "h": r.height})
        areas.append({"type": a.type, "ui_type": a.ui_type, "x": a.x, "y": H - (a.y + a.height), "w": a.width, "h": a.height, "regions": regs})
        if a.type == "VIEW_3D":
            reg = [r for r in a.regions if r.type == "WINDOW"][0]
            rv3d = a.spaces.active.region_3d
            pm = G.matrix(rv3d.perspective_matrix)
            objs = {}
            for ob in bpy.context.scene.objects:
                if ob.type == "MESH":
                    mw = G.matrix(ob.matrix_world)
                    b = G.object_box([G.apply(mw, c) for c in ob.bound_box], pm, reg.width, reg.height)
                else:
                    b = G.point_box(G.apply(G.matrix(ob.matrix_world), (0,0,0)), pm, reg.width, reg.height)
                if b:
                    bx,by,bw,bh = b
                    objs[ob.name] = {"x": reg.x + bx, "y": H - (reg.y + by + bh), "w": bw, "h": bh}
            areas[-1]["objects"] = objs
    json.dump({"window": {"w": win.width, "h": H}, "areas": areas}, open(OUT + ".json", "w"), indent=1)
    open(OUT + ".ready","w").write("1")
    bpy.app.timers.register(lambda: bpy.ops.wm.quit_blender(), first_interval=4.0)
def go():
    try:
        import os
        exec(os.environ.get('SETUP','') or 'pass')
        bpy.app.timers.register(go2, first_interval=1.5)
    except Exception as e:
        print('SETUP FAIL', e)
def go2():
    try:
        dump()
    except Exception as e:
        print("DUMP FAIL", e); import traceback; traceback.print_exc(); bpy.ops.wm.quit_blender()
bpy.app.timers.register(go, first_interval=4.0)
