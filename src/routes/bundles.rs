//! Bundle creation and injection endpoint handler.

use axum::Json;
use axum::extract::{Extension, FromRequest, Multipart, Request, State};
use axum::http::StatusCode;
use axum::response::IntoResponse;
use bytes::Bytes;
use dtnpm_core::config::AuthMode;
use dtnpm_core::normalize_eid;
use hardy_bpv7::builder::Builder;
use hardy_bpv7::creation_timestamp::CreationTimestamp;
use hardy_bpv7::eid::Eid;
use serde::Deserialize;
use serde_json::json;

use crate::ModuleContext as AppState;
use crate::auth::AuthenticatedUser;

/// JSON payload structure for sending a bundle.
#[derive(Debug, Deserialize)]
pub struct SendBundleJsonRequest {
    pub destination: String,
    pub source: Option<String>,
    pub lifetime: Option<u64>,
    pub payload: String,
    #[serde(default)]
    pub hop_limit: Option<u8>,
    #[serde(default)]
    pub aprs_path: Option<String>,
    #[serde(default)]
    pub spray_quota: Option<u32>,
    #[serde(default)]
    pub status_reports: bool,
}

pub use crate::audio::maybe_remux_webm_to_ogg;

struct BundleInjectionParams {
    destination_str: String,
    source_str: Option<String>,
    lifetime_secs: Option<u64>,
    hop_limit: Option<u8>,
    aprs_path: Option<String>,
    spray_quota: Option<u32>,
    status_reports: bool,
    voice_codec: Option<String>,
    voice_mode: Option<String>,
    payload_bytes: Vec<u8>,
}

fn source_eid_belongs_to_local_node(source_eid: &Eid, local_node_id: &str) -> bool {
    let norm_local = normalize_eid(local_node_id);
    let Ok(local_eid) = norm_local.parse::<Eid>() else {
        return false;
    };
    match (source_eid, &local_eid) {
        (
            Eid::Dtn {
                node_name: src_node,
                ..
            },
            Eid::Dtn {
                node_name: local_node,
                ..
            },
        ) => src_node
            .node_name
            .eq_ignore_ascii_case(&local_node.node_name),
        (
            Eid::Ipn { fqnn: src_fqnn, .. },
            Eid::Ipn {
                fqnn: local_fqnn, ..
            },
        ) => src_fqnn == local_fqnn,
        _ => false,
    }
}

async fn build_and_inject_bundle(
    state: &AppState,
    params: BundleInjectionParams,
    is_admin: bool,
) -> Result<serde_json::Value, (StatusCode, String)> {
    let BundleInjectionParams {
        destination_str,
        source_str,
        lifetime_secs,
        hop_limit,
        aprs_path,
        spray_quota,
        status_reports,
        voice_codec,
        voice_mode,
        payload_bytes,
    } = params;
    if destination_str.trim().is_empty() {
        return Err((
            StatusCode::BAD_REQUEST,
            "Destination EID cannot be empty".to_string(),
        ));
    }

    let norm_dest = normalize_eid(&destination_str);
    let destination_eid: Eid = norm_dest.parse().map_err(|e| {
        (
            StatusCode::BAD_REQUEST,
            format!("Invalid destination EID '{norm_dest}': {e}"),
        )
    })?;

    let source_eid: Eid = if let Some(src) = source_str.as_deref().filter(|s| !s.trim().is_empty())
    {
        let norm_src = normalize_eid(src);
        norm_src.parse().map_err(|e| {
            (
                StatusCode::BAD_REQUEST,
                format!("Invalid source EID '{norm_src}': {e}"),
            )
        })?
    } else {
        let default_source = if let Some(cs) = &state.config.callsign {
            format!("dtn://{}/files", cs.to_lowercase())
        } else if state.config.node_id.trim().starts_with("ipn:") {
            state.config.node_id.trim().to_string()
        } else {
            let base = state.config.node_id.trim_end_matches('/');
            format!("{base}/files")
        };
        let norm_src = normalize_eid(&default_source);
        norm_src.parse().map_err(|e| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Invalid station files endpoint '{norm_src}': {e}"),
            )
        })?
    };

    if !is_admin
        && state.config.auth.mode != AuthMode::None
        && !source_eid_belongs_to_local_node(&source_eid, &state.config.node_id)
    {
        return Err((
            StatusCode::FORBIDDEN,
            "Source EID must belong to the local station node".to_string(),
        ));
    }

    let voice_encoding = crate::audio::parse_voice_encoding(
        voice_codec.as_deref(),
        voice_mode.as_deref(),
        &state.voice_capabilities,
    )
    .map_err(|e| (StatusCode::BAD_REQUEST, e))?;

    let payload_bytes = if let Some(encoding) = voice_encoding {
        crate::audio::transcode_voice_payload(payload_bytes, encoding)
            .await
            .map_err(|e| (StatusCode::UNPROCESSABLE_ENTITY, e))?
    } else {
        maybe_remux_webm_to_ogg(payload_bytes).await
    };

    let lifetime = std::time::Duration::from_secs(lifetime_secs.unwrap_or(3600));
    let payload_len = payload_bytes.len();
    let is_chat_sender =
        dtnpm_core::internal_storage::is_local_chat_source(&source_eid, &state.config.node_id);
    let chat_content = is_chat_sender.then(|| String::from_utf8_lossy(&payload_bytes).to_string());

    let mut builder = Builder::new(source_eid.clone(), destination_eid.clone())
        .with_payload(payload_bytes.into())
        .with_lifetime(lifetime);
    if status_reports {
        builder = builder.with_flags(dtnpm_core::mesh_blocks::status_report_flags());
    }
    let builder = dtnpm_core::mesh_blocks::apply_routing_extensions(
        builder,
        hop_limit,
        aprs_path.as_deref(),
        spray_quota,
    )
    .map_err(|e| (StatusCode::BAD_REQUEST, e.to_string()))?;
    let (bundle, binbundle) = builder.build(CreationTimestamp::now()).map_err(|e| {
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed to build bundle: {e}"),
        )
    })?;

    let dest_str = destination_eid.to_string();
    let (binbundle_vec, auth_status) = if let Some(key) =
        state.keystore.find_outbound_key(&dest_str)
    {
        tracing::info!(
            "Signing bundle with BPSec BIB key pattern '{}'",
            key.pattern
        );
        let signed = dtnpm_core::security::sign_bundle_with_key(&bundle, &binbundle, &key, None)
            .map_err(|e| {
                tracing::error!("BPSec BIB signing failed for destination '{dest_str}': {e}");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    format!("Failed to sign bundle with BPSec key: {e}"),
                )
            })?;
        (signed, "valid".to_string())
    } else {
        (binbundle.into_vec(), "unsigned".to_string())
    };

    let bundle_id = bundle.primary.id.to_key();
    let bundle_bytes = Bytes::from(binbundle_vec);

    tracing::info!(
        "Dispatching bundle {} -> {} (id: {}, size: {} bytes, lifetime: {}s)",
        source_eid,
        destination_eid,
        bundle_id,
        payload_len,
        lifetime.as_secs()
    );

    let retained_copy = is_chat_sender.then(|| bundle_bytes.clone());
    state.injector.inject(bundle_bytes).await.map_err(|e| {
        tracing::error!("Failed to inject bundle {}: {e}", bundle_id);
        (
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed to dispatch bundle to BPA: {e}"),
        )
    })?;

    tracing::info!("Bundle {} injected successfully into BPA", bundle_id);

    if let Some(content) = chat_content {
        let message = dtnpm_core::internal_storage::ChatMessage::outbound_from_bundle(
            &bundle,
            content,
            auth_status,
        );
        let msg_expiry = message.expiry_timestamp;
        match state
            .internal_storage
            .insert_chat_message_if_absent(&message)
        {
            Ok(true) => {
                if let Some(raw_bytes) = retained_copy
                    && let Err(retain_err) = state
                        .internal_storage
                        .retain_raw_bundle(&bundle_id, &raw_bytes, msg_expiry)
                {
                    tracing::warn!(
                        bundle_id = %bundle_id,
                        "Failed to retain outbound generic chat raw bundle: {retain_err}"
                    );
                }
                state.service_tracker.broadcast_chat_message(message);
            }
            Ok(false) => {}
            Err(err) => {
                tracing::warn!("Failed to store generic-sender outbound chat message: {err}");
            }
        }
    }

    // Allow BPA async dispatch loop to write the bundle to storage before notifying clients
    tokio::time::sleep(std::time::Duration::from_millis(50)).await;

    state.service_tracker.broadcast_bundles_update();

    Ok(json!({
        "status": "sent",
        "bundle_id": bundle_id,
        "source": source_eid.to_string(),
        "destination": destination_eid.to_string(),
        "payload_size": payload_len,
        "lifetime_secs": lifetime.as_secs(),
    }))
}

