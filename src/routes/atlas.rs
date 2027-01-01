//! Web API routes for local Atlas directory inspection, heard-entry management,
//! and remote DTN `/atlas` CBOR queries.

use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use dtnpm_core::atlas::{
    AtlasQueryKind, AtlasRequest, MAX_ATLAS_RESPONSE_BYTES, decode_cbor_response,
    encode_cbor_request,
};
use dtnpm_core::normalize_eid;
use hardy_bpa::async_trait;
use hardy_bpa::services::{Application, ApplicationSink, StatusNotify};
use hardy_bpa::stream::{Receiver, Segment, buffer_stream};
use hardy_bpv7::bundle::Id;
use hardy_bpv7::eid::Eid;
use hardy_bpv7::status_report::ReasonCode;
use serde::Deserialize;
use serde_json::json;
use time::OffsetDateTime;
use tokio::sync::{OnceCell, Semaphore, mpsc};

use crate::ModuleContext as AppState;

/// Query parameters for `GET /api/v1/atlas`.
#[derive(Debug, Default, Deserialize)]
pub struct AtlasListQuery {
    pub cla: Option<String>,
    pub max_age_sec: Option<u64>,
}

/// Request payload for `POST /api/v1/atlas/query`.
#[derive(Debug, Deserialize)]
pub struct RemoteAtlasQueryRequest {
    pub target_eid: String,
    #[serde(default = "default_query_kind")]
    pub kind: String,
    #[serde(default)]
    pub max_age_sec: Option<u64>,
    #[serde(default)]
    pub filter: Option<String>,
    #[serde(default = "default_timeout_sec")]
    pub timeout_sec: u64,
}

fn default_query_kind() -> String {
    "all".to_string()
}

fn default_timeout_sec() -> u64 {
    30
}

static QUERY_APP_SEQ: AtomicU64 = AtomicU64::new(1);
static MAX_CONCURRENT_ATLAS_QUERIES: Semaphore = Semaphore::const_new(8);

const MAX_ATLAS_REPLY_BYTES: u64 = MAX_ATLAS_RESPONSE_BYTES as u64;

fn ephemeral_random_suffix() -> u64 {
    let seq = QUERY_APP_SEQ.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos() as u64);
    let mut hasher = RandomState::new().build_hasher();
    hasher.write_u64(seq);
    hasher.write_u64(nanos);
    hasher.write_u32(std::process::id());
    hasher.finish()
}

fn node_eid_matches(source: &Eid, expected_target: &Eid) -> bool {
    match (source, expected_target) {
        (Eid::Dtn { node_name: s, .. }, Eid::Dtn { node_name: t, .. }) => {
            s.node_name.eq_ignore_ascii_case(&t.node_name)
        }
        (Eid::Ipn { fqnn: s, .. }, Eid::Ipn { fqnn: t, .. }) => s == t,
        _ => false,
    }
}

struct EphemeralAtlasQueryApp {
    sink: OnceCell<Box<dyn ApplicationSink>>,
    reply_tx: mpsc::Sender<Vec<u8>>,
    expected_target: Eid,
}

struct UnregisterGuard {
    app: Option<Arc<EphemeralAtlasQueryApp>>,
}

impl UnregisterGuard {
    fn new(app: Arc<EphemeralAtlasQueryApp>) -> Self {
        Self { app: Some(app) }
    }

    async fn unregister_now(&mut self) {
        if let Some(app) = self.app.take()
            && let Some(sink) = app.sink.get()
        {
            sink.unregister().await;
        }
    }
}

impl Drop for UnregisterGuard {
    fn drop(&mut self) {
        if let Some(app) = self.app.take() {
            tokio::spawn(async move {
                if let Some(sink) = app.sink.get() {
                    sink.unregister().await;
                }
            });
        }
    }
}

#[async_trait]
impl Application for EphemeralAtlasQueryApp {
    async fn on_register(&self, _source: &Eid, sink: Box<dyn ApplicationSink>) {
        let _ = self.sink.set(sink);
    }

