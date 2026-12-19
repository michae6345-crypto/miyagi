# Vision pointing eval (MIC-194, PR 430)

This eval measures how often `server/screen/vision_point.py` circles the right control when Accessibility is off. It uses real screenshots, the words a lesson step would use, and the true box for each target.

## Cases (47)

| App | Screens | Cases | Where the true boxes come from |
|---|---|---|---|
| Blender 4.0 | 3: default layout, Modifier tab, Shading workspace | 25: 9 text, 7 icon, 8 object, 1 absent | Cube and light: the bridge's own `ui_geom` projection (`shots/*.geom.json`). Everything else: labeled by hand, then checked on an overlay. |
| LibreOffice Calc | 1: a small sales sheet | 15: 9 toolbar icons, 5 text, 1 absent | Labeled by hand, checked on an overlay. Calc stands in for Excel, which can't run in the cloud container. |
| VS Code | 3: recorded on a Mac at scale 2 (`server/screen/fixtures`) | 7 | The fixtures' `truth.json` |

- The Blender and Calc screens are the real apps under Xvfb at 1728x1117, scale 1.
- An "absent" case names something that is not on screen. The only right answer is no box.
- `shoot/` rebuilds the Blender screens. It needs `apt install blender xvfb imagemagick`, then `Xvfb :99` and `shoot/shoot.sh <name> "<python setup>"`.

## Run

```
python -m evals.vision_point.run --live            # real calls, needs ANTHROPIC_API_KEY (~47 calls, ~$0.10)
python -m evals.vision_point.run --live --repeat 3 # same, 3 times over, to see run-to-run spread
python -m evals.vision_point.run --replay evals/vision_point/results/<file>.jsonl
python -m evals.vision_point.run --oracle --jitter 0,4,8,12
python -m evals.vision_point.run --sizes
```

- `--live` keeps every answer (confidence floor 0) and prints hit, wrong and none at each floor from 0.5 to 0.9. It also prints a breakdown by app and by kind at the engine's floor, latency p50 and p90, timeouts, cost, and every miss. The answers are saved under `results/` so the floor can be re-tuned with `--replay`, without making new calls.
- "Wrong" counts are the ones to watch. A wrong circle sends the learner to the wrong control. No circle only means miyagi says it in words.

## Offline results (Dec 19, no key in the cloud container)

- **Pipeline:** with an oracle model, 45 of 45 targets are hit, 0 are wrong, and both absent cases get no box. Cropping, resizing, mapping back to points and the floor all work on every app and scale.
- **How precise the model must be:** the window goes to the model at 1280 px wide, which is 0.74 px per point for a full-screen 1728-point app. The oracle still hits every target with its boxes pushed 8 px off. At 12 px off it hits only 2 of 16 icons and 3 of 21 text targets. So the model's box centre has to land within about 10 px of the real one.
- **Small targets:** 11 of the 45 targets are under 16 px wide in that picture. These are Blender's Play button, its shading-mode buttons, the Properties tabs, and Calc's toolbar icons. They are the most likely misses.
- **Cost:** about 1,600 to 1,900 input tokens per call, roughly $0.002 at Haiku prices.

## Not measured yet

Haiku's real hit rate, wrong rate and latency, and whether the 2.5 s timeout is long enough for a picture this size. That takes one `--live` run with a key.

If small icons come out weak, the next step is a zoom pass: when the first box is under about 24 px, crop around it at full resolution and ask once more. This only makes sense once the live numbers show it's needed.
