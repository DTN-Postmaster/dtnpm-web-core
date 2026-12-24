//! CLA runtime interaction, Multi-CLA supervision, dry-run validation, mDNS/CAT/TCP probes, and live control endpoints.

use std::net::SocketAddr;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use axum::Json;
use axum::extract::{Extension, Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use serde_json::json;
use tokio::sync::Semaphore;

use crate::ModuleContext as AppState;
use crate::auth::AuthenticatedUser;
use dtnpm_core::cla_supervisor::{
    ConfigTrustSource, now_epoch_ms, validate_cla_config_dry_run_with_policy,
    validate_cla_config_dry_run_with_sources,
};
use dtnpm_core::config::cla::{ClaConfig, parse_tcp_probe_addr};
use dtnpm_core::kiss_hw::KissHardwareRequest;

static PROBE_SEMAPHORE: OnceLock<Semaphore> = OnceLock::new();

fn probe_semaphore() -> &'static Semaphore {
    PROBE_SEMAPHORE.get_or_init(|| Semaphore::new(4))
}

fn is_probe_target_allowed(addr: SocketAddr) -> bool {
    let is_v4_allowed = |v4: std::net::Ipv4Addr| {
        !v4.is_link_local() && !v4.is_multicast() && !v4.is_unspecified() && !v4.is_broadcast()
    };
    match addr.ip() {
        std::net::IpAddr::V4(v4) => is_v4_allowed(v4),
        std::net::IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_v4_allowed(v4);
            }
            let seg0 = v6.segments()[0];
            let is_link_local = (seg0 & 0xffc0) == 0xfe80;
            !is_link_local && !v6.is_multicast() && !v6.is_unspecified()
        }
    }
}

fn map_cla_error_status(err: &str) -> StatusCode {
    if err.contains("not found") {
        StatusCode::NOT_FOUND
    } else if err.contains("SESSION_ACTIVE_LOCK") || err.contains("already exists") {
        StatusCode::CONFLICT
    } else {
        StatusCode::BAD_REQUEST
    }
}

#[derive(Debug, Deserialize, Default)]
pub struct ConnectPeerRequest {
    pub peer: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
pub struct ConnectPeerQuery {
    pub peer: Option<String>,
}

/// Handler for `POST /api/v1/clas/connect` - Manually initiates connection to a CLA peer.
pub async fn connect_peer_handler(
    State(state): State<AppState>,
    Query(query): Query<ConnectPeerQuery>,
    body: Option<Json<ConnectPeerRequest>>,
) -> Response {
    let peer = query
        .peer
        .or_else(|| body.and_then(|b| b.0.peer))
        .unwrap_or_default();

    if peer.trim().is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Missing 'peer' parameter in body or query string" })),
        )
            .into_response();
    }

    match state.cla_manager.connect_peer(&peer).await {
        Ok(()) => {
            state.service_tracker.broadcast_cla_state(
                "tcpcl",
                "tcpclv4",
                "connected",
                Some(peer.clone()),
            );
            (
                StatusCode::OK,
                Json(json!({
                    "status": "connected",
                    "peer": peer,
                    "message": format!("Successfully connected to peer {peer}")
                })),
            )
                .into_response()
        }
        Err(e) => {
            state.service_tracker.broadcast_cla_state(
                "tcpcl",
                "tcpclv4",
                "disconnected",
                Some(e.to_string()),
            );
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": e.to_string(), "peer": peer })),
            )
                .into_response()
        }
    }
}

/// Handler for `GET /api/v1/clas/status` - Returns connection status for all registered peers.
pub async fn get_peer_statuses(State(state): State<AppState>) -> impl IntoResponse {
    let statuses = state.cla_manager.list_peer_statuses().await;
    Json(statuses)
}

/// Handler for `GET /api/v1/clas` - Returns priority-sorted Multi-CLA supervision overview.
pub async fn list_clas_overview(State(state): State<AppState>) -> impl IntoResponse {
    let overview = state.cla_manager.list_clas_overview().await;
    (StatusCode::OK, Json(overview))
}

