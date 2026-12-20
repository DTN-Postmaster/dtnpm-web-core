//! Config endpoint handler.

use axum::Json;
use axum::extract::{Query, State};
use axum::http::{StatusCode, header};
use axum::response::IntoResponse;
use serde::Deserialize;
use serde_json::json;

use crate::ModuleContext as AppState;

/// Query parameters for `GET /api/v1/config`.
#[derive(Debug, Default, Deserialize)]
pub struct ConfigQuery {
    /// Output format: `"json"` (default) or `"toml"`.
    pub format: Option<String>,
}

/// Handles `GET /api/v1/config`.
pub async fn get_config(
    State(state): State<AppState>,
    Query(query): Query<ConfigQuery>,
) -> impl IntoResponse {
    let config = &state.config;
    let live_clas = state.cla_manager.current_clas_config().await;
    let clas = if state.cla_manager.is_initialized() {
        &live_clas
    } else {
        &config.clas
    };

    let response = json!({
        "status": "ok",
        "version": env!("CARGO_PKG_VERSION"),
        "callsign": config.callsign,
        "node_id": config.node_id,
        "admin_endpoints": config.admin_endpoints,
        "storage": {
            "in_memory": config.storage.in_memory,
            "data_dir": config.storage.data_dir,
            "sqlite_path": config.storage.effective_db_path(),
        },
        "application": {
            "quota": {
                "max_storage": state.internal_storage.max_storage_bytes(),
                "used_storage": state.internal_storage.current_storage_usage(),
            }
        },
        "grpc": {
            "enabled": config.grpc.enabled,
            "address": config.grpc.address.to_string(),
        },
        "web": config.web.as_ref().map(|w| json!({
            "address": w.address.to_string(),
            "static_dir": w.static_dir,
        })),
        "clas": clas,
        "routes": config.routes,
    });

    match query
        .format
        .as_deref()
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        None | Some("json") => (StatusCode::OK, Json(response)).into_response(),
        Some("toml") => match dtnpm_core::HamConfig::json_value_to_toml_string(&response) {
            Ok(toml_str) => (
                StatusCode::OK,
                [(header::CONTENT_TYPE, "application/toml; charset=utf-8")],
                toml_str,
            )
                .into_response(),
            Err(e) => {
                tracing::error!("Failed to serialize configuration as TOML: {e}");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "error": "Failed to serialize configuration as TOML" })),
                )
                    .into_response()
            }
        },
        Some(_) => (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Unsupported config format; expected 'json' or 'toml'" })),
        )
            .into_response(),
    }
}