    async fn on_unregister(&self) {}

    async fn on_deliver(
        &self,
        bundle_id: &Id,
        _expiry: OffsetDateTime,
        _ack_requested: bool,
        total_len: u64,
        stream: &mut dyn Receiver<Segment>,
    ) -> hardy_bpa::services::Result<()> {
        if total_len > MAX_ATLAS_REPLY_BYTES {
            tracing::warn!(
                total_len,
                max = MAX_ATLAS_REPLY_BYTES,
                "Rejected oversized Atlas reply bundle"
            );
            return Ok(());
        }
        if !node_eid_matches(&bundle_id.source, &self.expected_target) {
            tracing::warn!(
                from = %bundle_id.source,
                expected = %self.expected_target,
                "Ignored Atlas reply from unexpected source EID"
            );
            return Ok(());
        }
        let data = buffer_stream(stream, total_len).await?;
        let _ = self.reply_tx.send(data.to_vec()).await;
        Ok(())
    }

    async fn on_status_notify(
        &self,
        _bundle_id: &Id,
        _from: &Eid,
        _kind: StatusNotify,
        _reason: ReasonCode,
        _timestamp: Option<OffsetDateTime>,
    ) {
    }
}

/// `GET /api/v1/atlas` — returns the local composite Atlas snapshot (unfiltered by remote exclusions).
pub async fn get_atlas(
    State(state): State<AppState>,
    Query(query): Query<AtlasListQuery>,
) -> Response {
    let Some(ref dir) = state.atlas_directory else {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({ "error": "Atlas directory is not attached to this server" })),
        )
            .into_response();
    };
    let cla = query
        .cla
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let snap = dir.snapshot(cla, query.max_age_sec, false).await;
    Json(snap).into_response()
}

/// `DELETE /api/v1/atlas/heard/{cla}/{callsign}` — removes a heard entry from `HeardStore`.
pub async fn delete_heard_entry(
    State(state): State<AppState>,
    Path((cla, callsign)): Path<(String, String)>,
) -> Response {
    let Some(ref dir) = state.atlas_directory else {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({ "error": "Atlas directory is not attached to this server" })),
        )
            .into_response();
    };
    let Some(store) = dir.heard_store().await else {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({ "error": "HeardStore is not attached" })),
        )
            .into_response();
    };

    match store.remove(&cla, &callsign) {
        Ok(true) => {
            tracing::info!(cla = %cla, callsign = %callsign, "Removed heard station entry");
            (StatusCode::OK, Json(json!({ "deleted": true }))).into_response()
        }
        Ok(false) => (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Heard entry not found" })),
        )
            .into_response(),
        Err(e) => {
            tracing::error!(cla = %cla, callsign = %callsign, "Failed to remove heard entry: {e}");
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "Failed to remove heard entry" })),
            )
                .into_response()
        }
    }
}

