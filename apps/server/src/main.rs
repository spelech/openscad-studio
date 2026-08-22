mod auth;
mod cmd;

use auth::{extract_user_from_headers, UserProfile};
use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use cmd::render::{
    discover_available_libraries, render_init, render_native, OpenScadBinaryState,
    RenderNativeRequest,
};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Arc;
use tower_http::cors::CorsLayer;
use tower_http::services::{ServeDir, ServeFile};
use tower_http::trace::TraceLayer;

const SERVER_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Serialize)]
struct HealthResponse {
    status: &'static str,
    version: &'static str,
    openscad_version: Option<String>,
}

#[derive(Serialize)]
struct InfoResponse {
    status: &'static str,
    version: &'static str,
    openscad_version: Option<String>,
    user: UserProfile,
    libraries: Vec<String>,
    backends: Vec<&'static str>,
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .init();

    let state = Arc::new(OpenScadBinaryState::default());

    let cors = CorsLayer::permissive();

    let static_dir = std::env::var("STATIC_DIR").unwrap_or_else(|_| "dist".to_string());
    let static_path = PathBuf::from(&static_dir);

    let mut app = Router::new()
        .route("/api/health", get(handle_health))
        .route("/api/info", get(handle_info))
        .route("/api/auth/me", get(handle_auth_me))
        .route("/api/render/init", post(handle_render_init))
        .route("/api/render/native", post(handle_render_native));

    if static_path.exists() {
        tracing::info!("Serving static files from {:?}", static_path);
        let index_file = static_path.join("index.html");
        let serve_dir = ServeDir::new(&static_path).not_found_service(ServeFile::new(index_file));
        app = app.fallback_service(serve_dir);
    } else {
        tracing::warn!(
            "Static directory {:?} does not exist; running in API-only mode",
            static_path
        );
    }

    let app = app
        .layer(TraceLayer::new_for_http())
        .layer(cors)
        .with_state(state);

    let port = std::env::var("PORT").unwrap_or_else(|_| "3000".to_string());
    let bind_addr = format!("0.0.0.0:{}", port);
    let addr = tokio::net::TcpListener::bind(&bind_addr).await.unwrap();
    tracing::info!("Listening on {:?}", addr.local_addr());
    axum::serve(addr, app).await.unwrap();
}

async fn handle_health(
    State(state): State<Arc<OpenScadBinaryState>>,
) -> impl IntoResponse {
    let openscad_version = state.version.lock().await.clone();
    (
        StatusCode::OK,
        Json(HealthResponse {
            status: "ok",
            version: SERVER_VERSION,
            openscad_version,
        }),
    )
}

async fn handle_info(
    State(state): State<Arc<OpenScadBinaryState>>,
    headers: HeaderMap,
) -> impl IntoResponse {
    let openscad_version = state.version.lock().await.clone();
    let user = extract_user_from_headers(&headers);
    let libraries = discover_available_libraries();

    (
        StatusCode::OK,
        Json(InfoResponse {
            status: "ok",
            version: SERVER_VERSION,
            openscad_version,
            user,
            libraries,
            backends: vec!["manifold", "cgal"],
        }),
    )
}

async fn handle_auth_me(headers: HeaderMap) -> impl IntoResponse {
    let user = extract_user_from_headers(&headers);
    (StatusCode::OK, Json(user))
}

async fn handle_render_init(
    State(state): State<Arc<OpenScadBinaryState>>,
) -> Result<impl IntoResponse, (StatusCode, String)> {
    match render_init(state).await {
        Ok(version) => Ok((StatusCode::OK, Json(serde_json::json!({ "version": version })))),
        Err(e) => Err((StatusCode::INTERNAL_SERVER_ERROR, e)),
    }
}

async fn handle_render_native(
    State(state): State<Arc<OpenScadBinaryState>>,
    Json(payload): Json<RenderNativeRequest>,
) -> Result<impl IntoResponse, (StatusCode, String)> {
    match render_native(payload, state).await {
        Ok(result) => Ok((StatusCode::OK, Json(result))),
        Err(e) => Err((StatusCode::INTERNAL_SERVER_ERROR, e)),
    }
}
