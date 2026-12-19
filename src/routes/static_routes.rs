//! Web API handlers for dynamic static routing.

use axum::Json;
use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::ModuleContext as AppState;
use dtnpm_core::config::RouteConfig;

/// Effective RIB priority assigned to specific destination routes.
pub const SPECIFIC_ROUTE_PRIORITY: u32 = 100;

/// Effective RIB priority assigned to default catch-all wildcard routes.
///
/// Higher numeric value means lower precedence in Hardy BPA's RIB so specific
/// destinations take precedence over catch-all routes.
pub const WILDCARD_ROUTE_PRIORITY: u32 = 200;

/// Static route response DTO returned by `GET /api/v1/routes` and `POST /api/v1/routes`.
///
/// Flattens [`RouteConfig`] so all existing JSON fields (`pattern`, `cla`,
/// `next-hop`, optional `action`) remain backwards-compatible while exposing
/// the computed effective Hardy BPA RIB `priority` (ADR 0014).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StaticRouteResponse {
    #[serde(flatten)]
    pub route: RouteConfig,
    /// Effective Hardy BPA RIB priority (`100` for specific routes, `200` for default wildcards).
    pub priority: u32,
}

/// Computes the effective Hardy BPA RIB priority for a static route, matching
/// `dtnpm_core::routing::RouteManager::parse_route`.
///
/// Default catch-all wildcard patterns (`dtn://**`, `dtn:**`, `ipn://**`,
/// `ipn:**`, `*:**`) receive lower precedence ([`WILDCARD_ROUTE_PRIORITY`] = `200`)
/// so specific destinations ([`SPECIFIC_ROUTE_PRIORITY`] = `100`) take precedence.
#[must_use]
pub fn effective_route_priority(route: &RouteConfig) -> u32 {
    match route.pattern.as_str() {
        "dtn://**" | "dtn:**" | "ipn://**" | "ipn:**" | "*:**" => WILDCARD_ROUTE_PRIORITY,
        _ => SPECIFIC_ROUTE_PRIORITY,
    }
}

impl From<RouteConfig> for StaticRouteResponse {
    fn from(route: RouteConfig) -> Self {
        let priority = effective_route_priority(&route);
        Self { route, priority }
    }
}

/// Query parameters for deleting a static route.
#[derive(Debug, Deserialize)]
pub struct DeleteRouteQuery {
    pub pattern: String,
}

/// GET /api/v1/routes - Lists all active static routes with their effective RIB priority.
pub async fn list_routes(State(state): State<AppState>) -> impl IntoResponse {
    let routes: Vec<StaticRouteResponse> = state
        .route_manager
        .list_routes()
        .await
        .into_iter()
        .map(StaticRouteResponse::from)
        .collect();
    Json(routes)
}

/// POST /api/v1/routes - Adds a new static route and injects it immediately into the BPA RIB.
pub async fn add_route(
    State(state): State<AppState>,
    Json(payload): Json<RouteConfig>,
) -> Response {
    if payload.pattern.trim().is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Route pattern cannot be empty" })),
        )
            .into_response();
    }

    match state.route_manager.add_route(payload.clone()).await {
        Ok(()) => (
            StatusCode::CREATED,
            Json(json!({
                "status": "created",
                "route": StaticRouteResponse::from(payload)
            })),
        )
            .into_response(),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": format!("Failed to add static route: {e}") })),
        )
            .into_response(),
    }
}

