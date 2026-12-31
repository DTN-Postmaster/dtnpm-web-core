//! Authentication and current-operator identity endpoints (`/api/v1/auth/*`).

use axum::Json;
use axum::extract::{Extension, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use dtnpm_core::config::{AuthMode, parse_duration_secs};
use dtnpm_core::iam::{Capabilities, ContextInput, UserInput};
use dtnpm_core::{ExposeSecret, SecretString};
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::auth::{
    AuthenticatedUser, ClientIpAddress, PeerIpAddress, SESSION_COOKIE_NAME, extract_session_cookie,
};
use crate::context::ModuleContext;

/// Response payload for `GET /api/v1/auth/me` and `POST /api/v1/auth/login`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthMeResponse {
    pub authenticated: bool,
    pub username: String,
    pub roles: Vec<String>,
    pub auth_mode: String,
    pub capabilities: Capabilities,
}

/// Request body for `POST /api/v1/auth/login`.
#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    pub username: String,
    #[serde(deserialize_with = "crate::routes::deserialize_secret_string")]
    pub password: SecretString,
}

fn build_auth_me(ctx: &ModuleContext, user: &UserInput, client_ip: &str) -> AuthMeResponse {
    let context = ContextInput {
        auth_mode: ctx.config.auth.mode.as_str().to_string(),
        station_callsign: ctx.config.callsign.clone(),
    };
    let capabilities = ctx
        .policy_engine
        .evaluate_capabilities(user, &context, client_ip);
    AuthMeResponse {
        authenticated: user.authenticated,
        username: user.username.clone(),
        roles: user.roles.clone(),
        auth_mode: context.auth_mode,
        capabilities,
    }
}

/// `GET /api/v1/auth/me`: returns identity, effective roles, auth mode, and dynamic UI capabilities.
pub async fn get_me(
    State(ctx): State<ModuleContext>,
    user_ext: Option<Extension<AuthenticatedUser>>,
    client_ip_ext: Option<Extension<ClientIpAddress>>,
) -> Json<AuthMeResponse> {
    let user = match user_ext {
        Some(Extension(AuthenticatedUser(u))) => u,
        None => UserInput::default(),
    };
    let client_ip = match client_ip_ext {
        Some(Extension(ClientIpAddress(ip))) => ip,
        None => "127.0.0.1".to_string(),
    };
    Json(build_auth_me(&ctx, &user, &client_ip))
}

fn is_https_request(
    ctx: &ModuleContext,
    headers: &HeaderMap,
    peer_ip: Option<std::net::IpAddr>,
    fallback_ip: &str,
) -> bool {
    if ctx.config.tls.enabled {
        return true;
    }
    let Some(peer_ip) = peer_ip.or_else(|| fallback_ip.parse::<std::net::IpAddr>().ok()) else {
        return false;
    };
    if !crate::auth::is_ip_trusted(peer_ip, &ctx.config.auth.proxy.trusted_proxies) {
        return false;
    }
    headers
        .get("x-forwarded-proto")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.trim().eq_ignore_ascii_case("https"))
}

