use calculatorai_status::{App, router, snapshot::decode};
use chrono::{SecondsFormat, Utc};
use serde_json::Value;
use std::time::Duration;
use tokio::net::TcpListener;

type Failure = Box<dyn std::error::Error + Send + Sync>;

async fn refresh(app: &App) -> Result<(), Failure> {
    let mut report: Value =
        serde_json::from_str(include_str!("../bench/p42/fixtures/report.json"))?;
    report["observedAt"] = Utc::now()
        .to_rfc3339_opts(SecondsFormat::Millis, true)
        .into();
    if !app.publish(decode(&serde_json::to_vec(&report)?)?).await {
        return Err("invalid fixture".into());
    }
    Ok(())
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Failure> {
    let app = App::default();
    refresh(&app).await?;
    let listener = TcpListener::bind(("127.0.0.1", 18421)).await?;
    let server = axum::serve(listener, router(app.clone())).into_future();
    tokio::pin!(server);
    loop {
        tokio::select! {
            outcome = &mut server => return Ok(outcome?),
            () = tokio::time::sleep(Duration::from_secs(60)) => refresh(&app).await?,
        }
    }
}
