//! JSON shapes of docs/ipc.md: command arguments in, channel events out.
use serde_json::{json, Value};
use stepscope_lib::runner::{RunConfig, RunEvent};
use stepscope_lib::trace::{Direction, FindQuery, SourceLine};

#[test]
fn run_config_uses_snake_case_keys() {
    let cfg: RunConfig = serde_json::from_value(json!({
        "interpreter": "/usr/bin/python3",
        "entry": "/p/main.py",
        "root": "/p",
        "single_file": true,
        "args": ["a", "b"],
        "limit": 1000,
        "preview": 50,
        "primitives": "heap",
        "show_stdlib": true,
        "exclude": ["build", "src/gen"],
    }))
    .unwrap();
    assert_eq!(
        (
            cfg.interpreter.as_str(),
            cfg.entry.as_str(),
            cfg.root.as_str()
        ),
        ("/usr/bin/python3", "/p/main.py", "/p")
    );
    assert!(cfg.single_file && cfg.show_stdlib);
    assert_eq!(cfg.args, ["a", "b"]);
    assert_eq!((cfg.limit, cfg.preview), (1000, 50));
    assert_eq!(cfg.primitives, "heap");
    assert_eq!(cfg.exclude, ["build", "src/gen"]);

    // camelCase names are not part of the contract.
    let camel = json!({
        "interpreter": "/x", "entry": "/p/main.py", "root": "/p", "singleFile": true, "args": [],
        "limit": 0, "preview": 100, "primitives": "inline", "showStdlib": false, "exclude": [],
    });
    assert!(serde_json::from_value::<RunConfig>(camel).is_err());
}

fn query(value: Value) -> FindQuery {
    serde_json::from_value(value).unwrap()
}

#[test]
fn find_queries_decode_every_kind() {
    for (name, direction) in [("next", Direction::Next), ("prev", Direction::Prev)] {
        match query(json!({"kind": "line", "direction": name, "file_id": 2, "line": 7, "from": 9}))
        {
            FindQuery::Line {
                direction: d,
                file_id: 2,
                line: 7,
                from: 9,
            } => assert_eq!(d, direction),
            other => panic!("{other:?}"),
        }
        let breakpoints = json!([{"file_id": 0, "line": 3}, {"file_id": 1, "line": 4}]);
        match query(
            json!({"kind": "breakpoint", "direction": name, "breakpoints": breakpoints, "from": 5}),
        ) {
            FindQuery::Breakpoint {
                direction: d,
                breakpoints,
                from: 5,
            } => {
                assert_eq!(d, direction);
                assert_eq!(
                    breakpoints,
                    [
                        SourceLine {
                            file_id: 0,
                            line: 3
                        },
                        SourceLine {
                            file_id: 1,
                            line: 4
                        }
                    ]
                );
            }
            other => panic!("{other:?}"),
        }
    }
    assert!(matches!(
        query(json!({"kind": "step_over", "from": 4})),
        FindQuery::StepOver { from: 4 }
    ));
    assert!(matches!(
        query(json!({"kind": "step_out", "from": 6})),
        FindQuery::StepOut { from: 6 }
    ));
    assert!(matches!(
        query(json!({"kind": "breakpoint", "direction": "next", "breakpoints": [], "from": 0})),
        FindQuery::Breakpoint { breakpoints, .. } if breakpoints.is_empty()
    ));
    assert!(serde_json::from_value::<FindQuery>(json!({"kind": "stepOver", "from": 1})).is_err());
}

