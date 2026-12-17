"""Builds verify/out/classified-1.json from verify/out/diffs.json plus the manual review of batch 1
(02, 06, 10, 14, 18, 22, 26, 30, 34, 38). Steps are 0-based trace indices (the UI counter shows idx + 1)."""
import json, os
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "out")
diffs = json.load(open(os.path.join(OUT, "diffs.json")))["programs"]

CAUSE_COMP = ("tracer/stepscope_tracer/tracer.py:359-368 Entry.variables() returns frame.f_locals for the module frame "
    "(the namespace pinning only runs under LOCALS_WRITE_BACK_BUG, 3.12.0-3.12.9). Since PEP 667 (3.13+) f_locals of a "
    "module frame that runs an inlined PEP 709 comprehension is a FrameLocalsProxy holding only the comprehension's fast "
    "locals (checked: 3.13.18 and 3.14.10 give FrameLocalsProxy ['v']; 3.12.9 and 3.12.16 give a dict with the globals "
    "plus v; verify/probe/cls1_probe_comp_versions.py). _record (tracer.py:966-967) uses that proxy as the whole variable "
    "map of the module frame, so the snapshot drops every global and every heap object reachable only from globals (the "
    "delta deletes them; they come back with the same oid after the comprehension). The oracle merges f_globals with the "
    "proxy. known-issues.md:21 says the case is fine 'from 3.12.10 and on other versions', which is wrong for the globals.")
CAUSE_FUNC = ("tracer/stepscope_tracer/encoder.py:334-344 _function encodes only name, qualname, params and line: "
    "__defaults__, __kwdefaults__ and __closure__/co_freevars are never read, so default objects and cell contents are "
    "neither encoded nor followed as children (and the fingerprint at encoder.py:271-272, name/qualname/__code__, would "
    "not notice a cell rebinding either). The wire type has no field for them (src/trace/types.ts:89-97 FunctionObject; "
    "src/trace/key-tables.ts:78), and TDD 4.4 lists only name, params, qualname for 'function': a spec gap, so the fix "
    "spans the TDD, the tracer, the protocol and the function card in src/viz.")
CAUSE_FUNC_DEFAULT = CAUSE_FUNC + (" Effect on a mutable default: when no frame holds it, the object is not reachable "
    "through any encoded edge and drops out of the heap, then comes back at the next call.")
TEST_COMP = ("tracer/tests/test_state.py::test_the_loop_variable_of_a_module_level_comprehension_is_never_shown_with_a_wrong_value "
    "inspects exactly such a state (inside g called from a module-level comprehension) but asserts only on `i`. At that "
    "state the module frame is {'i': 1} and the heap is empty (verify/probe/probe_existing_test.py), so one assertion that "
    "`g` is still in frames[0] would have caught it. "
    "test_a_comprehension_variable_gives_no_warning_and_the_right_output checks only the output. The golden fixtures "
    "min_heap, banca and chiusure contain the bug, and tracer/tests/test_fixtures.py::test_committed_fixture_is_what_the_tracer_produces "
    "locks it in (a self-comparison).")
TEST_FUNC = ("None covers it. Closest: tracer/tests/test_state.py::test_instances_classes_functions (its program has "
    "`def method(self, a, *args, k=1, **kw)` but asserts only params/name/line, as in the TDD row). fixtures/programs/chiusure.py "
    "has defaults (inizio=0, passo=1, k=k) and closures, but tracer/tests/test_fixtures.py and "
    "src/trace/types.contract.test.ts (key table src/trace/key-tables.ts:78) only lock in the current shape.")
RULE_COMP = ("PRD F24 (global frame with its variables), F25 (objects reachable from the variables); TDD 4.4 'Frame globale: "
    "si mostrano solo le variabili definite dal codice utente' and 'heap: oggetti raggiungibili dai frame'. No rule excludes "
    "globals during a comprehension.")
