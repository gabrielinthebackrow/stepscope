"""Trace corpus programs with the real tracer and write fixture-format JSON with expected_states for EVERY step.
Run from anywhere: uv run --no-project --python 3.13 python verify/st_trace.py [name ...]
Writes verify/traces/<name>.json; checks the traced output against a direct run of the same interpreter."""
import json
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "scripts"))
os.environ["PYTHONHASHSEED"] = "0"
import gen_fixtures as gf  # noqa: E402

gf.pick_steps = lambda count: list(range(count))
CORPUS = os.path.join(HERE, "corpus")
OUT = os.path.join(HERE, "traces")


def direct(path):
    p = subprocess.run([sys.executable, "-X", "utf8", path], capture_output=True, text=True, encoding="utf-8",
                       env=dict(os.environ, PYTHONDONTWRITEBYTECODE="1"))
    return p.stdout, p.stderr, p.returncode


def one(name):
    path = os.path.join(CORPUS, name + ".py")
    with open(path, encoding="utf-8") as f:
        src = f.read()
    work = tempfile.mkdtemp(prefix="st-trace-")
    try:
        text = gf.build(name, dict(source=src), work)
    finally:
        shutil.rmtree(work)
    fx = json.loads(text)
    traced = "".join(o["text"] for o in fx["output"] if o["stream"] == 1)
    out, err, code = direct(path)
    problems = []
    if fx["status"] != "ok":
        problems.append("status " + fx["status"])
    if traced != out:
        problems.append("output differs: traced %r direct %r" % (traced, out))
    if code != 0:
        problems.append("direct run failed: " + err[-200:])
    if len(fx["expected_states"]) != len(fx["steps"]):
        problems.append("expected_states count")
    with open(os.path.join(OUT, name + ".json"), "w", encoding="utf-8") as f:
        f.write(text + "\n")
    return len(fx["steps"]), problems


def main():
    os.makedirs(OUT, exist_ok=True)
    names = sys.argv[1:] or sorted(f[:-3] for f in os.listdir(CORPUS) if f.endswith(".py"))
    bad = 0
    for n in names:
        try:
            steps, problems = one(n)
        except Exception as e:  # noqa: BLE001
            steps, problems = 0, ["EXC %r" % e]
        bad += bool(problems)
        print("%-34s %5d steps %s" % (n, steps, "OK" if not problems else "FAIL " + "; ".join(problems)), flush=True)
    print("failed:", bad)


if __name__ == "__main__":
    main()