struct VoiceMultipartFields {
    payload_bytes: Option<Vec<u8>>,
    voice_codec: Option<String>,
    voice_mode: Option<String>,
}

async fn read_voice_multipart(
    mut multipart: Multipart,
    mut on_extra_field: impl FnMut(&str, String, &str) -> Result<(), String>,
) -> Result<VoiceMultipartFields, (StatusCode, String)> {
    let mut voice_codec: Option<String> = None;
    let mut voice_mode: Option<String> = None;
    let mut payload_bytes: Option<Vec<u8>> = None;

    loop {
        let field = match multipart.next_field().await {
            Ok(Some(f)) => f,
            Ok(None) => break,
            Err(e) => {
                return Err((
                    StatusCode::BAD_REQUEST,
                    format!("Multipart read error: {e}"),
                ));
            }
        };
        let name = field.name().unwrap_or("").to_string();
        if matches!(name.as_str(), "payload" | "file") {
            let bytes = field.bytes().await.map_err(|e| {
                (
                    StatusCode::BAD_REQUEST,
                    format!("Failed to read payload bytes: {e}"),
                )
            })?;
            payload_bytes = Some(bytes.to_vec());
            continue;
        }

        let text = field.text().await.map_err(|e| {
            (
                StatusCode::BAD_REQUEST,
                format!("Invalid field '{name}': {e}"),
            )
        })?;
        let trimmed = text.trim();
        match name.as_str() {
            "voice_codec" if !trimmed.is_empty() => voice_codec = Some(trimmed.to_string()),
            "voice_mode" if !trimmed.is_empty() => voice_mode = Some(trimmed.to_string()),
            "voice_bitrate" if !trimmed.is_empty() && voice_mode.is_none() => {
                voice_mode = Some(trimmed.to_string());
            }
            _ => {
                on_extra_field(name.as_str(), text.clone(), trimmed)
                    .map_err(|e| (StatusCode::BAD_REQUEST, e))?;
            }
        }
    }

    Ok(VoiceMultipartFields {
        payload_bytes,
        voice_codec,
        voice_mode,
    })
}