/// Handler for `GET /api/v1/clas/{name}` - Returns detailed CLA status, capabilities & console backlog.
pub async fn get_cla_detail(State(state): State<AppState>, Path(name): Path<String>) -> Response {
    match state.cla_manager.get_cla_detail(&name).await {
        Some(detail) => (StatusCode::OK, Json(detail)).into_response(),
        None => (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": format!("CLA '{name}' not found") })),
        )
            .into_response(),
    }
}

#[derive(Debug, Deserialize)]
pub struct ClaUpsertRequest {
    pub config: ClaConfig,
    #[serde(default = "default_true")]
    pub persist: bool,
}

fn default_true() -> bool {
    true
}

/// Handler for `POST /api/v1/clas` - Creates and hot-registers a new CLA.
pub async fn create_cla(
    State(state): State<AppState>,
    Json(req): Json<ClaUpsertRequest>,
) -> Response {
    let validation = validate_cla_config_dry_run_with_policy(
        &req.config,
        3,
        &state.config.process_policy,
        ConfigTrustSource::WebApi,
    );
    if !validation.valid {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Validation failed", "validation": validation })),
        )
            .into_response();
    }
    let name = req.config.name.clone();
    let cla_type = req.config.cla_type.type_name().to_string();
    match state
        .cla_manager
        .upsert_cla(req.config, true, req.persist)
        .await
    {
        Ok(()) => {
            state
                .service_tracker
                .broadcast_cla_state(name.clone(), cla_type, "created", None);
            (
                StatusCode::CREATED,
                Json(json!({ "status": "created", "name": name })),
            )
                .into_response()
        }
        Err((code, msg)) => {
            let status = StatusCode::from_u16(code).unwrap_or(StatusCode::BAD_REQUEST);
            (status, Json(json!({ "error": msg }))).into_response()
        }
    }
}

/// Handler for `PUT /api/v1/clas/{name}` - Updates a CLA (enforcing soft session lock).
pub async fn update_cla(
    State(state): State<AppState>,
    Path(name): Path<String>,
    Json(mut req): Json<ClaUpsertRequest>,
) -> Response {
    req.config.name = name.clone();
    let modem_source = match req.config.modem_process.as_ref() {
        Some(p) if state.cla_manager.is_local_trusted_process(p).await => {
            ConfigTrustSource::LocalFile
        }
        _ => ConfigTrustSource::WebApi,
    };
    let cat_source = match req
        .config
        .cat_control
        .as_ref()
        .and_then(|c| c.process.as_ref())
    {
        Some(p) if state.cla_manager.is_local_trusted_process(p).await => {
            ConfigTrustSource::LocalFile
        }
        _ => ConfigTrustSource::WebApi,
    };
    let validation = validate_cla_config_dry_run_with_sources(
        &req.config,
        3,
        &state.config.process_policy,
        modem_source,
        cat_source,
    );
    if !validation.valid {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Validation failed", "validation": validation })),
        )
            .into_response();
    }
    let cla_type = req.config.cla_type.type_name().to_string();
    match state
        .cla_manager
        .upsert_cla(req.config, false, req.persist)
        .await
    {
        Ok(()) => {
            state
                .service_tracker
                .broadcast_cla_state(name.clone(), cla_type, "updated", None);
            (
                StatusCode::OK,
                Json(json!({ "status": "updated", "name": name })),
            )
                .into_response()
        }
        Err((code, msg)) => {
            let status = StatusCode::from_u16(code).unwrap_or(StatusCode::BAD_REQUEST);
            let error_code = if code == 409 && msg.contains("SESSION_ACTIVE_LOCK") {
                Some("SESSION_ACTIVE_LOCK")
            } else {
                None
            };
            (status, Json(json!({ "error": msg, "code": error_code }))).into_response()
        }
    }
}