RULE_CELLS = ("PRD F25/F26 (functions and lambdas get a dedicated representation, objects reachable from variables). Spec gap: "
    "the TDD 4.4 'function' row lists only name, params, qualname, so defaults and cells are not required. Reported as a bug "
    "by Gabriele, and no doc decides to hide them. Fixing it needs a TDD change.")
RULE_DEFAULTS = RULE_CELLS + (" For a mutable default, TDD 4.4 'heap: oggetti raggiungibili dai frame' is also broken at "
    "the steps where the object leaves the heap, because it is still reachable through the function.")
C_MODCALL = "PT has no step for the call of the module (verify/ref/README.md 'What PT cannot give'). Not a Stepscope rule."
C_COMPVAR = ("PT reads only f_globals and never shows the inlined comprehension variable (verify/ref/README.md). Python really "
    "holds it in the module frame's fast locals: the oracle and an independent settrace probe agree with Stepscope.")
C_FREEVAR = ("PT does not show free variables in a closure's frame (verify/ref/README.md). In 3.13, f_locals of the closure "
    "frame contains the free variable, so the oracle agrees with Stepscope.")
C_EXCSTR = ("PT renders exceptions with str() (verify/ref/README.md). The oracle shows repr, as Stepscope does (an opaque "
    "object with its repr).")

def item(pid, cls, sev, rep, python_has, shows, cause, test, rule):
    d = next(x for x in diffs[pid.split("#")[0] and prog_of[pid.split("#")[0]]] if x["id"] == pid)
    return {"diff_id": pid, "class": cls, "severity": sev,
            "steps": {"range": d["stepscope_steps"], "count": d["stepscope_count"], "representative": rep},
            "kind": d["kind"], "loc": d["loc"],
            "python_has": python_has, "stepscope_shows": shows, "cause": cause,
            "test_that_should_catch": test, "rule": rule}

prog_of = {p.split("_")[0]: p for p in diffs}

def modcall(n):
    return item("%s#1" % n, "c", None, 0, "a call event of <module> at line 1 (oracle step 0)",
                "the same call step (present)", "PT limitation", None, C_MODCALL)

P = []

# ---------------- 02
P.append({"program": "02_chiusura_contatori",
 "trap": "closure with nonlocal: c1 and c2 look equal but capture different valore. Trap at the last line: cells 17 vs 110.",
 "key_steps": [
  {"step": 0, "why": "first step (call of <module>)"},
  {"step": 6, "why": "02#2: crea_contatore(10) has just built incrementa; its cell valore=10 is not shown on the function card"},
  {"step": 12, "why": "02#4: second crea_contatore(100); the new incrementa's cell valore=100 is not shown"},
  {"step": 23, "why": "02#3: back at module level after c1(1), c1(5). c1's cell holds 16 and nothing in Stepscope shows it"},
  {"step": 32, "why": "trap (line 16): Python holds c1 cell valore=17 and c2 cell valore=110; Stepscope shows two identical 'incrementa(passo)' cards (02#3, 02#5)"},
  {"step": 33, "why": "last step (return of <module>)"}],
 "items": [
  modcall("02"),
  item("02#2", "a", 3, 6, "incrementa.__closure__ cell valore = 10 (crea_contatore@1, steps 6-7)",
       "function card incrementa without cells (valore=10 is visible only as the enclosing frame's own variable)",
       CAUSE_FUNC, TEST_FUNC, RULE_CELLS),
  item("02#3", "a", 2, 23, "c1.__closure__ cell valore: 10 (steps 8-16), 11 (17-20), 16 (21-29), 17 (30-33)",
       "c1 is a bare 'incrementa(passo)' card, the same as c2, at every step 8-33",
       CAUSE_FUNC, TEST_FUNC, RULE_CELLS),
  item("02#4", "a", 3, 12, "the second incrementa's cell valore = 100 (crea_contatore@2, steps 12-13)",
       "function card without cells (100 visible only as the enclosing frame's variable)", CAUSE_FUNC, TEST_FUNC, RULE_CELLS),
  item("02#5", "a", 2, 32, "c2.__closure__ cell valore: 100 (steps 14-25), 110 (26-33)",
       "c2 is a bare 'incrementa(passo)' card at every step 14-33, the same as c1", CAUSE_FUNC, TEST_FUNC, RULE_CELLS),
  item("02#6", "c", None, 15, "incrementa's frame has free variable valore = 10, 11, 16 (first c1 calls)",
       "valore in the incrementa frame, same values", "PT limitation", None, C_FREEVAR),
  item("02#7", "c", None, 24, "incrementa's frame has free variable valore = 100, 110 (c2) and 16, 17 (c1)",
       "valore in the incrementa frame, same values", "PT limitation", None, C_FREEVAR)]})

