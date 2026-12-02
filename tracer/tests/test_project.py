"""Which files are traced: project root, exclusions, single file, library callbacks."""
from reconstruct import deref, var

FILES = {
    "main.py": """
        import util
        from pkg import mod
        result = util.double(2) + mod.triple(1)
    """,
    "util.py": "def double(x):\n    return x * 2\n",
    "pkg/__init__.py": "",
    "pkg/mod.py": "def triple(x):\n    return x * 3\n",
}


def test_project_traces_every_file_under_root(trace_run):
    r = trace_run(FILES)
    t = r.trace()
    files = {f["path"].replace(r.root + "/", ""): f["id"] for f in t.files()}
    assert set(files) == {"main.py", "util.py", "pkg/__init__.py", "pkg/mod.py"}
    assert "def double" in [f for f in t.files() if f["path"].endswith("util.py")][0]["source"]
    used = {x["file_id"] for x in t.rows()}
    assert used == set(files.values())
    funcs = {c["func"] for c in t.calls()}
    assert {"double", "triple", "<module>"} <= funcs
    state = t.state(t.count() - 1)
    assert state["frames"][0]["vars"]["result"] == {"v": 7}


def test_circular_imports_across_two_files(trace_run):
    r = trace_run({
        "main.py": "import a\nprint(a.NAME)\n",
        "a.py": "import b\nNAME = 'a' + b.NAME\n",
        "b.py": "import a as a_again\nNAME = 'b'\n",
    })
    t = r.trace()
    assert r.done["status"] == "ok"
    assert len(t.files()) == 3
    assert t.output()[-1][2] == "ab\n"
    depths = [x["depth"] for x in t.rows()]
    assert max(depths) >= 3  # main -> a -> b are all in the stack


def test_excluded_directories_are_not_traced(trace_run):
    files = {
        "main.py": """
            import sys
            for d in ("venv/lib", "skipme", "site-packages", ".venv/x", "__pycache__"):
                sys.path.insert(0, d)
            import inside_venv, inside_skipme, in_site_packages, in_dot_venv
        """,
        "venv/lib/inside_venv.py": "x = 1\n",
        "skipme/inside_skipme.py": "y = 2\n",
        "site-packages/in_site_packages.py": "z = 3\n",
        ".venv/x/in_dot_venv.py": "w = 4\n",
    }
    r = trace_run(files, exclude=["skipme"])
    assert r.done["status"] == "ok"
    assert [f["path"] for f in r.trace().files()] == [r.entry]
    # without the explicit exclusion that one module is traced, the default ones are not
    r2 = trace_run(files)
    names = [f["path"].replace(r2.root + "/", "") for f in r2.trace().files()]
    assert names == ["main.py", "skipme/inside_skipme.py"]


def test_single_file_mode_traces_only_the_entry(trace_run):
    r = trace_run(FILES, single_file=True)
    t = r.trace()
    assert [f["path"] for f in t.files()] == [r.entry]
    assert {c["func"] for c in t.calls()} == {"<module>"}
    assert t.state(t.count() - 1)["frames"][0]["vars"]["result"] == {"v": 7}


def test_callbacks_from_library_code_are_traced(trace_run):
    r = trace_run("""
        def key(x):
            return -x
        data = sorted([3, 1, 2], key=key)
        doubled = list(map(lambda v: v * 2, data))
        end = 0
    """)
    t = r.trace()
    calls = [c["func"] for c in t.calls()]
    assert calls.count("key") == 3 and calls.count("<lambda>") == 3
    # the library frames in between (sorted, map) are not counted in the depth
    callee = [x for x in t.rows() if x["event"] == 0 and x["call_id"] != 1][0]
    assert callee["depth"] == 2
    state = r.state_at_line(5)
    assert [x["v"] for x in deref(state, var(state, "data"))["items"]] == [3, 2, 1]


def test_library_internals_are_not_traced(trace_run):
    r = trace_run("""
        import json, collections
        s = json.dumps({"a": [1, 2]})
        c = collections.Counter("hello")
    """)
    t = r.trace()
    assert [f["path"] for f in t.files()] == [r.entry]
    assert {x["depth"] for x in t.rows()} == {1}
