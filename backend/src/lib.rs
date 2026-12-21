pub mod qa;
pub mod snapshot;

use axum::{
    Json, Router,
    extract::{Request, State},
    http::{HeaderValue, StatusCode, header::CACHE_CONTROL},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::get,
};
use chrono::Utc;
use serde_json::{Value, json};
use snapshot::Snapshot;
use std::{
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering::Relaxed},
    },
    time::Instant,
};
use tokio::sync::{RwLock, Semaphore};

#[derive(Clone)]
pub struct App {
    started: Instant,
    latest: Arc<RwLock<Option<Snapshot>>>,
    slots: Arc<Semaphore>,
    requests: Arc<AtomicU64>,
    errors: Arc<AtomicU64>,
    refresh_errors: Arc<AtomicU64>,
    refresh_count: Arc<AtomicU64>,
    handler_us: Arc<AtomicU64>,
}

impl Default for App {
    fn default() -> Self {
        Self {
            started: Instant::now(),
            latest: Default::default(),
            slots: Arc::new(Semaphore::new(64)),
            requests: Default::default(),
            errors: Default::default(),
            refresh_errors: Default::default(),
            refresh_count: Default::default(),
            handler_us: Default::default(),
        }
    }
}

impl App {
    pub async fn publish(&self, report: Snapshot) -> bool {
        if !report.fresh(Utc::now()) {
            return false;
        }
        let mut latest = self.latest.write().await;
        if latest
            .as_ref()
            .is_some_and(|old| old.observed_ms() > report.observed_ms())
        {
            return false;
        }
        *latest = Some(report);
        true
    }

    pub async fn refresh(&self, reader: &qa::Reader) {
        let start = Instant::now();
        self.refresh_count.fetch_add(1, Relaxed);
        let outcome = match reader.fetch().await {
            Ok(report) => {
                if self.publish(report).await {
                    "accepted"
                } else {
                    "rejected"
                }
            }
            Err(reason) => reason,
        };
        if outcome != "accepted" {
            self.refresh_errors.fetch_add(1, Relaxed);
        }
        tracing::info!(
            outcome,
            rpc_ms = start.elapsed().as_millis() as u64,
            "qa_refresh"
        );
    }
}

async fn health(State(app): State<App>) -> Json<Value> {
    Json(json!({"ok":true,"uptime":app.started.elapsed().as_secs_f64()}))
}

async fn ready(State(app): State<App>) -> StatusCode {
    if app
        .latest
        .read()
        .await
        .as_ref()
        .is_some_and(|s| s.fresh(Utc::now()))
    {
        StatusCode::OK
    } else {
        StatusCode::SERVICE_UNAVAILABLE
    }
}

async fn status(State(app): State<App>) -> Response {
    let Ok(_slot) = app.slots.try_acquire() else {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    };
    let start = Instant::now();
    let guard = app.latest.read().await;
    Json(snapshot::render(
        guard.as_ref(),
        Utc::now(),
        start.elapsed().as_millis(),
    ))
    .into_response()
}

async fn metrics(State(app): State<App>) -> String {
    let age = app
        .latest
        .read()
        .await
        .as_ref()
        .map_or(-1, |s| Utc::now().timestamp_millis() - s.observed_ms());
    format!(
        concat!(
            "status_http_requests_total {}\nstatus_http_errors_total {}\n",
            "status_refresh_errors_total {}\nstatus_refresh_total {}\n",
            "status_handler_seconds_total {}\nstatus_snapshot_age_ms {}\n"
        ),
        app.requests.load(Relaxed),
        app.errors.load(Relaxed),
        app.refresh_errors.load(Relaxed),
        app.refresh_count.load(Relaxed),
        app.handler_us.load(Relaxed) as f64 / 1_000_000.0,
        age
    )
}

async fn observe(State(app): State<App>, request: Request, next: Next) -> Response {
    let started = Instant::now();
    let mut response = next.run(request).await;
    let ms = started.elapsed().as_secs_f64() * 1000.0;
    app.handler_us.fetch_add((ms * 1000.0) as u64, Relaxed);
    let code = response.status().as_u16();
    let count = app.requests.fetch_add(1, Relaxed) + 1;
    if code >= 400 {
        app.errors.fetch_add(1, Relaxed);
    }
    if code >= 400 || count.is_multiple_of(100) {
        tracing::info!(code, ms, "http_response");
    }
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    if let Ok(timing) = HeaderValue::from_str(&format!("handler;dur={ms:.3}")) {
        response.headers_mut().insert("server-timing", timing);
    }
    response
}

pub fn router(app: App) -> Router {
    Router::new()
        .route("/api/health", get(health))
        .route("/api/status", get(status))
        .route("/readyz", get(ready))
        .route("/metrics", get(metrics))
        .layer(middleware::from_fn_with_state(app.clone(), observe))
        .with_state(app)
}
