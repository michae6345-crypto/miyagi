"""Big goals (MIC-162): a typed goal that needs more than one lesson ("build a Plato-style encryption project") is built
as PART 1 now and named in parts, instead of failing.

The plan call used to demand 3-8 steps and judged the reply with that same range: a model that planned the whole project
(12 steps) failed the check, was retried on the escalation model, failed again and the build died with "12 steps". Now
the plan may come back with more steps (or with `parts`: the milestones of the whole goal, `steps` being part 1 only);
`fit_plan` keeps part 1's steps (at most MAX_STEPS) and the milestones for later, and `scope_sentence` says it honestly:
"This lesson is part 1 of 4: the cipher." No model call here; everything is pure so it can be tested offline.
"""

from __future__ import annotations

import re

MIN_STEPS = 3  # fewer is a thin lesson, still better than none
MAX_STEPS = 8  # one lesson is at most this many steps
MAX_PLANNED = 20  # a plan longer than this is not a plan (a runaway reply)
MAX_PARTS = 6
LATER_PART_STEPS = 6  # steps of an overflow plan that make one later part

PARTS_RULE = """Scope: a lesson is 3-8 steps. When the goal is a whole project that needs more than 8 steps (an app with
several features, a tool with a CLI, storage and tests, a game with a GUI), split it into 2-6 PARTS, each a working
milestone the learner can run ("the cipher", "the command line", "saving to files", "tests"). Then `steps` plans ONLY
part 1 (3-8 steps that end in something that runs), and `parts` lists every part in order, part 1 first: title (<= 5 words,
lowercase unless a proper noun, what that part makes) and summary (<= 12 words). The lesson title names the whole project.
A goal that fits in 8 steps has `parts` [] (empty). The learner never has to pick parts: part 1 starts at once."""


def _clip(text: str, n: int) -> str:
    words = str(text or "").split()
    return " ".join(words[:n])


def _part_title(raw: str) -> str:
    t = _clip(re.sub(r"[.\s]+$", "", str(raw or "")), 5)
    return t[:1].lower() + t[1:] if len(t) > 1 and t[1].islower() else t  # "The cipher" -> "the cipher"; "CLI" stays


def clean_parts(raw) -> list[dict]:
    """The model's `parts`, tolerant: dicts or bare strings, blanks and repeats dropped, at most MAX_PARTS."""
    out: list[dict] = []
    seen: set[str] = set()
    for p in raw if isinstance(raw, list) else []:
        if not isinstance(p, (dict, str)):
            continue
        title = _part_title(p.get("title") if isinstance(p, dict) else p)
        if not title or title.lower() in seen:
            continue
        seen.add(title.lower())
        summary = _clip(p.get("summary") if isinstance(p, dict) else "", 12)
        out.append({"title": title, **({"summary": summary} if summary else {})})
    return out[:MAX_PARTS]


def plan_problem(plan: dict) -> str | None:
    """The plan check: tolerant. Too long is fitted (fit_plan), not refused; only an empty or runaway plan is a problem."""
    n = len(plan.get("steps") or [])
    if n < 2:
        return f"{n} steps"
    return None if n <= MAX_PLANNED else f"{n} steps (a runaway plan)"


def fit_plan(plan: dict) -> dict:
    """plan with at most MAX_STEPS steps (part 1) and `parts` set when the goal is bigger than one lesson.
    A plan over MAX_STEPS without parts gets them from the steps it could not fit: part 1 is what the plan's title says
    and each LATER_PART_STEPS of the rest is a later part named by its first step."""
    steps = [s for s in plan.get("steps") or [] if isinstance(s, dict) and s.get("title")]
    parts = clean_parts(plan.get("parts"))
    rest = steps[MAX_STEPS:]
    if rest:
        if len(parts) < 2:
            first = _part_title(plan.get("title") or "") or "the first working piece"
            parts = [{"title": first}] + clean_parts([{"title": rest[i]["title"], "summary": rest[i].get("what") or ""}
                                                       for i in range(0, len(rest), LATER_PART_STEPS)])
        elif len(parts) < 1 + -(-len(rest) // LATER_PART_STEPS):  # parts that do not cover the overflow: say so, add it
            parts = parts + clean_parts([{"title": rest[i]["title"]} for i in range(0, len(rest), LATER_PART_STEPS)])[:MAX_PARTS - len(parts)]
    return dict(plan, steps=steps[:MAX_STEPS], parts=parts if len(parts) >= 2 else [])


def scope_sentence(parts: list[dict], index: int = 1) -> str:
    """"This lesson is part 1 of 4: the cipher." ('' for a lesson that is the whole goal)."""
    if len(parts) < 2 or not 1 <= index <= len(parts):
        return ""
    return f"This lesson is part {index} of {len(parts)}: {parts[index - 1]['title']}."


def with_scope(overview: str, parts: list[dict], limit: int = 60, index: int = 1) -> str:
    """The overview with the scope sentence first, cut to `limit` words on a sentence or word boundary."""
    scope = scope_sentence(parts, index)
    if not scope:
        return overview
    rest = " ".join(re.sub(r"^This lesson is part \d+ of \d+:[^.]*\.\s*", "", overview or "").split())
    words = (scope + " " + rest).split()
    return " ".join(words[:limit])


# ---------------------------------------------------------------------------------------------- the next part
# The lesson graph keeps goalParts (the milestones), goalPart (1-based: which one this lesson is) and goalBase (the
# learner's own goal). All three are lesson keys, so they are saved with the lesson and survive a restart.


def part_index(lesson: dict) -> int:
    """Which part this lesson is (1-based); 1 for a lesson that never said."""
    n = lesson.get("goalPart")
    return n if isinstance(n, int) and not isinstance(n, bool) and n >= 1 else 1


def next_part(lesson: dict) -> dict | None:
    """{"index": 2, "total": 4, "title": "the command line"} when a part follows this lesson, else None (the last part,
    a goal that was one lesson, a lesson with no parts)."""
    parts = [p for p in lesson.get("goalParts") or [] if isinstance(p, dict) and p.get("title")]
    i = part_index(lesson)
    if len(parts) < 2 or i >= len(parts):
        return None
    return {"index": i + 1, "total": len(parts), "title": parts[i]["title"]}


def part_goal(base: str, parts: list[dict], index: int) -> str:
    """The goal text a later part is built from: "<goal>, part 2: the command line"."""
    return f"{base}, part {index}: {parts[index - 1]['title']}"


def part_rule(base: str, parts: list[dict], index: int) -> str:
    """The plan prompt's block for part `index` (>= 2): what is built, what comes, and that the folder is the work so far."""
    cur = parts[index - 1]
    done = "; ".join(f"part {i}: {p['title']}" for i, p in enumerate(parts[:index - 1], 1))
    later = "; ".join(f"part {i}: {p['title']}" for i, p in enumerate(parts[index:], index + 1))
    return (f"PART {index} OF {len(parts)} (this replaces the scope rule above: do not split the goal again). The whole goal is "
            f"\"{_clip(base, 60)}\". Already built, and its files are in the project folder above: {done}. Plan ONLY part {index}: "
            f"{cur['title']}" + (f" ({cur['summary']})" if cur.get("summary") else "") + ". Build on the existing files: never "
            "recreate or rename them; a step that changes one gives only the new lines, anchored to existing code, or adds a new file. "
            + (f"Parts still to come (do not build them): {later}. " if later else "This is the last part. ")
            + "Use 3-8 steps that end in something that runs. `parts` is [] (they are known).")
