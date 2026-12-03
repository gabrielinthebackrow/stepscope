use std::process::Command;

fn node(script: &str, args: &[&str]) {
    let status = Command::new("node")
        .arg(format!("../scripts/{script}"))
        .args(args)
        .status()
        .expect("node is required to build (scripts/*.mjs)");
    assert!(status.success(), "scripts/{script} failed");
}

/// Tauri bundles resources/python and resources/tracer and fails when they are missing, so the
/// build prepares them: Python is downloaded once per target, the tracer is copied every time
/// it changed.
fn main() {
    let target = std::env::var("TARGET").expect("cargo sets TARGET");
    let marker = "resources/python/.stepscope-asset";
    let has_python = std::fs::read_to_string(marker).is_ok_and(|asset| asset.contains(&target));
    if !has_python {
        node("fetch-python.mjs", &[&target]);
    }
    node("prepare-resources.mjs", &[]);

    println!("cargo:rerun-if-changed={marker}");
    println!("cargo:rerun-if-changed=../scripts/fetch-python.mjs");
    println!("cargo:rerun-if-changed=../scripts/prepare-resources.mjs");
    println!("cargo:rerun-if-changed=../tracer/run.py");
    for entry in std::fs::read_dir("../tracer/stepscope_tracer")
        .expect("tracer sources")
        .flatten()
    {
        if entry.path().extension().is_some_and(|e| e == "py") {
            println!("cargo:rerun-if-changed={}", entry.path().display());
        }
    }
    tauri_build::build()
}
