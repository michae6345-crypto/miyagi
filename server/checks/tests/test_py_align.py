"""py_align: the learner's Python in the step's names and operand order (MIC-82), and the step's statement written
with another variable or a stated value changed. Pure functions: no files, no model."""
from __future__ import annotations

import re
import time

from server.checks import py_align as pa


def hit(pattern: str, learner: str, ref: str, pinned=frozenset()) -> bool:
    """The check's regex finds the learner's code as typed or in an aligned view."""
    return any(re.search(pattern, v) for v in [learner, *pa.views(learner, ref, frozenset(pinned))])


CALC = "def add(a, b):\n    return a + b\n\nprint(add(2, 3))"


# ---------------------------------------------------------------- correct code in the learner's own spelling

def test_other_parameter_names_and_the_sum_the_other_way_round():
    learner = "def add(x, y):\n    return y + x\n\nprint(add(2, 3))\n"
    assert hit(r"def\s+add\(a,\s*b\):", learner, CALC)
    assert hit(r"return\s+a\s*\+\s*b", learner, CALC)


def test_names_made_by_an_earlier_line_follow_into_later_lines():
    ref = ("(x_train, y_train), (x_test, y_test) = mnist.load_data()\nx_train = x_train / 255\n"
           "history = model.fit(x_train, y_train, epochs=5, batch_size=32)")
    learner = ("(X_train, Y_train), (X_test, Y_test) = mnist.load_data()\nX_train = X_train / 255\n"
               "hist = model.fit(X_train, Y_train, batch_size=32, epochs=5)\n")
    assert hit(r"x_train\s*=\s*x_train\s*/\s*255", learner, ref)
    assert hit(r"history\s*=\s*model\.fit\(x_train,\s*y_train,\s*epochs=5", learner, ref)


def test_loop_with_and_except_names():
    ref = "for epoch in range(5):\n    print(epoch)\nwith open(p) as f:\n    data = f.read()"
    learner = "for i in range(5):\n    print(i)\nwith open(p) as fh:\n    data = fh.read()\n"
    assert hit(r"for\s+epoch\s+in\s+range\(5\)", learner, ref)
    assert hit(r"data\s*=\s*f\.read\(\)", learner, ref)


def test_commutative_orders_keywords_and_updates():
    assert hit(r"y\s*=\s*2\s*\*\s*x", "x = 3\ny = x * 2\n", "x = 3\ny = 2 * x")
    assert hit(r"if\s+n\s*%\s*2\s*==\s*0", "n = 4\nif 0 == n % 2:\n    pass\n", "n = 4\nif n % 2 == 0:\n    pass")
    assert hit(r"if\s+lo\s*<\s*hi", "lo, hi = 1, 2\nif hi > lo:\n    pass\n", "lo, hi = 1, 2\nif lo < hi:\n    pass")
    assert hit(r"total\s*=\s*total\s*\+\s*k", "total = 0\nfor k in range(3):\n    total += k\n",
               "total = 0\nfor k in range(3):\n    total = total + k")
    assert hit(r"n\s*\+=\s*1", "n = 0\nn = n + 1\n", "n = 0\nn += 1")


def test_ocr_lines_without_their_indents():
    shown = "calculator.py\ndef add(x, y):\nreturn y + x\nprint(add(2, 3))"
    assert hit(r"def\s+add\(a,\s*b\):", shown, CALC)
    assert hit(r"return\s+a\s*\+\s*b", shown, CALC)


def test_a_notebooks_magics_dont_stop_it():
    ref = "%pip install numpy\nimport numpy as np\nvals = np.arange(5)\ntotal = vals.sum()"
    learner = "!pip install numpy\nimport numpy as np\nv = np.arange(5)\ntotal = v.sum()\n"
    assert hit(r"total\s*=\s*vals\.sum\(\)", learner, ref)


# ---------------------------------------------------------------- wrong code stays wrong

def test_roles_decide_never_a_swap_of_two_names():
    ref = "first = input()\nlast = input()\nfull = first + ' ' + last"
    for learner in ("first = input()\nlast = input()\nfull = last + ' ' + first",
                    "a = input()\nb = input()\nfull = b + ' ' + a"):
        assert not hit(r"full\s*=\s*first\s*\+\s*' '\s*\+\s*last", learner, ref), learner


