"""Which files are traced: project root, exclusions, single file, library callbacks."""

import os

import pytest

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
            for d in ("venv/lib", "env", "skipme", "site-packages", "dist-packages", ".venv/x", "__pycache__"):
                sys.path.insert(0, d)
            import inside_venv, in_env, in_pycache, inside_skipme, in_site_packages, in_dist_packages, in_dot_venv
        """,
        "venv/lib/inside_venv.py": "x = 1\n",
        "env/in_env.py": "v = 5\n",
        "__pycache__/in_pycache.py": "u = 6\n",
        "skipme/inside_skipme.py": "y = 2\n",
        "site-packages/in_site_packages.py": "z = 3\n",
        "dist-packages/in_dist_packages.py": "q = 7\n",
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


def test_entry_in_a_subfolder_is_sys_path_zero(trace_run):
    r = trace_run({
        "pkg/main.py": "import sys\nimport helper\nfirst = sys.path[0]\n",
        "pkg/helper.py": "VALUE = 1\n",
    }, entry="pkg/main.py")
    assert r.done["status"] == "ok", r.stderr
    t = r.trace()
    assert deref(t.state(t.count() - 1), var(t.state(t.count() - 1), "first")) == {"v": r.root + "/pkg"}


def test_symlink_to_a_file_outside_the_root_is_not_traced(trace_run, tmp_path):
    outside = tmp_path / "outside.py"
    outside.write_text("def f():\n    return 1\n")
    r = trace_run("""
        import os
        os.symlink(%r, "linked.py")
        import linked
        x = linked.f()
    """ % str(outside))
    if "OSError" in r.stderr:
        pytest.skip("symlinks are not supported")
    assert r.done["status"] == "ok", r.stderr
    assert [f["path"] for f in r.trace().files()] == [r.entry]
    assert {c["func"] for c in r.trace().calls()} == {"<module>"}


def test_exclude_given_as_a_path_is_relative_to_the_root(trace_run):
    r = trace_run({
        "main.py": """
            import sys
            sys.path[:0] = ["sub/dir", "other/dir"]
            import x, y
        """,
        "sub/dir/x.py": "a = 1\n",
        "other/dir/y.py": "b = 2\n",
    }, exclude=["sub/dir"])
    assert r.done["status"] == "ok", r.stderr
    names = [f["path"].replace(r.root + "/", "") for f in r.trace().files()]
    assert names == ["main.py", "other/dir/y.py"]


def test_global_state_of_a_helper_module_is_shown_while_stepping_through_its_functions(trace_run):
    r = trace_run({
        "main.py": """
            import helper
            first = helper.bump()
            second = helper.bump()
        """,
        "helper.py": """
            numbers = []
            def bump():
                numbers.append(1)
                return len(numbers)
        """,
    })
    t = r.trace()
    helper = [f["id"] for f in t.files() if f["path"].endswith("helper.py")][0]
    before, after = (t.state(t.steps_at(line, "line", helper)[-1]) for line in (3, 4))
    for state, expected in ((before, [1]), (after, [1, 1])):
        names = [f["name"] for f in state["frames"]]
        assert names == ["<module>", "helper", "bump"]
        scope = state["frames"][1]
        assert scope["file_id"] == helper
        assert deref(state, scope["vars"]["numbers"])["items"] == [{"v": v} for v in expected]
        assert "bump" in scope["vars"]
    # the call depth stays the number of calls, and the scope has a stable frame id
    step = t.steps_at(4, "line", helper)[-1]
    assert t.row(step)["depth"] == 2
    ids = {t.state(i)["frames"][1]["fid"] for i in (t.steps_at(3, "line", helper)[0], step)}
    assert len(ids) == 1
    # the entry module is still the bottom frame, and no scope is added for it
    assert [f["name"] for f in t.state(t.count() - 1)["frames"]] == ["<module>"]
    assert t.state(t.count() - 1)["frames"][0]["vars"]["second"] == {"v": 2}


def test_project_at_the_filesystem_root_traces_the_project_and_not_the_libraries(trace_run):
    import sysconfig
    r = trace_run({
        "main.py": "import json\nimport util\nresult = util.double(len(json.dumps({'a': 1})))\n",
        "util.py": "def double(x):\n    return x * 2\n",
    }, root="/")
    t = r.trace()
    paths = {f["path"] for f in t.files()}
    assert r.done["status"] == "ok"
    assert {p.replace(r.root + "/", "") for p in paths} == {"main.py", "util.py"}
    assert {x["file_id"] for x in t.rows()} == {f["id"] for f in t.files()}
    libs = {sysconfig.get_path(n) for n in ("stdlib", "platstdlib", "purelib", "platlib")}
    assert not [p for p in paths if any(p.startswith(d + "/") for d in libs)]


def test_root_prefix_ends_with_exactly_one_separator():
    import os
    import sys
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
    from stepscope_tracer.tracer import with_sep
    assert with_sep(os.sep) == os.sep
    assert with_sep(os.sep + "a") == os.sep + "a" + os.sep
    assert with_sep(os.sep + "a" + os.sep) == os.sep + "a" + os.sep


def test_a_module_runs_from_its_current_source_not_from_a_stale_pyc(trace_run):
    import importlib.util
    import subprocess
    import sys

    def stale_pyc(root):
        util = os.path.join(root, "util.py")
        env = {k: v for k, v in os.environ.items() if k != "PYTHONDONTWRITEBYTECODE"}
        subprocess.run([sys.executable, "-c", "import util"], cwd=root, env=env, check=True)
        assert os.path.exists(importlib.util.cache_from_source(util))  # Apple's Python 3.9 keeps it elsewhere
        before = os.stat(util)
        with open(util, "w", encoding="utf-8") as f:
            f.write("def f():\n\n    return 20\n")  # the same length, the same mtime
        os.utime(util, ns=(before.st_atime_ns, before.st_mtime_ns))

    r = trace_run({"main.py": "import util\nprint(util.f())\n", "util.py": "def f():\n    return 10\n\n"},
                  prepare=stale_pyc)
    t = r.trace()
    assert r.done["status"] == "ok"
    assert t.output()[-1][2] == "20\n"
    util = [f for f in t.files() if f["path"].endswith("util.py")][0]
    assert util["source"] == "def f():\n\n    return 20\n"
    assert {x["line"] for x in t.rows() if x["file_id"] == util["id"]} == {1, 3}
