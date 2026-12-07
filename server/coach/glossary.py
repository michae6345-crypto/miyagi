"""One highlighted keyword, explained with no model call (answers lane, Dec 6).

A learner who highlights `def` or `self` gets the same few true sentences every time, at once and for free. Anything
longer than one known word goes to the model (coach/selection.py). Python first; a few JavaScript words, picked by
the editor's languageId so `this` and `self` never get the other language's answer.
"""

from __future__ import annotations

PY: dict[str, str] = {
    "def": "def starts a function definition. The name after it is the function's name, the names in the brackets "
           "are its parameters, and the indented lines below are its body, run each time the function is called.",
    "return": "return ends the function and hands a value back to whoever called it. With no value it hands back "
              "None. Lines after a return in the same block never run.",
    "self": "self is the object a method was called on. In obj.move(), self inside move is obj, so self.x reads or "
            "sets that object's own x.",
    "class": "class defines a new kind of object. Its indented body holds the methods and shared values every object "
             "made from it gets.",
    "__init__": "__init__ runs once when a new object is made from the class. It usually stores the arguments on "
                "self so the other methods can use them.",
    "import": "import loads a module so this file can use it. After import numpy as np, numpy's functions are "
              "reached as np.something.",
    "from": "from module import name brings one name from a module straight into this file, so you can write name "
            "instead of module.name.",
    "as": "as gives something a shorter or clearer name: import numpy as np, or with open(p) as f.",
    "lambda": "lambda makes a small unnamed function in one expression: lambda x: x * 2 takes x and returns x * 2.",
    "yield": "yield makes the function a generator. Each yield hands one value to the loop reading it, then the "
             "function pauses there until the next value is asked for.",
    "with": "with opens something that must be closed again, like a file, and closes it for you when the indented "
            "block ends, even after an error.",
    "try": "try runs its block and watches for errors. If one happens, Python jumps to the matching except block "
           "instead of stopping the program.",
    "except": "except catches an error raised in the try block above it. except ValueError catches only that kind; "
              "the code below it runs instead of crashing.",
    "finally": "finally holds code that runs after try and except no matter what happened, often to clean up.",
    "raise": "raise stops normal flow with an error on purpose, for example raise ValueError(\"bad input\").",
    "pass": "pass does nothing. It fills a block that must not be empty, like a function you'll write later.",
    "break": "break leaves the nearest for or while loop at once; the code after the loop runs next.",
    "continue": "continue skips the rest of this loop pass and starts the next one.",
    "None": "None is Python's value for nothing. A function without a return gives back None.",
    "True": "True is one of Python's two truth values, the result of a comparison that holds, like 3 > 2.",
    "False": "False is one of Python's two truth values, the result of a comparison that doesn't hold, like 2 > 3.",
    "elif": "elif means else if: it checks its condition only when every if and elif above it was false.",
    "else": "else runs its block when the if (and every elif) above it was false.",
    "while": "while repeats its block as long as its condition stays true. Something in the block must change it, "
             "or the loop never ends.",
    "for": "for runs its block once for each item: for x in items gives x the next item on every pass.",
    "in": "in checks membership (3 in [1, 2, 3] is True), and in a for loop it names what to loop over.",
    "is": "is checks whether two names point to the very same object. Use == to compare values; use is for None.",
    "not": "not flips a truth value: not True is False.",
    "and": "and is true only when both sides are true. If the left side is false, the right side isn't checked.",
    "or": "or is true when either side is true. If the left side is true, the right side isn't checked.",
    "global": "global lets a function assign to a variable defined at the top of the file instead of making a new "
              "local one.",
    "async": "async def makes a coroutine: a function that can pause at await while other work runs.",
    "await": "await pauses this coroutine until the awaited work finishes, then gives its result.",
    "assert": "assert checks that something is true and stops with an AssertionError if it isn't.",
    "print": "print writes its arguments to the terminal, separated by spaces, followed by a new line.",
    "len": "len gives the number of items in a list, string, dict or other collection.",
    "range": "range(n) counts 0, 1, ... up to n - 1. range(a, b) counts from a up to b - 1.",
}

JS: dict[str, str] = {
    "const": "const declares a name that can't be assigned again. An object or array behind it can still change "
             "inside.",
    "let": "let declares a variable that can change, visible only inside the nearest { } block.",
    "var": "var declares a variable scoped to the whole function, not the block. Modern code uses let or const.",
    "function": "function defines a reusable block of code with a name, parameters in brackets and a body in braces.",
    "this": "this is the object a function was called on. In obj.run(), this inside run is obj.",
    "return": "return ends the function and hands a value back to the caller.",
    "async": "async makes a function return a Promise, so it can use await inside.",
    "await": "await pauses the async function until the Promise settles, then gives its value.",
    "=>": "=> makes an arrow function: (x) => x * 2 takes x and returns x * 2. It keeps the surrounding this.",
    "===": "=== compares value and type, so 1 === \"1\" is false. Prefer it over ==.",
}

JS_LANGS = {"javascript", "typescript", "javascriptreact", "typescriptreact"}


def lookup(text: str | None, language_id: str | None = None) -> str | None:
    """The explanation for one highlighted keyword, or None (more than one word, or a word not listed)."""
    word = (text or "").strip().rstrip(":;,(")
    if not word or len(word.split()) != 1 or len(word) > 12:
        return None
    lang = (language_id or "").lower()
    table = JS if lang in JS_LANGS else PY if lang in ("", "python") else {}
    return table.get(word)
