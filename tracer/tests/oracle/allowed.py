"""The differences between Stepscope and the oracle that tests/test_oracle.py accepts.

The oracle reports what Python holds and copies no rule of Stepscope, so every place where Stepscope shows
something else by design is an entry here, with the rule of the PRD/TDD that justifies it.

An entry accepts the differences (oracle/compare.py Diff) of the programs it names whose kind, loc and what
match (re.fullmatch) and whose text on either side (stepscope, a newline, oracle) contains the regex `has`.
`programs` is a space separated list of the two digit prefixes of the corpus files ("17" is 17_yield_from);
`versions` lists the minor versions of Python 3 that it applies to (empty: all of them); `builds` is False where it
does not apply to this patch release (a range of patches, as Python 3.12.0 to 3.12.9).

An entry that matches no difference in one of its programs, on a version it applies to, fails the test: it is
stale (the difference is gone, or the entry is wider than the difference it was written for).
"""
import collections
import re
import sys

from oracle.oracle import UNREADABLE, WRITE_BACK_BUG

Entry = collections.namedtuple("Entry", "programs kind loc what has why versions builds", defaults=("", (), True))

EVERY = " ".join("%02d" % n for n in range(1, 39))
CLASSES = "03 12 19 20 21 29 35"


def applies(entry):
    return entry.builds and (not entry.versions or sys.version_info[1] in entry.versions)


def matches(entry, program, diff):
    return (program[:2] in entry.programs.split() and entry.kind == diff.kind
            and re.fullmatch(entry.loc, diff.loc) is not None and re.fullmatch(entry.what, diff.what) is not None
            and re.search(entry.has, diff.stepscope + "\n" + diff.oracle) is not None)


