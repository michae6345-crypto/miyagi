"""Which model answers the learner (answers lane, Dec 6): Haiku 5.5 by default, Sonnet 5.5 for the hard asks.

One rule for every answer path (typed Ask, talk to bon, Explain this / highlight). Fast circle to ask keeps its own
copy of the same rule (coach/fast_ask.py choose_model). Never Opus: every purpose goes through llm.model_for.

    request                                                    purpose (default model)
    a simple question ("what is this?", "what does append do")  <base>            (Haiku)
    a hard question (why / how / error / fix / compare / long)  <base>_deep       (Sonnet)
    style "simpler": the first answer in plainer words           <base>            (Haiku)
    style "more": one level deeper than the first answer         <base>_deep       (Sonnet)
    a highlight of at most SHORT_LINES short lines, plain        explain_selection_short (Haiku)
    a longer highlight, or "more" on one                         explain_selection (Sonnet)
    one keyword highlighted (def, return, self ...)              no model: coach/glossary.py

Each purpose is a row in server/models.py ("coach.<purpose>"), so COACH_MODEL_<PURPOSE> still overrides it.
"""

from __future__ import annotations

import re

# a question that needs reasoning, not a definition: the same words as fast_ask._HARD, plus the learner's own trouble
HARD = re.compile(
    r"\b(why|how|explain|difference|differs?|compare|versus|vs|debug|fix|wrong|errors?|bugs?|broken|crash(?:es|ed)?|"
    r"traceback|exception|fails?|failing|failed|should|better|best|optimi[sz]e|instead|when|which|"
    r"(?:does|is)n'?t\s+work|not\s+working|my\s+code)\b",
    re.IGNORECASE,
)
SIMPLE_MAX_WORDS = 8  # a longer question is a real question: Sonnet
SHORT_LINES = 3  # a highlight of up to this many lines ...
SHORT_CHARS = 160  # ... and this many characters is explained by Haiku


def hard(question: str | None) -> bool:
    """A question that needs Sonnet: more than SIMPLE_MAX_WORDS words, or why / how / error / fix ... words."""
    q = " ".join(str(question or "").split())
    return bool(q) and (len(q.split()) > SIMPLE_MAX_WORDS or bool(HARD.search(q)))


def ask(question: str | None, style: str = "plain", base: str = "ask") -> str:
    """The purpose for a free question: `base` (Haiku) or `<base>_deep` (Sonnet). style "more" is always deep,
    "simpler" never."""
    if style == "more":
        return f"{base}_deep"
    if style == "simpler":
        return base
    return f"{base}_deep" if hard(question) else base


def selection(text: str | None, style: str = "plain") -> str:
    """The purpose for explaining highlighted text: short and plain (or simpler) -> Haiku, else Sonnet."""
    if style == "more":
        return "explain_selection"
    t = (text or "").strip()
    short = len(t.splitlines()) <= SHORT_LINES and len(t) <= SHORT_CHARS
    return "explain_selection_short" if style == "simpler" or short else "explain_selection"
