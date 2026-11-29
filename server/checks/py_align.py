"""The learner's Python in the step's own names and operand order, so a check written against the tutorial's
spelling reads the learner's program and not their naming (MIC-82: generated lessons).

A generated lesson's code checks are regexes over the tutorial's code (``x_train\\s*=\\s*x_train\\s*/\\s*255``,
``def\\s+f_real\\(x,\\s*t\\):``, ``return\\s+a\\s*\\+\\s*b``). Correct code in the learner's own names or order missed
them:

* ``(X_train, Y_train), ... = mnist.load_data()`` and every later line in ``X_train``;
* ``for i in range(5):`` for ``for epoch in range(5):``; ``with open(p) as fh`` for ``as f``; a local ``hidden``
  for ``h``; ``def f_real(xs, ts)`` for ``(x, t)``; ``import numpy as npy``;
* ``b + a`` for ``a + b``, ``x * 2`` for ``2 * x``, ``0 == n % 2`` for ``n % 2 == 0``, ``y > x`` for ``x < y``;
* ``fit(x, y, batch_size=32, epochs=5)`` for ``fit(x, y, epochs=5, batch_size=32)``; ``n += 1`` for ``n = n + 1``.

How: both programs are read through py_canon's canonical rewrite, then each statement of the step's code is unified
with an unused statement of the learner's (any order; a compound statement's body against its own body). Two
statements unify when they are the same tree up to

* a one-to-one renaming of names, **anchored**: a learner name takes a step name only where both are *bound* by the
  statements being unified (an assignment target, a parameter of the same-named function, a loop / comprehension /
  ``with`` / ``except`` / import alias target). A name that is only *used* must already map, or be the same name. So
  roles decide, never a guess: ``full = last + first`` never reads as ``full = first + last`` by swapping two names;
* commutative operands either way round (``+`` without a string or list operand, ``*``, ``&``, ``|``, ``^``;
  ``==``, ``!=``, ``is``, ``is not``; ``<`` / ``>`` and ``<=`` / ``>=`` flipped), keyword arguments in any order,
  ``x op= v`` for ``x = x op v`` (not a ``+`` of lists or strings); type hints are ignored.

Never renamed: def / class names (other code calls them), attributes, keyword argument names, imported modules,
builtins, names the learner never binds, and ``pinned`` (names the step's own words ask for: "Rename add to
add_numbers", see ``pinned_names``). A rename onto a name the learner still uses for something else is dropped.

``views`` gives the learner's code (comments stripped) with the renames applied to the text as typed, then the
canonical program with the renames and orders applied. Both are the learner's own program, renamed and reordered
where that changes nothing it does: a wrong program stays wrong (``a - b`` for ``b - a``, ``range(2000)``, a missing
update, a value the step fixes, a commented-out line). Text that doesn't parse (OCR'd lines without their indents)
is read line by line.

Pure: text in, text out; never raises; bounded work (a node budget per pair, a cache of recent pairs).
"""
from __future__ import annotations

import ast
import io
import keyword
import re
import tokenize
from functools import lru_cache
from typing import Iterable

from . import py_canon

BUDGET = 60_000          # node comparisons per (learner, step code) pair; past it, what aligned so far is kept
MAX_STATEMENTS = 1_500   # learner statements considered (a bigger file is not a lesson file)
_COMMUTATIVE = (ast.Add, ast.Mult, ast.BitAnd, ast.BitOr, ast.BitXor)
_FLIP = {ast.Eq: ast.Eq, ast.NotEq: ast.NotEq, ast.Is: ast.Is, ast.IsNot: ast.IsNot,
         ast.Lt: ast.Gt, ast.Gt: ast.Lt, ast.LtE: ast.GtE, ast.GtE: ast.LtE}
_UPDATE_OPS = (ast.Add, ast.Sub, ast.Mult, ast.Div, ast.FloorDiv, ast.Mod, ast.Pow, ast.MatMult)
# the learner's in-place update read as the step's x = x op v: never /= //= %= **= @= (numpy's in-place true division
# of an int array raises, @= is not supported), and only + - * (the same value for numbers and float arrays)
_IN_PLACE_OK = (ast.Add, ast.Sub, ast.Mult)
_MAGIC = re.compile(r"^([ \t]*)[%!].*$", re.M)  # IPython magics / shell escapes in a notebook's cells
_SEQ_CALLS = {"str", "list", "tuple", "repr", "format", "input", "chr", "bytes", "bytearray", "ascii"}
_SEQ_METHODS = {"join", "format", "upper", "lower", "strip", "lstrip", "rstrip", "replace", "title", "capitalize",
                "casefold", "split", "rsplit", "splitlines", "read", "readline", "readlines", "decode", "encode",
                "zfill", "center", "ljust", "rjust", "removeprefix", "removesuffix"}
_SEQ_TYPES = {"str", "list", "tuple", "bytes", "List", "Tuple", "Sequence"}


class _Out(Exception):
    """The node budget ran out."""


# ---------------------------------------------------------------- what the step's words ask for

_Q = r"[`'\"]?"
_ID = _Q + r"([A-Za-z_]\w*)" + _Q
_NAMED = [  # the name a naming phrase gives: "called X", "name it X", "rename A to B", "store it in X"
    re.compile(r"\b(?:called|named|labell?ed|name\s+(?:it|them)|call\s+(?:it|them))\s+" + _ID, re.I),
    re.compile(r"\bre-?nam(?:e|es|ed|ing)\s+(?:the\s+(?:\w+\s+)?)?" + _ID + r"\s+(?:to|as|into)\s+" + _ID, re.I),
    re.compile(r"\bname\s+the\s+\w+\s+" + _ID, re.I),  # "Name the model net"
    re.compile(r"\bre-?nam(?:e|es|ed|ing)\b[^.;\n]{0,60}?\b(?:to|as|into)\s+" + _ID, re.I),
    re.compile(r"\b(?:stor(?:e|es|ed|ing)|sav(?:e|es|ed|ing)|keep|put)\b[^.;\n]{0,40}?\bin\s+(?:a\s+variable\s+)?"
               + _ID, re.I),
    re.compile(r"\bassign(?:s|ed|ing)?\b[^.;\n]{0,40}?\bto\s+" + _ID, re.I),
]
_NOT_NAMES = {"a", "an", "the", "it", "its", "this", "that", "them", "these", "those", "to", "in", "as", "your",
              "my", "one", "variable", "function", "file", "memory", "called", "named", "new", "same"}


def pinned_names(step: dict | None) -> frozenset[str]:
    """Names the step's own words ask for (its title, instructions and ``what``): the name a naming phrase gives
    ("Rename add to add_numbers": both; "a function called add that takes a and b": add only; "store it in a variable
    called history"), and a lone identifier in backticks ("Build `model` with ..."). A learner name is never renamed
    onto one of these, nor one of these away."""
    if not isinstance(step, dict):
        return frozenset()
    parts: list[str] = []
    for key in ("title", "instructions", "what"):
        v = step.get(key)
        parts += [str(x) for x in v] if isinstance(v, list) else [str(v)] if v else []
    out: set[str] = set()
    prose = "\n".join(parts)
    for rx in _NAMED:
        for m in rx.finditer(prose):
            out |= {g for g in m.groups() if g and g.lower() not in _NOT_NAMES}
    out |= set(re.findall(r"`\s*([A-Za-z_]\w*)\s*`", prose))  # "Build `model`": the step gives the name
    return frozenset(out)


# ---------------------------------------------------------------- the step's code

