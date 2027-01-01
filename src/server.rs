//! Axum web server, capabilities discovery, and [`crate::module::WebModule`] mounting.

use std::net::SocketAddr;
use std::sync::Arc;

use axum::extract::{DefaultBodyLimit, State};
use axum::http::{HeaderValue, Method, header};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use tower_http::cors::CorsLayer;
use tower_http::services::{ServeDir, ServeFile};
use tracing::{info, warn};

use crate::audio::VoiceCodecCapabilities;
use crate::context::ModuleContext;
use crate::module::{ModuleDescriptor, WebModule};
use crate::routes;
use dtnpm_core::ExposeSecret;
use dtnpm_core::config::{AuthConfig, AuthMode};
use dtnpm_core::secure_fs::{open_regular_nofollow, read_secret_file};

/// Maximum TLS certificate chain PEM size accepted from disk (1 MiB).
const MAX_TLS_CERT_BYTES: u64 = 1024 * 1024;
/// Maximum TLS private key PEM size accepted from disk (64 KiB).
const MAX_TLS_KEY_BYTES: u64 = 64 * 1024;

/// Backwards-compatible alias for handler state type.
pub type AppState = ModuleContext;

/// Response schema for `GET /api/capabilities` and `GET /api/v1/capabilities`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CapabilitiesResponse {
    pub modules: Vec<ModuleDescriptor>,
    #[serde(default)]
    pub voice: VoiceCodecCapabilities,
}

/// Returns active module capabilities installed in this node.
pub async fn get_capabilities(State(state): State<ModuleContext>) -> Json<CapabilitiesResponse> {
    Json(CapabilitiesResponse {
        modules: (*state.capabilities).clone(),
        voice: (*state.voice_capabilities).clone(),
    })
}

/// Executes database migrations and registers BPA services for all active [`WebModule`]s.
pub async fn register_modules(
    ctx: &ModuleContext,
    modules: &[Arc<dyn WebModule>],
) -> anyhow::Result<()> {
    ctx.run_migrations(modules)?;
    for module in modules {
        module.register_bpa(ctx).await?;
    }
    Ok(())
}