/// Handler for `DELETE /api/v1/clas/{name}` - Unregisters and removes a CLA.
pub async fn delete_cla(State(state): State<AppState>, Path(name): Path<String>) -> Response {
    match state.cla_manager.delete_cla(&name).await {
        Ok(()) => {
            state
                .service_tracker
                .broadcast_cla_state(name.clone(), "unknown", "deleted", None);
            (
                StatusCode::OK,
                Json(json!({ "status": "deleted", "name": name })),
            )
                .into_response()
        }
        Err(msg) => (map_cla_error_status(&msg), Json(json!({ "error": msg }))).into_response(),
    }
}

#[derive(Debug, Deserialize)]
pub struct ClaValidateRequest {
    pub config: ClaConfig,
    #[serde(default = "default_preview_windows")]
    pub preview_windows: usize,
}

fn default_preview_windows() -> usize {
    3
}

/// Handler for `POST /api/v1/clas/validate` - Dry-run config validation & cron window preview.
pub async fn validate_cla_dry_run(
    State(state): State<AppState>,
    Json(req): Json<ClaValidateRequest>,
) -> impl IntoResponse {
    let res = validate_cla_config_dry_run_with_policy(
        &req.config,
        req.preview_windows,
        &state.config.process_policy,
        ConfigTrustSource::WebApi,
    );
    (StatusCode::OK, Json(res))
}

#[derive(Debug, Deserialize, Default)]
pub struct MdnsDiscoverQuery {
    pub timeout_ms: Option<u64>,
}

/// Handler for `POST /api/v1/clas/discover/mdns` - Admin-only LAN mDNS/Avahi KISS scan.
pub async fn discover_mdns_handler(
    State(state): State<AppState>,
    user: Option<Extension<AuthenticatedUser>>,
    Query(q): Query<MdnsDiscoverQuery>,
) -> Response {
    let auth_required = state.config.auth.mode != dtnpm_core::config::AuthMode::None;
    match user {
        Some(Extension(AuthenticatedUser(u))) => {
            if auth_required && !u.roles.iter().any(|r| r.eq_ignore_ascii_case("Admin")) {
                return (
                    StatusCode::FORBIDDEN,
                    Json(json!({ "error": "Admin role required for mDNS discovery" })),
                )
                    .into_response();
            }
        }
        None if auth_required => {
            return (
                StatusCode::UNAUTHORIZED,
                Json(json!({ "error": "Authentication required for mDNS discovery" })),
            )
                .into_response();
        }
        None => {}
    }
    let Ok(_permit) = probe_semaphore().try_acquire() else {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            Json(json!({ "error": "Too many concurrent discovery requests" })),
        )
            .into_response();
    };
    let timeout = Duration::from_millis(q.timeout_ms.unwrap_or(1500).clamp(300, 3000));
    let endpoints = dtnpm_core::mdns_discover::discover_kiss_tncs(timeout).await;
    (StatusCode::OK, Json(json!({ "endpoints": endpoints }))).into_response()
}

#[derive(Debug, Deserialize)]
pub struct TcpProbeRequest {
    pub addr: String,
    pub timeout_ms: Option<u64>,
}