# ---------------- 06
P.append({"program": "06_chiusura_nonlocal",
 "trap": "nonlocal modifies the enclosing cell; without it, UnboundLocalError. Trap: inside conta() after totale += 1.",
 "key_steps": [
  {"step": 0, "why": "first step"},
  {"step": 7, "why": "06#2: in contatore, conta's cell totale=0 is not shown on its card"},
  {"step": 9, "why": "06#3: contatore has returned. The cell totale=0 now lives only in c.__closure__, and Stepscope shows c as a bare 'conta()' card"},
  {"step": 12, "why": "trap: inside conta after totale += 1 (totale=1 in the conta frame, right in Stepscope). The cell it updates is not shown anywhere"},
  {"step": 21, "why": "sbagliato: the UnboundLocalError is raised at line 12 (Stepscope and oracle agree)"},
  {"step": 23, "why": "06#5 (c): e bound in sbagliato; PT shows str(), the oracle and Stepscope show the repr"},
  {"step": 25, "why": "last step"}],
 "items": [
  modcall("06"),
  item("06#2", "a", 3, 7, "conta.__closure__ cell totale = 0 (contatore@1, steps 6-8)",
       "conta card without cells (totale=0 visible only as contatore's own variable)", CAUSE_FUNC, TEST_FUNC, RULE_CELLS),
  item("06#3", "a", 2, 9, "c.__closure__ cell totale: 0 (steps 9-11), 1 (12-15), 2 (16-25)",
       "c is a bare 'conta()' card at steps 9-25. Between calls the counter's state is invisible: totale reappears in the next conta frame with the advanced value",
       CAUSE_FUNC, TEST_FUNC, RULE_CELLS),
  item("06#4", "c", None, 12, "conta's frame has free variable totale = 0, 1, 2",
       "totale in the conta frame, same values", "PT limitation", None, C_FREEVAR),
  item("06#5", "c", None, 23, "e = UnboundLocalError(\"cannot access local variable 'totale' where it is not associated with a value\")",
       "the same repr", "PT limitation", None, C_EXCSTR)]})

# ---------------- 10
comp10 = {"10#2": (4, "nome='Anna'"), "10#4": (4, "voti=[7, 5, 9, 4]"),
          "10#5": (9, "nome='Anna'"), "10#6": (9, "quadrati=[49, 25, 81, 16]"), "10#8": (9, "voti=[7, 5, 9, 4]"),
          "10#9": (14, "mappa={7: 'Anna', 5: 'Anna', 9: 'Anna'}"), "10#10": (14, "nome='Anna'"),
          "10#11": (14, "quadrati=[49, 25, 81, 16]"), "10#13": (14, "voti=[7, 5, 9, 4]"),
          "10#14": (19, "insieme={0, 1, 2}"), "10#15": (19, "mappa={7: 'Anna', 5: 'Anna', 9: 'Anna'}"),
          "10#16": (19, "nome='Anna'"), "10#17": (19, "quadrati=[49, 25, 81, 16]"), "10#18": (19, "voti=[7, 5, 9, 4]")}
