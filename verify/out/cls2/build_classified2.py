"""Builds verify/out/classified-2.json from verify/out/diffs.json plus the manual review (programs of batch 2)."""
import json, os
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(HERE, ".."))
D = json.load(open(os.path.join(OUT, "diffs.json")))["programs"]
CORPUS = os.path.normpath(os.path.join(OUT, "..", "corpus"))

NAMES = ["03_ciclo_nodi", "07_chiusure_lista_funzioni", "11_comprehension_funzione", "15_generatori_espressione",
         "19_classe_vs_istanza", "23_copia_shallow_deep", "27_del_rebinding", "31_ricorsione_accumulatore",
         "35_with_contesto"]

ENC = ("tracer/stepscope_tracer/encoder.py:334-344 Encoder._function emits only name, qualname, params, line; "
       "it never reads __defaults__/__kwdefaults__ or __closure__ (+co_freevars). The spec has the same gap: "
       "docs/TDD.md:131 (4.4 'function' row: name, params, qualname), src/trace/types.ts:89-97 FunctionObject and "
       "src/trace/key-tables.ts:78 have no field for them. Fix pitfall: encoder.py:271-272 fingerprints a function "
       "only by (name, qualname, code) and docs/TDD.md:218 calls functions immutable (encoded once per oid), but "
       "__defaults__ can be reassigned and a cell can be rebound after creation (late binding), so both must enter "
       "the fingerprint.")
T_DEF = ("none asserts it. Closest: tracer/tests/test_state.py::test_instances_classes_functions (L239-262) traces "
         "`def method(self, a, *args, k=1, **kw)` but asserts only params; fixtures/programs/chiusure.py has "
         "`lambda x, k=k` but tracer/tests/test_fixtures.py checks expected_states produced by the same tracer "
         "(self-comparison).")
T_CELL = ("none asserts it. Closest: tracer/tests/test_state.py::test_function_qualnames (L1383) builds "
          "outer.<locals>.inner without free variables; fixtures/programs/chiusure.py closes over stato/cache/"
          "func but tracer/tests/test_fixtures.py only compares the tracer with its own expected_states.")
R_FUNC = "spec gap, not a design choice: PRD F26 asks for a dedicated view of functions and lambdas; TDD 4.4 'function' row (docs/TDD.md:131) lists only name, params, qualname"

PT_STEP = ("PT limitation: pg_logger has no step for the module call and does not trace class bodies "
           "(verify/ref/README.md). Oracle agrees with Stepscope (Python executes the class body as a frame).")

MANUAL = {
 # ---------------- 07
 "07#2": dict(severity=2, python_has="molt (the one bound in fabbrica's frame) has __defaults__ == (f,) at definition: k=2, then k=3, k=4 as the loop rebinds molt",
              stepscope_shows="function molt(x, k) with no default; the student cannot see that k was frozen at def time",
              cause=ENC, test=T_DEF, rule=R_FUNC),
 "07#3": dict(severity=2, python_has="risultato[0].__defaults__ == (2,)",
              stepscope_shows="risultato[0] = function molt(x, k), no default", cause=ENC, test=T_DEF, rule=R_FUNC),
 "07#4": dict(severity=2, python_has="risultato[1].__defaults__ == (3,)",
              stepscope_shows="risultato[1] = function molt(x, k), no default", cause=ENC, test=T_DEF, rule=R_FUNC),
 "07#5": dict(severity=2, python_has="moltiplicatori[0].__defaults__ == (2,) (checked with python3.13: [(2,), (3,), (4,)], __closure__ None)",
              stepscope_shows="three identical boxes 'function molt(x, k)'; at the trap (step 18, call of moltiplicatori[0](10)) k=2 appears in the frame with no visible origin",
              cause=ENC, test=T_DEF, rule=R_FUNC),
 "07#6": dict(severity=2, python_has="moltiplicatori[1].__defaults__ == (3,)", stepscope_shows="function molt(x, k), no default",
              cause=ENC, test=T_DEF, rule=R_FUNC),
 "07#7": dict(severity=2, python_has="moltiplicatori[2].__defaults__ == (4,) (used by the call at step 21: 4*10 = 40)",
              stepscope_shows="function molt(x, k), no default", cause=ENC, test=T_DEF, rule=R_FUNC),
 "07#8": dict(severity=2, python_has="the returned lambda has __closure__ = (cell n=5,), co_freevars ('n',)",
              stepscope_shows="return value 'function <lambda>(x)' with no captured n; somma_a's frame still shows n=5 next to it, but nothing links the lambda to it",
              cause=ENC, test=T_CELL, rule=R_FUNC),
 "07#9": dict(severity=2, python_has="add5.__closure__[0].cell_contents == 5 (checked with python3.13)",
              stepscope_shows="add5 = function <lambda>(x), no cell; n=5 is visible only while the lambda runs (steps 30-32, n in its frame via f_locals), not at 29 or 33 when somma_a's frame is gone",
              cause=ENC, test=T_CELL, rule=R_FUNC),
 # ---------------- 35
 "35#8": dict(severity=3, python_has="tb is a traceback object (tb_lineno 16, tb_frame = the module frame, tb_next None); repr '<traceback object at 0x...>'",
              stepscope_shows="opaque 'traceback' with repr '<traceback>' and no attributes",
              cause="tracer encodes non-whitelisted library types as opaque with only the type (TDD 4.4); traceback has no __dict__, so no attributes either",
              test="n/a (intended)",
              rule="docs/TDD.md:144, TDD 4.4 'Regole di codifica', bullet 'Oggetti senza vista dedicata': repr only for the listed exact types (Path, Fraction, ..., numpy scalars); traceback is not listed; PRD F29. (diffs.json cites 'Oggetti di libreria', which is the numpy/pandas bullet at :143; the applicable one is :144.) Gabriele may want tb_lineno shown for tracebacks: it is what makes __exit__'s third argument meaningful"),
}