/// Handler for `POST /api/v1/clas/probe/tcp` - Tests TCP reachability to a TNC/modem port.
pub async fn probe_tcp_handler(Json(req): Json<TcpProbeRequest>) -> Response {
    let Some(addr) = parse_tcp_probe_addr(&req.addr) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(
                json!({ "reachable": false, "error": "Invalid IP:port or localhost:port address" }),
            ),
        )
            .into_response();
    };
    if !is_probe_target_allowed(addr) {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "reachable": false, "error": "Probe target address is not permitted" })),
        )
            .into_response();
    }
    let Ok(_permit) = probe_semaphore().try_acquire() else {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            Json(json!({ "reachable": false, "error": "Too many concurrent probes" })),
        )
            .into_response();
    };
    let timeout = Duration::from_millis(req.timeout_ms.unwrap_or(1500).clamp(100, 1500));
    let start = Instant::now();
    match tokio::time::timeout(timeout, tokio::net::TcpStream::connect(addr)).await {
        Ok(Ok(_)) => {
            let latency_ms = start.elapsed().as_millis() as u64;
            (
                StatusCode::OK,
                Json(json!({ "reachable": true, "latency_ms": latency_ms })),
            )
                .into_response()
        }
        Ok(Err(e)) => {
            let category = match e.kind() {
                std::io::ErrorKind::ConnectionRefused => "connection_refused",
                std::io::ErrorKind::TimedOut => "timeout",
                _ => "unreachable",
            };
            (
                StatusCode::OK,
                Json(json!({ "reachable": false, "error": category })),
            )
                .into_response()
        }
        Err(_) => (
            StatusCode::OK,
            Json(json!({ "reachable": false, "error": "timeout" })),
        )
            .into_response(),
    }
}

#[derive(Debug, Deserialize)]
pub struct CatProbeRequest {
    pub rigctld_addr: String,
}

/// Handler for `POST /api/v1/clas/probe/cat` - Tests Hamlib `rigctld` CAT connection.
pub async fn probe_cat_handler(Json(req): Json<CatProbeRequest>) -> Response {
    let Ok(addr) = req.rigctld_addr.trim().parse::<SocketAddr>() else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "reachable": false, "error": "Invalid rigctld IP:port" })),
        )
            .into_response();
    };
    if !is_probe_target_allowed(addr) {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "reachable": false, "error": "Probe target address is not permitted" })),
        )
            .into_response();
    }
    let Ok(_permit) = probe_semaphore().try_acquire() else {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            Json(json!({ "reachable": false, "error": "Too many concurrent probes" })),
        )
            .into_response();
    };
    let snap = dtnpm_core::cat_rigctld::probe_rigctld(addr, now_epoch_ms()).await;
    (
        StatusCode::OK,
        Json(json!({
            "reachable": snap.online,
            "freq_hz": snap.freq_hz,
            "mode": snap.mode,
            "s_meter": snap.s_meter,
            "rssi_dbm": snap.rssi_dbm,
            "ptt": snap.ptt_tx.map(|tx| if tx { "TX" } else { "RX" }),
            "error": snap.error,
        })),
    )
        .into_response()
}

#[derive(Debug, Deserialize, Default)]
pub struct OpenWindowRequest {
    pub peer: Option<String>,
    pub duration_sec: Option<u64>,
    #[serde(default)]
    pub until_drained: bool,
}

/// Handler for `POST /api/v1/clas/{name}/open-window`.
pub async fn open_window_handler(
    State(state): State<AppState>,
    Path(name): Path<String>,
    body: Option<Json<OpenWindowRequest>>,
) -> Response {
    let req = body.map(|b| b.0).unwrap_or_default();
    let (duration, until_drained) = match req.duration_sec {
        Some(0) => (Duration::from_secs(3600), true),
        Some(sec) if req.until_drained => (Duration::from_secs(sec.clamp(5, 3600)), true),
        Some(sec) => (Duration::from_secs(sec.clamp(5, 3600)), false),
        None if req.until_drained => (Duration::from_secs(3600), true),
        None => (Duration::from_secs(600), false),
    };
    match state
        .cla_manager
        .open_window(&name, req.peer, duration, until_drained)
        .await
    {
        Ok(()) => {
            state.service_tracker.broadcast_contact_window(
                name.clone(),
                "open_opportunistic",
                name.clone(),
            );
            (
                StatusCode::OK,
                Json(json!({ "status": "opened", "name": name })),
            )
                .into_response()
        }
        Err(e) => (map_cla_error_status(&e), Json(json!({ "error": e }))).into_response(),
    }
}

