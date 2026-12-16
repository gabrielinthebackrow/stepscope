# Independent references for Stepscope states

Two references that say what Python holds at each step, and one normalized format shared with Stepscope.
Nothing here imports `tracer/` (only `stepscope_trace.py` and `from_stepscope` use the repo's own test
harness and `tracer/tests/reconstruct.py` to produce and decode a Stepscope trace).

All commands from the worktree root, with the bundled interpreter:

```
export PATH=$HOME/.cargo/bin:$HOME/.local/bin:$PATH PYTHONHASHSEED=0
PY="uv run --no-project --python 3.13 python"
```

| Step | Command | Output |
|---|---|---|
| Python Tutor | `$PY verify/ref/pt_trace.py prog.py pt.json [--input '["a","b"]']` | `{code, trace}` as PT's JSON trace |
| Own oracle | `$PY verify/ref/oracle.py prog.py oracle.json [--max-steps N]` | steps already in the normalized shape (default limit 100000 steps) |
| Stepscope | `$PY verify/ref/stepscope_trace.py prog.py ss.json` | a `scripts/gen_fixtures.py` trace (the same code path; no fixture is written) |
| Normalize | `$PY verify/ref/normalize.py pt\|oracle\|stepscope in.json out.json` | list of normalized steps |
| Sanity check | `$PY verify/ref/sanity_trappole.py [prog.py [ss.json]] [--table]` | report (see below) |

From Python: `from normalize import from_pt, from_oracle, from_stepscope` (each returns the list of steps;
`from_stepscope(fixture_or_path, stdout="before"|"ui")`). The format is described at the top of `normalize.py`.
A step is `{event, line, stack:[{name, vars}], heap:{id:{type, items|entries|attrs, extra}}, ret, exc, stdout}`,
a value is `{"p": repr}` or `{"r": id}`. Ids are canonical (breadth first from the stack, outermost frame first,
variables in order, then the return value; attrs, defaults and cells by name), so two isomorphic graphs
have the same ids. `exc` is an addition to the requested shape: `"Type: message"` at exception steps.

## Python Tutor

The upstream repo (`pgbovine/OnlinePythonTutor`, also `pathrise-eng/pytutor`) answers 404 on GitHub today, so
the clone at `/root/.cache/stepscope-work/verify/OnlinePythonTutor` is the full-history backup
`zetaloop/OnlinePythonTutor-Backup` (commit 473848d, sparse checkout of `v5-unity/` only). `pt/` holds a COPY of
`v5-unity/pg_logger.py` and `pg_encoder.py`. It runs on **CPython 3.13** (the bundled one), no older version needed.

Patches to `pt/pg_logger.py` (3, see `pt/PATCHES.diff`; `pg_encoder.py` is unchanged):
1. `import imp` removed (the module is gone in 3.12) and `imp.new_module(mn)` becomes `types.ModuleType(mn)`
   (only used for `custom_modules`, which nobody passes here).
2. `globToRegex`: the trailing global flags `'\Z(?ms)'` became the leading `'(?ms)'` + `r'\Z'` (an error since
   3.11; only used by the import white list).

Not a patch but needed, in `pt_trace.py`: `pg_encoder` prints objects of a module whose file is an absolute path
as `IMPORTED_FAUX_PRIMITIVE` unless the file is `generate_json_trace.py`. The user code runs with
`__name__ == "__main__"` which is `pt_trace.py`, so every function would show as "imported object". The script
deletes `__main__.__file__` (the check then fails soft, as under `python -c`).

Options: `exec_script_str_local(src, input, cumulative=False, heap_primitives=False, ..., allow_all_modules=True)`,
that is PT's defaults (cumulative off, primitives inline, not output-only) with the security checks off, as
`generate_json_trace.py` does, so that any module can be imported. Python 3.13 `bdb` still uses `sys.settrace`.

What PT cannot give (taken into account in `from_pt`, to remember in the diff):
- no step for the call of the module (47 steps of the oracle against 46 of PT on trappole), and the class
  statements are not stepped like the oracle does (class bodies, the line of the `class`): do not align by index
  on programs with classes, align on (event, line, depth);
