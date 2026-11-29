"""The learner's Python read in one canonical spelling, so a code check matches the program and not its typing.

A lesson's code pattern is written against the step's own code (``for epoch in range(20000):``). Correct code a
learner really writes failed it (the NN demo's Check my work, reported 8 times):

* ``range(20_000)``, ``range(0, 20000)``, ``range(2 * 10_000)``, ``range(int(2e4))``;
* ``epochs = 20000`` once, then ``range(epochs)``;
* ``X.dot(W1)`` / ``np.dot(X, W1)`` / ``np.matmul(X, W1)`` for ``X @ W1``; ``np.transpose(W3)`` / ``W3.transpose()``
  for ``W3.T``; ``np.square(e)`` for ``e ** 2``; ``e.mean()`` for ``np.mean(e)``; ``X.shape[0]`` for ``len(X)``;
  ``np.around(out, 1)`` / ``out.round(1)`` / ``np.round(out, decimals=1)`` for ``np.round(out, 1)``;
* ``dW1 * lr`` for ``lr * dW1``;
* any spacing, quotes, tabs, CRLF line ends, trailing comments, a pasted block at another indentation;
* OCR'd screen text: curly quotes for straight ones, a no-break space for a space.

``views(text)`` gives the extra spellings to search after the text itself fails: ``light`` (text-only: quotes,
line ends, ``20_000``, ``range(0, N)``, a name set once to a number) and ``canonical`` (the AST, rewritten with the
equivalences above and printed back by ``ast.unparse``; None when the text doesn't parse). Every rewrite keeps what
the program does, so a wrong program stays wrong: ``range(2000)`` stays 2000, a missing update stays missing, a file
that doesn't parse gets no canonical view (and code_gate's syntax row fails it).

Pure: text in, text out; never raises.
"""
from __future__ import annotations

import ast
import re
import textwrap

# OCR and word processors: curly quotes, primes and a no-break space for what was typed
_QUOTES = str.maketrans({"“": '"', "”": '"', "„": '"', "‟": '"', "″": '"', "«": '"', "»": '"',
                         "‘": "'", "’": "'", "‚": "'", "‛": "'", "′": "'",
                         " ": " ", " ": " ", " ": " "})
_NUM_UNDERSCORE = re.compile(r"(?<![\w.])\d+(?:_\d+)+\b")  # 20_000 (a literal; never an identifier like w_1_2)
_RANGE_FROM_0 = re.compile(r"\brange\(\s*0\s*,\s*([^,()\n]+?)\s*(?:,\s*1\s*)?\)")
_INT_ASSIGN = re.compile(r"^[ \t]*([A-Za-z_]\w*)[ \t]*=[ \t]*(\d+)[ \t]*;?[ \t]*$", re.M)
MAX_CHARS = 256 * 1024  # a bigger buffer is not a lesson file: no extra views


def light(text: str) -> str:
    """Text-only normalization (works on OCR lines that don't parse): straight quotes, LF line ends, tabs as four
    spaces, ``20_000`` as ``20000``, ``range(0, N)`` as ``range(N)``, and ``range(name)`` as ``range(N)`` when the
    text sets ``name = N`` exactly once and never changes it."""
    t = (text or "").replace("\r\n", "\n").replace("\r", "\n").translate(_QUOTES).replace("\t", "    ")
    t = _NUM_UNDERSCORE.sub(lambda m: m.group(0).replace("_", ""), t)
    t = _RANGE_FROM_0.sub(r"range(\1)", t)
    sets: dict[str, list[str]] = {}
    for m in _INT_ASSIGN.finditer(t):
        sets.setdefault(m.group(1), []).append(m.group(2))
    for name, values in sets.items():
        if len(values) != 1:
            continue
        changed = re.findall(rf"(?<![\w.]){re.escape(name)}\s*(?:[-+*/%@&|^]|//|\*\*|<<|>>)?=(?!=)", t)
        if len(changed) != 1:  # set again, or += / -= somewhere: not a constant
            continue
        t = re.sub(rf"\brange\(\s*{re.escape(name)}\s*\)", f"range({values[0]})", t)
    return t


