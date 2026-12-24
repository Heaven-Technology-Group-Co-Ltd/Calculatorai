use axum::{
    body::{Body, to_bytes},
    http::Request,
};
use calculatorai_status::{
    App,
    qa::Reader,
    router,
    snapshot::{decode, render},
};
use chrono::{Duration, Utc};
use serde_json::{Value, json};
use tower::ServiceExt;

type Test = Result<(), Box<dyn std::error::Error>>;
fn fixture() -> Value {
    let metric = json!({"checks":1,"incidents":0,"uptimePct":100,"avgLatencyMs":7});
    let mut range = metric.clone();
    let mut checks = json!({});
    for service in ["supabase", "smtp", "stripe", "nextjs"] {
        range["services"][service] = metric.clone();
        checks[service] = json!({"latencyMs":7,"status":"ok"});
    }
    json!({"observedAt":Utc::now(),"maintenanceMode":false,"checks":checks,
        "stats":{"24h":range,"7d":range,"30d":range}})
}

async fn status(app: App) -> Result<Value, Box<dyn std::error::Error>> {
    let response = router(app)
        .oneshot(Request::get("/api/status").body(Body::empty())?)
        .await?;
    assert_eq!(response.status(), 200);
    assert_eq!(response.headers()["cache-control"], "no-store");
    assert!(response.headers().contains_key("server-timing"));
    Ok(serde_json::from_slice(
        &to_bytes(response.into_body(), 131072).await?,
    )?)
}

#[tokio::test]
async fn no_snapshot_is_never_ready() -> Test {
    let app = App::default();
    let body = status(app.clone()).await?;
    assert_eq!(body["data"]["status"], "degraded");
    assert_eq!(body["data"]["stale"], true);
    assert_eq!(body["data"]["checks"]["stripe"]["status"], "unknown");
    for (path, code) in [
        ("/api/health", 200),
        ("/readyz", 503),
        ("/metrics", 200),
        ("/api/status/history", 404),
    ] {
        assert_eq!(
            router(app.clone())
                .oneshot(Request::get(path).body(Body::empty())?)
                .await?
                .status(),
            code
        );
    }
    assert_eq!(
        router(app)
            .oneshot(Request::post("/api/status").body(Body::empty())?)
            .await?
            .status(),
        405
    );
    Ok(())
}

#[test]
fn age_limits_and_maintenance() -> Test {
    let now = Utc::now();
    for (age, stale) in [
        (-5001, true),
        (-5000, false),
        (120000, false),
        (120001, true),
    ] {
        let mut raw = fixture();
        raw["observedAt"] = json!(now - Duration::milliseconds(age));
        let parsed = decode(&serde_json::to_vec(&raw)?)?;
        assert_eq!(render(Some(&parsed), now, 0)["data"]["stale"], stale);
    }
    let mut raw = fixture();
    raw["maintenanceMode"] = json!(true);
    let parsed = decode(&serde_json::to_vec(&raw)?)?;
    assert_eq!(render(Some(&parsed), now, 0)["data"]["status"], "degraded");
    Ok(())
}

#[test]
fn rejects_invalid_snapshots_and_credentials() -> Test {
    assert!(Reader::new("invalid").is_err());
    assert!(decode(b"null").is_err());
    let mut raw = fixture();
    raw["stats"]["24h"]["uptimePct"] = json!(101);
    assert!(decode(&serde_json::to_vec(&raw)?).is_err());
    let mut missing = fixture();
    missing["checks"]["smtp"] = Value::Null;
    assert!(decode(&serde_json::to_vec(&missing)?).is_err());
    Ok(())
}

#[tokio::test]
async fn older_observation_cannot_replace_outage() -> Test {
    let app = App::default();
    let mut raw = fixture();
    raw["checks"]["stripe"]["status"] = json!("error");
    assert!(app.publish(decode(&serde_json::to_vec(&raw)?)?).await);
    let mut old = fixture();
    old["observedAt"] = json!(Utc::now() - Duration::seconds(30));
    assert!(!app.publish(decode(&serde_json::to_vec(&old)?)?).await);
    assert_eq!(status(app).await?["data"]["status"], "degraded");
    Ok(())
}

#[tokio::test]
#[ignore = "requires the isolated QA publishable key"]
async fn live_qa_contract() -> Test {
    let key = std::env::var("P41_QA_PUBLISHABLE_KEY")?;
    let reader = Reader::new(&key)?;
    let app = App::default();
    let start = std::time::Instant::now();
    app.refresh(&reader).await;
    let body = status(app.clone()).await?;
    assert_eq!(body["data"]["stale"], false);
    assert!(body["data"]["stats"]["24h"]["services"]["supabase"]["checks"].is_number());
    assert_eq!(
        router(app)
            .oneshot(Request::get("/readyz").body(Body::empty())?)
            .await?
            .status(),
        200
    );
    println!(
        "QA read and contract check {} ms",
        start.elapsed().as_millis()
    );
    Ok(())
}