/// Handler for `POST /api/v1/bundles` supporting both JSON and multipart/form-data.
pub async fn send_bundle(
    State(state): State<AppState>,
    user_ext: Option<Extension<AuthenticatedUser>>,
    request: Request,
) -> impl IntoResponse {
    let is_admin = state.config.auth.mode == AuthMode::None
        || user_ext
            .as_ref()
            .is_some_and(|Extension(AuthenticatedUser(u))| {
                u.authenticated && u.roles.iter().any(|r| r == "Admin")
            });

    let content_type = request
        .headers()
        .get(axum::http::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();

    let params = if content_type.starts_with("multipart/form-data") {
        let multipart = match Multipart::from_request(request, &state).await {
            Ok(m) => m,
            Err(e) => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": format!("Invalid multipart form data: {e}") })),
                )
                    .into_response();
            }
        };

        let mut destination: Option<String> = None;
        let mut source: Option<String> = None;
        let mut lifetime: Option<u64> = None;
        let mut hop_limit: Option<u8> = None;
        let mut aprs_path: Option<String> = None;
        let mut spray_quota: Option<u32> = None;
        let mut status_reports = false;

        let fields = match read_voice_multipart(multipart, |name, text, trimmed| {
            match name {
                "destination" => destination = Some(text),
                "source" => source = Some(text),
                "lifetime" if !trimmed.is_empty() => {
                    lifetime = Some(
                        trimmed
                            .parse::<u64>()
                            .map_err(|_| format!("Invalid lifetime '{trimmed}'"))?,
                    );
                }
                "hop_limit" if !trimmed.is_empty() => {
                    hop_limit = Some(trimmed.parse::<u8>().map_err(|_| {
                        format!("Invalid hop_limit '{trimmed}' (expected 1..=255)")
                    })?);
                }
                "aprs_path" if !trimmed.is_empty() => aprs_path = Some(trimmed.to_string()),
                "spray_quota" if !trimmed.is_empty() => {
                    spray_quota = Some(
                        trimmed
                            .parse::<u32>()
                            .map_err(|_| format!("Invalid spray_quota '{trimmed}'"))?,
                    );
                }
                "status_reports" => {
                    status_reports = matches!(
                        trimmed.to_ascii_lowercase().as_str(),
                        "true" | "1" | "yes" | "on"
                    );
                }
                _ => {}
            }
            Ok(())
        })
        .await
        {
            Ok(f) => f,
            Err((code, err)) => {
                return (code, Json(json!({ "error": err }))).into_response();
            }
        };

        BundleInjectionParams {
            destination_str: destination.unwrap_or_default(),
            source_str: source,
            lifetime_secs: lifetime,
            hop_limit,
            aprs_path,
            spray_quota,
            status_reports,
            voice_codec: fields.voice_codec,
            voice_mode: fields.voice_mode,
            payload_bytes: fields.payload_bytes.unwrap_or_default(),
        }
    } else {
        let Json(req) = match Json::<SendBundleJsonRequest>::from_request(request, &state).await {
            Ok(j) => j,
            Err(e) => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(json!({ "error": format!("Invalid JSON request: {e}") })),
                )
                    .into_response();
            }
        };

        BundleInjectionParams {
            destination_str: req.destination,
            source_str: req.source,
            lifetime_secs: req.lifetime,
            hop_limit: req.hop_limit,
            aprs_path: req.aprs_path,
            spray_quota: req.spray_quota,
            status_reports: req.status_reports,
            voice_codec: None,
            voice_mode: None,
            payload_bytes: req.payload.into_bytes(),
        }
    };

    match build_and_inject_bundle(&state, params, is_admin).await {
        Ok(res) => (StatusCode::CREATED, Json(res)).into_response(),
        Err((code, err)) => (code, Json(json!({ "error": err }))).into_response(),
    }
}

fn build_voice_preview_response(
    body: Vec<u8>,
    stream_mime: &'static str,
    encoded_size: usize,
    encoded_mime: &'static str,
) -> Response {
    let mut headers = HeaderMap::new();
    headers.insert(
        axum::http::header::CONTENT_TYPE,
        axum::http::HeaderValue::from_static(stream_mime),
    );
    headers.insert(
        axum::http::header::CACHE_CONTROL,
        axum::http::HeaderValue::from_static("no-store"),
    );
    headers.insert(
        axum::http::header::CONTENT_SECURITY_POLICY,
        axum::http::HeaderValue::from_static("default-src 'none'; sandbox"),
    );
    headers.insert(
        axum::http::header::CONTENT_DISPOSITION,
        axum::http::HeaderValue::from_static("inline; filename=\"voice_preview.bin\""),
    );
    if let Ok(hv) = axum::http::HeaderValue::from_str(&encoded_size.to_string()) {
        headers.insert(axum::http::HeaderName::from_static("x-encoded-size"), hv);
    }
    headers.insert(
        axum::http::header::HeaderName::from_static("x-encoded-mime"),
        axum::http::HeaderValue::from_static(encoded_mime),
    );
    (StatusCode::OK, headers, axum::body::Body::from(body)).into_response()
}

/// Handler for `POST /api/v1/bundles/voice-preview` — transcodes a recorded voice note
/// without injecting a bundle and returns browser-playable audio plus `X-Encoded-Size`.
pub async fn preview_voice_bundle(State(state): State<AppState>, multipart: Multipart) -> Response {
    let fields = match read_voice_multipart(multipart, |_, _, _| Ok(())).await {
        Ok(f) => f,
        Err((code, err)) => {
            return (code, Json(json!({ "error": err }))).into_response();
        }
    };

    let Some(payload) = fields.payload_bytes.filter(|p| !p.is_empty()) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Audio payload cannot be empty" })),
        )
            .into_response();
    };

    let encoding = match crate::audio::parse_voice_encoding(
        fields.voice_codec.as_deref(),
        fields.voice_mode.as_deref(),
        &state.voice_capabilities,
    ) {
        Ok(enc) => enc,
        Err(e) => {
            return (StatusCode::BAD_REQUEST, Json(json!({ "error": e }))).into_response();
        }
    };

    match encoding {
        Some(enc @ crate::audio::VoiceEncoding::Opus { .. }) => {
            match crate::audio::transcode_voice_payload(payload, enc).await {
                Ok(encoded) => {
                    let size = encoded.len();
                    build_voice_preview_response(
                        encoded,
                        "audio/ogg; codecs=opus",
                        size,
                        "audio/ogg; codecs=opus",
                    )
                }
                Err(e) => (
                    StatusCode::UNPROCESSABLE_ENTITY,
                    Json(json!({ "error": e })),
                )
                    .into_response(),
            }
        }
        Some(enc @ crate::audio::VoiceEncoding::Codec2 { .. }) => {
            let encoded = match crate::audio::transcode_voice_payload(payload, enc).await {
                Ok(bytes) => bytes,
                Err(e) => {
                    return (
                        StatusCode::UNPROCESSABLE_ENTITY,
                        Json(json!({ "error": e })),
                    )
                        .into_response();
                }
            };
            let encoded_size = encoded.len();
            let Some(wav) = crate::audio::decode_codec2_to_wav(&encoded).await else {
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "error": "Failed to decode Codec 2 preview to WAV" })),
                )
                    .into_response();
            };
            build_voice_preview_response(wav, "audio/wav", encoded_size, "audio/codec2")
        }
        None => {
            let remuxed = maybe_remux_webm_to_ogg(payload).await;
            let size = remuxed.len();
            let (mime, _) = dtnpm_core::bundle_inspector::infer_mime_type(&remuxed);
            if !(mime.starts_with("audio/") || mime == "video/webm" || mime == "video/ogg") {
                return (
                    StatusCode::UNSUPPORTED_MEDIA_TYPE,
                    Json(json!({ "error": "Unsupported media type for voice preview" })),
                )
                    .into_response();
            }
            build_voice_preview_response(remuxed, mime, size, mime)
        }
    }
}

