"""The entry file that runs is the one the UI verified (--entry-sha256), and the stored source is those bytes."""
import hashlib
import importlib.util
import os
import sys
import types

RUN_PY = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "run.py")

VERIFIED = "print('verified')\n"
VERIFIED_SHA = hashlib.sha256(VERIFIED.encode()).hexdigest()


def test_a_replaced_file_is_refused_before_any_of_its_code_runs(start, tmp_path):
    marker = tmp_path / "ran.txt"
    r = start("open(%r, 'w').write('ran')\nprint('replacement')\n" % str(marker), entry_sha256=VERIFIED_SHA)
    done = r.drive()
    assert (done["status"], done["steps"]) == ("source_changed", 0)
    assert not marker.exists()
    assert "replacement" not in r.stderr
    assert [m["t"] for m in r.msgs] == ["hello", "progress", "done"] and r.msgs[1]["steps"] == 0, r.msgs


def test_the_verified_file_runs(start):
    r = start(VERIFIED, entry_sha256=VERIFIED_SHA)
    assert r.drive()["status"] == "ok"
    assert [t for _, _, t in r.trace().output()] == ["verified\n"]


def test_the_digest_ignores_a_byte_order_mark_and_its_case(start):
    r = start("\ufeffprint('bom')\n", entry_sha256=hashlib.sha256(b"print('bom')\n").hexdigest().upper())
    assert r.drive()["status"] == "ok"


def test_without_a_digest_nothing_is_checked(start):
    assert start(VERIFIED).drive()["status"] == "ok"


def load_run_module():
    spec = importlib.util.spec_from_file_location("stepscope_run_py", RUN_PY)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_the_stored_source_is_the_bytes_that_were_compiled(tmp_path, monkeypatch):
    """A save between the read and the first trace event must not reach the files table."""
    import builtins
    entry = tmp_path / "main.py"
    entry.write_bytes(VERIFIED.encode())

    class Stub:
        entry_source = None
        statuses = []

        def global_trace(self, frame, event, arg):
            return None

        def stop_tracing(self):
            sys.settrace(None)

        def finish(self, status, **extra):
            self.statuses.append(status)

    real_compile = builtins.compile

    def compile_then_replace(source, *args, **kwargs):
        entry.write_bytes(b"print('replacement')\n")  # the external save, after the read
        return real_compile(source, *args, **kwargs)

    run_py = load_run_module()  # its imports compile modules: patch compile only after them
    monkeypatch.setattr(builtins, "compile", compile_then_replace)
    opts = types.SimpleNamespace(entry=str(entry), entry_sha256=VERIFIED_SHA, single_file=True)
    stub = Stub()
    saved = sys.modules["__main__"], sys.gettrace()
    try:
        run_py.run(stub, opts)
    finally:
        sys.modules["__main__"] = saved[0]
        sys.settrace(saved[1])
    assert stub.entry_source == VERIFIED


def test_the_entry_is_stored_from_the_compiled_bytes_and_not_read_again(tmp_path):
    from stepscope_tracer.tracer import Tracer, real
    entry = tmp_path / "main.py"
    entry.write_text("print('replacement')\n")
    stored = []
    t = Tracer.__new__(Tracer)
    t.file_ids = {}
    t.sources = {}
    t.entry = real(str(entry))
    t.entry_source = VERIFIED
    t.store = types.SimpleNamespace(add_file=lambda *row: stored.append(row))
    assert t._file_id(str(entry)) == 0
    assert stored == [(0, str(entry), VERIFIED)]