def _no_magics(text: str) -> str:
    return _MAGIC.sub(lambda m: m.group(1) + "pass", text)


@lru_cache(maxsize=512)
def _python(code: str) -> bool:
    """``code`` parses as Python (a notebook's ``%pip`` / ``!ls`` lines aside); a shell command doesn't."""
    if not code.strip():
        return False
    try:
        ast.parse(_no_magics(code))
        return True
    except (SyntaxError, ValueError, RecursionError, MemoryError):
        try:
            import textwrap

            ast.parse(textwrap.dedent(_no_magics(code)))
            return True
        except (SyntaxError, ValueError, RecursionError, MemoryError):
            return False


def prior_code(steps: list[dict], step_id: str | None) -> str:
    """The Python code of the lesson's steps before ``step_id``, in order (a step whose code is a shell command or
    doesn't parse is left out): the names the learner made earlier, for a later step to anchor them."""
    out = []
    for s in steps or []:
        if not isinstance(s, dict) or s.get("id") == step_id:
            break
        code = str(s.get("code") or "")
        if _python(code):
            out.append(code.strip("\n"))
    else:
        return ""  # step_id isn't in the lesson: no earlier steps to speak of
    return "\n".join(out)


def step_reference(step: dict | None) -> str | None:
    """What a learner's code is aligned to: the lesson's earlier steps' Python (``_prior_code``, with_lesson_code)
    and the step's own code, the parts that parse. None when the step has no Python code of its own."""
    if not isinstance(step, dict):
        return None
    code = str(step.get("code") or "")
    if not _python(code):
        return None
    prior = str(step.get("_prior_code") or "")
    return f"{prior}\n{code}" if prior and _python(f"{prior}\n{code}") else code


# ---------------------------------------------------------------- reading the two programs


def _line_statements(text: str) -> list[tuple[int, ast.stmt]]:
    """(line index, statement) for each line that parses on its own: OCR'd code has no indents, so a ``def`` / ``for``
    header is read as a header (``pass`` for a body)."""
    out = []
    for i, raw in enumerate(text.split("\n")):
        s = raw.strip()
        if not s or s.startswith("#"):
            continue
        tree = py_canon.canonical_tree(s + " pass" if s.endswith(":") else s)
        if tree is not None and len(tree.body) == 1:
            out.append((i, tree.body[0]))
    return out


def _local(alias: ast.alias) -> str:
    return alias.asname or alias.name.split(".")[0]


def _names(trees: Iterable[ast.AST]) -> tuple[set[str], set[str], set[str]]:
    """(names bound as variables, def / class names, every identifier the code uses or binds)."""
    bound, defs, every = set(), set(), set()
    for tree in trees:
        for n in ast.walk(tree):
            if isinstance(n, ast.Name):
                every.add(n.id)
                if isinstance(n.ctx, (ast.Store, ast.Del)):
                    bound.add(n.id)
            elif isinstance(n, ast.arg):
                bound.add(n.arg)
                every.add(n.arg)
            elif isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                defs.add(n.name)
                every.add(n.name)
            elif isinstance(n, ast.alias):
                bound.add(_local(n))
                every.add(_local(n))
            elif isinstance(n, ast.ExceptHandler) and n.name:
                bound.add(n.name)
                every.add(n.name)
            elif isinstance(n, (ast.Global, ast.Nonlocal)):
                every.update(n.names)
    return bound, defs, every


def _locals(fn: ast.AST) -> set[str]:
    """The names a function binds in its own scope (parameters, assignments, loop / ``with`` / ``except`` targets,
    imports, nested def / class names), less what it declares ``global`` / ``nonlocal``."""
    a = fn.args
    out = {x.arg for x in [*a.posonlyargs, *a.args, *a.kwonlyargs, *(v for v in (a.vararg, a.kwarg) if v)]}
    declared: set[str] = set()
    stack = list(fn.body)
    while stack:
        n = stack.pop()
        if isinstance(n, (ast.Global, ast.Nonlocal)):
            declared.update(n.names)
            continue
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            out.add(n.name)
            continue  # its body is its own scope
        if isinstance(n, ast.Lambda):
            continue
        if isinstance(n, ast.Name) and isinstance(n.ctx, (ast.Store, ast.Del)):
            out.add(n.id)
        elif isinstance(n, ast.alias):
            out.add(_local(n))
        elif isinstance(n, ast.ExceptHandler) and n.name:
            out.add(n.name)
        stack.extend(ast.iter_child_nodes(n))
    return out - declared


def _scopes(trees: Iterable[ast.AST]) -> dict[int, tuple[set[str], set[str]]]:
    """Each function: (its locals, every identifier read or bound anywhere inside it, free reads included)."""
    out: dict[int, tuple[set[str], set[str]]] = {}
    for tree in trees:
        for fn in ast.walk(tree):
            if isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef)):
                _, _, inside = _names([*fn.body, fn.args])
                out[id(fn)] = (_locals(fn), inside)
    return out


def _homes(trees: Iterable[ast.AST], bound: bool = False) -> dict[str, set[str | None]]:
    """Each identifier's homes: the names of the functions it is a local of where it occurs, None where it is a
    module-level (or global, or free) name. ``a`` of ``def add(a, b)`` and ``a`` set in ``main()`` are two names.
    ``bound``: only where the code binds it (``if b == 0:`` alone, a step's fragment for inside divide(), binds no
    module-level ``b``)."""
    homes: dict[str, set[str | None]] = {}

    def put(name: str, stack: list, binds: bool = True) -> None:
        if bound and not binds:
            return
        home = next((fn.name for fn, loc in reversed(stack) if name in loc), None)
        homes.setdefault(name, set()).add(home)

    def visit(node: ast.AST, stack: list) -> None:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            put(node.name, stack)  # a def's name lives where it is defined
            for d in [*node.decorator_list, *node.args.defaults, *(d for d in node.args.kw_defaults if d)]:
                visit(d, stack)
            inner = [*stack, (node, _locals(node))]
            a = node.args
            for x in [*a.posonlyargs, *a.args, *a.kwonlyargs, *(v for v in (a.vararg, a.kwarg) if v)]:
                put(x.arg, inner)
            for st in node.body:
                visit(st, inner)
            return
        if isinstance(node, ast.Name):
            put(node.id, stack, isinstance(node.ctx, (ast.Store, ast.Del)))
        elif isinstance(node, ast.arg):
            put(node.arg, stack)
        elif isinstance(node, ast.alias):
            put(_local(node), stack)
        elif isinstance(node, ast.ExceptHandler) and node.name:
            put(node.name, stack)
        elif isinstance(node, (ast.Global, ast.Nonlocal)) and not bound:
            for n in node.names:
                homes.setdefault(n, set()).add(None)
        for child in ast.iter_child_nodes(node):
            visit(child, stack)

    for tree in trees:
        visit(tree, [])
    return homes


def _seqlike(node: ast.AST | None, seq: set[str]) -> bool:
    """A string / list / tuple value (where ``+`` concatenates, so its order matters)."""
    if isinstance(node, ast.Constant):
        return isinstance(node.value, (str, bytes))
    if isinstance(node, (ast.JoinedStr, ast.List, ast.Tuple, ast.ListComp, ast.Dict, ast.DictComp)):
        return True
    if isinstance(node, ast.Name):
        return node.id in seq
    if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Mult)):
        return _seqlike(node.left, seq) or _seqlike(node.right, seq)
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Mod):
        return _seqlike(node.left, seq)
    if isinstance(node, ast.Call):
        f = node.func
        return (isinstance(f, ast.Name) and f.id in _SEQ_CALLS) or (isinstance(f, ast.Attribute)
                                                                    and f.attr in _SEQ_METHODS)
    if isinstance(node, ast.Subscript):
        return isinstance(node.slice, ast.Slice) and _seqlike(node.value, seq)
    return False


