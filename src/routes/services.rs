//! Active DTN services, logging and SSE event handlers.

use std::convert::Infallible;
use std::pin::Pin;
use std::task::{Context, Poll};

use axum::Json;
use axum::extract::{Extension, Query, State};
use axum::http::StatusCode;
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use futures_util::stream::{self, BoxStream, Stream, StreamExt};
use serde::{Deserialize, Serialize};
use tokio::sync::OwnedSemaphorePermit;
use tokio_stream::wrappers::BroadcastStream;

use crate::ModuleContext as AppState;
use crate::auth::AuthenticatedUser;
use dtnpm_core::config::AuthMode;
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

struct PermitGuardedStream {
    inner: BoxStream<'static, Result<Event, Infallible>>,
    _permit: OwnedSemaphorePermit,
}

impl Stream for PermitGuardedStream {
    type Item = Result<Event, Infallible>;

    fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        self.inner.as_mut().poll_next(cx)
    }
}

/// GET /api/v1/events - Server-Sent Events stream for real-time station and service updates.
pub async fn sse_events(
    State(state): State<AppState>,
    user_ext: Option<Extension<AuthenticatedUser>>,
    Query(params): Query<SseParams>,
) -> Response {
    let wants_privileged_stream = params.logs.unwrap_or(false) || params.cla_console.is_some();
    if wants_privileged_stream && state.config.auth.mode != AuthMode::None {
        let is_admin = user_ext
            .as_ref()
            .is_some_and(|Extension(AuthenticatedUser(u))| {
                u.authenticated && u.roles.iter().any(|r| r == "Admin")
            });
        if !is_admin {
            return (
                StatusCode::FORBIDDEN,
                Json(serde_json::json!({
                    "error": "Admin role required to stream system logs or CLA console"
                })),
            )
                .into_response();
        }
    }

    let Ok(permit) = state.sse_semaphore.clone().try_acquire_owned() else {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            Json(serde_json::json!({
                "error": "Maximum concurrent SSE connections reached"
            })),
        )
            .into_response();
    };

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

    let combined = stream::once(async move { Ok(initial_event) })
        .chain(stream)
        .boxed();

    Sse::new(PermitGuardedStream {
        inner: combined,
        _permit: permit,
    })
    .keep_alive(KeepAlive::default())
    .into_response()
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use axum::extract::ConnectInfo;
    use axum::http::{Method, Request, StatusCode};
    use dtnpm_core::config::{AuthMode, HamConfig, ProxyAuthConfig, WebConfig};
    use std::net::SocketAddr;

    use crate::test_harness::TestServerBuilder;

    #[tokio::test]
    async fn test_sse_connection_cap_returns_429_and_releases_on_drop() {
        let mut cfg = HamConfig::default();
        cfg.auth.mode = AuthMode::None;
        cfg.web = Some(WebConfig {
            max_sse_connections: 2,
            ..Default::default()
        });

        let srv = TestServerBuilder::new()
            .with_config(cfg)
            .build()
            .await
            .expect("test server");

        let resp1 = srv.get("/api/v1/events").await;
        assert_eq!(resp1.status(), StatusCode::OK);
        // Consume the initial services_update frame to verify the permit remains held
        // for the full stream lifetime, not only during the initial snapshot event.
        use futures_util::StreamExt as _;
        let mut stream1 = resp1.into_body().into_data_stream();
        let _first_chunk = stream1.next().await;

        let resp2 = srv.get("/api/v1/events").await;
        assert_eq!(resp2.status(), StatusCode::OK);

        // 3rd concurrent stream exceeds max_sse_connections = 2 -> 429
        let resp3 = srv.get("/api/v1/events").await;
        assert_eq!(resp3.status(), StatusCode::TOO_MANY_REQUESTS);

        // Closing one stream releases its semaphore permit
        drop(stream1);

        let resp4 = srv.get("/api/v1/events").await;
        assert_eq!(resp4.status(), StatusCode::OK);

        drop(resp2);
        drop(resp4);
    }

    #[tokio::test]
    async fn test_operator_cannot_access_logs_or_sse_logs_and_cla_console() {
        let mut cfg = HamConfig::default();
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
            .expect("test server");

        let peer: SocketAddr = "127.0.0.1:42100".parse().unwrap();
        let req_as = |user: &str, uri: &str| {
            let mut r = Request::builder()
                .method(Method::GET)
                .uri(uri)
                .header("Remote-User", user)
                .body(Body::empty())
                .unwrap();
            r.extensions_mut().insert(ConnectInfo(peer));
            r
        };

        // Operator denied GET /api/v1/logs, GET /api/v1/events?logs=true, GET /api/v1/events?cla_console=foo
        assert_eq!(
            srv.oneshot(req_as("bob", "/api/v1/logs")).await.status(),
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            srv.oneshot(req_as("bob", "/api/v1/events?logs=true"))
                .await
                .status(),
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            srv.oneshot(req_as("bob", "/api/v1/events?cla_console=foo"))
                .await
                .status(),
            StatusCode::FORBIDDEN
        );

        // Operator allowed plain GET /api/v1/events
        let op_events = srv.oneshot(req_as("bob", "/api/v1/events")).await;
        assert_eq!(op_events.status(), StatusCode::OK);
        drop(op_events);

        // Admin allowed on all three endpoints
        assert_eq!(
            srv.oneshot(req_as("alice", "/api/v1/logs")).await.status(),
            StatusCode::OK
        );
        let adm_logs = srv
            .oneshot(req_as("alice", "/api/v1/events?logs=true"))
            .await;
        assert_eq!(adm_logs.status(), StatusCode::OK);
        drop(adm_logs);

        let adm_console = srv
            .oneshot(req_as("alice", "/api/v1/events?cla_console=foo"))
            .await;
        assert_eq!(adm_console.status(), StatusCode::OK);
        drop(adm_console);
    }
}