/// `POST /api/v1/atlas/query` — dispatches a compact CBOR `/atlas` query to a remote DTN station
/// and returns the decoded response.
pub async fn query_remote_atlas(
    State(state): State<AppState>,
    Json(req): Json<RemoteAtlasQueryRequest>,
) -> Response {
    let raw_target = req.target_eid.trim();
    if raw_target.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "target_eid cannot be empty" })),
        )
            .into_response();
    }
    let mut normalized = normalize_eid(raw_target);
    if normalized.ends_with('/') {
        normalized.push_str("atlas");
    }
    let target_eid: Eid = match normalized.parse() {
        Ok(eid) => eid,
        Err(e) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": format!("Invalid target_eid '{raw_target}': {e}") })),
            )
                .into_response();
        }
    };

    let kind = match req.kind.trim().to_ascii_lowercase().as_str() {
        "summary" => AtlasQueryKind::Summary,
        "heard" => AtlasQueryKind::Heard,
        "aliases" => AtlasQueryKind::Aliases,
        "contacts" => AtlasQueryKind::Contacts,
        "groups" => AtlasQueryKind::Groups,
        "find" => AtlasQueryKind::Find,
        "all" => AtlasQueryKind::All,
        other => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": format!("Unsupported query kind '{other}'") })),
            )
                .into_response();
        }
    };

    let filter = if kind == AtlasQueryKind::Find {
        let trimmed = req
            .filter
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        if trimmed.is_none() {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": "filter is required for 'find' queries" })),
            )
                .into_response();
        }
        trimmed
    } else {
        None
    };

    let cbor_req = match encode_cbor_request(&AtlasRequest {
        kind,
        max_age_sec: req.max_age_sec,
        filter,
        limit: None,
    }) {
        Ok(bytes) => bytes,
        Err(e) => {
            return (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response();
        }
    };

    let Ok(_permit) = MAX_CONCURRENT_ATLAS_QUERIES.try_acquire() else {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            Json(json!({ "error": "Too many concurrent remote Atlas queries" })),
        )
            .into_response();
    };

    let timeout = Duration::from_secs(req.timeout_sec.clamp(1, 120));
    let (reply_tx, mut reply_rx) = mpsc::channel::<Vec<u8>>(2);
    let app = Arc::new(EphemeralAtlasQueryApp {
        sink: OnceCell::new(),
        reply_tx,
        expected_target: target_eid.clone(),
    });

    let bpa_reg = state.bpa_registration();
    let suffix = ephemeral_random_suffix();
    let reg_res = if state.config.node_id.trim().starts_with("ipn:") {
        bpa_reg.register_dynamic_application(app.clone()).await
    } else {
        let svc = hardy_bpv7::eid::Service::Dtn(format!("atlas-query-{suffix:016x}").into());
        bpa_reg.register_application(svc, app.clone()).await
    };
    if let Err(e) = reg_res {
        tracing::error!("Failed to register dynamic Atlas query app: {e}");
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": "Failed to initialize Atlas query" })),
        )
            .into_response();
    }

    let mut guard = UnregisterGuard::new(app.clone());
    let Some(sink) = app.sink.get() else {
        guard.unregister_now().await;
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": "Ephemeral query sink not initialized" })),
        )
            .into_response();
    };

    if let Err(e) = sink
        .send(
            target_eid.clone(),
            hardy_bpa::Bytes::from(cbor_req),
            timeout.max(Duration::from_secs(60)),
            None,
        )
        .await
    {
        guard.unregister_now().await;
        return (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "error": format!("Failed to send Atlas query: {e}") })),
        )
            .into_response();
    }

    let reply_res = tokio::time::timeout(timeout, reply_rx.recv()).await;
    guard.unregister_now().await;

    let reply_bytes = match reply_res {
        Ok(Some(bytes)) => bytes,
        Ok(None) => {
            return (
                StatusCode::BAD_GATEWAY,
                Json(json!({ "error": "Atlas query reply channel closed" })),
            )
                .into_response();
        }
        Err(_) => {
            return (
                StatusCode::GATEWAY_TIMEOUT,
                Json(json!({
                    "error": format!("Timed out after {}s waiting for reply from {target_eid}", timeout.as_secs())
                })),
            )
                .into_response();
        }
    };

    match decode_cbor_response(&reply_bytes) {
        Ok(snap) => Json(snap).into_response(),
        Err(e) => (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "error": format!("Failed to decode Atlas CBOR response: {e}") })),
        )
            .into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_harness::TestServerBuilder;

    #[tokio::test]
    async fn test_get_and_delete_atlas_endpoints() {
        use axum::body::Body;
        use axum::http::{Method, Request};
        use dtnpm_core::atlas::{AtlasConfig, AtlasDirectory};
        use dtnpm_core::heard_store::{HeardObservation, HeardSource, HeardStore};
        use serde_json::Value;
        use tower::ServiceExt;

        let srv = TestServerBuilder::new().build().await.unwrap();
        let store = Arc::new(HeardStore::open_in_memory(64, 3600).unwrap());
        let mut obs = HeardObservation::new("K6ORJ", "merc_hf", "mercury-arq", HeardSource::Beacon);
        obs.snr_db = Some(-4.0);
        obs.grid = Some("CM87".to_string());
        store.record(obs).unwrap();

        srv.ctx.cla_manager.set_heard_store(store).await;
        let dir = Arc::new(AtlasDirectory::new(
            "dtn://test/",
            Some("F4TEST".to_string()),
            AtlasConfig::default(),
            srv.ctx.cla_manager.clone(),
            Some(srv.ctx.route_manager.clone()),
            None,
        ));
        let ctx = srv.ctx.clone().with_atlas_directory(dir);

        let app = crate::create_router(ctx, Vec::new());
        let req = Request::builder()
            .method(Method::GET)
            .uri("/api/v1/atlas?cla=merc_hf")
            .body(Body::empty())
            .unwrap();
        let resp = app.clone().oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let body_bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024)
            .await
            .unwrap();
        let json: Value = serde_json::from_slice(&body_bytes).unwrap();
        assert_eq!(json["heard"].as_array().unwrap().len(), 1);
        assert_eq!(json["heard"][0]["callsign"], "K6ORJ");

        let del_req = Request::builder()
            .method(Method::DELETE)
            .uri("/api/v1/atlas/heard/merc_hf/K6ORJ")
            .body(Body::empty())
            .unwrap();
        let del_resp = app.clone().oneshot(del_req).await.unwrap();
        assert_eq!(del_resp.status(), StatusCode::OK);

        let req2 = Request::builder()
            .method(Method::GET)
            .uri("/api/v1/atlas?cla=merc_hf")
            .body(Body::empty())
            .unwrap();
        let resp2 = app.oneshot(req2).await.unwrap();
        let body2 = axum::body::to_bytes(resp2.into_body(), 1024 * 1024)
            .await
            .unwrap();
        let json2: Value = serde_json::from_slice(&body2).unwrap();
        assert!(json2["heard"].as_array().unwrap().is_empty());
    }

    #[tokio::test]
    async fn test_atlas_error_paths_and_query_validation() {
        use axum::body::Body;
        use axum::http::{Method, Request, header};
        use dtnpm_core::atlas::{AtlasConfig, AtlasDirectory};
        use tower::ServiceExt;

        let srv = TestServerBuilder::new().build().await.unwrap();

        // 1. Unattached AtlasDirectory -> 503 on GET and DELETE
        let unattached_app = crate::create_router(srv.ctx.clone(), Vec::new());
        let get_503 = unattached_app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::GET)
                    .uri("/api/v1/atlas")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(get_503.status(), StatusCode::SERVICE_UNAVAILABLE);

        let del_503 = unattached_app
            .oneshot(
                Request::builder()
                    .method(Method::DELETE)
                    .uri("/api/v1/atlas/heard/merc/K6ORJ")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(del_503.status(), StatusCode::SERVICE_UNAVAILABLE);

        // 2. Attached AtlasDirectory without HeardStore -> 503 on DELETE, then with HeardStore -> 404
        let dir = Arc::new(AtlasDirectory::new(
            "dtn://test/",
            None,
            AtlasConfig::default(),
            srv.ctx.cla_manager.clone(),
            None,
            None,
        ));
        let app = crate::create_router(srv.ctx.clone().with_atlas_directory(dir), Vec::new());
        let del_no_store = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::DELETE)
                    .uri("/api/v1/atlas/heard/merc/UNKNOWN")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(del_no_store.status(), StatusCode::SERVICE_UNAVAILABLE);

        let store =
            Arc::new(dtnpm_core::heard_store::HeardStore::open_in_memory(16, 3600).unwrap());
        srv.ctx.cla_manager.set_heard_store(store).await;
        let del_404 = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(Method::DELETE)
                    .uri("/api/v1/atlas/heard/merc/UNKNOWN")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(del_404.status(), StatusCode::NOT_FOUND);

        // 3. POST /api/v1/atlas/query validation errors -> 400
        for payload in [
            json!({ "target_eid": "   ", "kind": "all" }),
            json!({ "target_eid": "not a valid eid !!!", "kind": "all" }),
            json!({ "target_eid": "dtn://statb/atlas", "kind": "bogus" }),
            json!({ "target_eid": "dtn://statb/atlas", "kind": "find", "filter": "   " }),
        ] {
            let resp = app
                .clone()
                .oneshot(
                    Request::builder()
                        .method(Method::POST)
                        .uri("/api/v1/atlas/query")
                        .header(header::CONTENT_TYPE, "application/json")
                        .body(Body::from(payload.to_string()))
                        .unwrap(),
                )
                .await
                .unwrap();
            assert_eq!(resp.status(), StatusCode::BAD_REQUEST, "payload: {payload}");
        }

        // 4. POST /api/v1/atlas/query timeout -> 504
        let timeout_resp = app
            .oneshot(
                Request::builder()
                    .method(Method::POST)
                    .uri("/api/v1/atlas/query")
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(Body::from(
                        json!({
                            "target_eid": "dtn://unreachable/atlas",
                            "kind": "summary",
                            "timeout_sec": 1
                        })
                        .to_string(),
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(timeout_resp.status(), StatusCode::GATEWAY_TIMEOUT);
    }

    #[tokio::test]
    async fn test_atlas_rbac_pbac_enforcement() {
        use axum::body::Body;
        use axum::http::{Method, Request, header};
        use dtnpm_core::atlas::{AtlasConfig, AtlasDirectory};
        use dtnpm_core::config::{AuthMode, HamConfig, ProxyAuthConfig};
        use dtnpm_core::heard_store::{HeardObservation, HeardSource, HeardStore};

        let mut cfg = HamConfig {
            callsign: Some("F4KLO".to_string()),
            node_id: "dtn://f4klo/".to_string(),
            ..Default::default()
        };
        cfg.auth.mode = AuthMode::Proxy;
        cfg.auth.admin_users = vec!["alice".to_string()];
        cfg.auth.proxy = ProxyAuthConfig {
            header_user: "Remote-User".to_string(),
            header_groups: "Remote-Groups".to_string(),
            trusted_proxies: vec!["127.0.0.1/32".to_string()],
        };

        let srv = TestServerBuilder::new()
            .with_config(cfg)
            .build()
            .await
            .unwrap();
        let store = Arc::new(HeardStore::open_in_memory(32, 3600).unwrap());
        store
            .record(HeardObservation::new(
                "K6ORJ",
                "merc",
                "mercury-arq",
                HeardSource::Beacon,
            ))
            .unwrap();
        srv.ctx.cla_manager.set_heard_store(store).await;
        let dir = Arc::new(AtlasDirectory::new(
            "dtn://f4klo/",
            Some("F4KLO".to_string()),
            AtlasConfig::default(),
            srv.ctx.cla_manager.clone(),
            None,
            None,
        ));
        let srv_ctx = srv.ctx.clone().with_atlas_directory(dir);
        let app = crate::create_router(srv_ctx, Vec::new());

        use axum::extract::ConnectInfo;
        use std::net::SocketAddr;
        use tower::ServiceExt;
        let peer: SocketAddr = "127.0.0.1:40000".parse().unwrap();

        // Unauthenticated GET -> 401
        let mut req = Request::builder()
            .method(Method::GET)
            .uri("/api/v1/atlas")
            .body(Body::empty())
            .unwrap();
        req.extensions_mut().insert(ConnectInfo(peer));
        assert_eq!(
            app.clone().oneshot(req).await.unwrap().status(),
            StatusCode::UNAUTHORIZED
        );

        // Operator GET -> 200, Operator DELETE -> 403, Operator POST /query -> 400 (allowed past PBAC)
        let mut op_get = Request::builder()
            .method(Method::GET)
            .uri("/api/v1/atlas")
            .header("Remote-User", "bob")
            .body(Body::empty())
            .unwrap();
        op_get.extensions_mut().insert(ConnectInfo(peer));
        assert_eq!(
            app.clone().oneshot(op_get).await.unwrap().status(),
            StatusCode::OK
        );

        let mut op_del = Request::builder()
            .method(Method::DELETE)
            .uri("/api/v1/atlas/heard/merc/K6ORJ")
            .header("Remote-User", "bob")
            .header("Sec-Fetch-Site", "same-origin")
            .body(Body::empty())
            .unwrap();
        op_del.extensions_mut().insert(ConnectInfo(peer));
        assert_eq!(
            app.clone().oneshot(op_del).await.unwrap().status(),
            StatusCode::FORBIDDEN
        );

        let mut op_post = Request::builder()
            .method(Method::POST)
            .uri("/api/v1/atlas/query")
            .header("Remote-User", "bob")
            .header("Sec-Fetch-Site", "same-origin")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(r#"{"target_eid":"","kind":"all"}"#))
            .unwrap();
        op_post.extensions_mut().insert(ConnectInfo(peer));
        assert_eq!(
            app.clone().oneshot(op_post).await.unwrap().status(),
            StatusCode::BAD_REQUEST
        );

        // Admin DELETE -> 200
        let mut adm_del = Request::builder()
            .method(Method::DELETE)
            .uri("/api/v1/atlas/heard/merc/K6ORJ")
            .header("Remote-User", "alice")
            .header("Sec-Fetch-Site", "same-origin")
            .body(Body::empty())
            .unwrap();
        adm_del.extensions_mut().insert(ConnectInfo(peer));
        assert_eq!(app.oneshot(adm_del).await.unwrap().status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn test_ephemeral_atlas_query_app_on_deliver_valid_and_spoofed() {
        use dtnpm_core::atlas::{AtlasSnapshot, encode_cbor_response_bounded};

        let (reply_tx, mut reply_rx) = mpsc::channel::<Vec<u8>>(2);
        let expected_target: Eid = "dtn://statb/atlas".parse().unwrap();
        let app = EphemeralAtlasQueryApp {
            sink: OnceCell::new(),
            reply_tx,
            expected_target,
        };

        let snap = AtlasSnapshot {
            version: 1,
            node_eid: "dtn://statb/".to_string(),
            callsign: Some("STATB".to_string()),
            generated_at_ms: 1_700_000_000_000,
            is_digipeater: false,
            grid: Some("JN18".to_string()),
            aliases: None,
            heard: Vec::new(),
            contacts: Vec::new(),
            groups: Vec::new(),
            routes: Vec::new(),
            truncated: false,
        };
        let cbor = encode_cbor_response_bounded(&snap, 4096).unwrap();

        // Spoofed source EID must be ignored
        let spoof_id = Id {
            source: "dtn://attacker/atlas".parse().unwrap(),
            timestamp: hardy_bpv7::creation_timestamp::CreationTimestamp::now(),
            fragment_info: None,
        };
        let mut spoof_stream = hardy_bpa::Bytes::from(cbor.clone());
        app.on_deliver(
            &spoof_id,
            OffsetDateTime::now_utc(),
            false,
            cbor.len() as u64,
            &mut spoof_stream,
        )
        .await
        .unwrap();
        assert!(reply_rx.try_recv().is_err());

        // Valid source EID must be delivered and decoded
        let valid_id = Id {
            source: "dtn://statb/atlas".parse().unwrap(),
            timestamp: hardy_bpv7::creation_timestamp::CreationTimestamp::now(),
            fragment_info: None,
        };
        let mut valid_stream = hardy_bpa::Bytes::from(cbor.clone());
        app.on_deliver(
            &valid_id,
            OffsetDateTime::now_utc(),
            false,
            cbor.len() as u64,
            &mut valid_stream,
        )
        .await
        .unwrap();
        let got = reply_rx
            .try_recv()
            .expect("expected valid Atlas CBOR reply");
        let decoded = decode_cbor_response(&got).unwrap();
        assert_eq!(decoded.node_eid, "dtn://statb/");
        assert_eq!(decoded.callsign.as_deref(), Some("STATB"));
    }
}