/// Builds the Axum router with system API endpoints, dynamic module mounts under
/// `/api/{id}/v1`, capabilities discovery, and SPA static asset fallback.
pub fn create_router(ctx: ModuleContext, modules: Vec<Arc<dyn WebModule>>) -> Router {
    let ctx = if ctx.capabilities.is_empty() && !modules.is_empty() {
        ctx.with_capabilities(&modules)
    } else {
        ctx
    };

    let mut static_dir = ctx
        .config
        .web
        .as_ref()
        .map(|w| w.static_dir.clone())
        .unwrap_or_else(dtnpm_core::config::default_web_static_dir);

    // If configured path does not exist directly, check relative to executable or ui/dist
    if !static_dir.exists()
        && let Ok(exe) = std::env::current_exe()
    {
        let exe_dir = exe.parent().unwrap_or_else(|| std::path::Path::new("."));
        let candidate = exe_dir.join(&static_dir);
        if candidate.exists() {
            static_dir = candidate;
        } else if let Some(parent) = exe_dir.parent() {
            let candidate_parent = parent.join(&static_dir);
            if candidate_parent.exists() {
                static_dir = candidate_parent;
            } else {
                let alt = exe_dir.join("ui").join("dist");
                if alt.exists() {
                    static_dir = alt;
                } else {
                    let alt_web = exe_dir.join("web").join("dist");
                    if alt_web.exists() {
                        static_dir = alt_web;
                    } else {
                        let alt_parent = parent.join("web").join("dist");
                        if alt_parent.exists() {
                            static_dir = alt_parent;
                        }
                    }
                }
            }
        }
    }

    let index_file = static_dir.join("index.html");

    let system_routes = Router::new()
        .route("/auth/me", get(routes::auth::get_me))
        .route("/auth/login", post(routes::auth::login))
        .route("/auth/logout", post(routes::auth::logout))
        .route("/capabilities", get(get_capabilities))
        .route("/config", get(routes::config::get_config))
        .route("/services", get(routes::services::get_services))
        .route("/events", get(routes::services::sse_events))
        .route("/logs", get(routes::services::get_logs))
        .route(
            "/bundles",
            get(routes::bundles::list_bundles)
                .post(routes::bundles::send_bundle)
                .delete(routes::bundles::delete_bundle_handler),
        )
        .route("/bundles/inject", post(routes::bundles::send_bundle))
        .route(
            "/bundles/voice-preview",
            post(routes::bundles::preview_voice_bundle),
        )
        .route(
            "/bundles/payload",
            get(routes::bundles::get_bundle_payload_handler),
        )
        .route(
            "/clas",
            get(routes::clas::list_clas_overview).post(routes::clas::create_cla),
        )
        .route("/clas/connect", post(routes::clas::connect_peer_handler))
        .route("/clas/status", get(routes::clas::get_peer_statuses))
        .route("/clas/validate", post(routes::clas::validate_cla_dry_run))
        .route(
            "/clas/discover/mdns",
            post(routes::clas::discover_mdns_handler),
        )
        .route("/clas/probe/tcp", post(routes::clas::probe_tcp_handler))
        .route("/clas/probe/cat", post(routes::clas::probe_cat_handler))
        .route(
            "/clas/{name}",
            get(routes::clas::get_cla_detail)
                .put(routes::clas::update_cla)
                .delete(routes::clas::delete_cla),
        )
        .route(
            "/clas/{name}/enable",
            post(routes::clas::enable_cla_handler),
        )
        .route(
            "/clas/{name}/disable",
            post(routes::clas::disable_cla_handler),
        )
        .route(
            "/clas/{name}/open-window",
            post(routes::clas::open_window_handler),
        )
        .route("/clas/{name}/abort", post(routes::clas::abort_cla_handler))
        .route("/clas/{name}/pause", post(routes::clas::pause_cla_handler))
        .route(
            "/clas/{name}/resume",
            post(routes::clas::resume_cla_handler),
        )
        .route(
            "/clas/{name}/peers",
            get(routes::clas::list_cla_peers_handler),
        )
        .route(
            "/clas/{name}/peers/{peer}/disable",
            post(routes::clas::disable_peer_handler),
        )
        .route(
            "/clas/{name}/peers/{peer}/enable",
            post(routes::clas::enable_peer_handler),
        )
        .route(
            "/clas/{name}/peers/{peer}/pause",
            post(routes::clas::pause_peer_handler),
        )
        .route(
            "/clas/{name}/peers/{peer}/resume",
            post(routes::clas::resume_peer_handler),
        )
        .route(
            "/clas/{name}/restart-modem",
            post(routes::clas::restart_modem_handler),
        )
        .route(
            "/clas/{name}/hardware",
            post(routes::clas::apply_hardware_handler),
        )
        .route(
            "/clas/{name}/raw-command",
            post(routes::clas::raw_command_handler),
        )
        .route(
            "/routes",
            get(routes::static_routes::list_routes)
                .post(routes::static_routes::add_route)
                .delete(routes::static_routes::delete_route),
        )
        .route(
            "/security/policy",
            get(routes::security::get_policy).put(routes::security::update_policy),
        )
        .route(
            "/security/keys",
            get(routes::security::list_keys).post(routes::security::add_key),
        )
        .route("/security/keys/{id}", delete(routes::security::delete_key))
        .route("/atlas", get(routes::atlas::get_atlas))
        .route(
            "/atlas/heard/{cla}/{callsign}",
            delete(routes::atlas::delete_heard_entry),
        )
        .route("/atlas/query", post(routes::atlas::query_remote_atlas));

    if static_dir.exists() {
        info!(
            "serving web frontend from directory {}",
            static_dir.display()
        );
    } else {
        warn!(
            "web static-dir '{}' does not exist; SPA assets will not be served",
            static_dir.display()
        );
    }
    let serve_dir = ServeDir::new(&static_dir).fallback(ServeFile::new(index_file));

    // Restrict CORS origins to exact localhost / loopback hosts to prevent
    // drive-by cross-origin localhost CSRF from third-party websites or lookalike domains
    // (e.g. `http://localhost.evil.com`).
    let cors = CorsLayer::new()
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([header::CONTENT_TYPE, header::RANGE, header::AUTHORIZATION])
        .expose_headers([
            header::HeaderName::from_static("x-encoded-size"),
            header::HeaderName::from_static("x-encoded-mime"),
        ])
        .allow_origin(tower_http::cors::AllowOrigin::predicate(
            |origin: &HeaderValue, _| {
                origin
                    .to_str()
                    .ok()
                    .and_then(|s| s.parse::<axum::http::Uri>().ok())
                    .is_some_and(|uri| {
                        matches!(uri.scheme_str(), Some("http" | "https"))
                            && matches!(uri.host(), Some("localhost" | "127.0.0.1" | "[::1]"))
                    })
            },
        ));

    let mut router = Router::new()
        .route("/api/capabilities", get(get_capabilities))
        .nest("/api/v1", system_routes)
        .with_state(ctx.clone());

    for module in &modules {
        let prefix = format!("/api/{}/v1", module.id());
        info!(module = %module.id(), mount = %prefix, "Mounting WebModule routes");
        router = router.nest(&prefix, module.api_routes(&ctx));
    }

    router
        .fallback_service(serve_dir)
        .layer(axum::middleware::from_fn_with_state(
            ctx,
            crate::auth::pbac_middleware,
        ))
        .layer(DefaultBodyLimit::max(64 * 1024 * 1024)) // 64 MiB multipart/body limit
        .layer(cors)
}