TRAPS = {
 "03_ciclo_nodi": ("cycle a->b->c->a and a self-containing list; after c.prossimo = a the three nodes form a cycle",
   [(0, "first step (module call)"), (2, "class Nodo body (step absent in PT)"), (24, "trap: after line 12 c.prossimo -> a, cycle closed (Stepscope = oracle)"),
    (26, "loop = [1, 2, loop] self-reference (Stepscope = oracle)"), (27, "last step (module return)")]),
 "07_chiusure_lista_funzioni": ("each molt freezes its own k through the default k=f (not a free variable: __closure__ is None); trap: the call moltiplicatori[0](10) uses k=2",
   [(0, "first step"), (7, "07#2 first molt created: default k=2 missing"), (10, "07#3 risultato[0] default missing"), (13, "07#4 risultato[1] default missing"),
    (17, "07#5-#7 moltiplicatori[0..2] defaults 2,3,4 missing (three identical boxes)"), (18, "trap: call moltiplicatori[0](10), frame k=2 with no visible source"),
    (28, "07#8 returned lambda without its cell n=5"), (29, "07#9 add5 without cell n=5"), (30, "lambda frame shows n=5 (PT does not, 07#10)"), (33, "last step")]),
 "11_comprehension_funzione": ("function-level comprehension (inlined, PEP 709) whose loop variable shadows local x; inside the comprehension the function's x stays 100",
   [(0, "first step"), (6, "x=100 before the comprehension"), (7, "trap: inside [x*2 for x in lista], f's frame shows x=1 (11#x1, steps 7-9); the 100 is invisible"),
    (10, "x=100 again after the comprehension"), (11, "dict comprehension: k shows as a local of f, x=100 correct"), (25, "return ([2, 4, 6], {1: 100, 2: 100, 3: 100}, 306, 100)"), (26, "last step")]),
 "15_generatori_espressione": ("a generator expression is lazy and consumed once; the second sum(gen) is 0 (and the append after creation is seen, the genexpr iterates the same list)",
   [(0, "first step"), (3, "gen created, voti.append(10) next"), (5, "first resume of the genexpr frame (next)"), (8, "list(gen) consumes the rest"),
    (21, "trap: gen finished before sum(gen)"), (22, "ancora = 0"), (23, "last step")]),
 "19_classe_vs_istanza": ("class attribute vs instance attribute: b.zampe = 3 creates an instance attribute, the class list amici is shared (the comment mentions b.conta, the code uses b.zampe)",
   [(0, "first step"), (2, "class Cane body (absent in PT)"), (17, "trap: b has its own zampe=3, Cane.zampe still 4"), (18, "a.amici.append -> Cane.amici (shared)"),
    (19, "Cane.zampe = 5 seen by a, not by b"), (20, "last step")]),
 "23_copia_shallow_deep": ("shallow copy shares the inner lists, deepcopy does not (the comment says piatta, the code uses copia1)",
   [(0, "first step"), (4, "copia2 deepcopy made"), (6, "trap: after copia1[0].append(99), originale[0] is the same list [1, 2, 99]; copia2 untouched (Stepscope = oracle)"), (8, "last step")]),
 "27_del_rebinding": ("del removes a name, not the object; del b[1] shifts indexes; del y then print(y) raises NameError",
   [(0, "first step"), (4, "trap: after del a, the list lives on through b"), (5, "after del b[1]: [1, 3, 4]"), (11, "NameError at print(y), caught"), (14, "last step")]),
 "31_ricorsione_accumulatore": ("recursion with a shared accumulator; risultato.append(corrente[:]) must copy",
   [(0, "first step"), (15, "trap: first risultato.append(corrente[:]) at depth 5"), (16, "ris holds a distinct [] copy (no alias with corrente)"),
    (93, "final ris with 8 distinct lists"), (94, "last step")]),
 "35_with_contesto": ("__exit__ runs on exception and swallows it by returning True",
   [(0, "first step"), (2, "class Contesto body (absent in PT)"), (33, "trap: raise ValueError inside the with (exception step, caught=1)"),
    (35, "35#8 __exit__(tipo, valore, tb): tb shown as opaque '<traceback>'"), (38, "__exit__ returns True: the exception is swallowed"), (40, "last step")]),
}

