//! Active DTN services, logging and SSE event handlers.

use std::convert::Infallible;

use axum::Json;
use axum::extract::{Query, State};
use axum::response::sse::{Event, KeepAlive, Sse};
use futures_util::stream::{self, Stream, StreamExt};
use serde::{Deserialize, Serialize};
use tokio_stream::wrappers::BroadcastStream;

use crate::ModuleContext as AppState;
use dtnpm_core::log_buffer::LogEntry;
use dtnpm_core::service_tracker::{ServiceEvent, ServiceInfo};

/// GET /api/v1/services - Returns list of active DTN services.
pub async fn get_services(State(state): State<AppState>) -> Json<Vec<ServiceInfo>> {
    Json(state.service_tracker.list_services())
}

/// Response payload for `GET /api/v1/logs`.
#[derive(Debug, Serialize, Deserialize)]
pub struct LogsResponse {
    pub logs: Vec<LogEntry>,
    pub count: usize,
    pub capacity: usize,
}

/// GET /api/v1/logs - Returns the snapshot of buffered log records.
pub async fn get_logs(State(state): State<AppState>) -> Json<LogsResponse> {
    let logs = state.log_buffer.list_entries();
    let count = logs.len();
    let capacity = state.log_buffer.capacity();
    Json(LogsResponse {
        logs,
        count,
        capacity,
    })
}

/// Query parameters for `GET /api/v1/events`.
#[derive(Debug, Deserialize, Default)]
pub struct SseParams {
    pub logs: Option<bool>,
    pub cla_telemetry: Option<bool>,
    pub cla_console: Option<String>,
}

/// GET /api/v1/events - Server-Sent Events stream for real-time station and service updates.
pub async fn sse_events(
    State(state): State<AppState>,
    Query(params): Query<SseParams>,
) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    // Send initial snapshot immediately upon connection
    let initial_services = state.service_tracker.list_services();
    let initial_json = serde_json::to_string(&initial_services).unwrap_or_default();
    let initial_event = Event::default().event("services_update").data(initial_json);

    // Stream subsequent updates from the service tracker broadcast channel
    let rx = state.service_tracker.subscribe();
    let business_stream = BroadcastStream::new(rx).filter_map(|res| async move {
        match res {
            Ok(ServiceEvent::ServicesUpdate { services }) => {
                let data = serde_json::to_string(&services).unwrap_or_default();
                Some(Ok(Event::default().event("services_update").data(data)))
            }
            Ok(ServiceEvent::BundlesUpdate) => {
                Some(Ok(Event::default().event("bundles_update").data("{}")))
            }
            Ok(ServiceEvent::ChatMessage { message }) => {
                let data = serde_json::to_string(&message).unwrap_or_default();
                Some(Ok(Event::default().event("chat_message").data(data)))
            }
            Ok(ServiceEvent::FileReceived { file }) => {
                let data = serde_json::to_string(&file).unwrap_or_default();
                Some(Ok(Event::default().event("file_received").data(data)))
            }
            Ok(ServiceEvent::ClaStateChanged {
                name,
                cla_type,
                state,
                details,
            }) => {
                let payload = serde_json::json!({
                    "name": name,
                    "cla_type": cla_type,
                    "state": state,
                    "details": details,
                });
                let data = serde_json::to_string(&payload).unwrap_or_default();
                Some(Ok(Event::default().event("cla_state_changed").data(data)))
            }
            Ok(ServiceEvent::ContactWindow { name, action, cla }) => {
                let payload = serde_json::json!({
                    "name": name,
                    "action": action,
                    "cla": cla,
                });
                let data = serde_json::to_string(&payload).unwrap_or_default();
                Some(Ok(Event::default().event("contact_window").data(data)))
            }
            Ok(ServiceEvent::Custom { event_type, data }) => {
                let payload = serde_json::to_string(&data).unwrap_or_default();
                Some(Ok(Event::default().event(event_type).data(payload)))
            }
            Err(_) => None,
        }
    });

    let mut stream: futures_util::stream::BoxStream<'static, Result<Event, Infallible>> =
        if params.logs.unwrap_or(false) {
            let log_rx = state.log_buffer.subscribe();
            let log_stream = BroadcastStream::new(log_rx).filter_map(|res| async move {
                match res {
                    Ok(entry) => {
                        let data = serde_json::to_string(&entry).unwrap_or_default();
                        Some(Ok(Event::default().event("log_entry").data(data)))
                    }
                    Err(_) => None,
                }
            });
            futures_util::stream::select(business_stream, log_stream).boxed()
        } else {
            business_stream.boxed()
        };

    if params.cla_telemetry.unwrap_or(false) {
        let telemetry_rx = state.cla_manager.subscribe_telemetry().await;
        let tick_stream = BroadcastStream::new(telemetry_rx).filter_map(|res| async move {
            match res {
                Ok(clas) => {
                    let payload = serde_json::json!({
                        "server_ts_ms": dtnpm_core::cla_supervisor::now_epoch_ms(),
                        "clas": clas,
                    });
                    let data = serde_json::to_string(&payload).unwrap_or_default();
                    Some(Ok(Event::default().event("cla_telemetry").data(data)))
                }
                Err(_) => None,
            }
        });
        stream = futures_util::stream::select(stream, tick_stream).boxed();
    }

    if let Some(ref cla_name) = params.cla_console
        && let Some(console_rx) = state.cla_manager.subscribe_console(cla_name).await
    {
        let console_stream = BroadcastStream::new(console_rx).filter_map(|res| async move {
            match res {
                Ok(entry) => {
                    let data = serde_json::to_string(&entry).unwrap_or_default();
                    Some(Ok(Event::default().event("cla_console_line").data(data)))
                }
                Err(_) => None,
            }
        });
        stream = futures_util::stream::select(stream, console_stream).boxed();
    }

    let combined = stream::once(async move { Ok(initial_event) }).chain(stream);

    Sse::new(combined).keep_alive(KeepAlive::default())
}