_PURE_MODULES = {"np", "numpy", "math", "torch", "tf", "jnp", "scipy", "pd"}
_NUM_CALLS = {"len", "abs", "int", "float", "round", "sum", "min", "max", "complex", "pow", "divmod"}


def _numeric(node: ast.AST | None, num: set[str]) -> bool:
    """Provably a number (or an array of them), where ``+`` is the same either way round: a numeric literal, a name
    the code only ever sets to one (``_num_names``), ``-x``, a quotient / difference / power / matrix product, a sum or
    product of numbers, ``len()`` / ``float()`` / ``abs()`` ..., or a call into numpy / math / torch."""
    if isinstance(node, ast.Constant):
        return isinstance(node.value, (int, float, complex)) and not isinstance(node.value, bool)
    if isinstance(node, ast.Name):
        return node.id in num
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.USub, ast.UAdd)):
        return _numeric(node.operand, num)
    if isinstance(node, ast.BinOp):
        if isinstance(node.op, (ast.Sub, ast.Div, ast.FloorDiv, ast.Pow, ast.MatMult)):
            return True
        return _numeric(node.left, num) and _numeric(node.right, num)
    if isinstance(node, ast.Call):
        f = node.func
        if isinstance(f, ast.Name):
            return f.id in _NUM_CALLS
        root = f
        while isinstance(root, ast.Attribute):
            root = root.value
        return isinstance(root, ast.Name) and root.id in _PURE_MODULES
    if isinstance(node, ast.Attribute):  # math.pi, np.e
        return isinstance(node.value, ast.Name) and node.value.id in _PURE_MODULES
    return False


def _num_names(trees: Iterable[ast.AST]) -> set[str]:
    """Names that only ever hold numbers: every assignment of the name is numeric (``_numeric``), or it is a
    parameter that every call of its function passes a number (``add(2, 3)``) or whose default / hint is one."""
    return _num_evidence(trees)[0]


def _num_evidence(trees: Iterable[ast.AST]) -> tuple[set[str], set[str]]:
    """(names that only ever hold numbers, names the code gives something else at least once: an assignment that
    isn't provably a number, or a call that passes one, ``add(first_name, last_name)``)."""
    trees = list(trees)
    num: set[str] = set()
    other: set[str] = set()
    for _ in range(3):
        before = len(num)
        sets: dict[str, list[bool]] = {}
        for tree in trees:
            for n in ast.walk(tree):
                if isinstance(n, ast.Assign):
                    for t in n.targets:
                        if isinstance(t, ast.Name):
                            sets.setdefault(t.id, []).append(_numeric(n.value, num))
                        elif isinstance(t, (ast.Tuple, ast.List)):
                            for e in t.elts:
                                if isinstance(e, ast.Name):
                                    sets.setdefault(e.id, []).append(False)
                elif isinstance(n, (ast.AugAssign, ast.AnnAssign)) and isinstance(n.target, ast.Name) and n.value:
                    sets.setdefault(n.target.id, []).append(_numeric(n.value, num))
                elif isinstance(n, (ast.For, ast.comprehension)) and isinstance(n.target, ast.Name):
                    it = n.iter
                    ok = isinstance(it, ast.Call) and isinstance(it.func, ast.Name) and it.func.id == "range"
                    sets.setdefault(n.target.id, []).append(ok)
        num |= {k for k, v in sets.items() if v and all(v)}
        other |= {k for k, v in sets.items() if not all(v)}
        defs = {n.name: n for tree in trees for n in ast.walk(tree) if isinstance(n, (ast.FunctionDef,
                                                                                    ast.AsyncFunctionDef))}
        calls: dict[str, list[ast.Call]] = {}
        for tree in trees:
            for n in ast.walk(tree):
                if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id in defs:
                    calls.setdefault(n.func.id, []).append(n)
        for name, fn in defs.items():
            params = [*fn.args.posonlyargs, *fn.args.args]
            for i, a in enumerate(params):
                hinted = isinstance(a.annotation, ast.Name) and a.annotation.id in ("int", "float", "complex")
                cs = calls.get(name, [])
                passed = bool(cs) and all(i < len(c.args) and _numeric(c.args[i], num) for c in cs)
                if hinted or passed:
                    num.add(a.arg)
                elif any(i >= len(c.args) or not _numeric(c.args[i], num) for c in cs):
                    other.add(a.arg)
        if len(num) == before:
            break
    return num, other - num


def _scalar(node: ast.AST | None, scalars: set[str]) -> bool:
    """A plain Python number (immutable): a numeric literal, a name set only to those, len() / int() / float() ...,
    arithmetic of them. Never a numpy / torch value (an array)."""
    if isinstance(node, ast.Constant):
        return isinstance(node.value, (int, float, complex)) and not isinstance(node.value, bool)
    if isinstance(node, ast.Name):
        return node.id in scalars
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.USub, ast.UAdd)):
        return _scalar(node.operand, scalars)
    if isinstance(node, ast.BinOp) and not isinstance(node.op, ast.MatMult):
        return _scalar(node.left, scalars) and _scalar(node.right, scalars)
    return isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in _NUM_CALLS


def _scalar_names(trees: Iterable[ast.AST]) -> set[str]:
    """Names every assignment (and update) of which is a plain number: ``total = 0`` ... ``total += k`` with k a
    range() loop variable."""
    trees = list(trees)
    out: set[str] = set()
    for _ in range(3):
        sets: dict[str, list[bool]] = {}
        for tree in trees:
            for n in ast.walk(tree):
                if isinstance(n, ast.Assign):
                    for t in n.targets:
                        for e in (t.elts if isinstance(t, (ast.Tuple, ast.List)) else [t]):
                            if isinstance(e, ast.Name):
                                sets.setdefault(e.id, []).append(t is e and _scalar(n.value, out))
                elif isinstance(n, (ast.AugAssign, ast.AnnAssign)) and isinstance(n.target, ast.Name) and n.value:
                    sets.setdefault(n.target.id, []).append(_scalar(n.value, out))
                elif isinstance(n, (ast.For, ast.comprehension)) and isinstance(n.target, ast.Name):
                    it = n.iter
                    sets.setdefault(n.target.id, []).append(isinstance(it, ast.Call) and isinstance(it.func, ast.Name)
                                                             and it.func.id == "range")
                elif isinstance(n, ast.arg):
                    sets.setdefault(n.arg, []).append(False)  # a parameter: whatever the caller passes
        new = {k for k, v in sets.items() if v and all(v)}
        if new == out:
            break
        out = new
    return out


def _calls(node: ast.AST) -> bool:
    """A call that may do something (not len() / float() / numpy ...): two of them swapped run in another order."""
    for n in ast.walk(node):
        if isinstance(n, ast.Call) and not _numeric(n, set()):
            return True
    return False


def _seq_annotation(node: ast.AST | None) -> bool:
    if isinstance(node, ast.Subscript):
        node = node.value
    return isinstance(node, ast.Name) and node.id in _SEQ_TYPES