use axum::extract::Query;
use axum::http::HeaderMap;
use axum::response::Response;

/// Query parameters for bundle operations.
#[derive(Debug, Deserialize)]
pub struct BundleQuery {
    pub id: Option<String>,
    pub download: Option<bool>,
}

async fn resolve_retained_raw_bundle_path(
    state: &AppState,
    id: &str,
) -> Option<std::path::PathBuf> {
    let storage = state.internal_storage.clone();
    let id_owned = id.to_string();
    let now_ms = dtnpm_core::internal_storage::InternalStorage::current_unix_ms();
    match tokio::task::spawn_blocking(move || storage.get_retained_raw_bundle(&id_owned, now_ms))
        .await
    {
        Ok(Ok(path_opt)) => path_opt,
        Ok(Err(e)) => {
            tracing::warn!(bundle_id = %id, "get_retained_raw_bundle error: {e}");
            None
        }
        Err(e) => {
            tracing::warn!(bundle_id = %id, "get_retained_raw_bundle join error: {e}");
            None
        }
    }
}

async fn inspect_retained_bundle_detail(
    state: &AppState,
    id: &str,
) -> Result<Option<dtnpm_core::bundle_inspector::BundleDetail>, Box<Response>> {
    let Some(raw_path) = resolve_retained_raw_bundle_path(state, id).await else {
        return Ok(None);
    };
    match dtnpm_core::bundle_inspector::inspect_raw_bundle_file(
        &raw_path,
        id,
        "Delivered",
        Some(&state.keystore),
    )
    .await
    {
        Ok(Some(detail)) => Ok(Some(detail)),
        Ok(None) => Ok(None),
        Err(e) => {
            tracing::error!("inspect_raw_bundle_file error: {e}");
            Err(Box::new(
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "error": "Failed to inspect retained bundle" })),
                )
                    .into_response(),
            ))
        }
    }
}

/// Handler for `GET /api/v1/bundles` - Lists stored bundles, or a single bundle detail if ?id=... is given.
pub async fn list_bundles(
    State(state): State<AppState>,
    Query(query): Query<BundleQuery>,
) -> Response {
    let db_path = state.config.storage.effective_db_path();
    let payload_dir = state.config.storage.effective_payload_dir();

    if let Some(id) = query.id {
        match dtnpm_core::bundle_inspector::get_bundle_detail(
            &db_path,
            &payload_dir,
            &id,
            Some(&state.keystore),
        )
        .await
        {
            Ok(Some(detail)) => {
                if detail.storage_name.is_none() || detail.status == "Completed" {
                    match inspect_retained_bundle_detail(&state, &id).await {
                        Ok(Some(retained)) => return Json(json!(retained)).into_response(),
                        Ok(None) => {}
                        Err(err_resp) => return *err_resp,
                    }
                }
                Json(json!(detail)).into_response()
            }
            Ok(None) => match inspect_retained_bundle_detail(&state, &id).await {
                Ok(Some(retained)) => Json(json!(retained)).into_response(),
                Ok(None) => (
                    StatusCode::NOT_FOUND,
                    Json(json!({
                        "error": "Bundle not found",
                        "code": "BUNDLE_NOT_FOUND"
                    })),
                )
                    .into_response(),
                Err(err_resp) => *err_resp,
            },
            Err(e) => {
                tracing::error!("get_bundle_detail error: {e}");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "error": "Failed to inspect bundle" })),
                )
                    .into_response()
            }
        }
    } else {
        let keystore = state.keystore.clone();
        match tokio::task::spawn_blocking(move || {
            dtnpm_core::bundle_inspector::list_bundles_from_db(
                &db_path,
                Some(&payload_dir),
                Some(&keystore),
            )
        })
        .await
        {
            Ok(Ok(bundles)) => Json(json!(bundles)).into_response(),
            Ok(Err(e)) => {
                tracing::error!("list_bundles_from_db error: {e}");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "error": "Failed to list bundles" })),
                )
                    .into_response()
            }
            Err(e) => {
                tracing::error!("list_bundles spawn_blocking join error: {e}");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({ "error": "Internal server error" })),
                )
                    .into_response()
            }
        }
    }
}

/// Handler for `GET /api/v1/bundles/payload` - Downloads or streams the raw bundle payload.
pub async fn get_bundle_payload_handler(
    State(state): State<AppState>,
    Query(query): Query<BundleQuery>,
    req_headers: HeaderMap,
) -> Response {
    let Some(id) = query.id else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Missing 'id' query parameter" })),
        )
            .into_response();
    };

    let db_path = state.config.storage.effective_db_path();
    let payload_dir = state.config.storage.effective_payload_dir();

    match dtnpm_core::bundle_inspector::get_bundle_payload_location(&db_path, &payload_dir, &id)
        .await
    {
        Ok(Some(loc)) => {
            super::serve_payload_file_slice_with_range(
                &loc.path,
                loc.offset,
                loc.length,
                loc.mime_type,
                "bundle_payload.bin",
                query.download.unwrap_or(false),
                &req_headers,
            )
            .await
        }
        Ok(None) => {
            if let Some(raw_path) = resolve_retained_raw_bundle_path(&state, &id).await {
                match dtnpm_core::bundle_inspector::get_raw_bundle_payload_location(&raw_path).await
                {
                    Ok(Some(loc)) => {
                        return super::serve_payload_file_slice_with_range(
                            &loc.path,
                            loc.offset,
                            loc.length,
                            loc.mime_type,
                            "bundle_payload.bin",
                            query.download.unwrap_or(false),
                            &req_headers,
                        )
                        .await;
                    }
                    Ok(None) => {}
                    Err(e) => {
                        tracing::warn!(bundle_id = %id, "get_raw_bundle_payload_location error: {e}");
                    }
                }
            }
            (
                StatusCode::NOT_FOUND,
                Json(json!({ "error": "Bundle or payload not found" })),
            )
                .into_response()
        }
        Err(e) => {
            tracing::error!("get_bundle_payload error: {e}");
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "Failed to retrieve bundle payload" })),
            )
                .into_response()
        }
    }
}