- it never shows the inlined comprehension variable of the module frame (it reads only `f_globals`), nor the free
  variables inside the frame of a closure (it shows the parent frame instead), and its function object has the
  parent frame only for functions defined in a function: a module-level free variable (`i` of
  `[lambda: i for i in ...]`) has no cell. Closure cells in `from_pt` are the parent frame values of the free
  variables found with `symtable` on the program source;
- floats rounded to 4 digits; library objects are `str()` not `repr()`; frozenset, deque, generators and
  slot values are instances without structure; exceptions are `other` with their `str`.

## Oracle

`oracle.py` runs the program with `exec(compile(...))` under `sys.settrace` that follows only code compiled from
the program's own file. Events: `call`, `line`, `return`, `exception`, plus one `uncaught` step when the exception
leaves the module (module frame, at the line that raised or called). The stack has the own frames only
(a callback called from the library does not show the library frame). Variables:
- module frame: `f_globals` merged with `f_locals` (in 3.13 the proxy of a module frame that runs an inlined
  comprehension holds only the comprehension variable), so the comprehension variable shows next to the globals;
- function frames: `f_locals` (free variables included, as Stepscope does);
- skipped: dunder names, hidden names such as `.0`, modules and, in the module frame, imported library
  functions and classes (as Stepscope hides them).
Graph: list, tuple, set, frozenset, dict, deque (as list with `extra.cls`), instances (`__dict__` and slots),
classes defined in the program, function `defaults` (`__defaults__` and `__kwdefaults__` by parameter name)
and `cells` (`__closure__` with `co_freevars`, empty cells left out), generators (state by
`inspect.getgeneratorstate`), everything else `other` with the type name and `repr` (no ` at 0x...`). A return that
leaves by exception has no `ret`. `stdout` is what was printed before the event.

## Stepscope

`from_stepscope` rebuilds the full state of every step with `apply_delta` of `tracer/tests/reconstruct.py` (the
way `Trace.state` does, incrementally). The state has no function defaults and no cells: `extra.defaults` and
`extra.cells` are empty, which is the reported gap. `stdout`: `"before"` (default) is what was printed before the
step, like PT and the oracle; `"ui"` is what the UI shows (chunks with `step <=` the step: a `print` already shows
at the line event of its own line). Known loose points of the comparison: strings over 1000 characters are cut by
Stepscope, previews cut long containers (`extra.len`), library objects have Stepscope's own short repr, and the
oracle numbers them from the real `repr`.

## Sanity check (feedback/trappole.py, main 7f41f99)

`sanity_trappole.py` runs oracle and PT, normalizes them and the trace in `feedback/trappole.json` (regenerating
it with `stepscope_trace.py` gives identical steps, output, calls and states):

```
globals of the program (oracle, last step): aggiungi, funcs, funcs_bug, r1, r2
pt: 46 steps, module frame misses a global at 0, heap smaller than the oracle's at 0
stepscope: 47 steps, module frame misses a global at 30, heap smaller than the oracle's at 31
   step 13 line 7  line   misses aggiungi, r1, r2         (heap 0 objects, oracle 2)
   steps 13-15, 17-19, 22-45 ...
functions at the last step: oracle 4 with defaults, 3 with cells (of 7); pt 4 / 0; stepscope 0 / 0
```

Oracle and PT keep the globals during the module comprehensions; Stepscope shows only `i`/`f` and an empty heap
there (30 steps), and has neither defaults nor closure cells (the three captured `i` of `funcs_bug` are in the
oracle's `cells`, the three defaults `i=0,1,2` of `funcs` in `defaults`).

Cross-check on the 26 single-file programs of `fixtures/traces` (oracle against Stepscope, step by step, same
ids, `stdout="before"`): 17 are identical at every step (albero_bst, aliasing, aliasing_copy, bst_da_lista, bst_passi,
class_instances, exception, hanoi, lista_concatenata, lista_doppia, lru, pila_coda, record_json, recursion,
system_exit, trie, union_find), which also validates the oracle and the normalization. The other 9 differ by the
defaults (grafo, matrici, banca), the defaults and cells (chiusure), the module-comprehension bug (min_heap 3 steps,
banca, chiusure 12 steps) and the loose points above (repr of library objects: ciclo_weakref_with, descrittori_meta,
gerarchia, value_kinds; the 1000 character cut of a string: value_kinds).