/// `POST /api/v1/auth/login`: verifies local Argon2id credentials and sets an `HttpOnly` session cookie.
pub async fn login(
    State(ctx): State<ModuleContext>,
    headers: HeaderMap,
    client_ip_ext: Option<Extension<ClientIpAddress>>,
    peer_ip_ext: Option<Extension<PeerIpAddress>>,
    Json(req): Json<LoginRequest>,
) -> Response {
    if ctx.config.auth.mode != AuthMode::Local {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Local login is disabled unless [auth].mode = 'local'" })),
        )
            .into_response();
    }

    let client_ip = match client_ip_ext {
        Some(Extension(ClientIpAddress(ip))) => ip,
        None => "127.0.0.1".to_string(),
    };

    if let Some(retry_after) = ctx.login_rate_limiter.check_blocked(&client_ip) {
        let mut resp = (
            StatusCode::TOO_MANY_REQUESTS,
            Json(json!({
                "error": format!("Too many failed login attempts. Try again in {retry_after}s.")
            })),
        )
            .into_response();
        if let Ok(val) = HeaderValue::from_str(&retry_after.to_string()) {
            resp.headers_mut().insert(header::RETRY_AFTER, val);
        }
        return resp;
    }

    let permit = match ctx.login_verify_semaphore.clone().try_acquire_owned() {
        Ok(permit) => permit,
        Err(_) => {
            let mut resp = (
                StatusCode::TOO_MANY_REQUESTS,
                Json(
                    json!({ "error": "Too many concurrent login requests; please retry shortly" }),
                ),
            )
                .into_response();
            resp.headers_mut()
                .insert(header::RETRY_AFTER, HeaderValue::from_static("1"));
            return resp;
        }
    };

    let storage = ctx.internal_storage.clone();
    let username = req.username.clone();
    let password = req.password;
    let verify_result = match tokio::task::spawn_blocking(move || {
        let _permit = permit;
        storage.verify_iam_user_password(&username, password.expose_secret())
    })
    .await
    {
        Ok(res) => res,
        Err(e) => {
            tracing::error!("Login password verification task failed: {e}");
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "Internal authentication error" })),
            )
                .into_response();
        }
    };

    match verify_result {
        Ok(Some(user_rec)) => {
            ctx.login_rate_limiter.record_success(&client_ip);
            let ttl_secs = parse_duration_secs(&ctx.config.auth.session_ttl);
            let user_agent = headers
                .get(header::USER_AGENT)
                .and_then(|v| v.to_str().ok());

            let session = match ctx.internal_storage.create_iam_session(
                &user_rec.username,
                &user_rec.role,
                ttl_secs,
                user_agent,
                Some(&client_ip),
            ) {
                Ok(s) => s,
                Err(e) => {
                    tracing::error!("Failed to create IAM session: {e}");
                    return (
                        StatusCode::INTERNAL_SERVER_ERROR,
                        Json(json!({ "error": "Failed to create session" })),
                    )
                        .into_response();
                }
            };

            let peer_ip = peer_ip_ext.map(|Extension(PeerIpAddress(ip))| ip);
            let secure_attr = if is_https_request(&ctx, &headers, peer_ip, &client_ip) {
                "; Secure"
            } else {
                ""
            };
            let cookie_val = format!(
                "{SESSION_COOKIE_NAME}={}; HttpOnly; SameSite=Lax; Path=/; Max-Age={ttl_secs}{secure_attr}",
                session.session_id
            );

            let user_input = UserInput {
                authenticated: true,
                username: user_rec.username,
                roles: vec![user_rec.role],
                auth_method: "session".to_string(),
            };
            let payload = build_auth_me(&ctx, &user_input, &client_ip);
            let mut resp = (StatusCode::OK, Json(payload)).into_response();
            if let Ok(hdr_val) = HeaderValue::from_str(&cookie_val) {
                resp.headers_mut().insert(header::SET_COOKIE, hdr_val);
            }
            resp
        }
        Ok(None) => {
            ctx.login_rate_limiter.record_failure(&client_ip);
            (
                StatusCode::UNAUTHORIZED,
                Json(json!({ "error": "Invalid username or password" })),
            )
                .into_response()
        }
        Err(e) => {
            tracing::error!("Authentication check error: {e}");
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "Internal authentication error" })),
            )
                .into_response()
        }
    }
}