/// Handler for `DELETE /api/v1/bundles` - Deletes a bundle from storage.
pub async fn delete_bundle_handler(
    State(state): State<AppState>,
    Query(query): Query<BundleQuery>,
) -> Response {
    let Some(id) = query.id else {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "Missing 'id' query parameter" })),
        )
            .into_response();
    };

    let db_path = state.config.storage.effective_db_path();
    let payload_dir = state.config.storage.effective_payload_dir();

    let bpa_res =
        dtnpm_core::bundle_inspector::delete_bundle_from_storage(&db_path, &payload_dir, &id).await;

    let storage = state.internal_storage.clone();
    let id_owned = id.clone();
    let retained_deleted =
        tokio::task::spawn_blocking(move || storage.delete_retained_bundle(&id_owned))
            .await
            .map_err(|e| anyhow::anyhow!("delete_retained_bundle join error: {e}"))
            .and_then(|r| r)
            .unwrap_or_else(|e| {
                tracing::warn!(bundle_id = %id, "delete_retained_bundle error: {e}");
                false
            });

    match bpa_res {
        Ok(bpa_deleted) if bpa_deleted || retained_deleted => {
            state.service_tracker.broadcast_bundles_update();
            (
                StatusCode::OK,
                Json(json!({ "status": "deleted", "bundle_id": id })),
            )
                .into_response()
        }
        Ok(_) => (
            StatusCode::NOT_FOUND,
            Json(json!({ "error": "Bundle not found" })),
        )
            .into_response(),
        Err(e) => {
            tracing::error!("delete_bundle_from_storage error: {e}");
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(json!({ "error": "Failed to delete bundle" })),
            )
                .into_response()
        }
    }
}

#[cfg(test)]
mod tests {
    use dtnpm_core::service_tracker::ServiceEvent;
    use serde_json::json;

    use crate::TestServerBuilder;

    #[tokio::test]
    async fn generic_sender_with_chat_source_records_and_broadcasts_chat_message() {
        let srv = TestServerBuilder::new()
            .node_id("dtn://stata/")
            .callsign("STATA")
            .build()
            .await
            .expect("test server");

        let mut rx = srv.ctx.service_tracker.subscribe();

        // 1. Generic sender with sender EID ending in /chat -> recorded as outbound ChatMessage + SSE
        let res = srv
            .post_json(
                "/api/v1/bundles",
                json!({
                    "source": "dtn://stata/chat",
                    "destination": "dtn://statb/chat",
                    "payload": "hello via generic sender",
                    "status_reports": true
                }),
            )
            .await;
        assert_eq!(res.status(), axum::http::StatusCode::CREATED);
        let body = axum::body::to_bytes(res.into_body(), 1024 * 1024)
            .await
            .unwrap();
        let json_res: serde_json::Value = serde_json::from_slice(&body).unwrap();
        let bundle_id = json_res["bundle_id"].as_str().unwrap().to_string();

        let msgs = srv
            .ctx
            .internal_storage
            .get_conversation_messages("dtn://statb/chat")
            .unwrap();
        assert_eq!(msgs.len(), 1);
        assert_eq!(msgs[0].id, bundle_id);
        assert_eq!(msgs[0].sender_eid, "dtn://stata/chat");
        assert_eq!(msgs[0].recipient_eid, "dtn://statb/chat");
        assert_eq!(msgs[0].content, "hello via generic sender");
        assert_eq!(msgs[0].direction, "outbound");
        assert_eq!(msgs[0].status, "sent");

        let mut saw_chat_event = false;
        while let Ok(ev) = rx.try_recv() {
            if let ServiceEvent::ChatMessage { message } = ev
                && message["id"] == bundle_id
            {
                saw_chat_event = true;
            }
        }
        assert!(saw_chat_event, "expected ServiceEvent::ChatMessage on SSE");

        // 2. Non-/chat sender EID (e.g. /files) -> must NOT record in chat_messages
        let res2 = srv
            .post_json(
                "/api/v1/bundles",
                json!({
                    "source": "dtn://stata/files",
                    "destination": "dtn://statb/chat",
                    "payload": "file payload"
                }),
            )
            .await;
        assert_eq!(res2.status(), axum::http::StatusCode::CREATED);

        let msgs_after = srv
            .ctx
            .internal_storage
            .get_conversation_messages("dtn://statb/chat")
            .unwrap();
        assert_eq!(msgs_after.len(), 1);
    }