items10 = [modcall("10")]
for i in range(2, 21):
    pid = "10#%d" % i
    if pid in comp10:
        rep, val = comp10[pid]
        items10.append(item(pid, "a", 1, rep, "global %s (in f_globals) next to the comprehension variable" % val,
            "absent: the module frame holds only the comprehension variable(s), and every object reachable only from the globals is deleted from the heap (heap empty). All of them come back, same oids, after the comprehension",
            CAUSE_COMP, TEST_COMP, RULE_COMP))
    else:
        d = next(x for x in diffs["10_comprehension_modulo"] if x["id"] == pid)
        items10.append(item(pid, "c", None, d["stepscope_steps"][0],
            "comprehension variable %s = %s (fast local of the module frame)" % (d["loc"].split(".")[-1], ", ".join([d["oracle"]] + [o["oracle"] for o in d.get("other_values", [])])),
            "the same variable and values", "PT limitation", None, C_COMPVAR))
P.append({"program": "10_comprehension_modulo",
 "trap": "list/dict/set comprehensions at module level (inlined, PEP 709). Trap: the steps inside each comprehension, where the globals nome/voti must stay visible.",
 "key_steps": [
  {"step": 0, "why": "first step"},
  {"step": 3, "why": "line 4 before the list comprehension: voti, nome are shown (correct)"},
  {"step": 4, "why": "trap, a (10#2, 10#4): first iteration v=7. Stepscope's module frame is {v: 7} and the heap is empty: voti, the list being iterated, is shown as deleted"},
  {"step": 8, "why": "after the first comprehension the globals and voti (same oid) come back"},
  {"step": 9, "why": "a (10#5, 10#6, 10#8): dict comprehension, line 5. nome, voti, quadrati are dropped"},
  {"step": 14, "why": "a (10#9-10#11, 10#13): set comprehension, line 6"},
  {"step": 19, "why": "a (10#14-10#18): nested comprehension, line 7; only x, y are shown"},
  {"step": 26, "why": "last step"}],
 "items": items10})

# ---------------- 14
vals14 = {"14#2": (3, "dati=[3, 8, 1, 9]"),
          "14#4": (3, "y (walrus target, bound in module globals while the comprehension runs) = 6, 16, 2, 18"),
          "14#5": (11, "dati=[3, 8, 1, 9]"), "14#6": (11, "grandi=[6, 16, 18]"), "14#7": (11, "n=4"),
          "14#8": (11, "q (walrus target, module global) = 4, 9, 2, 10"), "14#9": (11, "ultimo=18"), "14#11": (11, "y=18")}
items14 = [modcall("14")]
for i in range(2, 12):
    pid = "14#%d" % i
    if pid in vals14:
        rep, val = vals14[pid]
        hides = " This hides the trap: the walrus binds in the module scope during the comprehension." if pid in ("14#4", "14#8") else ""
        items14.append(item(pid, "a", 1, rep, "global %s" % val,
            "absent: the module frame shows only x and the heap is empty (dati is shown as deleted)." + hides,
            CAUSE_COMP, TEST_COMP, RULE_COMP))
    else:
        d = next(x for x in diffs["14_comprehension_walrus"] if x["id"] == pid)
        items14.append(item(pid, "c", None, d["stepscope_steps"][0],
            "comprehension variable x = 3, 8, 1, 9 (fast local of the module frame)", "the same", "PT limitation", None, C_COMPVAR))
