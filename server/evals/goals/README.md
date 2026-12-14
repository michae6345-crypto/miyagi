# server/evals/goals: offline eval set for complex typed goals (MIC-162)

Each case in `cases.json` is a goal a learner types ("Just teach me") plus the plan reply a model returns for it (faked:
no model call, no network) and the shape the built lesson must have: at most 8 planned steps (part 1; the build adds one run step when the plan never runs its code, so `steps` counts that too), `parts` for a goal bigger
than one lesson, and the scope sentence at the start of the overview ("We'll build it in 4 parts. Part 1: the cipher.").
`python -m pytest server/evals/goals -q`. Add a case by adding an object to `cases.json`: `reply.steps` is `[title, file]`.
