mod cmd;

use axum::{
    extract::State,
    http::StatusCode,
    response::IntoResponse,
    routing::post,
    Json, Router,
};
use cmd::render::{render_init, render_native, OpenScadBinaryState, RenderNativeRequest};
use std::sync::Arc;
use tower_http::cors::CorsLayer;
use tower_http::trace::TraceLayer;

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env())
        .init();

    let state = Arc::new(OpenScadBinaryState::default());

    let cors = CorsLayer::permissive();

    let app = Router::new()
        .route("/api/render/init", post(handle_render_init))
        .route("/api/render/native", post(handle_render_native))
        .layer(TraceLayer::new_for_http())
        .layer(cors)
        .with_state(state);

    let addr = tokio::net::TcpListener::bind("0.0.0.0:3000").await.unwrap();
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