/// DELETE /api/v1/routes?pattern=... - Removes a static route from the BPA RIB and config.
pub async fn delete_route(
    State(state): State<AppState>,
    Query(params): Query<DeleteRouteQuery>,
) -> Response {
    let pattern = params.pattern.trim();
    if pattern.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Pattern parameter cannot be empty" })),
        )
            .into_response();
    }

    match state.route_manager.delete_route(pattern).await {
        Ok(true) => (
            StatusCode::OK,
            Json(json!({
                "status": "deleted",
                "pattern": pattern
            })),
        )
            .into_response(),
        Ok(false) => (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": format!("Route pattern '{pattern}' not found") })),
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({ "error": format!("Failed to delete static route: {e}") })),
        )
            .into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_harness::TestServerBuilder;
    use axum::body::Body;
    use axum::http::{Method, Request};
    use dtnpm_core::config::HamConfig;
    use hardy_bpa::bpa::BpaRegistration;

    fn make_route(
        pattern: &str,
        cla: &str,
        next_hop: Option<&str>,
        action: Option<&str>,
    ) -> RouteConfig {
        RouteConfig {
            pattern: pattern.to_string(),
            cla: cla.to_string(),
            next_hop: next_hop.map(str::to_string),
            action: action.map(str::to_string),
        }
    }

    async fn read_body_bytes(resp: Response) -> anyhow::Result<(StatusCode, Vec<u8>)> {
        let status = resp.status();
        let bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024).await?;
        Ok((status, bytes.to_vec()))
    }

    #[test]
    fn test_effective_route_priority_wildcard_vs_specific() {
        for wildcard in ["dtn://**", "dtn:**", "ipn://**", "ipn:**", "*:**"] {
            let route = make_route(wildcard, "tcpcl-gw", Some("dtn://f4jxq/"), None);
            assert_eq!(
                effective_route_priority(&route),
                WILDCARD_ROUTE_PRIORITY,
                "wildcard pattern '{wildcard}' should have priority {WILDCARD_ROUTE_PRIORITY}"
            );
        }

        for specific in [
            "dtn://f4jxq-9/*",
            "dtn://peer1/**",
            "dtn://f4jxq/chat",
            "dtn://*",
            "ipn:1.*",
            "ipn:2.1",
        ] {
            let route = make_route(specific, "tcpcl-gw", Some("dtn://f4jxq/"), None);
            assert_eq!(
                effective_route_priority(&route),
                SPECIFIC_ROUTE_PRIORITY,
                "specific pattern '{specific}' should have priority {SPECIFIC_ROUTE_PRIORITY}"
            );
        }

        const { assert!(SPECIFIC_ROUTE_PRIORITY < WILDCARD_ROUTE_PRIORITY) };
    }

    #[test]
    fn test_static_route_response_serialization_backwards_compatible() -> anyhow::Result<()> {
        let specific = StaticRouteResponse::from(make_route(
            "dtn://f4jxq-9/*",
            "tcpcl-f4jxq",
            Some("dtn://f4jxq/"),
            None,
        ));
        let specific_json = serde_json::to_value(&specific)?;
        assert_eq!(specific_json["pattern"], "dtn://f4jxq-9/*");
        assert_eq!(specific_json["cla"], "tcpcl-f4jxq");
        assert_eq!(specific_json["next-hop"], "dtn://f4jxq/");
        assert_eq!(specific_json["priority"], SPECIFIC_ROUTE_PRIORITY);
        assert!(
            specific_json.get("action").is_none(),
            "action=None must remain omitted as in RouteConfig"
        );

        let replicate = StaticRouteResponse::from(make_route(
            "dtn://**",
            "mercury-hf",
            None,
            Some("forward-replicate"),
        ));
        let replicate_json = serde_json::to_value(&replicate)?;
        assert_eq!(replicate_json["pattern"], "dtn://**");
        assert_eq!(replicate_json["cla"], "mercury-hf");
        assert!(replicate_json["next-hop"].is_null());
        assert_eq!(replicate_json["action"], "forward-replicate");
        assert_eq!(replicate_json["priority"], WILDCARD_ROUTE_PRIORITY);

        // Legacy clients deserializing into RouteConfig must continue to work seamlessly.
        let legacy: RouteConfig = serde_json::from_value(specific_json)?;
        assert_eq!(legacy.pattern, "dtn://f4jxq-9/*");
        assert_eq!(legacy.cla, "tcpcl-f4jxq");
        assert_eq!(legacy.next_hop.as_deref(), Some("dtn://f4jxq/"));
        assert_eq!(legacy.action, None);

        // Round-trip into StaticRouteResponse preserves all fields including priority.
        let roundtrip: StaticRouteResponse = serde_json::from_value(replicate_json)?;
        assert_eq!(roundtrip.route.pattern, "dtn://**");
        assert_eq!(roundtrip.route.cla, "mercury-hf");
        assert_eq!(roundtrip.route.next_hop, None);
        assert_eq!(roundtrip.route.action.as_deref(), Some("forward-replicate"));
        assert_eq!(roundtrip.priority, WILDCARD_ROUTE_PRIORITY);

        Ok(())
    }

    #[tokio::test]
    async fn test_get_routes_includes_effective_priority_matching_bpa_rib() -> anyhow::Result<()> {
        let mut config = HamConfig {
            node_id: "dtn://test/".to_string(),
            callsign: Some("TEST".to_string()),
            routes: vec![
                make_route("dtn://f4jxq-9/*", "tcpcl-f4jxq", Some("dtn://f4jxq/"), None),
                make_route(
                    "dtn://peer1/**",
                    "mercury-hf",
                    Some("dtn://peer1/"),
                    Some("forward-replicate"),
                ),
                // Distinct next-hops on alias pairs (`dtn://**` vs `dtn:**`, `ipn://**` vs `ipn:**`)
                // so MockBpa retains all 5 wildcard entries for a 1:1 RIB priority cross-check.
                make_route("dtn://**", "tcpcl-f4jxq", Some("dtn://f4jxq/"), None),
                make_route("dtn:**", "tcpcl-backup", Some("dtn://backup/"), None),
                make_route("ipn://**", "tcpcl-f4jxq", Some("dtn://f4jxq/"), None),
                make_route("ipn:**", "tcpcl-backup", Some("dtn://backup/"), None),
                make_route("*:**", "tcpcl-f4jxq", Some("dtn://f4jxq/"), None),
            ],
            ..HamConfig::default()
        };
        config.storage.in_memory = true;

        let server = TestServerBuilder::new().with_config(config).build().await?;
        server
            .mock_bpa
            .register_routing_agent(
                "static-routes".to_string(),
                server.ctx.route_manager.clone(),
            )
            .await
            .map_err(|e| anyhow::anyhow!("register_routing_agent failed: {e}"))?;

        let (status, bytes) = read_body_bytes(server.get("/api/v1/routes").await).await?;
        assert_eq!(status, StatusCode::OK);

        let raw_items: Vec<serde_json::Value> = serde_json::from_slice(&bytes)?;
        assert_eq!(raw_items.len(), 7);

        // Verify all existing RouteConfig fields plus computed priority on each entry.
        assert_eq!(raw_items[0]["pattern"], "dtn://f4jxq-9/*");
        assert_eq!(raw_items[0]["cla"], "tcpcl-f4jxq");
        assert_eq!(raw_items[0]["next-hop"], "dtn://f4jxq/");
        assert!(raw_items[0].get("action").is_none());
        assert_eq!(raw_items[0]["priority"], 100);

        assert_eq!(raw_items[1]["pattern"], "dtn://peer1/**");
        assert_eq!(raw_items[1]["cla"], "mercury-hf");
        assert_eq!(raw_items[1]["next-hop"], "dtn://peer1/");
        assert_eq!(raw_items[1]["action"], "forward-replicate");
        assert_eq!(raw_items[1]["priority"], 100);

        for (idx, expected_pattern) in [
            (2, "dtn://**"),
            (3, "dtn:**"),
            (4, "ipn://**"),
            (5, "ipn:**"),
            (6, "*:**"),
        ] {
            assert_eq!(raw_items[idx]["pattern"], expected_pattern);
            assert_eq!(raw_items[idx]["priority"], 200);
        }

        // Backwards compatibility: existing clients parsing Vec<RouteConfig> still succeed.
        let legacy_routes: Vec<RouteConfig> = serde_json::from_slice(&bytes)?;
        assert_eq!(legacy_routes.len(), 7);
        assert_eq!(legacy_routes[0].pattern, "dtn://f4jxq-9/*");
        assert_eq!(legacy_routes[2].pattern, "dtn://**");

        // Cross-check parity with the priorities actually pushed by dtnpm-core RouteManager.
        let dto_routes: Vec<StaticRouteResponse> = serde_json::from_slice(&bytes)?;
        let rib_routes = server.mock_bpa.registered_routes();
        assert_eq!(rib_routes.len(), dto_routes.len());
        for (dto, (_, _, _, rib_priority)) in dto_routes.iter().zip(rib_routes.iter()) {
            assert_eq!(
                dto.priority, *rib_priority,
                "API priority for '{}' must match BPA RIB priority",
                dto.route.pattern
            );
        }

        Ok(())
    }

    #[tokio::test]
    async fn test_post_and_delete_routes_with_effective_priority() -> anyhow::Result<()> {
        let server = TestServerBuilder::new().build().await?;
        server
            .mock_bpa
            .register_routing_agent(
                "static-routes".to_string(),
                server.ctx.route_manager.clone(),
            )
            .await
            .map_err(|e| anyhow::anyhow!("register_routing_agent failed: {e}"))?;

        // Initially empty route list returns `[]`
        let (status, bytes) = read_body_bytes(server.get("/api/v1/routes").await).await?;
        assert_eq!(status, StatusCode::OK);
        let initial: Vec<StaticRouteResponse> = serde_json::from_slice(&bytes)?;
        assert!(initial.is_empty());

        // POST specific route
        let (status, bytes) = read_body_bytes(
            server
                .post_json(
                    "/api/v1/routes",
                    json!({
                        "pattern": "dtn://f4jxq-9/*",
                        "cla": "tcpcl-f4jxq",
                        "next-hop": "dtn://f4jxq/"
                    }),
                )
                .await,
        )
        .await?;
        assert_eq!(status, StatusCode::CREATED);
        let created_specific: serde_json::Value = serde_json::from_slice(&bytes)?;
        assert_eq!(created_specific["status"], "created");
        assert_eq!(created_specific["route"]["pattern"], "dtn://f4jxq-9/*");
        assert_eq!(created_specific["route"]["cla"], "tcpcl-f4jxq");
        assert_eq!(created_specific["route"]["next-hop"], "dtn://f4jxq/");
        assert_eq!(created_specific["route"]["priority"], 100);

        // POST wildcard route
        let (status, bytes) = read_body_bytes(
            server
                .post_json(
                    "/api/v1/routes",
                    json!({
                        "pattern": "dtn://**",
                        "cla": "tcpcl-f4jxq",
                        "next-hop": "dtn://f4jxq/"
                    }),
                )
                .await,
        )
        .await?;
        assert_eq!(status, StatusCode::CREATED);
        let created_wildcard: serde_json::Value = serde_json::from_slice(&bytes)?;
        assert_eq!(created_wildcard["status"], "created");
        assert_eq!(created_wildcard["route"]["pattern"], "dtn://**");
        assert_eq!(created_wildcard["route"]["priority"], 200);

        // GET verifies both routes + priorities match BPA RIB
        let (status, bytes) = read_body_bytes(server.get("/api/v1/routes").await).await?;
        assert_eq!(status, StatusCode::OK);
        let listed: Vec<StaticRouteResponse> = serde_json::from_slice(&bytes)?;
        assert_eq!(listed.len(), 2);
        assert_eq!(listed[0].route.pattern, "dtn://f4jxq-9/*");
        assert_eq!(listed[0].priority, 100);
        assert_eq!(listed[1].route.pattern, "dtn://**");
        assert_eq!(listed[1].priority, 200);

        let rib_routes = server.mock_bpa.registered_routes();
        assert_eq!(rib_routes.len(), 2);
        assert_eq!(rib_routes[0].3, 100);
        assert_eq!(rib_routes[1].3, 200);

        // DELETE specific route
        let del_req = Request::builder()
            .method(Method::DELETE)
            .uri("/api/v1/routes?pattern=dtn://f4jxq-9/*")
            .body(Body::empty())?;
        let (status, bytes) = read_body_bytes(server.oneshot(del_req).await).await?;
        assert_eq!(status, StatusCode::OK);
        let deleted: serde_json::Value = serde_json::from_slice(&bytes)?;
        assert_eq!(deleted["status"], "deleted");
        assert_eq!(deleted["pattern"], "dtn://f4jxq-9/*");

        // GET now returns only the wildcard route with priority 200
        let (status, bytes) = read_body_bytes(server.get("/api/v1/routes").await).await?;
        assert_eq!(status, StatusCode::OK);
        let remaining: Vec<StaticRouteResponse> = serde_json::from_slice(&bytes)?;
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].route.pattern, "dtn://**");
        assert_eq!(remaining[0].priority, 200);

        Ok(())
    }
}
