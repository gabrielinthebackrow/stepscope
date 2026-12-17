#!/bin/bash
# runs oracle and PT over the corpus; raw outputs in out/raw/<name>.{oracle,pt}.json
export PATH=$HOME/.cargo/bin:$HOME/.local/bin:$PATH TMPDIR=/var/tmp/verify-oracle PYTHONHASHSEED=0
cd "$(dirname "$0")/.."
PY="uv run --no-project --python 3.13 python"
for f in corpus/*.py; do
  n=$(basename $f .py)
  echo "== $n"
  nice -n 10 timeout 300 $PY ref/oracle.py $f out/raw/$n.oracle.json 2>&1 | tail -2
  nice -n 10 timeout 300 $PY ref/pt_trace.py $f out/raw/$n.pt.json 2>&1 | tail -2
done
echo DONE