def _seq_names(trees: Iterable[ast.AST]) -> set[str]:
    """Names the code sets to a string / list / tuple (or hints as one), a few rounds deep (``s = t + "!"``)."""
    trees = list(trees)
    seq: set[str] = set()
    for _ in range(3):
        before = len(seq)
        for tree in trees:
            for n in ast.walk(tree):
                if isinstance(n, (ast.Assign, ast.AnnAssign, ast.AugAssign)) and _seqlike(n.value, seq):
                    for t in n.targets if isinstance(n, ast.Assign) else [n.target]:
                        if isinstance(t, ast.Name):
                            seq.add(t.id)
                elif isinstance(n, ast.AnnAssign) and isinstance(n.target, ast.Name) and _seq_annotation(
                        n.annotation):
                    seq.add(n.target.id)
                elif isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    plain = [*n.args.posonlyargs, *n.args.args]
                    cs = [c for t in trees for c in ast.walk(t) if isinstance(c, ast.Call)
                          and isinstance(c.func, ast.Name) and c.func.id == n.name]
                    for i, a in enumerate(plain):
                        if any(i < len(c.args) and _seqlike(c.args[i], seq) for c in cs):
                            seq.add(a.arg)
                if isinstance(n, ast.arguments):
                    plain = [*n.posonlyargs, *n.args]
                    for a, d in zip(plain[len(plain) - len(n.defaults):], n.defaults):
                        if _seqlike(d, seq):
                            seq.add(a.arg)
                    for a in [*plain, *n.kwonlyargs]:
                        if _seq_annotation(a.annotation):
                            seq.add(a.arg)
        if len(seq) == before:
            break
    return seq


def _same_place(a: ast.AST, b: ast.AST) -> bool:
    """``a`` and ``b`` are the same name / attribute (``x`` / ``self.n``), whatever their ctx."""
    if isinstance(a, ast.Name) and isinstance(b, ast.Name):
        return a.id == b.id
    if isinstance(a, ast.Attribute) and isinstance(b, ast.Attribute):
        return a.attr == b.attr and _same_place(a.value, b.value)
    return False


# ---------------------------------------------------------------- unification

