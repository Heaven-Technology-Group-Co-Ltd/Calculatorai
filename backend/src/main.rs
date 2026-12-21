use calculatorai_status::{App, qa::Reader, router};
use std::{env, error::Error, time::Duration};
use tokio::{net::TcpListener, signal, time};

async fn shutdown() {
    #[cfg(unix)]
    {
        use signal::unix::{SignalKind, signal};
        if let Ok(mut term) = signal(SignalKind::terminate()) {
            tokio::select! {
                _ = term.recv()=>return,
                stop = tokio::signal::ctrl_c()=> {
                    if stop.is_err(){tracing::error!("shutdown signal unavailable");}
                    return;
                }
            }
        }
    }
    if signal::ctrl_c().await.is_err() {
        tracing::error!("shutdown signal unavailable");
    }
}

async fn poll(app: App, reader: Reader) {
    let mut ticker = time::interval(Duration::from_secs(60));
    ticker.set_missed_tick_behavior(time::MissedTickBehavior::Skip);
    loop {
        ticker.tick().await;
        app.refresh(&reader).await;
    }
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn Error>> {
    tracing_subscriber::fmt().json().with_target(false).init();
    let addr = match env::var("STATUS_BIND").as_deref() {
        Ok("container") => "0.0.0.0:8080",
        Err(env::VarError::NotPresent) => "127.0.0.1:18041",
        _ => return Err("invalid STATUS_BIND".into()),
    };
    let app = App::default();
    let reader = match env::args().nth(1).as_deref() {
        Some("--offline") => None,
        None => Some(Reader::new(&env::var("P41_QA_PUBLISHABLE_KEY")?)?),
        _ => return Err("unknown mode".into()),
    };
    let listener = TcpListener::bind(addr).await?;
    tracing::info!(addr, qa = reader.is_some(), "listening");
    let task = reader.map(|source| tokio::spawn(poll(app.clone(), source)));
    axum::serve(listener, router(app))
        .with_graceful_shutdown(shutdown())
        .await?;
    if let Some(job) = task {
        job.abort();
    }
    Ok(())
}