def test_a_name_the_step_uses_keeps_its_meaning():
    ref = "lb = X_test[0]\nub = X_test[-1]"
    learner = "lb = X_test[-1]\nub = X_test[0]\n"  # bounds swapped: never "aligned" by trading lb and ub
    assert not hit(r"lb\s*=\s*X_test\[0\]", learner, ref)


def test_order_that_matters_stays():
    assert not hit(r"return\s+a\s*-\s*b", "def sub(x, y):\n    return y - x\n", "def sub(a, b):\n    return a - b")
    assert not hit(r"return\s+a\s*/\s*b", "def div(x, y):\n    return y / x\n", "def div(a, b):\n    return a / b")
    assert not hit(r"msg\s*=\s*'Hi '\s*\+\s*name", "name = 'x'\nmsg = name + 'Hi '\n", "name = 'x'\nmsg = 'Hi ' + name")
    # += on a list mutates it; = + makes a new list
    assert not hit(r"xs\s*=\s*xs\s*\+\s*\[1\]", "xs = []\nxs += [1]\n", "xs = []\nxs = xs + [1]")


def test_a_name_the_steps_words_ask_for_is_never_renamed():
    step = {"title": "Rename x to total", "instructions": "Put the cursor on x and press F2."}
    pinned = pa.pinned_names(step)
    assert {"x", "total"} <= pinned
    assert not hit(r"total\s*=\s*5", "x = 5\nprint(x)\n", "total = 5\nprint(total)", pinned)
    assert "model" in pa.pinned_names({"instructions": "Build `model` with models.Sequential."})
    assert "a" not in pa.pinned_names({"what": "An add function that adds two numbers"})


def test_a_rename_onto_a_name_the_learner_still_uses_is_dropped():
    ref = "result = compute()\nprint(result)"
    learner = "out = compute()\nresult = 'other'\nprint(out)\n"
    assert all("result = compute()" not in v for v in pa.views(learner, ref))


def test_def_names_attributes_keywords_and_strings_are_never_renamed():
    ref = "def add(a, b):\n    return a + b\nnum = 4"
    learner = "def plus(a, b):\n    return a + b\nn = 4\nobj.n = n\nf(n=n)\nprint('n')\n"
    views = pa.views(learner, ref)
    assert views and all("def add" not in v for v in views)
    typed = views[0]
    assert "obj.n = num" in typed and "f(n=num)" in typed and "print('n')" in typed


def test_comments_stay_out_in_every_view():
    learner = "def add(x, y):\n    # return x + y\n    return x - y\n"
    assert not hit(r"return\s+a\s*\+\s*b", learner, CALC)


def test_bounded_and_never_raises():
    big = "x = 1\n" * 3000
    t0 = time.perf_counter()
    assert isinstance(pa.views(big, "y = 1\nz = y"), list)
    assert time.perf_counter() - t0 < 5
    assert pa.views("def (:\n", CALC) == [] and pa.views(CALC, "def (:") == [] and pa.views("", CALC) == []


# ---------------------------------------------------------------- the lesson's earlier code

def test_prior_code_is_the_python_of_the_steps_before():
    steps = [{"id": "s1", "code": "python3 -m venv .venv"}, {"id": "s2", "code": "x = load()"},
             {"id": "s3", "code": "y = f(x)"}, {"id": "s4", "code": "z = y"}]
    assert pa.prior_code(steps, "s3") == "x = load()"
    assert pa.prior_code(steps, "nope") == ""
    assert pa.step_reference({"id": "s3", "code": "y = f(x)", "_prior_code": "x = load()"}) == "x = load()\ny = f(x)"
    assert pa.step_reference({"id": "s1", "code": "python3 -m venv .venv"}) is None


# ---------------------------------------------------------------- the step's statement with something else in it