/// Handler for `POST /api/v1/clas/{name}/abort`.
pub async fn abort_cla_handler(
    State(state): State<AppState>,
    Path(name): Path<String>,
) -> Response {
    pause_cla_handler(State(state), Path(name)).await
}

/// Handler for `POST /api/v1/clas/{name}/pause` (runtime-only `PAUSED_BY_USER`).
pub async fn pause_cla_handler(
    State(state): State<AppState>,
    Path(name): Path<String>,
) -> Response {
    match state.cla_manager.pause_cla(&name).await {
        Ok(()) => {
            state.service_tracker.broadcast_cla_state(
                name.clone(),
                "cla",
                "PAUSED_BY_USER",
                Some("manual_pause_cron_suspended".to_string()),
            );
            (
                StatusCode::OK,
                Json(json!({ "status": "PAUSED_BY_USER", "name": name })),
            )
                .into_response()
        }
        Err(e) => (map_cla_error_status(&e), Json(json!({ "error": e }))).into_response(),
    }
}

/// Handler for `POST /api/v1/clas/{name}/resume` (runtime-only resume from `PAUSED_BY_USER`).
pub async fn resume_cla_handler(
    State(state): State<AppState>,
    Path(name): Path<String>,
) -> Response {
    match state.cla_manager.resume_cla(&name).await {
        Ok(next_state) => {
            let state_str = serde_json::to_value(next_state)
                .ok()
                .and_then(|v| v.as_str().map(str::to_string))
                .unwrap_or_else(|| format!("{next_state:?}").to_uppercase());
            state
                .service_tracker
                .broadcast_cla_state(name.clone(), "cla", state_str, None);
            (
                StatusCode::OK,
                Json(json!({ "state": next_state, "name": name })),
            )
                .into_response()
        }
        Err(e) => (map_cla_error_status(&e), Json(json!({ "error": e }))).into_response(),
    }
}

/// Handler for `POST /api/v1/clas/{name}/enable` (persisted enable).
pub async fn enable_cla_handler(
    State(state): State<AppState>,
    Path(name): Path<String>,
) -> Response {
    match state.cla_manager.enable_cla(&name).await {
        Ok(next_state) => {
            let state_str = serde_json::to_value(next_state)
                .ok()
                .and_then(|v| v.as_str().map(str::to_string))
                .unwrap_or_else(|| format!("{next_state:?}").to_uppercase());
            state
                .service_tracker
                .broadcast_cla_state(name.clone(), "cla", state_str, None);
            (
                StatusCode::OK,
                Json(json!({ "state": next_state, "name": name })),
            )
                .into_response()
        }
        Err(e) => (map_cla_error_status(&e), Json(json!({ "error": e }))).into_response(),
    }
}

/// Handler for `POST /api/v1/clas/{name}/disable`.
pub async fn disable_cla_handler(
    State(state): State<AppState>,
    Path(name): Path<String>,
) -> Response {
    match state.cla_manager.disable_cla(&name).await {
        Ok(()) => {
            state
                .service_tracker
                .broadcast_cla_state(name.clone(), "cla", "DISABLED", None);
            (
                StatusCode::OK,
                Json(json!({ "status": "DISABLED", "name": name })),
            )
                .into_response()
        }
        Err(e) => (map_cla_error_status(&e), Json(json!({ "error": e }))).into_response(),
    }
}

/// Handler for `POST /api/v1/clas/{name}/restart-modem`.
pub async fn restart_modem_handler(
    State(state): State<AppState>,
    Path(name): Path<String>,
) -> Response {
    match state.cla_manager.restart_modem(&name).await {
        Ok(pid) => (
            StatusCode::OK,
            Json(json!({ "status": "restarting", "name": name, "pid": pid })),
        )
            .into_response(),
        Err(e) => (map_cla_error_status(&e), Json(json!({ "error": e }))).into_response(),
    }
}

