"""Start the miyagi bridge in a Blender that does not have it installed.

    <blender> /abs/lesson.blend --python <repo>/blender-addon/start_bridge.py

Puts this folder on sys.path, imports miyagi_bridge and calls register(): the loopback server and its timer run
until Blender quits. It draws nothing and changes nothing in the scene.

No .pyc next to these files (Dec 16): in the packaged app this folder is inside miyagi.app, and a __pycache__ written
there breaks the app's code signature (codesign --verify --strict fails), which can stop macOS matching miyagi's
Screen Recording and Accessibility grants. Bytecode writing is off while the bridge's modules load, then restored, so
the learner's own add-ons keep their caches.
"""

import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

_was = sys.dont_write_bytecode
sys.dont_write_bytecode = True
try:
    import miyagi_bridge
    import miyagi_bridge.server  # noqa: F401 - loaded now, with no .pyc; register() and /ui reuse sys.modules
    import miyagi_bridge.ui_geom  # noqa: F401

    miyagi_bridge.register()
finally:
    sys.dont_write_bytecode = _was