class _Unifier:
    """Unify learner statements (``l``) with the step's (``r``): ``env`` learner name -> step name (one to one),
    ``ops`` the reorders to apply to learner nodes."""

    def __init__(self, renamable: set[str], targets: set[str], seq_l: set[str], seq_r: set[str],
                 num_l: set[str] = frozenset(), num_r: set[str] = frozenset(), other_l: set[str] = frozenset(),
                 scalar_l: set[str] = frozenset()):
        self.renamable, self.targets, self.seq_l, self.seq_r = renamable, targets, seq_l, seq_r
        self.num_l, self.num_r, self.other_l, self.scalar_l = num_l, num_r, other_l, scalar_l
        self.budget = BUDGET
        self.env: dict[str, str] = {}
        self.inv: dict[str, str] = {}
        self.ops: list[tuple] = []
        self.used: set[int] = set()
        self.used_order: list[int] = []
        self.matched: set[int] = set()  # the step statements matched (ids)
        self.matched_order: list[int] = []

    # -- state
    def snap(self) -> tuple:
        return dict(self.env), dict(self.inv), len(self.ops), (len(self.used_order), len(self.matched_order))

    def back(self, s: tuple) -> None:
        self.env, self.inv = s[0], s[1]
        del self.ops[s[2]:]
        nu, nm = s[3]
        for k in self.used_order[nu:]:
            self.used.discard(k)
        del self.used_order[nu:]
        for k in self.matched_order[nm:]:
            self.matched.discard(k)
        del self.matched_order[nm:]

    def bind(self, ln: str, rn: str) -> bool:
        """A binding site in both statements: the learner's name takes the step's (anchored)."""
        if ln in self.env:
            return self.env[ln] == rn
        if rn in self.inv:
            return False
        if ln != rn and not (ln in self.renamable and rn in self.targets):
            return False
        self.env[ln], self.inv[rn] = rn, ln
        return True

    def use(self, ln: str, rn: str) -> bool:
        """A use: the name must already map, or be the same name nothing else maps to."""
        if ln in self.env:
            return self.env[ln] == rn
        return rn not in self.inv and ln == rn

    # -- expressions
    def u(self, l: ast.AST, r: ast.AST) -> bool:
        self.budget -= 1
        if self.budget < 0:
            raise _Out
        if type(l) is not type(r):
            return False
        fn = getattr(self, "u_" + type(l).__name__, None)
        return fn(l, r) if fn is not None else self.fields(l, r, l._fields)

    def fields(self, l: ast.AST, r: ast.AST, names: Iterable[str]) -> bool:
        return all(self.field(getattr(l, f, None), getattr(r, f, None)) for f in names)

    def field(self, a, b) -> bool:
        if isinstance(a, ast.AST) and isinstance(b, ast.AST):
            return self.u(a, b)
        if isinstance(a, list) and isinstance(b, list):
            return len(a) == len(b) and all(self.field(x, y) for x, y in zip(a, b))
        if isinstance(a, (ast.AST, list)) or isinstance(b, (ast.AST, list)):
            return False
        return a == b

    def u_Name(self, l: ast.Name, r: ast.Name) -> bool:
        if type(l.ctx) is not type(r.ctx):
            return False
        return self.bind(l.id, r.id) if isinstance(l.ctx, (ast.Store, ast.Del)) else self.use(l.id, r.id)

    def u_Constant(self, l: ast.Constant, r: ast.Constant) -> bool:
        a, b = l.value, r.value
        return type(a) is type(b) and (a == b or (a != a and b != b))  # 1 is not 1.0 nor True; nan is nan

    def u_arg(self, l: ast.arg, r: ast.arg) -> bool:  # a type hint doesn't change the program
        return self.bind(l.arg, r.arg)

    def u_alias(self, l: ast.alias, r: ast.alias) -> bool:
        return l.name == r.name and self.bind(_local(l), _local(r))

    def u_Call(self, l: ast.Call, r: ast.Call) -> bool:
        if not (self.u(l.func, r.func) and self.field(l.args, r.args)) or len(l.keywords) != len(r.keywords):
            return False
        lk, rk = [k.arg for k in l.keywords], [k.arg for k in r.keywords]
        if lk == rk:
            return self.field(l.keywords, r.keywords)
        if None in lk or None in rk or sorted(lk) != sorted(rk) or len(set(lk)) != len(lk):
            return False  # another set of keywords, or a **kwargs whose place matters
        mine = {k.arg: k for k in l.keywords}
        if not all(self.u(mine[k.arg].value, k.value) for k in r.keywords):
            return False
        self.ops.append(("kw", l, rk))
        return True

    def u_BinOp(self, l: ast.BinOp, r: ast.BinOp) -> bool:
        if type(l.op) is not type(r.op):
            return False
        s = self.snap()
        if self.u(l.left, r.left) and self.u(l.right, r.right):
            return True
        self.back(s)
        if not isinstance(l.op, _COMMUTATIVE) or self._ordered(l, r) or (_calls(l.left) and _calls(l.right)):
            return False
        if self.u(l.left, r.right) and self.u(l.right, r.left):
            self.ops.append(("swap", l))
            return True
        return False

    def _ordered(self, l: ast.BinOp, r: ast.BinOp) -> bool:
        """The operands' order may matter: ``+`` of a string / list on either side, or ``+`` where neither the
        learner's nor the step's code proves an operand a number (two parameters of unknown type may be strings:
        ``last + first``; ``add(2, 3)`` in the step's code proves add's); ``|`` of dicts."""
        if isinstance(l.op, ast.Add):
            if any(_seqlike(x, self.seq_l) for x in (l.left, l.right)) \
                    or any(_seqlike(x, self.seq_r) for x in (r.left, r.right)):
                return True
            if any(_numeric(x, self.num_l) for x in (l.left, l.right)):
                return False  # the learner's own code proves it a number
            if any(isinstance(x, ast.Name) and x.id in self.other_l for x in (l.left, l.right)):
                return True  # the learner's code gives it something else (add(first_name, last_name))
            return not any(_numeric(x, self.num_r) for x in (r.left, r.right))
        if isinstance(l.op, ast.BitOr):
            return any(isinstance(x, (ast.Dict, ast.DictComp)) for x in (l.left, l.right, r.left, r.right))
        return False

    def u_Compare(self, l: ast.Compare, r: ast.Compare) -> bool:
        s = self.snap()
        if self.u(l.left, r.left) and self.field(l.ops, r.ops) and self.field(l.comparators, r.comparators):
            return True
        self.back(s)
        if len(l.ops) != 1 or len(r.ops) != 1 or _FLIP.get(type(l.ops[0])) is not type(r.ops[0]):
            return False
        if self.u(l.left, r.comparators[0]) and self.u(l.comparators[0], r.left):
            self.ops.append(("flip", l))
            return True
        return False

    def _comp(self, l: ast.AST, r: ast.AST, parts: tuple[str, ...]) -> bool:  # its loop variables first
        return self.field(l.generators, r.generators) and self.fields(l, r, parts)

    def u_ListComp(self, l, r) -> bool:
        return self._comp(l, r, ("elt",))

    u_SetComp = u_GeneratorExp = u_ListComp

    def u_DictComp(self, l, r) -> bool:
        return self._comp(l, r, ("key", "value"))

    # -- statements
    def u_FunctionDef(self, l, r) -> bool:  # same name (callers use it), same parameters; decorators don't bind
        if l.name != r.name or not self.u(l.args, r.args):
            return False
        self.body(l.body, r.body)
        return True

    u_AsyncFunctionDef = u_FunctionDef

    def u_ClassDef(self, l, r) -> bool:
        if l.name != r.name or not (self.field(l.bases, r.bases) and self.field(l.keywords, r.keywords)):
            return False
        self.body(l.body, r.body)
        return True

    def u_For(self, l, r) -> bool:
        if not (self.u(l.target, r.target) and self.u(l.iter, r.iter)):
            return False
        self.body(l.body, r.body)
        self.body(l.orelse, r.orelse)
        return True

    u_AsyncFor = u_For

    def u_While(self, l, r) -> bool:
        if not self.u(l.test, r.test):
            return False
        self.body(l.body, r.body)
        self.body(l.orelse, r.orelse)
        return True

    u_If = u_While

    def u_With(self, l, r) -> bool:
        if not self.field(l.items, r.items):
            return False
        self.body(l.body, r.body)
        return True

    u_AsyncWith = u_With

    def u_Try(self, l, r) -> bool:
        for part in ("body", "handlers", "orelse", "finalbody"):
            self.body(getattr(l, part), getattr(r, part))
        return True

    u_TryStar = u_Try

    def u_ExceptHandler(self, l, r) -> bool:
        if not self.field(l.type, r.type) or (l.name is None) != (r.name is None):
            return False
        if l.name is not None and not self.bind(l.name, r.name):
            return False
        self.body(l.body, r.body)
        return True

    def stmt(self, l: ast.AST, r: ast.AST) -> bool:
        if isinstance(l, ast.AugAssign) and isinstance(r, ast.Assign):
            return self._update(l, r, "aug")
        if isinstance(l, ast.Assign) and isinstance(r, ast.AugAssign):
            return self._update(r, l, "assign")
        return self.u(l, r)

    def _update(self, aug: ast.AugAssign, asg: ast.Assign, learner: str) -> bool:
        """``x op= v`` and ``x = x op v`` (or ``x = v op x`` for a commutative op): the same update."""
        if len(asg.targets) != 1 or not isinstance(asg.value, ast.BinOp) or type(asg.value.op) is not type(aug.op):
            return False
        if not isinstance(aug.op, _UPDATE_OPS) or not isinstance(aug.target, (ast.Name, ast.Attribute)):
            return False
        seq = self.seq_l if learner == "aug" else self.seq_r
        if isinstance(aug.op, ast.Add) and (_seqlike(aug.value, seq) or _seqlike(asg.value, seq)
                                            or (isinstance(aug.target, ast.Name) and aug.target.id in seq)):
            return False  # += on a list mutates it in place; = + makes a new one
        t, v = asg.targets[0], asg.value
        if _same_place(v.left, t):
            other, swapped = v.right, False
        elif isinstance(aug.op, _COMMUTATIVE) and _same_place(v.right, t):
            other, swapped = v.left, True
        else:
            return False
        if learner == "aug":  # the learner wrote x += v, the step x = x + v
            if not isinstance(aug.op, _IN_PLACE_OK) or not (isinstance(aug.target, ast.Name)
                                                            and aug.target.id in self.scalar_l):
                return False  # an array updated in place is not a new one (casting, aliasing): a number only
            if not (self.u(aug.target, t) and self.u(aug.value, other)):
                return False
            self.ops.append(("aug>assign", aug, swapped))
        else:  # the learner wrote x = x + v, the step x += v
            if not (self.u(t, aug.target) and self.u(other, aug.value)):
                return False
            self.ops.append(("assign>aug", asg, swapped))
        return True

    def body(self, ls: list, rs: list) -> None:
        """Each step statement with one unused learner statement of ``ls``: from just after the last match on,
        then from the top. A statement that matches none is left out (the learner may not have written it)."""
        start = 0
        for r in rs:
            order = [*range(start, len(ls)), *range(0, min(start, len(ls)))]
            for i in order:
                l = ls[i]
                if id(l) in self.used or not (type(l) is type(r) or {type(l), type(r)} == {ast.AugAssign,
                                                                                         ast.Assign}):
                    continue
                s = self.snap()
                try:
                    ok = self.stmt(l, r)
                except _Out:
                    self.back(s)
                    raise
                if ok:
                    self.used.add(id(l))
                    self.used_order.append(id(l))
                    self.matched.add(id(r))
                    self.matched_order.append(id(r))
                    start = i + 1
                    break
                self.back(s)


# ---------------------------------------------------------------- writing the learner's code back

def _flip(op: ast.cmpop) -> ast.cmpop:
    return _FLIP[type(op)]()


