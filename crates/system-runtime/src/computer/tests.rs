use super::*;
#[test]
fn desktop_lease_is_exclusive_and_expires() {
    let mut state = DesktopState::default();
    state.owner = Some("run-a".into());
    state.owner_expires = 100;
    assert!(state.admit("run-a", 99).is_ok());
    assert_eq!(state.admit("run-b", 99).unwrap_err().code, "computer_busy");
    assert!(state.admit("run-b", 100).is_ok());
}
#[test]
fn observation_is_consumed_exactly_once() {
    let mut state = DesktopState::default();
    state.observation = Some(Observation {
        id: "fresh".into(),
        expires: 100,
        width: 100,
        height: 50,
        window_id: None,
        window_geometry: None,
        display: None,
        geometry: Geometry {
            x: 0.,
            y: 0.,
            width: 100.,
            height: 50.,
        },
    });
    assert!(state.consume("wrong", 99).is_err());
    assert!(state.consume("fresh", 99).is_ok());
    assert!(state.consume("fresh", 99).is_err());
}
#[test]
fn actions_are_bounded_before_input() {
    assert!(platform::validate(&Action::Move { x: 99, y: 49 }, 100, 50).is_ok());
    assert!(platform::validate(&Action::Move { x: 100, y: 49 }, 100, 50).is_err());
    assert!(platform::validate(&Action::Scroll { delta: 21 }, 100, 50).is_err());
    assert!(platform::validate(
        &Action::Type {
            text: "x".repeat(501)
        },
        100,
        50
    )
    .is_err());
    assert!(platform::validate(
        &Action::Key {
            key: "Unknown".into(),
            modifiers: vec![]
        },
        100,
        50
    )
    .is_err());
}
#[test]
fn missing_grant_never_reaches_desktop() {
    let error = handle(
        "computer.observe",
        json!({"runId":"a", "argsJson":"{}"}),
        &AtomicBool::new(false),
    )
    .unwrap_err();
    assert_eq!(error.code, "invalid_grant");
}
#[test]
fn cancelled_request_never_reaches_desktop() {
    let error = handle(
        "computer.observe",
        json!({"runId":"a", "argsJson":"{}"}),
        &AtomicBool::new(true),
    )
    .unwrap_err();
    assert_eq!(error.code, "cancelled");
}

fn approved_request(id: &str, args: &str) -> Value {
    json!({"runId":"grant-test-run", "sessionId":"grant-test-session", "argsJson":args,
        "grant": json!({"version":2,"grantId":id,"requestId":"request","sessionId":"grant-test-session","workspaceId":"","operation":"computer.execute","source":"once","subjectDigest":crate::grant::canonical_digest("computer.execute", &[args]),"sandbox":"workspace-write","sandboxNetwork":false,"expiresAt":now()+60000}).to_string()})
}
#[test]
fn grants_bind_payload_session_and_reject_replay_before_platform_calls() {
    let args = r#"{"observationId":"does-not-exist","action":{"type":"scroll","delta":1}}"#;
    let input = approved_request("computer-exact-test", args);
    let first = handle("computer.execute", input.clone(), &AtomicBool::new(false)).unwrap_err();
    assert_eq!(first.code, "stale_observation");
    let replay = handle("computer.execute", input.clone(), &AtomicBool::new(false)).unwrap_err();
    assert_eq!(replay.code, "grant_replayed");
    let mut tampered = approved_request("computer-altered-test", args);
    tampered["argsJson"] = Value::String(args.replace("delta\":1", "delta\":2"));
    assert_eq!(
        handle("computer.execute", tampered, &AtomicBool::new(false))
            .unwrap_err()
            .code,
        "approval_subject_mismatch"
    );
    let mut wrong_session = approved_request("computer-session-test", args);
    wrong_session["sessionId"] = json!("other-session");
    assert_eq!(
        handle("computer.execute", wrong_session, &AtomicBool::new(false))
            .unwrap_err()
            .code,
        "invalid_grant"
    );
}

#[test]
fn failed_observation_cleanup_clears_owner_and_observation() {
    let mut state = DesktopState::default();
    state.owner = Some("capture-failed".into());
    state.owner_expires = 100;
    state.release();
    assert!(state.owner.is_none());
    assert!(state.observation.is_none());
    assert_eq!(state.owner_expires, 0);
    assert!(state.admit("next-run", 1).is_ok());
}

#[test]
fn gestures_reject_unbounded_duration_and_offscreen_endpoints() {
    assert!(platform::validate(
        &Action::Doubleclick {
            x: 99,
            y: 49,
            button: "right".into()
        },
        100,
        50
    )
    .is_ok());
    for (to_x, duration_ms) in [(100, 100), (99, 99), (99, 2001)] {
        assert!(platform::validate(
            &Action::Drag {
                x: 0,
                y: 0,
                to_x,
                to_y: 49,
                duration_ms
            },
            100,
            50
        )
        .is_err());
    }
}
#[test]
fn new_window_tools_still_require_explicit_grants() {
    for method in ["computer.windows", "computer.focus"] {
        assert_eq!(
            handle(
                method,
                json!({"runId":"test","argsJson":"{}"}),
                &AtomicBool::new(false)
            )
            .unwrap_err()
            .code,
            "invalid_grant"
        );
    }
    assert_eq!(
        handle(
            "computer.status",
            json!({"runId":"test","argsJson":"{\"unexpected\":true}"}),
            &AtomicBool::new(false)
        )
        .unwrap_err()
        .code,
        "invalid_request"
    );
}