ALLOWED = [
    # b1: the oracle has a step that Stepscope leaves out.
    Entry("17", "step", ".*", "presence", r"\Aabsent\nexception .*StopIteration",
          "b1: the StopIteration that CPython raises to complete a yield from (or an await) is not a step of the "
          "kind exception nor a row of the problems: docs/plan-next-steps.md S8 (TDD 4.3 'exception' lists "
          "exceptions raised in a user frame; the delegation completion is not an error of the program)"),
    # b2, b5: the repr of an opaque object is only its type.
    Entry("21", "content", ".*", r"extra\.repr", r"\A<property>\n<property object>\Z",
          "b2: a property is an opaque card with the type only: TDD 4.4 'Oggetti senza vista dedicata', PRD F29 "
          "(no fget/fset: no user code and no getattr on properties during the encoding)"),
    Entry("35", "content", ".*", r"extra\.repr", r"\A<traceback>\n<traceback object>\Z",
          "b5: a traceback is an opaque card with the type only (no tb_lineno): TDD 4.4 'Oggetti senza vista "
          "dedicata', PRD F29"),
    # b6: what a generator holds.
    Entry("15 16", "content", r".*\.<locals>\..*", "presence", r"\Aabsent\n",
          "b6: a generator card shows its name and state, not the local variables of its frame (nor the `.0` of a "
          "generator expression): TDD 4.4 'generator', PRD F26"),
    Entry("15 16", "content", r"<module>\.\w+", r"extra\.state", r"\Asuspended\nrunning\Z",
          "a generator is suspended at its yield step (the step labelled Yield, TDD 4.4 `yielded`: the frame is not "
          "finished); CPython still counts it as running at that event, on these versions", (9, 14)),
    # b7: what the module frame leaves out.
    Entry(EVERY, "var", r"<module>\.__(name|file|builtins)__", "presence", r"\Aabsent\n",
          "dunder names are not variables of the program and are not shown: TDD 4.4 'Frame globale' (the tracer "
          "applies it to the variables of every frame)"),
    Entry(CLASSES, "var",
          r"\w+@\d+\.__(module|qualname|firstlineno|static_attributes|classcell|classdictcell|init|enter|exit)__",
          "presence", r"\Aabsent\n",
          "dunder names are not variables of the program and are not shown, in a class body too (`__module__`, "
          "`__qualname__`, the methods under definition): TDD 4.4 'Frame globale' (the tracer applies it to the "
          "variables of every frame)"),
    Entry("20 29", "var", r"\w+@\d+\.__class__", "presence", r"\Aabsent\n",
          "dunder names are not variables of the program and are not shown: the free variable `__class__` of a "
          "method that calls super(): TDD 4.4 'Frame globale' (every frame)"),
    Entry("20 23", "var", r"<module>\.(comp:)?\w+", "presence",
          r"\Aabsent\n(module <module \w+>|class object\(\))\Z",
          "b7: an imported module, and a global that is a class or function of a non-user module (`c = object`), is "
          "not shown, comprehension variable included: TDD 4.4 'Frame globale', PRD F35"),
    Entry("15", "var", r"<genexpr>@\d+\.\.0", "presence", r"\Aabsent\n",
          "the hidden argument `.0` (the iterator) of a generator expression is not a variable of the program: "
          "TDD 4.4 (the variables are those of the user code)"),
    Entry("01 08 09 10 11 12 13 14 20 24", "var", r"<(listcomp|setcomp|dictcomp)>@\d+\.\.0", "presence", r"\Aabsent\n",
          "the hidden argument `.0` (the iterator) of a comprehension frame is not a variable of the program: "
          "TDD 4.4 (the variables are those of the user code)", (9, 10, 11)),
    # C1, C1b, P8: what an inlined comprehension (3.12+) shows.
    Entry("01 08 09 10 12 13 14 20 24", "var", r"(<module>|\w+@\d+)\.comp:\w+", "presence", r"\Aabsent\n'" + UNREADABLE,
          "known-issues.md 'A comprehension variable is missing from module and class frames on Python 3.12.0 to "
          "3.12.9' (LOCALS_WRITE_BACK_BUG): Stepscope never reads f_locals of a module or class body there, and "
          "the oracle does not either (reading it changes the program), so it can only mark the variable as not "
          "readable", (), WRITE_BACK_BUG),
    Entry("13", "var", "<module>", "order", r"comp:i, comp:j\n.*comp:j, comp:i\Z",
          "C1b: the comprehension variables come in the order of the code (outer loop variable first): TDD 4.4 "
          "'Comprehension'; the oracle lists them in the slot order of the frame (`f_locals`), which the "
          "comprehensions of the program share: `j` has its slot from the first comprehension, so it comes before `i`. "
          "Not on 3.12.0 to 3.12.9: the module's comprehension variables are not shown there", (12, 13, 14),
          not WRITE_BACK_BUG),
    Entry("11", "var", r"f@\d+\.x", "presence", r"\A100\nabsent\Z",
          "P8: the function's own x stays 100 during `[x for x in ...]`: TDD 4.4 'Comprehension'. The interpreter "
          "keeps it on its value stack and the slot holds the comprehension's x, so Python code cannot read it "
          "(docs/known-issues.md: the outer value is the last one seen)", (12, 13, 14)),
    # C3, C7: what the function and exception cards leave out.
    Entry("20", "content", r".*\.<cells>\.__class__", "presence", r"\Aabsent\n",
          "C3: the implicit `__class__` cell of super() is an implementation detail, not shown: TDD 4.4 'function' "
          "(`cells` without the implicit `__class__`)"),
    Entry("20 29", "ret", "return value", "kind", r"\ANone\ncell\(empty\)\Z",
          "C7: the body of a class whose methods use super() returns the `__class__` cell, an implementation detail: "
          "its frame and call row show None, never the cell: TDD 4.4 'frames'"),
    Entry("29", "content", r".*\.__context__", "presence", r"\Aabsent\n",
          "C7: an exception shows `__context__` only when it has no `__cause__` and `__suppress_context__` is false, "
          "as Python prints it: TDD 4.4 'instance'"),
    # C5, postponed: what a class card leaves out.
    Entry(CLASSES, "content",
          r".*\.__(dict|doc|module|weakref|firstlineno|static_attributes|init|enter|exit)__", "presence",
          r"\Aabsent\n",
          "C5, postponed to the PT-like layout round (docs/plan-next-steps.md, '## PT-like layout round (planned)'): "
          "a class card shows no dunder; planned: the dunder methods defined in the class body (`__init__`, "
          "`__enter__`, `__exit__`...), not the automatic ones (`__dict__`, `__doc__`, `__module__`, `__weakref__`, "
          "`__firstlineno__`, `__static_attributes__`). TDD 4.4 'class' as it stands"),
]