class _Apply(ast.NodeTransformer):
    def __init__(self, ren: dict[str, str], ops: list[tuple]):
        self.ren = ren
        self.ops = {id(op[1]): op for op in ops}

    def visit_Name(self, n: ast.Name) -> ast.AST:
        n.id = self.ren.get(n.id, n.id)
        return n

    def visit_arg(self, n: ast.arg) -> ast.AST:
        n.arg, n.annotation = self.ren.get(n.arg, n.arg), None
        return n

    def visit_alias(self, n: ast.alias) -> ast.AST:
        local = _local(n)
        if local in self.ren and (n.asname or "." not in n.name):
            n.asname = self.ren[local]
        return n

    def visit_ExceptHandler(self, n: ast.ExceptHandler) -> ast.AST:
        if n.name:
            n.name = self.ren.get(n.name, n.name)
        self.generic_visit(n)
        return n

    def visit_Global(self, n: ast.AST) -> ast.AST:
        n.names = [self.ren.get(x, x) for x in n.names]
        return n

    visit_Nonlocal = visit_Global

    def visit_FunctionDef(self, n: ast.AST) -> ast.AST:
        self.generic_visit(n)
        n.returns = None
        return n

    visit_AsyncFunctionDef = visit_FunctionDef

    def visit_BinOp(self, n: ast.BinOp) -> ast.AST:
        self.generic_visit(n)
        if id(n) in self.ops:
            n.left, n.right = n.right, n.left
        return n

    def visit_Compare(self, n: ast.Compare) -> ast.AST:
        self.generic_visit(n)
        if id(n) in self.ops:
            n.left, n.comparators[0], n.ops = n.comparators[0], n.left, [_flip(n.ops[0])]
        return n

    def visit_Call(self, n: ast.Call) -> ast.AST:
        self.generic_visit(n)
        if (op := self.ops.get(id(n))) is not None:
            place = {k: i for i, k in enumerate(op[2])}
            n.keywords.sort(key=lambda k: place.get(k.arg, len(place)))
        return n

    def visit_AugAssign(self, n: ast.AugAssign) -> ast.AST:
        op = self.ops.get(id(n))
        self.generic_visit(n)
        if op is None:
            return n
        load = _as_load(n.target)
        value = ast.BinOp(n.value, n.op, load) if op[2] else ast.BinOp(load, n.op, n.value)
        return ast.copy_location(ast.Assign(targets=[n.target], value=value), n)

    def visit_Assign(self, n: ast.Assign) -> ast.AST:
        op = self.ops.get(id(n))
        self.generic_visit(n)
        if op is None or not isinstance(n.value, ast.BinOp):
            return n
        other = n.value.left if op[2] else n.value.right
        return ast.copy_location(ast.AugAssign(target=n.targets[0], op=n.value.op, value=other), n)


def _as_load(node: ast.AST) -> ast.AST:
    if isinstance(node, ast.Name):
        return ast.Name(node.id, ast.Load())
    if isinstance(node, ast.Attribute):
        return ast.Attribute(_as_load(node.value) if isinstance(node.value, (ast.Name, ast.Attribute)) else node.value,
                             node.attr, ast.Load())
    return node


def _unparse(node: ast.AST) -> str | None:
    try:
        return py_canon._bare_tuples(ast.unparse(ast.fix_missing_locations(node)))
    except (RecursionError, ValueError, TypeError, AttributeError, SyntaxError):
        return None


def _rename_tokens(text: str, ren: dict[str, str]) -> str | None:
    """``text`` as typed with each name of ``ren`` renamed where it is a variable: never an attribute (``x.name``)
    or a keyword argument's name (``f(name=...)``), never inside a string. None when ``text`` doesn't tokenize."""
    try:
        toks = list(tokenize.generate_tokens(io.StringIO(text).readline))
    except (tokenize.TokenError, IndentationError, SyntaxError, ValueError):
        return None
    skip = (tokenize.NL, tokenize.NEWLINE, tokenize.COMMENT, tokenize.INDENT, tokenize.DEDENT)
    sig = [t for t in toks if t.type not in skip]
    brackets: list[str] = []
    edits = []
    for k, t in enumerate(sig):
        prev = sig[k - 1] if k else None
        if t.type == tokenize.OP and t.string in "([{":
            kind = "other"
            if t.string == "(" and prev is not None:
                before = sig[k - 2] if k >= 2 else None
                if prev.type == tokenize.NAME and before is not None and before.string == "def":
                    kind = "def"
                elif (prev.type == tokenize.NAME and not keyword.iskeyword(prev.string)) or prev.string in (")", "]"):
                    kind = "call"  # f(...), x[0](...), f()(...); class C(Base, metaclass=M) too
            brackets.append(kind)
        elif t.type == tokenize.OP and t.string in ")]}":
            if brackets:
                brackets.pop()
        elif t.type == tokenize.NAME and t.string in ren:
            if prev is not None and prev.type == tokenize.OP and prev.string == ".":
                continue
            nxt = sig[k + 1] if k + 1 < len(sig) else None
            if brackets and brackets[-1] == "call" and nxt is not None and nxt.string == "=":
                continue
            edits.append((t.start, t.end, ren[t.string]))
    if not edits:
        return text
    lines = text.split("\n")
    for (r0, c0), (_, c1), new in reversed(edits):
        ln = lines[r0 - 1]
        lines[r0 - 1] = ln[:c0] + new + ln[c1:]
    return "\n".join(lines)


_QUOTED = re.compile(r"""("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?)""")


def _rename_lines(text: str, ren: dict[str, str]) -> str:
    """The same as _rename_tokens for text that doesn't tokenize (OCR'd lines): word by word, outside quotes, never
    after a ``.`` or as ``f(name=...)``."""
    if not ren:
        return text
    rx = re.compile(r"(?<![\w.])(" + "|".join(sorted(map(re.escape, ren), key=len, reverse=True)) + r")(?!\w)")

    def code(seg: str) -> str:
        def sub(m: re.Match[str]) -> str:
            before, after = seg[:m.start()].rstrip(), seg[m.end():]
            if re.match(r"\s*=(?!=)", after) and before.endswith(("(", ",")):
                return m.group(0)  # a keyword argument's name
            return ren[m.group(1)]
        return rx.sub(sub, seg)

    out = []
    for line in text.split("\n"):
        parts = _QUOTED.split(line)
        out.append("".join(p if i % 2 else code(p) for i, p in enumerate(parts)))
    return "\n".join(out)


# ---------------------------------------------------------------- the entry point

def _preorder(body: list) -> list[ast.stmt]:
    out: list[ast.stmt] = []
    for st in body:
        out.append(st)
        for part in ("body", "orelse", "finalbody"):
            out += _preorder(getattr(st, part, None) or [])
        for h in getattr(st, "handlers", None) or []:
            out += _preorder(h.body)
    return out


class _Core:
    """Two programs aligned: the learner's text (comments stripped), its tree (or its lines' statements), the step's
    tree, the unifier's state after the strict pass, and the renames that survive the collision check."""

    def __init__(self, text, lt, by_line, rt, un, ren, ref_names, step_ids, keep, homes_l, homes_rb):
        self.text, self.lt, self.by_line, self.rt, self.un, self.ren = text, lt, by_line, rt, un, ren
        self.ref_names, self.step_ids, self.keep = ref_names, step_ids, keep
        self.homes_l, self.homes_rb = homes_l, homes_rb


