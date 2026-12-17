"""Re-runs the program of tracer/tests/test_state.py::test_the_loop_variable_of_a_module_level_comprehension_
is_never_shown_with_a_wrong_value and prints the module frame at the state the test inspects (read only)."""
import os, sys, tempfile, textwrap, pathlib
T = os.path.join(os.path.dirname(__file__), "..", "..", "tracer", "tests")
sys.path.insert(0, T); sys.path.insert(0, os.path.dirname(T))
from harness import Run
home = pathlib.Path(tempfile.mkdtemp(dir=os.environ.get("TMPDIR")))
r = Run(home, textwrap.dedent("""
    def g(x):
        return x
    xs = [
        g(i)
        for i in range(2)
    ]
""").lstrip("\n"))
r.drive()
s = r.state_at_line(2, nth=1)
print("module frame vars at the state the test checks:", s["frames"][0]["vars"])
print("heap oids:", sorted(s["heap"]))
r.cleanup()