MNIST = {"title": "Import libraries and load MNIST",
         "instructions": "Load MNIST and divide both image arrays by 255.",
         "code": "(train_images, train_labels), (test_images, test_labels) = mnist.load_data()\n"
                 "train_images = train_images / 255\ntest_images = test_images / 255"}


def test_one_of_the_lessons_variables_in_place_of_another():
    learner = MNIST["code"].replace("test_images = test_images", "test_images = train_images")
    why = pa.deviation(learner, MNIST)
    assert why and "uses train_images where the step uses test_images" in why
    assert pa.deviation(MNIST["code"], MNIST) is None
    renamed = MNIST["code"].replace("train_images", "X_tr").replace("test_images", "X_te")
    assert pa.deviation(renamed, MNIST) is None  # the learner's own names, used right


def test_a_guard_on_the_wrong_parameter():
    step = {"title": "Guard against dividing by zero", "code": 'if b == 0:\n    raise ValueError("no")',
            "_prior_code": "def divide(a, b):\n    return a / b"}
    wrong = 'def divide(a, b):\n    if a == 0:\n        raise ValueError("no")\n    return a / b\n'
    assert "uses a where the step uses b" in (pa.deviation(wrong, step) or "")
    assert pa.deviation(wrong.replace("if a ==", "if b =="), step) is None


def test_a_value_the_steps_words_state_and_one_they_dont():
    step = {"instructions": "Train with `history = model.fit(x, y, epochs=5)`.",
            "code": "history = model.fit(x, y, epochs=5, batch_size=64)"}
    assert "2" in (pa.deviation("history = model.fit(x, y, epochs=2, batch_size=64)\n", step) or "")
    assert pa.deviation("history = model.fit(x, y, epochs=5, batch_size=32)\n", step) is None  # 64 is not stated
    words = {"instructions": "Compile with adam and accuracy metrics.",
             "code": "model.compile(optimizer='adam', metrics=['accuracy'])"}
    assert pa.deviation("model.compile(optimizer='adam', metrics=['acc'])\n", words) is None  # described, not fixed
    fixed = {"instructions": "Compile with `metrics=['accuracy']`.", "code": words["code"]}
    assert pa.deviation("model.compile(optimizer='adam', metrics=['acc'])\n", fixed)


def test_another_name_where_the_step_names_one():
    step = {"instructions": "Build `model` with models.Sequential.",
            "code": "model = models.Sequential([layers.Dense(10)])"}
    assert "the step names it model" in (pa.deviation("network = models.Sequential([layers.Dense(10)])\n", step)
                                         or "")
    unnamed = {"instructions": "Build a Sequential model.", "code": step["code"]}
    assert pa.deviation("network = models.Sequential([layers.Dense(10)])\n", unnamed) is None


def test_print_lines_and_imports_are_the_learners_to_word():
    step = {"code": "import numpy as np\nx = np.ones(3)\nprint('x is', x)"}
    assert pa.deviation("import numpy as np\nx = np.ones(3)\nprint('the x:', x)\n", step) is None


# ---------------------------------------------------------------- review round 1 (each reproduced, now held)

def test_a_rename_never_captures_a_global_the_function_reads():
    learner = "b = 5\ndef add(a, x):\n    return a + b\n"  # ignores x, adds the global b
    assert not hit(r"def\s+add\(a,\s*b\):\s*return\s+a\s*\+\s*b", learner, CALC)
    reverse = "n = 3\ndef f(k):\n    return k + n\n"  # a global renamed onto f's own parameter's name
    assert not hit(r"return\s+k\s*\+\s*k", reverse, "k = 3\ndef f(k):\n    return k + k")


def test_plus_of_two_unknown_values_keeps_its_order():
    ref = "def join_names(first, last):\n    return first + last"
    assert not hit(r"return\s+first\s*\+\s*last", "def join_names(first, last):\n    return last + first\n", ref)
    called = ref + "\nprint(join_names('Ada', 'Lovelace'))"  # strings at the call: never swapped either
    assert not hit(r"return\s+first\s*\+\s*last", "def join_names(f, l):\n    return l + f\n", called)
    assert not hit(r"total\s*=\s*f\(\)\s*\*\s*g\(\)", "total = g() * f()\n", "total = f() * g()")  # call order