# ---------------------------------------------------------------- the AST form

def _parse(text: str) -> ast.Module | None:
    for src in (text, textwrap.dedent(text)):
        try:
            return ast.parse(src)
        except (SyntaxError, ValueError, RecursionError, MemoryError):
            continue
    return None


def _numpy_names(tree: ast.Module) -> set[str]:
    names = {"np", "numpy"}
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            names |= {a.asname or a.name for a in node.names if a.name == "numpy"}
    return names


def _constants(tree: ast.Module) -> dict[str, int]:
    """Module-level names bound exactly once, to an int expression, and never rebound anywhere (no other assignment,
    augmented assignment, loop target, import, def, global write)."""
    bound: dict[str, int] = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.Name) and isinstance(node.ctx, (ast.Store, ast.Del)):
            bound[node.id] = bound.get(node.id, 0) + 1
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            bound[node.name] = bound.get(node.name, 0) + 1
        elif isinstance(node, (ast.Import, ast.ImportFrom)):
            for a in node.names:
                n = (a.asname or a.name).split(".")[0]
                bound[n] = bound.get(n, 0) + 1
    out: dict[str, int] = {}
    for st in tree.body:
        if isinstance(st, ast.Assign) and len(st.targets) == 1 and isinstance(st.targets[0], ast.Name):
            name = st.targets[0].id
            v = _int_value(st.value, {})
            if v is not None and bound.get(name) == 1:
                out[name] = v
    return out


