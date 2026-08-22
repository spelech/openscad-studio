mod cmd;

use axum::{
    extract::State,
    http::StatusCode,
    response::IntoResponse,
    routing::post,
    Json, Router,
};
use cmd::render::{render_init, render_native, OpenScadBinaryState, RenderNativeRequest};
use std::path::PathBuf;
use std::sync::Arc;
use tower_http::cors::CorsLayer;
use tower_http::services::{ServeDir, ServeFile};
use tower_http::trace::TraceLayer;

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
