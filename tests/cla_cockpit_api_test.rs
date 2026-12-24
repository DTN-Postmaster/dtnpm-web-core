//! Integration tests for Multi-CLA supervision, dry-run validation, soft session lock, PBAC, and SSE telemetry.

use axum::body::Body;
use axum::http::{Method, Request, StatusCode};
use dtnpm_core::cla_supervisor::{ClaOperationalState, InFlightTransferDto};
use dtnpm_core::config::cla::{ClaConfig, ClaType, MercuryArqHamConfig};
use dtnpm_web_core::test_harness::TestServerBuilder;
use serde_json::json;

fn sample_mercury_cfg(name: &str) -> ClaConfig {
    ClaConfig {
        name: name.to_string(),
        enabled: true,
        advertise: true,
        cla_type: ClaType::MercuryArq(MercuryArqHamConfig::default()),
        policy: None,
        schedule: None,
        max_retries: None,
        aliases: vec!["40M".to_string()],
        modem_process: None,
        cat_control: None,
    }
}

async fn read_json(resp: axum::response::Response) -> (StatusCode, serde_json::Value) {
    let status = resp.status();
    let bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024)
        .await
        .unwrap();
    let val = serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null);
    (status, val)
}

#[tokio::test]
async fn test_cla_crud_dry_run_and_soft_session_lock() {
    let server = TestServerBuilder::new().build().await.unwrap();

    // 1. Dry-run validation
    let (status, val_json) = read_json(
        server
            .post_json(
                "/api/v1/clas/validate",
                json!({
                    "config": {
                        "name": "mercury-test",
                        "type": "mercury-arq",
                        "control-addr": "127.0.0.1:8300",
                        "data-addr": "127.0.0.1:8301",
                        "aliases": ["40m"],
                        "schedule": {
                            "type": "recurring",
                            "cron": "*/15 * * * *",
                            "duration": "60s"
                        }
                    },
                    "preview_windows": 3
                }),
            )
            .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(val_json["valid"], true);
    assert_eq!(val_json["effective_aliases"], json!(["40M", "MERCURY"]));
    assert_eq!(val_json["next_windows_utc"].as_array().unwrap().len(), 3);

    // 1b. Dry-run validation rejects 6-field sub-minute cron
    let (status_6f, val_6f) = read_json(
        server
            .post_json(
                "/api/v1/clas/validate",
                json!({
                    "config": {
                        "name": "mercury-test",
                        "type": "mercury-arq",
                        "control-addr": "127.0.0.1:8300",
                        "data-addr": "127.0.0.1:8301",
                        "schedule": {
                            "type": "recurring",
                            "cron": "0 */15 * * * *",
                            "duration": "60s"
                        }
                    }
                }),
            )
            .await,
    )
    .await;
    assert_eq!(status_6f, StatusCode::OK);
    assert_eq!(val_6f["valid"], false);

    // 2. Create CLA
    let (status, _) = read_json(
        server
            .post_json(
                "/api/v1/clas",
                json!({ "config": sample_mercury_cfg("mercury-a"), "persist": false }),
            )
            .await,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);

    // 3. List overview
    let (status, list_json) = read_json(server.get("/api/v1/clas").await).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(list_json["clas"].as_array().unwrap().len(), 1);
    assert_eq!(list_json["clas"][0]["name"], "mercury-a");

    // 4. Simulate CONNECTED state -> soft session lock blocks port change (409) but allows alias edit (200)
    server
        .ctx
        .cla_manager
        .set_cla_state(
            "mercury-a",
            ClaOperationalState::Connected,
            Some("STATB".to_string()),
            None,
        )
        .await;
    server
        .ctx
        .cla_manager
        .update_in_flight(
            "mercury-a",
            Some(InFlightTransferDto {
                bundle_id: "bdl-1".to_string(),
                display_name: "Photo_SOTA.jpg".to_string(),
                sent_bytes: 680,
                total_bytes: 1000,
                progress_pct: 68,
            }),
        )
        .await;

    let put_locked_req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/clas/mercury-a")
        .header("content-type", "application/json")
        .body(Body::from(
            json!({
                "config": {
                    "name": "mercury-a",
                    "type": "mercury-arq",
                    "control-addr": "127.0.0.1:9300",
                    "data-addr": "127.0.0.1:9301",
                    "aliases": ["40M", "QRP"]
                },
                "persist": false
            })
            .to_string(),
        ))
        .unwrap();
    let (status, lock_json) = read_json(server.oneshot(put_locked_req).await).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(lock_json["code"], "SESSION_ACTIVE_LOCK");

    let mut updated_alias_cfg = sample_mercury_cfg("mercury-a");
    updated_alias_cfg.aliases = vec!["40M".to_string(), "QRP".to_string()];
    let put_alias_req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/clas/mercury-a")
        .header("content-type", "application/json")
        .body(Body::from(
            json!({
                "config": updated_alias_cfg,
                "persist": false
            })
            .to_string(),
        ))
        .unwrap();
    let (status, _) = read_json(server.oneshot(put_alias_req).await).await;
    assert_eq!(status, StatusCode::OK);

    // 5. Pause -> PAUSED_BY_USER, then Resume -> IDLE_MANUAL
    let (status, pause_json) = read_json(
        server
            .post_json("/api/v1/clas/mercury-a/pause", json!({}))
            .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(pause_json["status"], "PAUSED_BY_USER");

    let (status, resume_json) = read_json(
        server
            .post_json("/api/v1/clas/mercury-a/resume", json!({}))
            .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(resume_json["state"], "IDLE_MANUAL");

    // 5b. Disable -> DISABLED, Resume on disabled CLA fails, Enable -> IDLE_MANUAL
    let (status, dis_json) = read_json(
        server
            .post_json("/api/v1/clas/mercury-a/disable", json!({}))
            .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(dis_json["status"], "DISABLED");

    let (status, _) = read_json(
        server
            .post_json("/api/v1/clas/mercury-a/resume", json!({}))
            .await,
    )
    .await;
    assert!(status.is_client_error());

    let (status, en_json) = read_json(
        server
            .post_json("/api/v1/clas/mercury-a/enable", json!({}))
            .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(en_json["state"], "IDLE_MANUAL");

    // 6. Delete CLA
    let del_req = Request::builder()
        .method(Method::DELETE)
        .uri("/api/v1/clas/mercury-a")
        .body(Body::empty())
        .unwrap();
    let (status, _) = read_json(server.oneshot(del_req).await).await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn test_open_window_duration_bounds_and_process_policy_on_update() {
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    struct RecordingHandle {
        calls: Arc<Mutex<Vec<(Duration, bool)>>>,
    }

    #[hardy_async::async_trait]
    impl dtnpm_core::cla_supervisor::ClaRuntimeHandle for RecordingHandle {
        async fn open_window(
            &self,
            _peer: Option<String>,
            duration: Duration,
            until_drained: bool,
        ) -> Result<(), String> {
            self.calls.lock().unwrap().push((duration, until_drained));
            Ok(())
        }

        async fn shutdown_and_unregister(&self) {}
    }

    let mut cfg = dtnpm_core::config::HamConfig::default();
    cfg.process_policy.allow_custom_binaries_from_config = true;
    let server = TestServerBuilder::new()
        .with_config(cfg)
        .build()
        .await
        .unwrap();

    // Register a CLA whose modem binary is only valid under LocalFile trust
    let mut cla_cfg = sample_mercury_cfg("mercury-policy");
    let local_modem = dtnpm_core::config::cla::ModemProcessConfig {
        enabled: true,
        preset: Default::default(),
        binary_path: "/opt/experimental/bin/my-modem".to_string(),
        args: vec!["-c".to_string(), "/etc/dtnpm/modem.ini".to_string()],
        working_dir: None,
        auto_restart: false,
        max_retries: None,
    };
    cla_cfg.modem_process = Some(local_modem.clone());
    server
        .ctx
        .cla_manager
        .register_local_trusted_process(&local_modem)
        .await;

    let calls = Arc::new(Mutex::new(Vec::new()));
    let mut entry = dtnpm_core::cla_manager::ManagedClaEntry::from_config(cla_cfg.clone());
    entry.state = ClaOperationalState::IdleManual;
    entry.runtime_handle = Some(Arc::new(RecordingHandle {
        calls: calls.clone(),
    }));
    server.ctx.cla_manager.register_managed_cla(entry).await;

    // 1. open-window with duration_sec=0 -> until_drained=true, 60min cap (3600s)
    let (status, _) = read_json(
        server
            .post_json(
                "/api/v1/clas/mercury-policy/open-window",
                json!({ "peer": "STATB", "duration_sec": 0 }),
            )
            .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // 2. open-window with omitted duration_sec -> defaults to 10min (600s)
    let (status, _) = read_json(
        server
            .post_json(
                "/api/v1/clas/mercury-policy/open-window",
                json!({ "peer": "STATB" }),
            )
            .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // 3. open-window with >3600s -> clamped to 3600s
    let (status, _) = read_json(
        server
            .post_json(
                "/api/v1/clas/mercury-policy/open-window",
                json!({ "peer": "STATB", "duration_sec": 9999 }),
            )
            .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    {
        let recorded = calls.lock().unwrap();
        assert_eq!(
            *recorded,
            vec![
                (Duration::from_secs(3600), true),
                (Duration::from_secs(600), false),
                (Duration::from_secs(3600), false),
            ]
        );
    }

    // 4. PUT updating unrelated field (aliases) while keeping local-trusted modem_process intact -> OK
    let mut updated_ok = cla_cfg.clone();
    updated_ok.aliases = vec!["20M".to_string()];
    let put_ok_req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/clas/mercury-policy")
        .header("content-type", "application/json")
        .body(Body::from(
            json!({ "config": updated_ok, "persist": false }).to_string(),
        ))
        .unwrap();
    let (status, _) = read_json(server.oneshot(put_ok_req).await).await;
    assert_eq!(status, StatusCode::OK);

    // 5. PUT altering args on the local-trusted binary -> rejected under WebApi trust boundary
    let mut tampered = cla_cfg;
    if let Some(ref mut m) = tampered.modem_process {
        m.args = vec!["--evil".to_string()];
    }
    let put_bad_req = Request::builder()
        .method(Method::PUT)
        .uri("/api/v1/clas/mercury-policy")
        .header("content-type", "application/json")
        .body(Body::from(
            json!({ "config": tampered, "persist": false }).to_string(),
        ))
        .unwrap();
    let (status, bad_json) = read_json(server.oneshot(put_bad_req).await).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(bad_json["error"], "Validation failed");
}

#[tokio::test]
async fn test_bluetooth_and_aprs_cla_api_crud_validation_peer_toggle_and_probe() {
    let server = TestServerBuilder::new().build().await.unwrap();

    // 1. Dry-run validate cscl-bluetooth and aprs-kiss
    let (status, bt_val) = read_json(
        server
            .post_json(
                "/api/v1/clas/validate",
                json!({
                    "config": {
                        "name": "bt-mobile",
                        "type": "cscl-bluetooth",
                        "adapter": "hci0",
                        "spp-uuid": "00001101-0000-1000-8000-00805f9b34fb",
                        "aliases": ["mobile"],
                        "cscl": {
                            "local-mru": 16384,
                            "ack-rto": "15s"
                        },
                        "peers": [
                            { "mac": "04:29:2e:cf:df:b4", "node-id": "dtn://phone/", "enabled": true }
                        ]
                    }
                }),
            )
            .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(bt_val["valid"], true);
    assert_eq!(bt_val["effective_aliases"], json!(["BLUETOOTH", "MOBILE"]));

    let (status, aprs_val) = read_json(
        server
            .post_json(
                "/api/v1/clas/validate",
                json!({
                    "config": {
                        "name": "aprs-2m",
                        "type": "aprs-kiss",
                        "callsign": "F4JXQ-10",
                        "kiss-addr": "127.0.0.1:8001",
                        "kiss-port": 0,
                        "aliases": ["2m"],
                        "local-callsigns": ["F4JXQ"],
                        "local-target-eid": "dtn://f4jxq/chat",
                        "senml-target-eid": "dtn://f4jxq/senml",
                        "tx-path": ["WIDE1-1", "WIDE2-1"],
                        "explicit-destinations": ["F4ABC-7", "dtn://k2stat/**"]
                    }
                }),
            )
            .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(aprs_val["valid"], true);
    assert_eq!(aprs_val["effective_aliases"], json!(["2M", "APRS"]));

    // 2. Create both CLAs via POST /api/v1/clas
    let (status, _) = read_json(
        server
            .post_json(
                "/api/v1/clas",
                json!({
                    "config": {
                        "name": "bt-mobile",
                        "type": "cscl-bluetooth",
                        "adapter": "hci0",
                        "cscl": { "local-mru": 16384 },
                        "peers": [
                            { "mac": "04:29:2e:cf:df:b4", "node-id": "dtn://phone/", "enabled": true }
                        ]
                    },
                    "persist": false
                }),
            )
            .await,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);

    let (status, _) = read_json(
        server
            .post_json(
                "/api/v1/clas",
                json!({
                    "config": {
                        "name": "aprs-2m",
                        "type": "aprs-kiss",
                        "callsign": "F4JXQ-10",
                        "kiss-addr": "127.0.0.1:8001",
                        "tx-path": ["WIDE1-1"]
                    },
                    "persist": false
                }),
            )
            .await,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);

    // 3. Detail checks (capabilities.is_rf, peers, effective_aliases)
    let (status, bt_detail) = read_json(server.get("/api/v1/clas/bt-mobile").await).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(bt_detail["capabilities"]["is_rf"], false);
    assert_eq!(
        bt_detail["summary"]["effective_aliases"],
        json!(["BLUETOOTH"])
    );
    assert_eq!(bt_detail["summary"]["peers"][0]["id"], "04:29:2E:CF:DF:B4");
    assert_eq!(bt_detail["summary"]["peers"][0]["enabled"], true);

    let (status, aprs_detail) = read_json(server.get("/api/v1/clas/aprs-2m").await).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(aprs_detail["capabilities"]["is_rf"], true);
    assert_eq!(aprs_detail["summary"]["effective_aliases"], json!(["APRS"]));

    // 4. Disable & re-enable Bluetooth peer via URL-encoded MAC path parameter
    let (status, _) = read_json(
        server
            .post_json(
                "/api/v1/clas/bt-mobile/peers/04%3A29%3A2E%3ACF%3ADF%3AB4/disable",
                json!({}),
            )
            .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, peers_after_dis) =
        read_json(server.get("/api/v1/clas/bt-mobile/peers").await).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(peers_after_dis["peers"][0]["enabled"], false);

    let (status, _) = read_json(
        server
            .post_json(
                "/api/v1/clas/bt-mobile/peers/04%3A29%3A2E%3ACF%3ADF%3AB4/enable",
                json!({}),
            )
            .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // 5. TCP probe supports both IP:port and localhost:port (e.g. Direwolf kiss-addr)
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let (status, probe_localhost) = read_json(
        server
            .post_json(
                "/api/v1/clas/probe/tcp",
                json!({ "addr": format!("localhost:{port}") }),
            )
            .await,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(probe_localhost["reachable"], true);
    drop(listener);

    // Reject port 0 cleanly
    let (status, probe_zero) = read_json(
        server
            .post_json("/api/v1/clas/probe/tcp", json!({ "addr": "127.0.0.1:0" }))
            .await,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(
        probe_zero["error"],
        "Invalid IP:port or localhost:port address"
    );
}