def _core(learner: str, ref: str, pinned: frozenset[str], own: str | None = None) -> _Core | None:
    """Align ``learner`` to ``ref`` (see the module docstring). ``own``: the step's own code, the tail of ``ref``
    (its statements are ``step_ids``). Fresh trees every call: views() rewrites them."""
    rt = py_canon.canonical_tree(_no_magics(ref))
    if rt is None or not rt.body:
        return None
    from .code_text import strip_comments  # a commented-out line is not code, in any names

    text = strip_comments(learner, "py")
    lt = py_canon.canonical_tree(_no_magics(text))
    by_line = _line_statements(text) if lt is None else []
    if lt is not None:
        top = list(lt.body)
        nested = [n for st in top for n in ast.walk(st) if isinstance(n, ast.stmt) and n is not st]
        pool, trees = top + nested, [lt]
    else:
        pool = [st for _, st in by_line]
        trees = pool
    if not pool or len(pool) > MAX_STATEMENTS:
        return None
    lb, ldefs, every = _names(trees)
    rb, rdefs, r_every = _names([rt])
    # scopes: where each name is a local (a function's name) or module-level (None); OCR'd lines have none
    homes_l = _homes([lt]) if lt is not None else {n: {None} for n in every}
    homes_rb = _homes([rt], bound=True)
    # a name the step's code binds (in the same function, or at its top level, where a step's fragment lives) keeps
    # its meaning: only a name of the learner's own takes a step name. lb / ub swapped, or x where the step has t, is
    # never "aligned" by trading the two names; main()'s own `a` is not add()'s parameter `a`
    keep = {n for n in every if n in homes_rb and ((None in homes_rb[n] and n in lb)
                                                   or homes_l.get(n, {None}) & homes_rb[n])}
    renamable = {n for n in lb - ldefs - pinned - keep if not n.startswith("__")}
    targets = {n for n in rb - rdefs - pinned if not n.startswith("__")}
    num_l, other_l = _num_evidence(trees)
    un = _Unifier(renamable, targets, _seq_names(trees), _seq_names([rt]), num_l, _num_names([rt]), other_l,
                  _scalar_names(trees))
    # OCR'd lines are flat (a def's body lines sit beside its header): so is the step's code then
    ref_stmts = list(rt.body) if lt is not None else _preorder(rt.body)
    try:
        un.body(pool, ref_stmts)
    except _Out:
        pass  # keep what aligned before the budget ran out
    ren = {k: v for k, v in un.env.items() if k != v}
    scopes = _scopes([lt]) if lt is not None else {}
    changed = True
    while changed:  # a rename onto a name the learner still uses for something else where it reads it: dropped
        changed = False
        for k, v in list(ren.items()):
            if v in ren:
                continue
            clash = bool(homes_l.get(k, {None}) & homes_l.get(v, set()))
            for loc, inside in scopes.values():
                # x local to add() renamed to b while add() reads the global b; a global k renamed onto add()'s
                # local v while add() reads the global k
                if (k in loc and v in inside) or (v in loc and k in inside and k not in loc):
                    clash = True
            if clash:
                del ren[k]
                changed = True
    n_own = 0
    if own is not None and (ot := py_canon.canonical_tree(_no_magics(own))) is not None:
        n_own = len(ot.body)
    own_top = rt.body[len(rt.body) - n_own:] if n_own else []
    step_ids = {id(st) for st in _preorder(own_top)}
    return _Core(text, lt, by_line, rt, un, ren, rb | r_every, step_ids, keep, homes_l, homes_rb)


@lru_cache(maxsize=256)
def _views(learner: str, ref: str, pinned: frozenset[str]) -> tuple[str, ...]:
    c = _core(learner, ref, pinned)
    if c is None or (not c.ren and not c.un.ops):
        return ()
    text, ren, un = c.text, c.ren, c.un
    out: list[str] = []
    if ren:
        renamed = _rename_tokens(text, ren) if c.lt is not None else None
        out.append(renamed if renamed is not None else _rename_lines(text, ren))
    try:
        if c.lt is not None:
            whole = _unparse(_Apply(ren, un.ops).visit(c.lt))
            if whole is not None:
                out.append(whole)
        else:
            lines = text.split("\n")
            lines = _rename_lines(text, ren).split("\n") if ren else lines
            tf = _Apply(ren, un.ops)
            for i, st in c.by_line:
                printed = _unparse(tf.visit(st))
                if printed is not None:
                    indent = lines[i][:len(lines[i]) - len(lines[i].lstrip())]
                    lines[i] = indent + printed.split("\n")[0]
            out.append("\n".join(lines))
    except (RecursionError, AttributeError, TypeError, ValueError):
        pass
    return tuple(dict.fromkeys(v for v in out if v and v != learner))


def views(learner: str, ref: str | None, pinned: frozenset[str] = frozenset()) -> list[str]:
    """The learner's code in the step's names and operand order (see the module docstring): [] when ``ref`` (the
    step's code) doesn't parse, nothing aligns, or nothing would change."""
    if not learner or not ref or len(learner) > py_canon.MAX_CHARS or len(ref) > py_canon.MAX_CHARS:
        return []
    try:
        return list(_views(learner, ref, frozenset(pinned)))
    except (RecursionError, MemoryError, ValueError, TypeError, AttributeError):
        return []


# ---------------------------------------------------------------- the step's statement, written another way

_NUMBER = re.compile(r"(?<![\w.])(?:\d{1,3}(?:,\d{3})+|\d+(?:_\d+)*)?(?:\.\d+)?(?:[eE][-+]?\d+)?(?![\w])")
_WORDISH = re.compile(r"[A-Za-z_][\w.\-]{0,29}")
MAX_DEVIATIONS = 3


def _prose(step: dict) -> str:
    parts: list[str] = []
    for key in ("title", "instructions", "what"):
        v = step.get(key)
        parts += [str(x) for x in v] if isinstance(v, list) else [str(v)] if v else []
    return "\n".join(parts)


def _numbers(prose: str) -> set[float]:
    out = set()
    for m in _NUMBER.finditer(prose):
        tok = m.group(0).replace(",", "").replace("_", "")
        if tok and any(ch.isdigit() for ch in tok):
            try:
                out.add(float(tok))
            except ValueError:
                continue
    return out


_CODE_SPANS = re.compile(r"`[^`\n]+`|'[^'\n]{1,40}'|\"[^\"\n]{1,40}\"|\w+\s*=\s*[\[(]?\s*['\"]?[\w.\-]+")


def _stated(value, nums: set[float], words: str) -> bool:
    """The step's words give this value: a number among their numbers; a short word or True / False only where the
    words write code (in backticks, in quotes, ``name=value``): "accuracy metrics" describes, ``metrics=['accuracy']``
    fixes."""
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return float(value) in nums
    if isinstance(value, bool) or value is None or (isinstance(value, str) and _WORDISH.fullmatch(value)):
        code = " ".join(_CODE_SPANS.findall(words))
        return re.search(rf"(?<![\w.]){re.escape(str(value))}(?![\w])", code) is not None
    return False