def _int_value(node: ast.AST, consts: dict[str, int]) -> int | None:
    """The int an expression of literals is (20000, 20_000, 2 * 10_000, 10 ** 4 * 2, int(2e4)), else None."""
    try:
        if isinstance(node, ast.Constant) and type(node.value) in (int, float):
            v = node.value
            return int(v) if float(v).is_integer() and abs(v) < 10 ** 12 else None
        if isinstance(node, ast.Name):
            return consts.get(node.id)
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
            v = _int_value(node.operand, consts)
            return None if v is None else -v
        if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Sub, ast.Mult, ast.Pow, ast.FloorDiv)):
            a, b = _int_value(node.left, consts), _int_value(node.right, consts)
            if a is None or b is None or (isinstance(node.op, ast.Pow) and not 0 <= b <= 12):
                return None
            if isinstance(node.op, ast.FloorDiv) and b == 0:
                return None
            v = {ast.Add: lambda: a + b, ast.Sub: lambda: a - b, ast.Mult: lambda: a * b,
                 ast.Pow: lambda: a ** b, ast.FloorDiv: lambda: a // b}[type(node.op)]()
            return v if abs(v) < 10 ** 12 else None
        if (isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "int"
                and len(node.args) == 1 and not node.keywords):
            return _int_value(node.args[0], consts)
    except (OverflowError, ValueError, TypeError):
        return None
    return None


def _is_attr(node: ast.AST, owners: set[str], attr: str) -> bool:
    return (isinstance(node, ast.Attribute) and node.attr == attr and isinstance(node.value, ast.Name)
            and node.value.id in owners)


class _Canon(ast.NodeTransformer):
    def __init__(self, np_names: set[str], consts: dict[str, int]):
        self.np, self.consts = np_names, consts

    def visit_Call(self, node: ast.Call) -> ast.AST:
        self.generic_visit(node)
        f, args, kw = node.func, node.args, node.keywords
        if isinstance(f, ast.Name) and f.id == "range" and not kw and 1 <= len(args) <= 3:
            vals = [_int_value(a, self.consts) for a in args]
            if len(args) == 3 and vals[2] == 1:
                args, vals = args[:2], vals[:2]
            if len(args) == 2 and vals[0] == 0:
                args, vals = args[1:], vals[1:]
            new = [ast.Constant(v) if v is not None else a for a, v in zip(args, vals)]
            return ast.copy_location(ast.Call(func=f, args=new, keywords=[]), node)
        # np.round(x, decimals=1) / np.around(x, 1) / x.round(1) -> np.round(x, 1)
        dec = [k.value for k in kw if k.arg == "decimals"]
        if (_is_attr(f, self.np, "round") or _is_attr(f, self.np, "around")) and (
                (not kw and 1 <= len(args) <= 2) or (len(args) == 1 and len(kw) == 1 and dec)):
            return ast.copy_location(ast.Call(ast.Attribute(f.value, "round", ast.Load()), [*args, *dec], []), node)
        if (isinstance(f, ast.Attribute) and f.attr == "round" and not (isinstance(f.value, ast.Name)
                                                                        and f.value.id in self.np)
                and ((not kw and len(args) <= 1) or (not args and len(kw) == 1 and dec))):
            np_name = "np" if "np" in self.np else sorted(self.np)[0]
            return ast.copy_location(ast.Call(ast.Attribute(ast.Name(np_name, ast.Load()), "round", ast.Load()),
                                              [f.value, *args, *dec], []), node)
        if kw:
            return node
        # a.dot(b) / np.dot(a, b) / np.matmul(a, b) -> a @ b
        if isinstance(f, ast.Attribute) and f.attr == "dot" and len(args) == 1 and not _is_attr(f, self.np, "dot"):
            return ast.copy_location(ast.BinOp(f.value, ast.MatMult(), args[0]), node)
        if (_is_attr(f, self.np, "dot") or _is_attr(f, self.np, "matmul")) and len(args) == 2:
            return ast.copy_location(ast.BinOp(args[0], ast.MatMult(), args[1]), node)
        # np.transpose(a) / a.transpose() -> a.T
        if _is_attr(f, self.np, "transpose") and len(args) == 1:
            return ast.copy_location(ast.Attribute(args[0], "T", ast.Load()), node)
        if isinstance(f, ast.Attribute) and f.attr == "transpose" and not args and not _is_attr(f, self.np, "transpose"):
            return ast.copy_location(ast.Attribute(f.value, "T", ast.Load()), node)
        # np.square(e) -> e ** 2
        if _is_attr(f, self.np, "square") and len(args) == 1:
            return ast.copy_location(ast.BinOp(args[0], ast.Pow(), ast.Constant(2)), node)
        # e.mean() -> np.mean(e)
        if isinstance(f, ast.Attribute) and f.attr == "mean" and not args and not (
                isinstance(f.value, ast.Name) and f.value.id in self.np):
            np_name = "np" if "np" in self.np else sorted(self.np)[0]
            return ast.copy_location(ast.Call(ast.Attribute(ast.Name(np_name, ast.Load()), "mean", ast.Load()),
                                              [f.value], []), node)
        return node

    def visit_Subscript(self, node: ast.Subscript) -> ast.AST:
        self.generic_visit(node)
        # X.shape[0] -> len(X)
        if (isinstance(node.ctx, ast.Load) and isinstance(node.value, ast.Attribute) and node.value.attr == "shape"
                and isinstance(node.slice, ast.Constant) and node.slice.value == 0
                and not (isinstance(node.value.value, ast.Name) and node.value.value.id in self.np)):
            return ast.copy_location(ast.Call(ast.Name("len", ast.Load()), [node.value.value], []), node)
        return node

    # dW1 * lr -> lr * dW1 where a step's whole update is two plain names multiplied (W -= dW * lr, W = W - dW * lr):
    # shorter name first (a scalar times an array commutes). Only there: dW * lr * lr is not lr * dW.
    @staticmethod
    def _ordered(node: ast.AST) -> ast.AST:
        if (isinstance(node, ast.BinOp) and isinstance(node.op, ast.Mult) and isinstance(node.left, ast.Name)
                and isinstance(node.right, ast.Name)
                and (len(node.right.id), node.right.id) < (len(node.left.id), node.left.id)):
            node.left, node.right = node.right, node.left
        return node

    def visit_AugAssign(self, node: ast.AugAssign) -> ast.AST:
        self.generic_visit(node)
        node.value = self._ordered(node.value)
        return node

    def visit_BinOp(self, node: ast.BinOp) -> ast.AST:
        self.generic_visit(node)
        if isinstance(node.op, (ast.Add, ast.Sub)):
            node.right = self._ordered(node.right)
        return node


def canonical_tree(text: str) -> ast.Module | None:
    """The program's AST with the equivalences above rewritten (what ``canonical`` prints), or None when it doesn't
    parse (even dedented) or is too big. py_align unifies two of these."""
    if not text or len(text) > MAX_CHARS:
        return None
    tree = _parse(text)  # as typed: a file that doesn't compile (curly quotes pasted from a page too) gets no view
    if tree is None:
        return None
    try:
        return ast.fix_missing_locations(_Canon(_numpy_names(tree), _constants(tree)).visit(tree))
    except (RecursionError, ValueError, TypeError, AttributeError, SyntaxError):
        return None


def canonical(text: str) -> str | None:
    """The program printed back in one canonical spelling (see the module docstring), or None when it doesn't parse
    (even dedented) or is too big."""
    tree = canonical_tree(text)
    if tree is None:
        return None
    try:
        return _bare_tuples(ast.unparse(tree))
    except (RecursionError, ValueError, TypeError, AttributeError, SyntaxError):
        return None


def _bare_tuples(src: str) -> str:
    """``return (h1, h2, out)`` / ``a = (1, 2)`` as typed: ``return h1, h2, out`` (ast.unparse brackets every tuple
    a return, an assignment or a yield gives)."""
    tree = ast.parse(src)
    lines = [ln.encode("utf-8") for ln in src.split("\n")]  # col offsets are UTF-8 byte offsets
    cuts = []
    for node in ast.walk(tree):
        v = getattr(node, "value", None) if isinstance(node, (ast.Return, ast.Assign, ast.AugAssign, ast.Yield)) \
            else None
        if isinstance(v, ast.Tuple) and v.elts and v.lineno == v.end_lineno:
            line = lines[v.lineno - 1]
            if line[v.col_offset:v.col_offset + 1] == b"(" and line[v.end_col_offset - 1:v.end_col_offset] == b")":
                cuts.append((v.lineno - 1, v.col_offset, v.end_col_offset))
    for n, a, b in sorted(cuts, reverse=True):
        lines[n] = lines[n][:a] + lines[n][a + 1:b - 1] + lines[n][b:]
    return "\n".join(ln.decode("utf-8") for ln in lines)


def views(text: str, lang: str | None = "py", ref: str | None = None,
          pinned: frozenset[str] | set[str] = frozenset()) -> list[str]:
    """The other spellings of ``text`` worth searching when it doesn't match as typed: ``light`` (any language),
    then ``canonical`` (Python, or a language not known), then, given the step's own code as ``ref``, the learner's
    code in the step's names and operand order (py_align: ``X_train`` for ``x_train``, ``b + a`` for ``a + b``; never
    a name in ``pinned``). Each differs from ``text``; none repeats."""
    if not text or len(text) > MAX_CHARS:
        return []
    from .code_text import strip_comments  # a commented-out line is not code in any spelling

    out: list[str] = []
    lt = light(strip_comments(text, "py" if lang in (None, "py") else lang))
    if lt != text:
        out.append(lt)
    if lang in (None, "py") and (cn := canonical(text)) is not None and cn != text and cn not in out:
        out.append(cn)
    if lang in (None, "py") and ref:
        from . import py_align

        out += [v for v in py_align.views(text, ref, frozenset(pinned)) if v != text and v not in out]
    return out