#[test]
fn events_serialize_as_in_the_channel_table() {
    let wire = |e: RunEvent| serde_json::to_value(e).unwrap();
    assert_eq!(
        wire(RunEvent::Progress { steps: 3 }),
        json!({"t": "progress", "steps": 3})
    );
    assert_eq!(
        wire(RunEvent::InputRequest {
            prompt: "Name? ".into()
        }),
        json!({"t": "input_request", "prompt": "Name? "})
    );
    assert_eq!(
        wire(RunEvent::LimitReached { steps: 50 }),
        json!({"t": "limit_reached", "steps": 50})
    );
    assert_eq!(
        wire(RunEvent::RawOutput { text: "x".into() }),
        json!({"t": "raw_output", "text": "x"})
    );
    assert_eq!(
        wire(RunEvent::Error {
            message: "boom".into()
        }),
        json!({"t": "error", "message": "boom"})
    );
    let done = |status: &str| RunEvent::Done {
        status: status.into(),
        steps: 7,
        line: None,
        col: None,
        message: None,
        exit_code: None,
    };
    assert_eq!(
        wire(done("ok")),
        json!({"t": "done", "status": "ok", "steps": 7})
    );
    // A syntax error keeps an explicit null column, an exit code is kept as is.
    let RunEvent::Done { status, steps, .. } = done("syntax_error") else {
        unreachable!()
    };
    let syntax = RunEvent::Done {
        status,
        steps,
        line: Some(json!(2)),
        col: Some(Value::Null),
        message: Some(json!("bad")),
        exit_code: None,
    };
    assert_eq!(
        wire(syntax),
        json!({"t": "done", "status": "syntax_error", "steps": 7, "line": 2, "col": null, "message": "bad"})
    );
    let exit = RunEvent::Done {
        status: "ok".into(),
        steps: 1,
        line: None,
        col: None,
        message: None,
        exit_code: Some(json!(3)),
    };
    assert_eq!(
        wire(exit),
        json!({"t": "done", "status": "ok", "steps": 1, "exit_code": 3})
    );
}

/// The files are also the exact requests that `src/controller.test.tsx` asserts the frontend sends.
fn shared(name: &str) -> Value {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../fixtures/ipc")
        .join(name);
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

#[test]
fn the_run_config_the_frontend_sends_deserializes() {
    let value = shared("run-config.json");
    let cfg: RunConfig = serde_json::from_value(value.clone()).unwrap();
    assert_eq!(value.as_object().unwrap().len(), 11);
    assert_eq!(
        (
            cfg.interpreter.as_str(),
            cfg.entry.as_str(),
            cfg.root.as_str()
        ),
        (value["interpreter"].as_str().unwrap(), "/p/main.py", "/p")
    );
    assert!(cfg.single_file && !cfg.show_stdlib);
    assert!(cfg.args.is_empty() && cfg.exclude.is_empty());
    assert_eq!((cfg.limit, cfg.preview), (1_000_000, 100));
    assert_eq!(cfg.primitives, "inline");
    assert_eq!(cfg.entry_sha256.as_deref(), value["entry_sha256"].as_str());
}

#[test]
fn the_find_queries_the_frontend_sends_deserialize_to_their_variants() {
    let all = shared("find-queries.json");
    let get = |name: &str| query(all[name].clone());
    let marks = vec![
        SourceLine {
            file_id: 0,
            line: 4,
        },
        SourceLine {
            file_id: 0,
            line: 7,
        },
    ];
    assert!(matches!(
        get("line_next"),
        FindQuery::Line {
            direction: Direction::Next,
            file_id: 0,
            line: 2,
            from: 8
        }
    ));
    assert!(matches!(
        get("line_prev"),
        FindQuery::Line {
            direction: Direction::Prev,
            file_id: 0,
            line: 2,
            from: 8
        }
    ));
    match get("breakpoint_next") {
        FindQuery::Breakpoint {
            direction: Direction::Next,
            breakpoints,
            from: 0,
        } => assert_eq!(breakpoints, marks),
        other => panic!("{other:?}"),
    }
    match get("breakpoint_prev") {
        FindQuery::Breakpoint {
            direction: Direction::Prev,
            breakpoints,
            from: 8,
        } => assert_eq!(breakpoints, marks),
        other => panic!("{other:?}"),
    }
    assert!(matches!(get("step_over"), FindQuery::StepOver { from: 4 }));
    assert!(matches!(get("step_out"), FindQuery::StepOut { from: 5 }));
    assert_eq!(all.as_object().unwrap().len(), 6);
}