fn read_bounded_regular_bytes(path: &std::path::Path, max_bytes: u64) -> anyhow::Result<Vec<u8>> {
    use std::io::Read;

    let file = open_regular_nofollow(path)
        .map_err(|e| anyhow::anyhow!("Failed to open {}: {e}", path.display()))?;
    let meta = file
        .metadata()
        .map_err(|e| anyhow::anyhow!("Failed to inspect {}: {e}", path.display()))?;
    if meta.len() > max_bytes {
        anyhow::bail!(
            "File '{}' exceeds maximum allowed size of {} bytes",
            path.display(),
            max_bytes
        );
    }

    let mut buf = Vec::new();
    let limit = max_bytes.saturating_add(1);
    file.take(limit)
        .read_to_end(&mut buf)
        .map_err(|e| anyhow::anyhow!("Failed to read {}: {e}", path.display()))?;
    if (buf.len() as u64) > max_bytes {
        anyhow::bail!(
            "File '{}' exceeds maximum allowed size of {} bytes",
            path.display(),
            max_bytes
        );
    }
    Ok(buf)
}

fn load_tls_acceptor(
    cert_path: &std::path::Path,
    key_path: &std::path::Path,
) -> anyhow::Result<tokio_rustls::TlsAcceptor> {
    use rustls_pki_types::pem::PemObject;
    use rustls_pki_types::{CertificateDer, PrivateKeyDer};

    let cert_bytes = read_bounded_regular_bytes(cert_path, MAX_TLS_CERT_BYTES)
        .map_err(|e| anyhow::anyhow!("Failed to read TLS cert {}: {e}", cert_path.display()))?;
    let certs: Vec<CertificateDer<'static>> = CertificateDer::pem_slice_iter(&cert_bytes)
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| anyhow::anyhow!("Invalid TLS cert PEM {}: {e}", cert_path.display()))?;
    if certs.is_empty() {
        anyhow::bail!("No certificates found in {}", cert_path.display());
    }

    let key_pem = read_secret_file(key_path, MAX_TLS_KEY_BYTES)
        .map_err(|e| anyhow::anyhow!("Failed to read TLS key {}: {e}", key_path.display()))?;
    let key = PrivateKeyDer::from_pem_slice(key_pem.expose_secret().as_bytes())
        .map_err(|e| anyhow::anyhow!("Invalid TLS key PEM {}: {e}", key_path.display()))?;

    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let mut tls_config = rustls::ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| anyhow::anyhow!("TLS protocol version config error: {e}"))?
        .with_no_client_auth()
        .with_single_cert(certs, key)
        .map_err(|e| anyhow::anyhow!("TLS certificate/key mismatch: {e}"))?;
    tls_config.alpn_protocols = vec![b"h2".to_vec(), b"http/1.1".to_vec()];

    Ok(tokio_rustls::TlsAcceptor::from(Arc::new(tls_config)))
}

/// Enforces fail-closed loopback protection for unauthenticated WebUI bindings.
fn validate_web_auth_exposure(auth: &AuthConfig, listen_addr: SocketAddr) -> anyhow::Result<()> {
    if auth.mode == AuthMode::None && !listen_addr.ip().is_loopback() {
        if !auth.allow_unauthenticated_non_loopback {
            return Err(anyhow::anyhow!(
                "Refusing to start WebUI on non-loopback address {listen_addr} with [auth].mode = \"none\". \
                 Enable [auth].mode = \"local\" or \"proxy\", bind a loopback address (e.g. 127.0.0.1:8088 or [::1]:8088), \
                 or explicitly set [auth].allow-unauthenticated-non-loopback = true to opt in."
            ));
        }
        warn!(
            listen_addr = %listen_addr,
            "Starting WebUI on non-loopback address with [auth].mode = \"none\" because [auth].allow-unauthenticated-non-loopback = true"
        );
    }
    Ok(())
}

