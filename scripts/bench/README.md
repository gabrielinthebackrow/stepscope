# Benchmarks

- `run_bench.py` times the tracer on the programs in this folder (N5).
- N1 and acceptance criterion 1 (queries on a trace of about a million steps) are timed by `src-tauri/tests/perf.rs`, which traces `fib.py` and times `get_steps`, `find_step` and the first `get_timeline`. Run it after `node scripts/fetch-python.mjs` and `node scripts/prepare-resources.mjs`, from `src-tauri`: `cargo test --release --test perf -- --ignored --nocapture` (about 1 to 2 minutes). Each call must stay under 100 ms times `STEPSCOPE_N2_SCALE` (default 1); a debug build is refused.
