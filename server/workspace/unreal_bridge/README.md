# miyagi for Unreal Engine (editor script)

`miyagi_unreal.py` lets miyagi read the level the learner has open in the Unreal Editor (MIC-144). It needs Unreal
Engine 5.1 or newer with the **Python Editor Script Plugin** on (Edit > Plugins > search "Python" > tick it, restart).

The engine copies this folder to `~/.miyagi/unreal-bridge/` at every start (`server/workspace/unreal_state.py`
`install_bridge`), so the path the lesson names never changes across app updates.

## Running it

- Once: Tools > Execute Python Script... > `~/.miyagi/unreal-bridge/miyagi_unreal.py`. It runs until the editor closes.
- Every time the project opens: copy it to `<YourProject>/Content/Python/init_unreal.py`.
- Stop: `import miyagi_unreal; miyagi_unreal.stop()` in the Output Log's Python console (or close the editor).

It draws nothing and never changes the level. Running it twice keeps one reader.

## What it does

About once a second, on the editor's tick (`unreal.register_slate_post_tick_callback`, the only thread where Unreal's
data may be read), it reads the open level, the Blueprints and materials under `/Game` (every 3 s: they load assets),
and Play in Editor. When anything changed, or every 5 s, it POSTs one JSON document to
`http://127.0.0.1:8787/unreal/state` (`MIYAGI_ENGINE_PORT` overrides the port) with the engine token from
`~/.miyagi/engine-tokens/<port>.json`, on a background thread with a 1 s timeout. If miyagi isn't running, the post
fails quietly and it tries again later.

The document's fields, and what the checks read from them, are in `server/workspace/unreal_state.py`.

## Not tested inside Unreal

Unreal can't run in the cloud container this was written in (a 50+ GB install that needs a GPU).
`server/workspace/tests/test_unreal_bridge.py` runs this file against a fake `unreal` module that answers the same
calls; the first run on a Mac is the real test (the PR's "Try it on a Mac" list).

Known limits: Blueprint graphs (which event calls which node) are not readable from Python, so a door that opens is
checked by what happens in Play in Editor (its DoorMesh turned or moved), not by the graph. Blueprint variables appear
only when the engine version exposes `new_variables` to Python.