/// Spawns the Axum web server (HTTP or HTTPS depending on `[tls]`) in the background.
pub async fn start_web_server(
    ctx: ModuleContext,
    modules: Vec<Arc<dyn WebModule>>,
    listen_addr: SocketAddr,
) -> anyhow::Result<tokio::task::JoinHandle<()>> {
    validate_web_auth_exposure(&ctx.config.auth, listen_addr)?;
    let tls_cfg = ctx.config.tls.clone();
    let max_tls_connections = ctx
        .config
        .web
        .as_ref()
        .map_or(256, |w| w.max_tls_connections)
        .max(1);
    let tls_handshake_timeout = std::time::Duration::from_secs(
        ctx.config
            .web
            .as_ref()
            .map_or(10, |w| w.tls_handshake_timeout_secs)
            .max(1),
    );
    let app = create_router(ctx, modules);
    let listener = tokio::net::TcpListener::bind(listen_addr).await?;

    if tls_cfg.enabled {
        let cert_path = tls_cfg.cert_path.as_deref().ok_or_else(|| {
            anyhow::anyhow!("[tls] enabled = true requires [tls].cert_path to be configured")
        })?;
        let key_path = tls_cfg.key_path.as_deref().ok_or_else(|| {
            anyhow::anyhow!("[tls] enabled = true requires [tls].key_path to be configured")
        })?;
        let acceptor = load_tls_acceptor(cert_path, key_path)?;
        let tls_semaphore = Arc::new(tokio::sync::Semaphore::new(max_tls_connections));
        info!(
            max_tls_connections,
            tls_handshake_timeout_secs = tls_handshake_timeout.as_secs(),
            "Axum HTTPS (TLS) web server listening on https://{listen_addr}"
        );

        let handle = tokio::spawn(async move {
            loop {
                match listener.accept().await {
                    Ok((stream, peer_addr)) => {
                        let Ok(permit) = tls_semaphore.clone().try_acquire_owned() else {
                            tracing::warn!(
                                peer = %peer_addr,
                                max_tls_connections,
                                "TLS connection limit reached; dropping excess connection"
                            );
                            drop(stream);
                            continue;
                        };
                        let _ = stream.set_nodelay(true);
                        let acceptor = acceptor.clone();
                        let app_clone = app.clone();
                        tokio::spawn(async move {
                            let _permit = permit;
                            let tls_stream = match tokio::time::timeout(
                                tls_handshake_timeout,
                                acceptor.accept(stream),
                            )
                            .await
                            {
                                Ok(Ok(s)) => s,
                                Ok(Err(e)) => {
                                    tracing::debug!("TLS handshake error from {peer_addr}: {e}");
                                    return;
                                }
                                Err(_) => {
                                    tracing::debug!(
                                        "TLS handshake timed out from {peer_addr} after {}s",
                                        tls_handshake_timeout.as_secs()
                                    );
                                    return;
                                }
                            };
                            let svc = tower::service_fn(
                                move |mut req: axum::http::Request<hyper::body::Incoming>| {
                                    let mut router = app_clone.clone();
                                    req.extensions_mut()
                                        .insert(axum::extract::ConnectInfo(peer_addr));
                                    let req = req.map(axum::body::Body::new);
                                    async move { tower::Service::call(&mut router, req).await }
                                },
                            );
                            let io = hyper_util::rt::TokioIo::new(tls_stream);
                            let builder = hyper_util::server::conn::auto::Builder::new(
                                hyper_util::rt::TokioExecutor::new(),
                            );
                            let hyper_svc = hyper_util::service::TowerToHyperService::new(svc);
                            if let Err(e) = builder.serve_connection(io, hyper_svc).await {
                                tracing::debug!("HTTPS connection ended ({peer_addr}): {e}");
                            }
                        });
                    }
                    Err(e) => {
                        tracing::error!("TLS accept error: {e}");
                        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                    }
                }
            }
        });
        return Ok(handle);
    }

    info!("Axum web server listening on http://{listen_addr}");
    let handle = tokio::spawn(async move {
        if let Err(e) = axum::serve(
            listener,
            app.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await
        {
            tracing::error!("Axum web server error: {e}");
        }
    });

    Ok(handle)
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::StatusCode;
    use axum::routing::get;
    use hardy_async::async_trait;

    struct DummyModule;

    #[async_trait]
    impl WebModule for DummyModule {
        fn id(&self) -> &'static str {
            "dummy"
        }

        fn name(&self) -> &'static str {
            "Dummy Module"
        }

        fn api_routes(&self, _ctx: &ModuleContext) -> Router<()> {
            Router::new().route("/ping", get(|| async { "pong" }))
        }
    }

    #[tokio::test]
    async fn test_capabilities_and_module_routing() {
        let srv = crate::test_harness::TestServerBuilder::new()
            .with_module(Arc::new(DummyModule))
            .build()
            .await
            .unwrap();

        let cap_resp = srv.get("/api/capabilities").await;
        assert_eq!(cap_resp.status(), StatusCode::OK);
        let body = axum::body::to_bytes(cap_resp.into_body(), usize::MAX)
            .await
            .unwrap();
        let parsed: CapabilitiesResponse = serde_json::from_slice(&body).unwrap();
        assert_eq!(parsed.modules.len(), 1);
        assert_eq!(parsed.modules[0].id, "dummy");
        assert_eq!(parsed.modules[0].base_path, "/api/dummy/v1");

        let mod_resp = srv.get("/api/dummy/v1/ping").await;
        assert_eq!(mod_resp.status(), StatusCode::OK);
        assert_eq!(
            mod_resp.headers().get("x-content-type-options").unwrap(),
            "nosniff"
        );
        assert_eq!(mod_resp.headers().get("x-frame-options").unwrap(), "DENY");
    }

    #[tokio::test]
    async fn test_cors_origin_rejects_lookalike_domains() {
        use axum::body::Body;
        use axum::http::Request;

        let srv = crate::test_harness::TestServerBuilder::new()
            .build()
            .await
            .unwrap();

        let bad_req = Request::builder()
            .method(Method::GET)
            .uri("/api/capabilities")
            .header(header::ORIGIN, "http://localhost.evil.com")
            .body(Body::empty())
            .unwrap();
        let bad_resp = srv.oneshot(bad_req).await;
        assert!(
            bad_resp
                .headers()
                .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
                .is_none()
        );

        let good_req = Request::builder()
            .method(Method::GET)
            .uri("/api/capabilities")
            .header(header::ORIGIN, "http://localhost:5173")
            .body(Body::empty())
            .unwrap();
        let good_resp = srv.oneshot(good_req).await;
        assert_eq!(
            good_resp
                .headers()
                .get(header::ACCESS_CONTROL_ALLOW_ORIGIN)
                .unwrap(),
            "http://localhost:5173"
        );
    }

    #[test]
    fn test_validate_web_auth_exposure_loopback_and_ipv6_rules() {
        let mut auth = AuthConfig::default();
        assert!(validate_web_auth_exposure(&auth, "127.0.0.1:8088".parse().unwrap()).is_ok());
        assert!(validate_web_auth_exposure(&auth, "[::1]:8088".parse().unwrap()).is_ok());
        assert!(validate_web_auth_exposure(&auth, "0.0.0.0:8088".parse().unwrap()).is_err());
        assert!(validate_web_auth_exposure(&auth, "[::]:8088".parse().unwrap()).is_err());
        assert!(validate_web_auth_exposure(&auth, "192.0.2.10:8088".parse().unwrap()).is_err());

        auth.allow_unauthenticated_non_loopback = true;
        assert!(validate_web_auth_exposure(&auth, "0.0.0.0:8088".parse().unwrap()).is_ok());
        assert!(validate_web_auth_exposure(&auth, "[::]:8088".parse().unwrap()).is_ok());
    }

    #[tokio::test]
    async fn test_start_web_server_non_loopback_auth_guard() {
        // 1. AuthMode::None on 0.0.0.0:0 without opt-in -> rejected
        let mut cfg_reject = dtnpm_core::config::HamConfig::default();
        cfg_reject.storage.in_memory = true;
        cfg_reject.auth.mode = AuthMode::None;
        cfg_reject.auth.allow_unauthenticated_non_loopback = false;
        let srv_reject = crate::test_harness::TestServerBuilder::new()
            .with_config(cfg_reject)
            .build()
            .await
            .unwrap();
        let err = start_web_server(srv_reject.ctx, Vec::new(), "0.0.0.0:0".parse().unwrap())
            .await
            .expect_err("AuthMode::None on 0.0.0.0 must be rejected without explicit opt-in");
        let msg = err.to_string();
        assert!(msg.contains("non-loopback"), "unexpected error: {msg}");
        assert!(
            msg.contains("allow-unauthenticated-non-loopback"),
            "unexpected error: {msg}"
        );

        // 2. AuthMode::None on 0.0.0.0:0 WITH explicit opt-in -> allowed
        let mut cfg_opt_in = dtnpm_core::config::HamConfig::default();
        cfg_opt_in.storage.in_memory = true;
        cfg_opt_in.auth.mode = AuthMode::None;
        cfg_opt_in.auth.allow_unauthenticated_non_loopback = true;
        let srv_opt_in = crate::test_harness::TestServerBuilder::new()
            .with_config(cfg_opt_in)
            .build()
            .await
            .unwrap();
        let handle = start_web_server(srv_opt_in.ctx, Vec::new(), "0.0.0.0:0".parse().unwrap())
            .await
            .expect("explicit opt-in must allow AuthMode::None on 0.0.0.0:0");
        handle.abort();

        // 3. AuthMode::None on 127.0.0.1:0 -> allowed without opt-in
        let mut cfg_loopback = dtnpm_core::config::HamConfig::default();
        cfg_loopback.storage.in_memory = true;
        cfg_loopback.auth.mode = AuthMode::None;
        let srv_loopback = crate::test_harness::TestServerBuilder::new()
            .with_config(cfg_loopback)
            .build()
            .await
            .unwrap();
        let handle = start_web_server(srv_loopback.ctx, Vec::new(), "127.0.0.1:0".parse().unwrap())
            .await
            .expect("AuthMode::None on 127.0.0.1:0 must be allowed");
        handle.abort();

        // 4. AuthMode::Local on 0.0.0.0:0 -> allowed without opt-in
        let mut cfg_local = dtnpm_core::config::HamConfig::default();
        cfg_local.storage.in_memory = true;
        cfg_local.auth.mode = AuthMode::Local;
        let srv_local = crate::test_harness::TestServerBuilder::new()
            .with_config(cfg_local)
            .build()
            .await
            .unwrap();
        let handle = start_web_server(srv_local.ctx, Vec::new(), "0.0.0.0:0".parse().unwrap())
            .await
            .expect("AuthMode::Local on 0.0.0.0:0 must be allowed");
        handle.abort();

        // 5. AuthMode::Proxy on 0.0.0.0:0 -> allowed without opt-in
        let mut cfg_proxy = dtnpm_core::config::HamConfig::default();
        cfg_proxy.storage.in_memory = true;
        cfg_proxy.auth.mode = AuthMode::Proxy;
        let srv_proxy = crate::test_harness::TestServerBuilder::new()
            .with_config(cfg_proxy)
            .build()
            .await
            .unwrap();
        let handle = start_web_server(srv_proxy.ctx, Vec::new(), "0.0.0.0:0".parse().unwrap())
            .await
            .expect("AuthMode::Proxy on 0.0.0.0:0 must be allowed");
        handle.abort();
    }

    #[cfg(unix)]
    #[test]
    fn test_load_tls_acceptor_rejects_symlinks_and_oversized_files() {
        let dir = tempfile::tempdir().expect("tempdir");
        let real_cert = dir.path().join("cert.pem");
        let real_key = dir.path().join("key.pem");
        let link_cert = dir.path().join("cert_link.pem");
        let link_key = dir.path().join("key_link.pem");
        std::fs::write(&real_cert, b"not-a-valid-cert").expect("write cert");
        std::fs::write(&real_key, b"not-a-valid-key").expect("write key");
        std::os::unix::fs::symlink(&real_cert, &link_cert).expect("symlink cert");
        std::os::unix::fs::symlink(&real_key, &link_key).expect("symlink key");

        let err_cert = load_tls_acceptor(&link_cert, &real_key)
            .err()
            .expect("symlink cert must be rejected");
        assert!(err_cert.to_string().contains("Failed to read TLS cert"));

        let oversized_cert = dir.path().join("huge_cert.pem");
        std::fs::write(
            &oversized_cert,
            vec![b'A'; (MAX_TLS_CERT_BYTES + 16) as usize],
        )
        .expect("write huge cert");
        let err_huge = load_tls_acceptor(&oversized_cert, &real_key)
            .err()
            .expect("oversized cert must be rejected");
        assert!(
            err_huge
                .to_string()
                .contains("exceeds maximum allowed size")
        );

        // Empty cert fails before key; test key symlink directly via read_secret_file path
        let fifo_path = dir.path().join("cert.fifo");
        let status = std::process::Command::new("mkfifo")
            .arg(&fifo_path)
            .status()
            .expect("mkfifo");
        assert!(status.success());
        let err_fifo = load_tls_acceptor(&fifo_path, &link_key)
            .err()
            .expect("FIFO cert must be rejected without blocking");
        assert!(err_fifo.to_string().contains("not a regular file"));
    }

    #[tokio::test]
    async fn test_tls_handshake_timeout_and_max_connections_cap() {
        use std::time::{Duration, Instant};
        use tokio::io::AsyncReadExt;

        let dir = tempfile::tempdir().expect("tempdir");
        let cert_path = dir.path().join("cert.pem");
        let key_path = dir.path().join("key.pem");

        let status = std::process::Command::new("openssl")
            .args([
                "req",
                "-x509",
                "-newkey",
                "ec",
                "-pkeyopt",
                "ec_paramgen_curve:prime256v1",
                "-nodes",
                "-keyout",
            ])
            .arg(&key_path)
            .arg("-out")
            .arg(&cert_path)
            .args(["-subj", "/CN=localhost", "-days", "1"])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .expect("invoke openssl to generate ephemeral test cert");
        assert!(status.success(), "openssl cert generation failed");

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&key_path, std::fs::Permissions::from_mode(0o600))
                .expect("chmod 0600 key");
        }

        let probe_listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind ephemeral port");
        let listen_addr = probe_listener.local_addr().expect("local addr");
        drop(probe_listener);

        let mut cfg = dtnpm_core::config::HamConfig::default();
        cfg.storage.in_memory = true;
        cfg.auth.mode = AuthMode::None;
        cfg.tls.enabled = true;
        cfg.tls.cert_path = Some(cert_path);
        cfg.tls.key_path = Some(key_path);
        cfg.web = Some(dtnpm_core::config::WebConfig {
            address: listen_addr,
            max_tls_connections: 1,
            tls_handshake_timeout_secs: 1,
            ..Default::default()
        });

        let srv = crate::test_harness::TestServerBuilder::new()
            .with_config(cfg)
            .build()
            .await
            .expect("build test server");

        let handle = start_web_server(srv.ctx, Vec::new(), listen_addr)
            .await
            .expect("start TLS web server");

        // 1. Silent TCP connection must be closed by TLS handshake timeout (~1s)
        let mut conn1 = tokio::net::TcpStream::connect(listen_addr)
            .await
            .expect("connect conn1");
        let t0 = Instant::now();
        let mut buf = [0u8; 16];
        let read_res = tokio::time::timeout(Duration::from_secs(3), conn1.read(&mut buf)).await;
        let elapsed = t0.elapsed();
        assert!(
            read_res.is_ok(),
            "silent TLS socket was not closed within 3s (missing handshake timeout)"
        );
        assert!(
            elapsed >= Duration::from_millis(700) && elapsed < Duration::from_secs(3),
            "expected ~1s TLS handshake timeout, got {elapsed:?}"
        );

        // 2. With max_tls_connections = 1, a second concurrent TCP connection must be rejected
        // immediately while the first holds the sole permit.
        let mut conn2 = tokio::net::TcpStream::connect(listen_addr)
            .await
            .expect("connect conn2");
        tokio::time::sleep(Duration::from_millis(150)).await;

        let mut conn3 = tokio::net::TcpStream::connect(listen_addr)
            .await
            .expect("connect conn3");
        let t_cap = Instant::now();
        let cap_res = tokio::time::timeout(Duration::from_millis(500), conn3.read(&mut buf)).await;
        assert!(
            cap_res.is_ok(),
            "excess TLS connection over max_tls_connections=1 was not immediately closed (elapsed {:?})",
            t_cap.elapsed()
        );
        // Ensure conn2 itself eventually times out and frees its permit
        let conn2_res = tokio::time::timeout(Duration::from_secs(3), conn2.read(&mut buf)).await;
        assert!(conn2_res.is_ok(), "conn2 should time out after ~1s");

        handle.abort();
    }
}
