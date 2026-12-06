//! Web API routes for local Atlas directory inspection, heard-entry management,
//! and remote DTN `/atlas` CBOR queries.

use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use dtnpm_core::atlas::{AtlasQueryKind, AtlasRequest, decode_cbor_response, encode_cbor_request};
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
use tokio::sync::{OnceCell, mpsc};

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

struct EphemeralAtlasQueryApp {
    sink: OnceCell<Box<dyn ApplicationSink>>,
    reply_tx: mpsc::Sender<Vec<u8>>,
}

#[async_trait]
impl Application for EphemeralAtlasQueryApp {
    async fn on_register(&self, _source: &Eid, sink: Box<dyn ApplicationSink>) {
        let _ = self.sink.set(sink);
    }

    async fn on_unregister(&self) {}

    async fn on_deliver(
        &self,
        _bundle_id: &Id,
        _expiry: OffsetDateTime,
        _ack_requested: bool,
        total_len: u64,
        stream: &mut dyn Receiver<Segment>,
    ) -> hardy_bpa::services::Result<()> {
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
        Ok(true) => (StatusCode::OK, Json(json!({ "deleted": true }))).into_response(),
        Ok(false) => (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Heard entry not found" })),
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Failed to remove heard entry: {e}") })),
        )
            .into_response(),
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

    let cbor_req = match encode_cbor_request(&AtlasRequest {
        kind,
        max_age_sec: req.max_age_sec,
        filter: req
            .filter
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        limit: None,
    }) {
        Ok(bytes) => bytes,
        Err(e) => {
            return (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response();
        }
    };

    let timeout = Duration::from_secs(req.timeout_sec.clamp(1, 120));
    let (reply_tx, mut reply_rx) = mpsc::channel::<Vec<u8>>(2);
    let app = Arc::new(EphemeralAtlasQueryApp {
        sink: OnceCell::new(),
        reply_tx,
    });

    let bpa_reg = state.bpa_registration();
    let seq = QUERY_APP_SEQ.fetch_add(1, Ordering::Relaxed);
    let reg_res = if state.config.node_id.trim().starts_with("ipn:") {
        bpa_reg.register_dynamic_application(app.clone()).await
    } else {
        let svc = hardy_bpv7::eid::Service::Dtn(
            format!("atlas-query-{}-{}", std::process::id(), seq).into(),
        );
        bpa_reg.register_application(svc, app.clone()).await
    };
    if let Err(e) = reg_res {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Failed to register dynamic query app: {e}") })),
        )
            .into_response();
    }

    let Some(sink) = app.sink.get() else {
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
        sink.unregister().await;
        return (
            StatusCode::BAD_GATEWAY,
            Json(json!({ "error": format!("Failed to send Atlas query: {e}") })),
        )
            .into_response();
    }

    let reply_res = tokio::time::timeout(timeout, reply_rx.recv()).await;
    sink.unregister().await;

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
}