    #[tokio::test]
    async fn codec2_voice_upload_stores_c2_and_streams_wav_inline() {
        let caps = crate::audio::detect_voice_capabilities();
        if !caps.ffmpeg_available || !caps.codec2 {
            return;
        }

        let srv = TestServerBuilder::new()
            .node_id("dtn://stata/")
            .callsign("STATA")
            .build()
            .await
            .expect("test server");

        // 1. Capabilities endpoint must advertise voice capabilities
        let cap_res = srv.get("/api/capabilities").await;
        assert_eq!(cap_res.status(), axum::http::StatusCode::OK);
        let cap_body = axum::body::to_bytes(cap_res.into_body(), 1024 * 1024)
            .await
            .unwrap();
        let cap_json: serde_json::Value = serde_json::from_slice(&cap_body).unwrap();
        assert_eq!(cap_json["voice"]["codec2"], true);

        // 2. Build a tiny 0.5s 8kHz mono WAV sine wave
        let wav = crate::audio::tests::synthetic_wav_sine(0.5, 8000);

        // 3. POST multipart with voice_codec=codec2 & voice_mode=1200
        let boundary = "----dtnpmtestboundary";
        let mut body = Vec::new();
        for (name, val) in [
            ("destination", "dtn://va3nb/files"),
            ("voice_codec", "codec2"),
            ("voice_mode", "1200"),
        ] {
            body.extend_from_slice(
                format!(
                    "--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{val}\r\n"
                )
                .as_bytes(),
            );
        }
        body.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"payload\"; filename=\"voice.wav\"\r\nContent-Type: audio/wav\r\n\r\n"
            )
            .as_bytes(),
        );
        body.extend_from_slice(&wav);
        body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());

        let req = axum::http::Request::builder()
            .method("POST")
            .uri("/api/v1/bundles")
            .header(
                axum::http::header::CONTENT_TYPE,
                format!("multipart/form-data; boundary={boundary}"),
            )
            .body(axum::body::Body::from(body))
            .unwrap();
        let res = srv.oneshot(req).await;
        assert_eq!(res.status(), axum::http::StatusCode::CREATED);
        let res_bytes = axum::body::to_bytes(res.into_body(), 1024 * 1024)
            .await
            .unwrap();
        let res_json: serde_json::Value = serde_json::from_slice(&res_bytes).unwrap();
        let payload_size = res_json["payload_size"].as_u64().unwrap();
        // 0.5s at 1200 bps = 75 bytes + 7-byte header = ~82 bytes (much smaller than 8044-byte WAV)
        assert!(
            payload_size < 200,
            "expected compact .c2 payload, got {payload_size}"
        );

        // 4. Verify serve_payload_file_with_range decodes .c2 -> audio/wav inline and keeps raw .c2 on download=true
        let raw_c2 = crate::audio::transcode_voice_payload(
            wav,
            crate::audio::VoiceEncoding::Codec2 { mode_arg: "1200" },
        )
        .await
        .unwrap();
        let mut tmp = tempfile::NamedTempFile::new().unwrap();
        std::io::Write::write_all(&mut tmp, &raw_c2).unwrap();

        let empty_headers = axum::http::HeaderMap::new();
        let inline_res = crate::routes::serve_payload_file_with_range(
            tmp.path(),
            "audio/codec2",
            "voice.c2",
            false,
            &empty_headers,
        )
        .await;
        assert_eq!(inline_res.status(), axum::http::StatusCode::OK);
        assert_eq!(
            inline_res
                .headers()
                .get(axum::http::header::CONTENT_TYPE)
                .unwrap(),
            "audio/wav"
        );
        let inline_bytes = axum::body::to_bytes(inline_res.into_body(), 1024 * 1024)
            .await
            .unwrap();
        assert_eq!(&inline_bytes[0..4], b"RIFF");

        let dl_res = crate::routes::serve_payload_file_with_range(
            tmp.path(),
            "audio/codec2",
            "voice.c2",
            true,
            &empty_headers,
        )
        .await;
        assert_eq!(dl_res.status(), axum::http::StatusCode::OK);
        assert_eq!(
            dl_res
                .headers()
                .get(axum::http::header::CONTENT_TYPE)
                .unwrap(),
            "audio/codec2"
        );
        let dl_bytes = axum::body::to_bytes(dl_res.into_body(), 1024 * 1024)
            .await
            .unwrap();
        assert_eq!(&dl_bytes[0..3], b"\xC0\xDE\xC2");
    }

    #[tokio::test]
    async fn preview_voice_bundle_returns_encoded_audio_and_size() {
        let caps = crate::audio::detect_voice_capabilities();
        if !caps.ffmpeg_available || !caps.codec2 || !caps.opus_transcode {
            return;
        }

        let srv = TestServerBuilder::new()
            .node_id("dtn://stata/")
            .callsign("STATA")
            .build()
            .await
            .expect("test server");

        let wav = crate::audio::tests::synthetic_wav_sine(0.5, 8000);

        let build_multipart = |codec: &str, mode: &str| {
            let boundary = "----dtnpmpreviewboundary";
            let mut body = Vec::new();
            for (name, val) in [("voice_codec", codec), ("voice_mode", mode)] {
                body.extend_from_slice(
                    format!(
                        "--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{val}\r\n"
                    )
                    .as_bytes(),
                );
            }
            body.extend_from_slice(
                format!(
                    "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"voice.wav\"\r\nContent-Type: audio/wav\r\n\r\n"
                )
                .as_bytes(),
            );
            body.extend_from_slice(&wav);
            body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
            (format!("multipart/form-data; boundary={boundary}"), body)
        };

        // 1. Codec 2 preview -> returns audio/wav (RIFF) + compact X-Encoded-Size
        let (ct_c2, body_c2) = build_multipart("codec2", "1200");
        let req_c2 = axum::http::Request::builder()
            .method("POST")
            .uri("/api/v1/bundles/voice-preview")
            .header(axum::http::header::CONTENT_TYPE, ct_c2)
            .body(axum::body::Body::from(body_c2))
            .unwrap();
        let res_c2 = srv.oneshot(req_c2).await;
        assert_eq!(res_c2.status(), axum::http::StatusCode::OK);
        assert_eq!(
            res_c2
                .headers()
                .get(axum::http::header::CONTENT_TYPE)
                .unwrap(),
            "audio/wav"
        );
        let encoded_size_c2: usize = res_c2
            .headers()
            .get("x-encoded-size")
            .unwrap()
            .to_str()
            .unwrap()
            .parse()
            .unwrap();
        assert!(encoded_size_c2 > 7 && encoded_size_c2 < 200);
        let bytes_c2 = axum::body::to_bytes(res_c2.into_body(), 1024 * 1024)
            .await
            .unwrap();
        assert_eq!(&bytes_c2[0..4], b"RIFF");

        // 2. Opus VoIP preview -> returns audio/ogg; codecs=opus (OggS) + X-Encoded-Size
        let (ct_opus, body_opus) = build_multipart("opus", "6");
        let req_opus = axum::http::Request::builder()
            .method("POST")
            .uri("/api/v1/bundles/voice-preview")
            .header(axum::http::header::CONTENT_TYPE, ct_opus)
            .body(axum::body::Body::from(body_opus))
            .unwrap();
        let res_opus = srv.oneshot(req_opus).await;
        assert_eq!(res_opus.status(), axum::http::StatusCode::OK);
        assert_eq!(
            res_opus
                .headers()
                .get(axum::http::header::CONTENT_TYPE)
                .unwrap(),
            "audio/ogg; codecs=opus"
        );
        let encoded_size_opus: usize = res_opus
            .headers()
            .get("x-encoded-size")
            .unwrap()
            .to_str()
            .unwrap()
            .parse()
            .unwrap();
        let bytes_opus = axum::body::to_bytes(res_opus.into_body(), 1024 * 1024)
            .await
            .unwrap();
        assert_eq!(encoded_size_opus, bytes_opus.len());
        assert_eq!(&bytes_opus[0..4], b"OggS");
    }

    #[tokio::test]
    async fn preview_voice_bundle_rejects_svg_xss_and_sets_csp_sandbox_on_audio() {
        let srv = TestServerBuilder::new()
            .node_id("dtn://stata/")
            .callsign("STATA")
            .build()
            .await
            .expect("test server");

        let build_raw_multipart = |filename: &str, content_type: &str, payload: &[u8]| {
            let boundary = "----dtnpmxssboundary";
            let mut body = Vec::new();
            body.extend_from_slice(
                format!(
                    "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\nContent-Type: {content_type}\r\n\r\n"
                )
                .as_bytes(),
            );
            body.extend_from_slice(payload);
            body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
            (format!("multipart/form-data; boundary={boundary}"), body)
        };

        // 1. SVG payload without voice_codec must be rejected with 415 UNSUPPORTED_MEDIA_TYPE
        let svg = b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>";
        let (ct_svg, body_svg) = build_raw_multipart("evil.svg", "image/svg+xml", svg);
        let req_svg = axum::http::Request::builder()
            .method("POST")
            .uri("/api/v1/bundles/voice-preview")
            .header(axum::http::header::CONTENT_TYPE, ct_svg)
            .body(axum::body::Body::from(body_svg))
            .unwrap();
        let res_svg = srv.oneshot(req_svg).await;
        assert_eq!(
            res_svg.status(),
            axum::http::StatusCode::UNSUPPORTED_MEDIA_TYPE
        );

        // 2. Valid WAV audio stream without voice_codec must succeed with sandbox CSP + inline disposition
        let wav = crate::audio::tests::synthetic_wav_sine(0.25, 8000);
        let (ct_wav, body_wav) = build_raw_multipart("voice.wav", "audio/wav", &wav);
        let req_wav = axum::http::Request::builder()
            .method("POST")
            .uri("/api/v1/bundles/voice-preview")
            .header(axum::http::header::CONTENT_TYPE, ct_wav)
            .body(axum::body::Body::from(body_wav))
            .unwrap();
        let res_wav = srv.oneshot(req_wav).await;
        assert_eq!(res_wav.status(), axum::http::StatusCode::OK);
        assert_eq!(
            res_wav
                .headers()
                .get(axum::http::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok()),
            Some("audio/wav")
        );
        assert_eq!(
            res_wav
                .headers()
                .get(axum::http::header::CONTENT_SECURITY_POLICY)
                .and_then(|v| v.to_str().ok()),
            Some("default-src 'none'; sandbox")
        );
        assert_eq!(
            res_wav
                .headers()
                .get(axum::http::header::CONTENT_DISPOSITION)
                .and_then(|v| v.to_str().ok()),
            Some("inline; filename=\"voice_preview.bin\"")
        );
    }

    #[tokio::test]
    async fn retained_bundle_fallback_serves_full_blocks_and_expires() {
        use hardy_bpv7::block;
        use hardy_bpv7::builder::Builder;
        use hardy_bpv7::creation_timestamp::CreationTimestamp;
        use hardy_bpv7::eid::Eid;

        let srv = TestServerBuilder::new()
            .node_id("dtn://stata/")
            .callsign("STATA")
            .build()
            .await
            .expect("test server");

        let treb = dtnpm_core::mesh_blocks::TrebData {
            hops: vec![dtnpm_core::mesh_blocks::TrebHopEntry {
                node_eid: "dtn://relay1/".to_string(),
                arrival_time_ms: Some(1_700_000_000_000),
                departure_time_ms: Some(1_700_000_000_050),
                cla_info: Some("tcpclv4".to_string()),
            }],
        };

        let mut builder = Builder::new(
            "dtn://statb/chat".parse::<Eid>().unwrap(),
            "dtn://stata/chat".parse::<Eid>().unwrap(),
        )
        .with_lifetime(std::time::Duration::from_secs(3600))
        .with_payload(b"retained chat payload".to_vec().into());

        builder = builder
            .add_extension_block(block::Type::Unrecognised(
                dtnpm_core::mesh_blocks::DEFAULT_BLOCK_TYPE_TREB,
            ))
            .unwrap()
            .build(treb.encode_cbor().unwrap().into_vec().into());

        builder = builder
            .add_extension_block(block::Type::Unrecognised(245))
            .unwrap()
            .build(vec![0xDE, 0xAD, 0xBE, 0xEF].into());

        let (bundle, raw_bytes) = builder.build(CreationTimestamp::now()).unwrap();
        let bundle_id = bundle.primary.id.to_key();

        let now_ms =
            i64::try_from(time::OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000)
                .unwrap_or(0);
        srv.ctx
            .internal_storage
            .retain_raw_bundle(&bundle_id, &raw_bytes, now_ms + 60_000)
            .unwrap();

        let url = format!("/api/v1/bundles?id={}", urlencoding_simple(&bundle_id));
        let res = srv.get(&url).await;
        assert_eq!(res.status(), axum::http::StatusCode::OK);
        let body = axum::body::to_bytes(res.into_body(), 1024 * 1024)
            .await
            .unwrap();
        let detail: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(detail["status"], "Delivered");
        assert_eq!(detail["payload_preview"], "retained chat payload");
        assert_eq!(
            detail["routing_extensions"]["treb"]["hops"][0]["node_eid"],
            "dtn://relay1/"
        );
        let blocks = detail["blocks"].as_array().unwrap();
        assert!(
            blocks
                .iter()
                .any(|b| b["block_type_code"] == 245 && b["is_known"] == false)
        );

        // Expired retained bundle returns 404
        srv.ctx
            .internal_storage
            .purge_expired_retained_bundles(now_ms + 120_000)
            .unwrap();
        let res_after = srv.get(&url).await;
        assert_eq!(res_after.status(), axum::http::StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn completed_bpa_tombstone_falls_back_to_retained_bundle() {
        use hardy_bpv7::block;
        use hardy_bpv7::builder::Builder;
        use hardy_bpv7::creation_timestamp::CreationTimestamp;
        use hardy_bpv7::eid::Eid;

        let srv = TestServerBuilder::new()
            .node_id("dtn://stata/")
            .callsign("STATA")
            .build()
            .await
            .expect("test server");

        let treb = dtnpm_core::mesh_blocks::TrebData {
            hops: vec![dtnpm_core::mesh_blocks::TrebHopEntry {
                node_eid: "dtn://relay1/".to_string(),
                arrival_time_ms: Some(1_700_000_000_000),
                departure_time_ms: Some(1_700_000_000_050),
                cla_info: Some("tcpclv4".to_string()),
            }],
        };

        let mut builder = Builder::new(
            "dtn://f4jxq-9/chat".parse::<Eid>().unwrap(),
            "dtn://stata/chat".parse::<Eid>().unwrap(),
        )
        .with_lifetime(std::time::Duration::from_secs(3600))
        .with_payload(b"let us try".to_vec().into());

        builder = builder
            .add_extension_block(block::Type::Unrecognised(
                dtnpm_core::mesh_blocks::DEFAULT_BLOCK_TYPE_TREB,
            ))
            .unwrap()
            .build(treb.encode_cbor().unwrap().into_vec().into());

        let (bundle, raw_bytes) = builder.build(CreationTimestamp::now()).unwrap();
        let bundle_id = bundle.primary.id.to_key();

        // Simulate Hardy BPA Completed tombstone row (bundle = NULL) in BPA SQLite DB
        let bpa_db_path = srv.ctx.config.storage.effective_db_path();
        if let Some(parent) = bpa_db_path.parent() {
            std::fs::create_dir_all(parent).unwrap();
        }
        let conn = rusqlite::Connection::open(&bpa_db_path).unwrap();
        conn.execute(
            "CREATE TABLE IF NOT EXISTS bundles (bundle_id BLOB NOT NULL, bundle BLOB, status_code INTEGER)",
            [],
        )
        .unwrap();
        let id_json = serde_json::to_vec(&bundle.primary.id).unwrap();
        conn.execute(
            "INSERT INTO bundles (bundle_id, bundle, status_code) VALUES (?1, NULL, 5)",
            rusqlite::params![id_json],
        )
        .unwrap();
        drop(conn);

        let now_ms =
            i64::try_from(time::OffsetDateTime::now_utc().unix_timestamp_nanos() / 1_000_000)
                .unwrap_or(0);
        srv.ctx
            .internal_storage
            .retain_raw_bundle(&bundle_id, &raw_bytes, now_ms + 60_000)
            .unwrap();

        let url = format!("/api/v1/bundles?id={}", urlencoding_simple(&bundle_id));
        let res = srv.get(&url).await;
        assert_eq!(res.status(), axum::http::StatusCode::OK);
        let body = axum::body::to_bytes(res.into_body(), 1024 * 1024)
            .await
            .unwrap();
        let detail: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(detail["status"], "Delivered");
        assert_eq!(detail["payload_preview"], "let us try");
        assert!(detail["hex_dump"].as_str().is_some());
        assert!(detail["primary_block"].is_object());
        assert!(!detail["blocks"].as_array().unwrap().is_empty());
        assert_eq!(
            detail["routing_extensions"]["treb"]["hops"][0]["node_eid"],
            "dtn://relay1/"
        );

        // DELETE /api/v1/bundles?id=... must also remove retained_bundles so GET returns 404
        let del_res = srv
            .oneshot(
                axum::http::Request::builder()
                    .method(axum::http::Method::DELETE)
                    .uri(&url)
                    .body(axum::body::Body::empty())
                    .unwrap(),
            )
            .await;
        assert_eq!(del_res.status(), axum::http::StatusCode::OK);
        let after_del = srv.get(&url).await;
        assert_eq!(after_del.status(), axum::http::StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn operator_cannot_spoof_foreign_source_eid_but_admin_can() {
        use axum::body::Body;
        use axum::extract::ConnectInfo;
        use axum::http::{Method, Request, StatusCode, header};
        use dtnpm_core::config::{AuthMode, HamConfig, ProxyAuthConfig};
        use std::net::SocketAddr;

        let mut cfg = HamConfig {
            callsign: Some("STATA".to_string()),
            node_id: "dtn://stata/".to_string(),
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
            .expect("test server");

        let peer: SocketAddr = "127.0.0.1:42200".parse().unwrap();
        let send_as = |user: &str, source: &str| {
            let mut req = Request::builder()
                .method(Method::POST)
                .uri("/api/v1/bundles")
                .header("Remote-User", user)
                .header("Sec-Fetch-Site", "same-origin")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({
                        "source": source,
                        "destination": "dtn://statb/chat",
                        "payload": "hello"
                    })
                    .to_string(),
                ))
                .unwrap();
            req.extensions_mut().insert(ConnectInfo(peer));
            req
        };

        // 1. Operator attempting to spoof foreign source EID -> 403 FORBIDDEN
        let op_foreign = srv.oneshot(send_as("bob", "dtn://foreign/chat")).await;
        assert_eq!(op_foreign.status(), StatusCode::FORBIDDEN);

        // 2. Operator using local station source EID -> 201 CREATED
        let op_local = srv.oneshot(send_as("bob", "dtn://stata/chat")).await;
        assert_eq!(op_local.status(), StatusCode::CREATED);

        // 3. Admin using foreign source EID -> 201 CREATED
        let adm_foreign = srv.oneshot(send_as("alice", "dtn://foreign/chat")).await;
        assert_eq!(adm_foreign.status(), StatusCode::CREATED);
    }

    fn urlencoding_simple(s: &str) -> String {
        let mut out = String::with_capacity(s.len());
        for b in s.bytes() {
            match b {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                    out.push(b as char);
                }
                _ => out.push_str(&format!("%{b:02X}")),
            }
        }
        out
    }
}