/// Handler for `POST /api/v1/clas/{name}/hardware`.
pub async fn apply_hardware_handler(
    State(state): State<AppState>,
    Path(name): Path<String>,
    Json(req): Json<KissHardwareRequest>,
) -> Response {
    match state.cla_manager.apply_kiss_hardware(&name, req).await {
        Ok(()) => (
            StatusCode::OK,
            Json(json!({ "status": "applied", "name": name })),
        )
            .into_response(),
        Err(e) => (map_cla_error_status(&e), Json(json!({ "error": e }))).into_response(),
    }
}

#[derive(Debug, Deserialize)]
pub struct RawCommandRequest {
    pub command: String,
}

/// Handler for `POST /api/v1/clas/{name}/raw-command`.
pub async fn raw_command_handler(
    State(state): State<AppState>,
    Path(name): Path<String>,
    Json(req): Json<RawCommandRequest>,
) -> Response {
    match state
        .cla_manager
        .send_raw_command(&name, &req.command)
        .await
    {
        Ok(()) => (
            StatusCode::OK,
            Json(json!({ "status": "sent", "name": name })),
        )
            .into_response(),
        Err(e) => (map_cla_error_status(&e), Json(json!({ "error": e }))).into_response(),
    }
}

/// Handler for `GET /api/v1/clas/{name}/peers`.
pub async fn list_cla_peers_handler(
    State(state): State<AppState>,
    Path(name): Path<String>,
) -> Response {
    match state.cla_manager.list_cla_peers(&name).await {
        Ok(peers) => (StatusCode::OK, Json(json!({ "cla": name, "peers": peers }))).into_response(),
        Err(e) => (map_cla_error_status(&e), Json(json!({ "error": e }))).into_response(),
    }
}

/// Handler for `POST /api/v1/clas/{name}/peers/{peer}/disable`.
pub async fn disable_peer_handler(
    State(state): State<AppState>,
    Path((name, peer)): Path<(String, String)>,
) -> Response {
    match state.cla_manager.disable_peer(&name, &peer).await {
        Ok(()) => (
            StatusCode::OK,
            Json(json!({ "status": "DISABLED", "cla": name, "peer": peer })),
        )
            .into_response(),
        Err(e) => (map_cla_error_status(&e), Json(json!({ "error": e }))).into_response(),
    }
}

/// Handler for `POST /api/v1/clas/{name}/peers/{peer}/enable`.
pub async fn enable_peer_handler(
    State(state): State<AppState>,
    Path((name, peer)): Path<(String, String)>,
) -> Response {
    match state.cla_manager.enable_peer(&name, &peer).await {
        Ok(()) => (
            StatusCode::OK,
            Json(json!({ "status": "ENABLED", "cla": name, "peer": peer })),
        )
            .into_response(),
        Err(e) => (map_cla_error_status(&e), Json(json!({ "error": e }))).into_response(),
    }
}

/// Handler for `POST /api/v1/clas/{name}/peers/{peer}/pause`.
pub async fn pause_peer_handler(
    State(state): State<AppState>,
    Path((name, peer)): Path<(String, String)>,
) -> Response {
    match state.cla_manager.pause_peer(&name, &peer).await {
        Ok(()) => (
            StatusCode::OK,
            Json(json!({ "status": "PAUSED_BY_USER", "cla": name, "peer": peer })),
        )
            .into_response(),
        Err(e) => (map_cla_error_status(&e), Json(json!({ "error": e }))).into_response(),
    }
}

/// Handler for `POST /api/v1/clas/{name}/peers/{peer}/resume`.
pub async fn resume_peer_handler(
    State(state): State<AppState>,
    Path((name, peer)): Path<(String, String)>,
) -> Response {
    match state.cla_manager.resume_peer(&name, &peer).await {
        Ok(()) => (
            StatusCode::OK,
            Json(json!({ "status": "RESUMED", "cla": name, "peer": peer })),
        )
            .into_response(),
        Err(e) => (map_cla_error_status(&e), Json(json!({ "error": e }))).into_response(),
    }
}
