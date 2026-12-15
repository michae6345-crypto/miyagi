"""goalscope: a goal bigger than one lesson is part 1 plus named parts (MIC-162). Pure, offline."""

from server.lesson import goalscope as gs


def plan(n, parts=None, title="Cipher tool"):
    return {"title": title, "steps": [{"title": f"Step {i}", "what": f"does {i}"} for i in range(1, n + 1)], **({"parts": parts} if parts is not None else {})}


def test_plan_check_accepts_a_long_plan_and_refuses_an_empty_or_runaway_one():
    assert gs.plan_problem(plan(12)) is None and gs.plan_problem(plan(3)) is None
    assert gs.plan_problem(plan(1)) and gs.plan_problem(plan(gs.MAX_PLANNED + 1))


def test_a_plan_over_eight_steps_keeps_part_one_and_names_the_rest():
    fit = gs.fit_plan(plan(15))
    assert [s["title"] for s in fit["steps"]] == [f"Step {i}" for i in range(1, 9)]
    assert [p["title"] for p in fit["parts"]] == ["cipher tool", "step 9", "step 15"]
    assert gs.scope_sentence(fit["parts"]) == "This lesson is part 1 of 3: cipher tool."


def test_the_models_own_parts_are_kept_and_tidied():
    fit = gs.fit_plan(plan(5, [{"title": "The cipher.", "summary": "a b c"}, "the CLI", {"title": "the cli"}, {"title": ""}, 7]))
    assert [p["title"] for p in fit["parts"]] == ["the cipher", "the CLI"] and len(fit["steps"]) == 5
    assert gs.scope_sentence(fit["parts"]) == "This lesson is part 1 of 2: the cipher."


def test_one_part_or_none_is_not_a_split():
    assert gs.fit_plan(plan(4, [{"title": "all of it"}]))["parts"] == [] and gs.scope_sentence([]) == ""
    assert gs.fit_plan(plan(4))["parts"] == []


def test_parts_that_do_not_cover_the_overflow_get_it_added_and_parts_are_capped():
    fit = gs.fit_plan(plan(30, [{"title": "a"}, {"title": "b"}]))
    assert len(fit["steps"]) == 8 and 2 < len(fit["parts"]) <= gs.MAX_PARTS
    assert len(gs.clean_parts([{"title": f"p{i}"} for i in range(20)])) == gs.MAX_PARTS


def test_overview_starts_with_the_scope_sentence_within_sixty_words():
    parts = [{"title": "the cipher"}, {"title": "the CLI"}]
    out = gs.with_scope("This lesson is part 1 of 9: x. " + "word " * 80, parts)
    assert out.startswith("This lesson is part 1 of 2: the cipher. word") and len(out.split()) == 60
    assert gs.with_scope("Just this.", []) == "Just this."


def test_scope_sentence_names_the_part_and_the_next_part_is_found():
    parts = [{"title": "the cipher"}, {"title": "the CLI"}, {"title": "tests"}]
    assert gs.scope_sentence(parts, 2) == "This lesson is part 2 of 3: the CLI."
    assert gs.scope_sentence(parts, 4) == "" and gs.scope_sentence(parts[:1]) == ""
    assert gs.with_scope("This lesson is part 1 of 3: the cipher. We build it.", parts, index=2).startswith("This lesson is part 2 of 3: the CLI. We build it.")
    assert gs.next_part({"goalParts": parts}) == {"index": 2, "total": 3, "title": "the CLI"}  # no goalPart: part 1
    assert gs.next_part({"goalParts": parts, "goalPart": 2}) == {"index": 3, "total": 3, "title": "tests"}
    assert gs.next_part({"goalParts": parts, "goalPart": 3}) is None
    assert gs.next_part({"goalParts": parts[:1]}) is None and gs.next_part({}) is None
    assert gs.part_goal("a project", parts, 2) == "a project, part 2: the CLI"
    rule = gs.part_rule("a project", parts, 2)
    assert "PART 2 OF 3" in rule and "part 1: the cipher" in rule and "part 3: tests" in rule and "Plan ONLY part 2" in rule
    assert "This is the last part" in gs.part_rule("a project", parts, 3)