class _Near(_Unifier):
    """A relaxed unifier for one step statement and one learner statement, after the strict pass: it lets a name
    stand for another of the lesson's variables, a constant differ, or a name the step asks for be another, and
    records each (``mismatches``). Commutative orders are still tried strictly first."""

    def __init__(self, core: _Core, pinned: frozenset[str]):
        un = core.un
        super().__init__(un.renamable, un.targets, un.seq_l, un.seq_r, un.num_l, un.num_r, un.other_l, un.scalar_l)
        self.env, self.inv = dict(un.env), dict(un.inv)
        self.ref_names, self.pinned, self.keep = core.ref_names, pinned, core.keep
        self.homes_l, self.homes_rb = core.homes_l, core.homes_rb
        self.mismatches: list[tuple] = []
        self.strict = 0

    def snap(self) -> tuple:
        return (*super().snap(), len(self.mismatches))

    def back(self, s: tuple) -> None:
        super().back(s[:4])
        del self.mismatches[s[4]:]

    def use(self, ln: str, rn: str) -> bool:
        if super().use(ln, rn) or self.strict:
            return super().use(ln, rn)
        mine = self.env.get(ln) if ln in self.env else (ln if ln in self.keep and ln not in self.inv else None)
        here = self.homes_l.get(ln, {None})
        if mine is not None and mine != rn and here & self.homes_rb.get(mine, set()) \
                and here & self.homes_rb.get(rn, set()):  # two variables the step makes where this line is
            self.mismatches.append(("var", ln, mine, rn))
            return True
        return self._named(ln, rn)

    def bind(self, ln: str, rn: str) -> bool:
        if super().bind(ln, rn):
            return True
        return False if self.strict else self._named(ln, rn)

    def _named(self, ln: str, rn: str) -> bool:
        if rn in self.pinned and ln != rn and ln not in self.env and rn not in self.inv:
            self.mismatches.append(("named", ln, rn))
            self.env[ln], self.inv[rn] = rn, ln
            return True
        return False

    def u_Constant(self, l: ast.Constant, r: ast.Constant) -> bool:
        if super().u_Constant(l, r):
            return True
        a, b = l.value, r.value
        num = (int, float)
        if isinstance(a, num) and isinstance(b, num) and not isinstance(a, bool) and not isinstance(b, bool):
            if float(a) == float(b):
                return True  # 255 for 255.0
        elif type(a) is not type(b):
            return False
        if self.strict:
            return False
        self.mismatches.append(("value", a, b))
        return True

    def _strict_first(self, fn, l, r) -> bool:
        s = self.snap()
        self.strict += 1
        try:
            if fn(self, l, r):
                return True
        finally:
            self.strict -= 1
        self.back(s)
        return None  # noqa: the relaxed straight try follows

    def u_BinOp(self, l: ast.BinOp, r: ast.BinOp) -> bool:
        if self._strict_first(_Unifier.u_BinOp, l, r):
            return True
        if self.strict or type(l.op) is not type(r.op):
            return False
        if isinstance(l.op, _COMMUTATIVE) and self._swapped_alone(l, r):
            return False  # q + p for a + b: maybe the other order of a sum, never "uses q where the step uses a"
        return self.u(l.left, r.left) and self.u(l.right, r.right)

    def _swapped_alone(self, l: ast.BinOp, r: ast.BinOp) -> bool:
        """The operands unify the other way round (whether or not the order may matter)."""
        s = self.snap()
        self.strict += 1
        try:
            return bool(self.u(l.left, r.right) and self.u(l.right, r.left))
        finally:
            self.strict -= 1
            self.back(s)

    def u_Compare(self, l: ast.Compare, r: ast.Compare) -> bool:
        if self._strict_first(_Unifier.u_Compare, l, r):
            return True
        if self.strict:
            return False
        return self.u(l.left, r.left) and self.field(l.ops, r.ops) and self.field(l.comparators, r.comparators)


_QUIET_CALLS = {"print", "display", "pprint", "help", "dir", "type"}


def _quiet(st: ast.stmt) -> bool:
    """A statement whose other spelling changes nothing the step makes: a print / display line, a bare expression,
    an import, ``pass``."""
    if isinstance(st, (ast.Import, ast.ImportFrom, ast.Pass)):
        return True
    if isinstance(st, ast.Expr):
        v = st.value
        if not isinstance(v, ast.Call):
            return True
        f = v.func
        return isinstance(f, ast.Name) and f.id in _QUIET_CALLS
    return False


def _shown(text_lines: list[str], st: ast.stmt, by_line: dict[int, int] | None) -> str:
    n = by_line.get(id(st)) if by_line is not None else (getattr(st, "lineno", 0) or 0) - 1
    line = text_lines[n].strip() if n is not None and 0 <= n < len(text_lines) else ""
    if not line:
        line = (_unparse(st) or "").split("\n")[0]
    return line if len(line) <= 90 else line[:87] + "..."


def _why(shown: str, mism: list[tuple]) -> str:
    bits = []
    for m in mism:
        if m[0] == "var":
            bits.append(f"uses {m[1]} where the step uses {m[3]}")
        elif m[0] == "value":
            bits.append(f"has {m[1]!r} where the step says {m[2]!r}")
        else:
            bits.append(f"calls it {m[1]}: the step names it {m[2]}")
    return f"`{shown}` " + "; ".join(dict.fromkeys(bits))


DEVIATION_BUDGET = 60_000  # node comparisons for one deviation() call, over all its files and statements
PAIR_CAP = 20_000  # (step statement, learner statement) pairs of one type considered, at most


@lru_cache(maxsize=256)
def _deviation(learners: tuple[str, ...], ref: str, own: str, pinned: frozenset[str], prose: str) -> str | None:
    cores = [c for c in (_core(t, ref, pinned, own) for t in learners) if c is not None and c.step_ids]
    if not cores:
        return None
    nums, words = _numbers(prose), prose
    # a step statement is there when any of the step's files has it as such (the test file's add(10, 20) is not a
    # deviation from the add(2, 3) the main file has): matched by its place in the step's code, file by file
    def own_stmts(c: _Core) -> list[ast.stmt]:
        return [st for st in _preorder(list(c.rt.body)) if id(st) in c.step_ids]

    there = set()
    for c in cores:
        there |= {i for i, st in enumerate(own_stmts(c)) if id(st) in c.un.matched}
    budget = DEVIATION_BUDGET
    pairs = 0
    for c in cores:
        un = c.un
        lines = c.text.split("\n")
        line_of = {id(st): i for i, st in c.by_line} if c.lt is None else None
        pool = list(c.lt.body) + [n for st in c.lt.body for n in ast.walk(st) if isinstance(n, ast.stmt)
                                  and n is not st] if c.lt is not None else [st for _, st in c.by_line]
        free = [l for l in pool if id(l) not in un.used]
        for i, r in enumerate(own_stmts(c)):
            if i in there or _quiet(r):
                continue
            best: tuple[int, list[tuple], ast.stmt] | None = None
            for l in free:
                if type(l) is not type(r) and {type(l), type(r)} != {ast.AugAssign, ast.Assign}:
                    continue
                pairs += 1
                if pairs > PAIR_CAP or budget <= 0:
                    return None  # too much to weigh: no verdict rather than a slow one
                near = _Near(c, pinned)
                near.budget = min(2_000, budget)
                try:
                    ok = near.stmt(l, r)
                except _Out:
                    ok = False
                budget -= min(2_000, budget) - max(near.budget, 0)
                if not ok or not near.mismatches or len(near.mismatches) > MAX_DEVIATIONS:
                    continue
                if any(m[0] == "value" and not (_stated(m[2], nums, words) and not _stated(m[1], nums, words))
                       for m in near.mismatches):
                    continue  # a value the step's words don't fix is the learner's to choose
                if best is None or len(near.mismatches) < best[0]:
                    best = (len(near.mismatches), list(near.mismatches), l)
            if best is not None:
                return _why(_shown(lines, best[2], line_of), best[1])
    return None


def deviation(learner: str | list[str] | tuple[str, ...], step: dict | None) -> str | None:
    """A statement of the step's own code that the learner's code has nowhere as such, while one of the learner's
    statements is that statement except for (at most three of), in any of ``learner`` (one text, or each of the
    step's files: a statement any of them has as such is there): one of the lesson's variables in place of another
    (``test_images = train_images / 255``, ``if a == 0`` in a guard on ``b``), a value the step's words state
    (``epochs=2`` where the instructions say ``epochs=5``), or another name where the step's words name it
    ("Build `model`": ``network = ...``). Why, for a Not yet; else None. Print lines, bare expressions and imports
    are never held against the learner; a value the step's words don't give is the learner's choice."""
    ref = step_reference(step)
    texts = tuple(t for t in ([learner] if isinstance(learner, str) else list(learner or []))
                  if t and len(t) <= py_canon.MAX_CHARS)
    if not texts or not ref:
        return None
    try:
        return _deviation(texts, ref, str(step.get("code") or ""), pinned_names(step), _prose(step))
    except (RecursionError, MemoryError, ValueError, TypeError, AttributeError):
        return None