EXTRA = {
 "11_comprehension_funzione": [dict(
    diff_id="11#x1 (review, not in diffs.json: Stepscope, oracle and PT all agree)", **{"class": "d"}, severity=2, steps=[7, 9],
    python_has="two bindings named x: f's own x == 100 throughout (PEP 709 saves it on the value stack with LOAD_FAST_AND_CLEAR x at the start of the comprehension and restores it with STORE_FAST x after, checked with dis on python3.13), and the comprehension's x == 1, 2, 3. frame.f_locals exposes only the shared fast slot, i.e. the comprehension value",
    stepscope_shows="one x in frame f, 100 -> 1 -> 2 -> 3 -> 100 (steps 6-10): it looks as if the comprehension overwrote the local, which is the opposite of the trap comment ('local x stays 100')",
    cause="tracer/stepscope_tracer/tracer.py:368 FrameEntry.variables returns frame.f_locals as is; nothing marks names that are bound by an inlined comprehension (symtable has the comprehension scopes; the stashed outer value is not readable from Python). Same root as the module-level bug: the tracer has no notion of the PEP 709 inlined scope",
    test_that_should_catch="none: tracer/tests/test_state.py::test_a_comprehension_variable_gives_no_warning_and_the_right_output (L1454) checks only output/warnings; ::test_the_loop_variable_of_a_module_level_comprehension_is_never_shown_with_a_wrong_value (L1491) checks only the loop variable (and never that the other globals survive, which is why the module-level bug passed)",
    rule="none in TDD/PRD about comprehensions (grep 'comprehension' docs/: no match). The oracle cannot decide it (it reads the same f_locals); Python 3.11 would show a separate <listcomp> frame with x and keep x=100 in f. Decision for Gabriele: label the comprehension variable (e.g. a sub-box 'listcomp' inside the frame) and show the outer x as hidden/saved")],
}

out = []
for name in NAMES:
    trap, keys = TRAPS[name]
    items = []
    for x in D[name]:
        cls = x["cls"]
        m = MANUAL.get(x["id"])
        it = {"diff_id": x["id"], "class": cls, "severity": m["severity"] if m else None,
              "steps": x["stepscope_steps"], "kind": x["kind"], "loc": x["loc"], "what": x["what"]}
        if m:
            it.update(python_has=m["python_has"], stepscope_shows=m["stepscope_shows"], cause=m["cause"],
                      test_that_should_catch=m["test"], rule=m["rule"])
        else:
            assert cls == "c", x["id"]
            ov = "; other values: " + ", ".join(v["oracle"] for v in x.get("other_values", [])) if x.get("other_values") else ""
            if x["kind"] == "step":
                it.update(python_has="step %s exists (oracle has it)" % x["loc"], stepscope_shows="present (same as oracle)",
                          cause=PT_STEP)
            else:
                it.update(python_has="%s (oracle%s)" % (x["oracle"], ov), stepscope_shows="%s (= oracle)" % x["stepscope"],
                          cause="PT limitation: PT shows %s. %s" % (x["pt"], x["note"]))
            it.update(test_that_should_catch="n/a (Stepscope agrees with the oracle)", rule="n/a")
        items.append(it)
    items += EXTRA.get(name, [])
    out.append({"program": name, "trap": trap,
                "trap_comment": open(os.path.join(CORPUS, name + ".py")).readline().strip(),
                "key_steps": [{"step": s, "why": w} for s, w in keys], "items": items})

counts = {"a": 0, "b": 0, "c": 0, "d": 0}
for p in out:
    for it in p["items"]:
        counts[it["class"]] += 1
doc = {"note": "Batch 2 classification of verify/out/diffs.json (steps: 0-based Stepscope step ranges [first, last]; severity for a/b/d: 1 wrong state, 2 missing info hiding the trap, 3 confusing presentation; null for c). Items with an 'x' id were found by review, not by diff.py (all three sources agree).",
       "counts": counts, "counts_from_diffs_json": {k: v - (1 if k == "d" else 0) for k, v in counts.items()},
       "programs": out}
json.dump(doc, open(os.path.join(OUT, "classified-2.json"), "w"), indent=1, ensure_ascii=False)
print(counts)