P.append({"program": "14_comprehension_walrus",
 "trap": "a walrus inside a comprehension binds in the enclosing scope (the module), so ultimo and q leak out. Trap: after the second comprehension.",
 "key_steps": [
  {"step": 0, "why": "first step"},
  {"step": 3, "why": "a (14#2, 14#4): first comprehension, x=3. Python already holds the global y=6 bound by the walrus; Stepscope shows only x=3 and an empty heap"},
  {"step": 7, "why": "after the first comprehension y=18 appears as a global (correct in Stepscope, but its earlier values 6/16/2 never showed)"},
  {"step": 11, "why": "a (14#5-14#9, 14#11): second comprehension. q=4 is already a global in Python; Stepscope drops dati, grandi, n, ultimo, y, q"},
  {"step": 15, "why": "trap (line 8): q=10 has leaked into the module, risultati=[4, 2, 10] (correct in Stepscope)"},
  {"step": 16, "why": "last step"}],
 "items": items14})

# ---------------- 18, 22, 26, 34: only the PT module-call step (and 26#2)
P.append({"program": "18_global",
 "trap": "global statement vs a local with the same name. Trap: inside locale() the global contatore keeps its value (the comment says 0; Python has 2 there, after two globale() calls).",
 "key_steps": [{"step": 0, "why": "first step"},
  {"step": 8, "why": "inside globale after contatore += 1: the global becomes 1"},
  {"step": 18, "why": "trap: in locale, local contatore=50 while the global contatore=2 (Stepscope = oracle)"},
  {"step": 21, "why": "last step"}],
 "items": [modcall("18")]})
P.append({"program": "22_aliasing",
 "trap": "aliasing: b = a is not a copy. Trap: a.append(4) also changes b, but a = a + [5] rebinds only a.",
 "key_steps": [{"step": 0, "why": "first step"},
  {"step": 4, "why": "after a.append(4): a and b are the same list [1, 2, 3, 4]"},
  {"step": 7, "why": "after a = a + [6]: a is a new list, b and c keep the old one (Stepscope = oracle)"},
  {"step": 12, "why": "modifica rebinds lista to [], while b/c keep 'x'"},
  {"step": 15, "why": "last step"}],
 "items": [modcall("22")]})
P.append({"program": "26_stringhe",
 "trap": "strings are immutable; methods return new strings. Trap: s.upper() without an assignment leaves s unchanged.",
 "key_steps": [{"step": 0, "why": "first step"},
  {"step": 3, "why": "trap: s.upper() has run without an assignment and s is still 'ciao'"},
  {"step": 8, "why": "exception event: s[0] = 'C' raises TypeError"},
  {"step": 10, "why": "26#2 (c): e bound; PT shows str(), the oracle and Stepscope the repr"},
  {"step": 12, "why": "last step"}],
 "items": [modcall("26"),
  item("26#2", "c", None, 10, "e = TypeError(\"'str' object does not support item assignment\")", "the same repr",
       "PT limitation", None, C_EXCSTR)]})
P.append({"program": "34_unpacking_star",
 "trap": "star unpacking always builds a list; swap by tuple. Trap: mezzo is a list even for a tuple input.",
 "key_steps": [{"step": 0, "why": "first step"},
  {"step": 2, "why": "trap: mezzo = [2, 3, 4], a list from a tuple (Stepscope = oracle)"},
  {"step": 4, "why": "after the swap: a=2, b=1"},
  {"step": 8, "why": "f(*mezzo, **{'k': 1}): args=(2, 3, 4) tuple, kw={'k': 1}"},
  {"step": 11, "why": "last step"}],
 "items": [modcall("34")]})