/// `POST /api/v1/auth/logout`: revokes the current SQLite session and clears the session cookie.
pub async fn logout(
    State(ctx): State<ModuleContext>,
    headers: HeaderMap,
    client_ip_ext: Option<Extension<ClientIpAddress>>,
    peer_ip_ext: Option<Extension<PeerIpAddress>>,
) -> Response {
    if let Some(session_id) = extract_session_cookie(&headers) {
        let _ = ctx
            .internal_storage
            .delete_iam_session(session_id.expose_secret());
    }

    let client_ip = match client_ip_ext {
        Some(Extension(ClientIpAddress(ip))) => ip,
        None => "127.0.0.1".to_string(),
    };
    let peer_ip = peer_ip_ext.map(|Extension(PeerIpAddress(ip))| ip);
    let secure_attr = if is_https_request(&ctx, &headers, peer_ip, &client_ip) {
        "; Secure"
    } else {
        ""
    };
    let clear_cookie =
        format!("{SESSION_COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0{secure_attr}");

    let mut resp = (StatusCode::OK, Json(json!({ "status": "logged_out" }))).into_response();
    if let Ok(hdr_val) = HeaderValue::from_str(&clear_cookie) {
        resp.headers_mut().insert(header::SET_COOKIE, hdr_val);
    }
    resp
}

#[cfg(test)]
mod tests {
    use super::LoginRequest;
    use dtnpm_core::ExposeSecret;

    #[test]
    fn test_login_request_redacts_password_in_debug() {
        let req: LoginRequest =
            serde_json::from_str(r#"{"username":"f4klo","password":"top-secret-password-42"}"#)
                .expect("deserialize login request");
        assert_eq!(req.username, "f4klo");
        assert_eq!(req.password.expose_secret(), "top-secret-password-42");
        let dbg = format!("{req:?}");
        assert!(!dbg.contains("top-secret-password-42"));
        assert!(dbg.contains("REDACTED"));
    }

    #[tokio::test(flavor = "current_thread")]
    async fn test_login_runs_in_spawn_blocking_and_enforces_max_concurrent_logins() {
        use axum::body::Body;
        use axum::extract::ConnectInfo;
        use axum::http::{Method, Request, StatusCode, header};
        use dtnpm_core::config::{AuthMode, HamConfig, WebConfig};
        use serde_json::json;
        use std::net::SocketAddr;

        let mut cfg = HamConfig::default();
        cfg.auth.mode = AuthMode::Local;
        cfg.web = Some(WebConfig {
            max_concurrent_logins: 1,
            ..Default::default()
        });

        let srv = crate::test_harness::TestServerBuilder::new()
            .with_config(cfg)
            .build()
            .await
            .expect("test server");
        srv.ctx
            .internal_storage
            .upsert_iam_user("op1", "StrongPass!2026", "Operator")
            .expect("seed user");

        let mk_req = |octet: u8| {
            let mut req = Request::builder()
                .method(Method::POST)
                .uri("/api/v1/auth/login")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({ "username": "op1", "password": "StrongPass!2026" }).to_string(),
                ))
                .unwrap();
            req.extensions_mut().insert(ConnectInfo(SocketAddr::from((
                [198, 51, 100, octet],
                41000,
            ))));
            req
        };

        // On a current_thread runtime, if Argon2id runs via spawn_blocking with max_concurrent_logins=1,
        // the first login yields while hashing on the blocking pool, allowing the second concurrent
        // login to hit the saturated semaphore and immediately receive 429 TOO_MANY_REQUESTS.
        let (r1, r2) = tokio::join!(srv.oneshot(mk_req(10)), srv.oneshot(mk_req(11)));
        let statuses = [r1.status(), r2.status()];
        assert!(
            statuses.contains(&StatusCode::OK),
            "expected one login to succeed, got {statuses:?}"
        );
        assert!(
            statuses.contains(&StatusCode::TOO_MANY_REQUESTS),
            "expected concurrent login over max_concurrent_logins=1 to return 429, got {statuses:?}"
        );

        // Deterministic semaphore saturation check: holding the only permit forces 429,
        // and dropping it restores normal login execution.
        let held = srv
            .ctx
            .login_verify_semaphore
            .clone()
            .try_acquire_owned()
            .expect("single permit must be available after previous login finished");
        let saturated_resp = srv.oneshot(mk_req(12)).await;
        assert_eq!(saturated_resp.status(), StatusCode::TOO_MANY_REQUESTS);
        drop(held);

        let recovered_resp = srv.oneshot(mk_req(13)).await;
        assert_eq!(recovered_resp.status(), StatusCode::OK);
    }
}
