"""The differences between Stepscope and the oracle that tests/test_oracle.py accepts.

An entry accepts every difference (oracle/compare.py Diff) of the programs it names whose kind, loc and what
match (re.fullmatch) and whose text on either side (stepscope, a newline, oracle) contains the regex `has`.
`programs` is a space separated list of the two digit prefixes of the corpus files ("17" is 17_yield_from).

ALLOWED: design decisions that stay, each with the rule of the PRD/TDD that justifies it.
PENDING: bugs that the correctness round fixes, each with the point that fixes it. The point that fixes
one removes its entries (C8b empties the section).
"""
import collections
import re

Entry = collections.namedtuple("Entry", "programs kind loc what has why point", defaults=("", None))


def matches(entry, program, diff):
    return (("*" in entry.programs or program[:2] in entry.programs.split()) and entry.kind == diff.kind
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
    # C1, C1b: the oracle reads f_locals, which is not the state of the program during a comprehension.
    Entry("13", "var", "<module>", "order", r"\A.*\n.*\Z",
          "C1b: the comprehension variables come in the order of the code (outer loop variable first); f_locals "
          "follows the slot order of the frame, shared by all its comprehensions (here j got its slot from the "
          "comprehension of line 3)"),
    Entry("12", "var", r"Prova@1\.(base|valori|ok)", "presence", r"\A.+\nabsent\Z",
          "C1: the class namespace stays visible during a comprehension (TDD 4.4); the oracle reads f_locals of "
          "a class body on 3.13 and 3.14 and misses base, valori and ok"),
    # Design decisions that the oracle cannot show: it reads the same things as Stepscope, so no difference
    # arises and no entry is needed. They stay listed here so that they are not taken for bugs.
    #   b6: a suspended generator shows its name and state, not its local variables (TDD 4.4 'generator': name,
    #       state; PRD F26). The oracle describes a generator the same way.
    #   b7: a global that is a class of a non-user module (`c = object`) is not shown, not only the imported
    #       names (TDD 4.4 'Frame globale', PRD F35). The oracle hides the same classes.
    #   P7: what the interpreter keeps only on its value stack is not a variable nor a reachable object: the
    #       return value that waits while a finally block runs, the list copy that a for loop walks (TDD 4.4: the
    #       state is the variables and the objects reachable from them). Nothing reads it, the oracle included.
]

PENDING = [
    # C2: function defaults.
    Entry("01 04 05 07 08 09 30 38", "content", r".*<defaults>.*", "presence", r"\Aabsent\n",
          "C2: the function encoding has no __defaults__ and __kwdefaults__", "C2"),
    # C3: closure cells (20: the implicit __class__ cell of super(), which C3 hides).
    Entry("01 02 06 07 09 20", "content", r".*<cells>.*", "presence", r"\Aabsent\n",
          "C3: the function encoding has no __closure__ cells", "C3"),
    # C7 is merged; what is left is on the oracle side (C8b): its normalizer shows no args, __cause__ and __context__
    # for a user exception, and shows the __classcell__ that a class body returns (Stepscope shows None, TDD 4.4).
    Entry("29", "content", ".*", "type", r"\AErroreConfig\(.*\n__main__\.ErroreConfig ",
          "C8b: the oracle shows an instance of a user exception without args, __cause__ and __context__", "C8b"),
    Entry("20 29", "ret", "return value", "kind", r"\ANone\ncell <cell: empty>\Z",
          "C8b: the oracle shows the __classcell__ that a class body returns; C7 hides it", "C8b"),
]