# ---------------- 30
P.append({"program": "30_ricorsione_fib",
 "trap": "recursion with a memo dict as default argument (shared on purpose). Trap: the fib(3) calls hit the memo filled by fib(4).",
 "key_steps": [{"step": 0, "why": "first step"},
  {"step": 2, "why": "30#2 begins: fib is defined, Python holds fib.__defaults__ = ({},); Stepscope's fib card has no default and the dict is not in the heap"},
  {"step": 50, "why": "trap: fib(3) returns memo[3] from the dict filled deeper (visible, because memo is a local of every fib frame)"},
  {"step": 60, "why": "30#2 representative (line 11, which reads fib.__defaults__[0]): no fib frame is active, so the memo dict {2:1,...,6:8} drops out of Stepscope's heap (heap 1 object vs 2 in the oracle)"},
  {"step": 61, "why": "fib(4): memo comes back with the same oid, already full"},
  {"step": 65, "why": "last step; the dict is absent again"}],
 "items": [modcall("30"),
  item("30#2", "a", 2, 60, "fib.__defaults__ = (memo,) with memo the same dict {} -> {2: 1, 3: 2, 4: 3, 5: 5, 6: 8} at every step 2-65",
       "fib card without defaults. The dict is visible only while a fib frame holds it: absent at steps 2, 60 and 65, so between the two top-level calls the memo seems to stop existing",
       CAUSE_FUNC_DEFAULT, TEST_FUNC, RULE_DEFAULTS)]})

# ---------------- 38
P.append({"program": "38_accumulatore_condiviso",
 "trap": "recursion with an accumulator shared via a default argument, plus a global counter. Trap: the second call to raccogli keeps the old items.",
 "key_steps": [{"step": 0, "why": "first step"},
  {"step": 4, "why": "38#2 begins: raccogli is defined with acc=[] in __defaults__; Stepscope does not show it"},
  {"step": 24, "why": "the first call returns acc=[3, 2, 1]"},
  {"step": 28, "why": "trap, 38#2 representative (line 14, before raccogli(2)): Python still holds [3, 2, 1] in raccogli.__defaults__; Stepscope's heap has no list (2 objects vs 3)"},
  {"step": 29, "why": "raccogli(2) call: acc reappears already as [3, 2, 1] with no visible source"},
  {"step": 46, "why": "last step; the list [3, 2, 1, 2, 1] is absent from the heap again"}],
 "items": [modcall("38"),
  item("38#2", "a", 2, 28, "raccogli.__defaults__ = (acc,) with acc the same list [] -> [3] -> [3, 2] -> [3, 2, 1] -> ... -> [3, 2, 1, 2, 1] at every step 4-46",
       "raccogli card without defaults. The list is visible only while a raccogli frame holds it: absent at steps 4, 28 and 46",
       CAUSE_FUNC_DEFAULT, TEST_FUNC, RULE_DEFAULTS)]})

# sanity: every diff of these programs classified exactly once, same class as diff.py
for p in P:
    ids = [x["id"] for x in diffs[p["program"]]]
    got = [i["diff_id"] for i in p["items"]]
    assert sorted(ids) == sorted(got), (p["program"], set(ids) ^ set(got))
    for i in p["items"]:
        d = next(x for x in diffs[p["program"]] if x["id"] == i["diff_id"])
        assert d["cls"] == i["class"], (i["diff_id"], d["cls"], i["class"])
        lo, hi = i["steps"]["range"]
        assert lo <= i["steps"]["representative"] <= hi, i["diff_id"]
counts = {c: sum(i["class"] == c for p in P for i in p["items"]) for c in "abcd"}
sev = {}
for p in P:
    for i in p["items"]:
        if i["severity"] is not None:
            sev[str(i["severity"])] = sev.get(str(i["severity"]), 0) + 1
doc = {"note": "Batch 1 classification. Steps are 0-based trace indices (as in diffs.json; the UI counter shows idx + 1). "
               "class a: Stepscope bug, b: intended design, c: PT limitation (the oracle agrees with Stepscope), d: unclear. "
               "severity (a/b only): 1 wrong state, 2 missing information that hides the point of the program, 3 confusing presentation "
               "(the information is shown elsewhere at that step). Probes: verify/probe/cls1_probe_comp_versions.py, verify/probe/probe_existing_test.py.",
       "counts": counts, "severity_counts": sev, "programs": P}
with open(os.path.join(OUT, "classified-1.json"), "w", encoding="utf-8") as f:
    json.dump(doc, f, ensure_ascii=False, indent=1)
print(counts, sev)