def test_an_in_place_division_is_not_the_steps_new_array():
    ref = "x_train = x_train / 255"
    assert not hit(r"x_train\s*=\s*x_train\s*/\s*255", "x_train /= 255\n", ref)  # uint8 arrays raise on /=
    assert not hit(r"W\s*=\s*W\s*@\s*M", "W @= M\n", "W = W @ M")


def test_a_naming_sentence_pins_only_the_name_it_gives():
    step = {"instructions": "Define a function called add that takes a and b and returns their sum.",
            "code": "def add(a, b):\n    return a + b"}
    assert pa.pinned_names(step) == frozenset({"add"})
    assert pa.deviation("def add(x, y):\n    return x + y\n", step) is None
    assert {"history"} <= pa.pinned_names({"instructions": "Store the result in a variable called history."})


def test_a_statement_any_of_the_steps_files_has_is_there():
    step = {"instructions": "Call `add(2, 3)` and keep it in result.", "code": "result = add(2, 3)"}
    main, test = "result = add(2, 3)\n", "result = add(10, 20)\nassert result == 30\n"
    assert pa.deviation([main, test], step) is None
    assert pa.deviation([test], step)  # only the test file: 10 where the step says 2


def test_deviation_work_is_bounded():
    step = {"instructions": "Use the values " + ", ".join(str(i) for i in range(60)) + ".",
            "code": "\n".join(f"v{i} = compute(x, {i})" for i in range(60))}
    learner = "x = 1\n" + "\n".join(f"w{j} = compute(x, {j + 1000})" for j in range(1450))
    t0 = time.perf_counter()
    pa.deviation(learner, step)
    assert time.perf_counter() - t0 < 3


# ---------------------------------------------------------------- review round 2

def test_the_learners_own_callers_decide_before_the_steps_numbers():
    ref = "def add(a, b):\n    return a + b\n\nprint(add(2, 3))"
    names = "def add(a, b):\n    return b + a\n\nprint(add(first_name, last_name))\n"
    assert not hit(r"return\s+a\s*\+\s*b", names, ref)  # the learner's add joins two names: order matters
    silent = "def add(a, b):\n    return b + a\n"  # nothing in the learner's code says what a and b are
    assert hit(r"return\s+a\s*\+\s*b", silent, ref)


def test_a_sum_the_other_way_round_is_never_a_wrong_variable():
    step = {"code": "def add(a, b):\n    return a + b"}
    assert pa.deviation("def add(p, q):\n    return q + p\n", step) is None


def test_in_place_only_for_a_plain_number():
    ref = "x = np.zeros(2)\nx = x * 0.5"
    assert not hit(r"x\s*=\s*x\s*\*\s*0\.5", "x = np.zeros(2, dtype='uint8')\nx *= 0.5\n", ref)
    assert hit(r"total\s*=\s*total\s*\+\s*k", "total = 0\nfor k in range(3):\n    total += k\n",
               "total = 0\nfor k in range(3):\n    total = total + k")


def test_more_naming_phrases():
    assert "net" in pa.pinned_names({"instructions": "Name the model net."})
    assert {"add", "add_numbers"} <= pa.pinned_names({"title": "Rename the function add to add_numbers"})
    assert "called" not in pa.pinned_names({"instructions": "Store the result in a variable called total."})


def test_the_steps_parameter_names_never_capture_a_global():
    from server.checks.code_text import canonical_params

    text = "b = 5\ndef add(a, x):\n    return a + b\n"
    assert canonical_params(text, {"add": ["a", "b"]}) == text
    assert "def add(a, b):" in canonical_params("def add(x, y):\n    return x + y\n", {"add": ["a", "b"]})


def test_a_parameter_name_in_a_string_is_no_global():
    from server.checks.code_text import canonical_params

    for text in ('def add(x, y):\n    """Adds a and b."""\n    return x + y\n',
                 "def add(x, y):\n    print('a + b')\n    return x + y\n"):
        assert canonical_params(text, {"add": ["a", "b"]}).startswith("def add(a, b):"), text
