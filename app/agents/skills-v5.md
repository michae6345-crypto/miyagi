# skills-v5

**Status:** built on `claude/skills-v5` (Dec 6, two passes). typecheck and `npm test` pass (2361 pass, 0 fail). CI: `contract` fixed (proof.ts kept); `server` lint fixed by excluding the saved-kernel notebook fixture from ruff (`.github/workflows/ci.yml`). · **Branch:** `claude/skills-v5` (the main session merges it)

## Goal
The founder, Dec 6: "the skills section is super hard to navigate... see how we can make it make sense, and actually have people continue from their skills and lessons." A first-timer should not feel intimidated: more color, less text, big targets, one clear thing to press. The page answers three questions at a glance: what am I good at, what am I working on, what do I do next.

## Diagnosis (the page before, `skills-v5-before-*.png`)
- **It opened on a goal the learner never chose.** "Goal Vectorized math · 1 of 2 skills" was inferred from the furthest-along capstone, so the first line was about a project with 2 skills while the learner has 20.
- **Three views of the same graph** (Path | Map | List) plus a second switch on the Map (Tracks | Skills | Steps) and a search. A first-timer has to learn the page before using it, and none of the views says which to use.
- **The Path showed 2 of 20 skills.** Everything else was in a "Still to go" table (Skill / Track / Status / Lesson), a row of text, and "Keep fresh" was a one-line link.
- **The Map is a wiring diagram:** 20 small pills, edges, half-hidden track labels ("asics" cut at the left). It shows structure, not what to do; the eye has nowhere to land.
- **The List is cards of chips** with no button: you can see "2 of 4 mastered" but not how to continue.
- **Continue was disconnected:** one header button ("Continue Broadcasting") pointed at the goal's path, not at what the learner was last doing (Home's Continue says "Code your first neural network, step 4 of 7"). The same app gave two different "next" answers.
- **A skill's peek** was a side sheet of text (breadcrumb, rule line, "Lessons" list, "Opens") with a small quiet "Continue" at the bottom. Locked skills had no way forward at all.
- No pictures, no color except the green checks.

## What it is now
| Level | What you see | The one thing to press |
|---|---|---|
| Skills home | **Keep going** card (picture, skill, its lesson and step, a thick progress bar) · **Your skills** ("10 of 46 mastered"): one picture tile per topic, its count and a bar split into one segment per skill (green mastered, ink working on) · **Getting rusty**: chips for mastered skills going stale, each opening its page | Continue (starts the lesson on its step) |
| A topic | picture, name, ring, then its skills as a Duolingo-style path of round stops (green check mastered, white play for the one to do now, tagged "Continue", lock for locked), project flag at the end | Continue <next skill> |
| A skill | a big badge, its state, what it needs and what it opens (chips), its lessons as a small path with the next one tagged | Continue / Start / Practice / Start <what it needs> first |

- **Every skill a topic needs (Dec 6, second pass):** the engine only sends skills the learner has met, so each topic is filled out with every skill its catalog plan teaches (`withCatalog`). A plan skill the learner already has, under the same or a close name ("Variables" / "Variables and types", "Indexing, slicing" / "Indexing and slicing"), is their node; the rest are added as not started, ready when what the plan says they need is mastered, else locked on it, each opening on the plan's own lesson. Mastered and working-on counts stay the engine's. Known near-duplicate left: pandas "Merge and join" (engine) and "Merging tables" (plan).
- **Keep going** is the skill you were last working on (practicing, most recently practiced), and its lesson is the saved one with its step, so it matches Home's Continue card.
- **No dead ends:** every skill's button starts a real lesson in one click (`v5/model.ts` `actionFor`): its saved lesson (library.start, with `continue` when it has a step), else the engine's own suggestion that unlocks it (`progress.next`), else the catalog lesson that grows a skill of the same name (plan.start + that lesson), else one built for it ("Teach me <skill>"). A locked skill starts the skill it needs first. A mastered one says Practice. Tested for every skill of every mock learner.
- A lesson stop on a skill's path opens that lesson's card (features/lesson-card), like the plan page.
- **No skills yet:** the bonsai, one line, and the four Start-here plans as big pictures.
- Back link and Esc go up one level (skill → topic → home).
- Brand: green only on mastered (rings, checks, stops); the Practice icon is the peach tone (a section icon, Nov 21 rule); pictures are the plans' colored pictures (Dec 6); no gradients, no emoji; one primary per level.

## Where
- `features/skills/v5/model.ts` (pure: `keepGoing`, `groupsOf`, `lessonsFor`, `actionFor`, `practiceList`, `counts`, `planForTrack`), `v5/views.tsx` (home, topic, skill pages, empty-state cards), `v5/parts.tsx` (ring, tile, skill path), `v5/act.ts` (what the buttons do).
- `SkillsView.tsx` routes home → topic → skill; `store.ts` gains `group` / `openGroup`. `SkillsHeaderTools` renders nothing now (the page has its own primary).
- Retired: `flat/` (Path, Map, List, peek, the layered layout and its test), `ListView.tsx`, `Goal.tsx`. `proof.ts` stays: a mastered skill's page shows **Your proof** (the check it passed and the learner's own code, `proof.get`). `go.ts` (showSkill from chips elsewhere) still works: a skill opens its page; one not in the graph shows "X isn't one of your skills yet" with Learn X.
- Tests: `test/skillsV5.test.ts` (new); `test/lessonCard.test.ts` skills cases now describe the skill page (a lesson stop opens THAT lesson's card, a saved lesson by its library id, Continue still starts the saved lesson in one click, a topic stop opens the skill page).
- Stage: `?scenario=home-dashboard&window=library&page=skills` (also `scenario=skills`, `ui-v4`, `fresh-user` for the empty state, `&appearance=dark`).
- Shots: `agents/shots/skills-v5-*.png` (`before-*` = the old page).

## Open questions for the founder
1. **Goals:** the old page led with a goal (a capstone) and had a goal picker. v5 drops both from the Skills page (Progress still shows the goal). Keep it that way, or bring "Your goal" back as a tile?
2. **The Map:** retired with the rest. Is a whole-graph view worth keeping for power users (behind a small "See all skills" link)?
3. **Practice:** "going stale" = review due, on Keep fresh, or not practiced for 21 days. Is 21 the right number? And should Practice start the original lesson (today) or a short review (needs the engine's `review.start`)?
4. **Topics = the engine's tracks.** Grouping by app (VS Code, Jupyter, Blender) instead would match the sidebar's Apps; the graph has no app per skill yet.
5. The three count boxes were cut as noise (second pass); the total is one line beside "Your skills". Bring them back?

## Core requests
- None needed. Nice to have: `review.start` in the engine (a real Practice), and per-skill `tool` on `SkillInfo` so topics can group by app.

## Leftovers
- The topic path draws a capstone as its last stop; a topic with several capstones shows only the first.
- Tiles show the plan's screenshot when the catalog has one; topics with no catalog plan get a drawn picture by keyword.
