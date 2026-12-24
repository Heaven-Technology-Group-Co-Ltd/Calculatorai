use reqwest::{Client, redirect::Policy};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    sync::mpsc,
    time::{Duration, Instant},
};

type Failure = Box<dyn std::error::Error + Send + Sync>;
const LATE: Duration = Duration::from_millis(100);

#[derive(Default)]
struct Histogram {
    bins: BTreeMap<u64, u64>,
    count: u64,
}

impl Histogram {
    fn record(&mut self, elapsed: Duration) {
        *self.bins.entry(elapsed.as_micros() as u64).or_default() += 1;
        self.count += 1;
    }

    fn percentile(&self, p: u64) -> f64 {
        let mut rank = (self.count * p).div_ceil(100);
        for (&us, &n) in &self.bins {
            if rank <= n {
                return us as f64 / 1000.0;
            }
            rank -= n;
        }
        0.0
    }

    fn summary(&self) -> [f64; 3] {
        [50, 95, 99].map(|p| self.percentile(p))
    }
}

struct Observation {
    lag: Duration,
    elapsed: Duration,
    handler: Result<Duration, Failure>,
}

#[derive(Default)]
struct Counters {
    inflight: u64,
    late: u64,
    capacity: u64,
    errors: u64,
    sent: u64,
    lag: Histogram,
    http: Histogram,
    scheduled: Histogram,
    handler: Histogram,
}

impl Counters {
    fn receive(&mut self, observation: Observation) {
        self.inflight -= 1;
        self.lag.record(observation.lag);
        match observation.handler {
            Ok(duration) => {
                self.handler.record(duration);
                self.http.record(observation.elapsed);
                self.scheduled.record(observation.lag + observation.elapsed);
            }
            Err(reason) => {
                self.errors += 1;
                if self.errors == 1 {
                    eprintln!("{reason}");
                }
            }
        }
    }

    fn emit(&self, start: Instant) {
        println!(
            "{}",
            json!({
                "elapsed":start.elapsed().as_secs_f64(),"sent":self.sent,"ok":self.http.count,
                "errors":self.errors,"dropped":self.late+self.capacity,"late":self.late,
                "capacity":self.capacity,"lag":self.lag.summary(),"maxLag":self.lag.percentile(100),
                "ms":self.http.summary(),"scheduledMs":self.scheduled.summary(),
                "handler":self.handler.summary(),"inflight":self.inflight
            })
        );
    }
}

async fn read(client: Client, url: &str) -> Result<Duration, Failure> {
    let reply = client.get(url).send().await?;
    if reply.status() != 200 {
        return Err("HTTP status".into());
    }
    let ms: f64 = reply
        .headers()
        .get("server-timing")
        .ok_or("missing timing")?
        .to_str()?
        .strip_prefix("handler;dur=")
        .ok_or("timing")?
        .parse()?;
    let report: Value = serde_json::from_slice(&reply.bytes().await?)?;
    let status = &report["data"];
    if report["success"] != true || status["status"] != "operational" || status["stale"] != false {
        return Err("invalid status".into());
    }
    Ok(Duration::try_from_secs_f64(ms / 1000.0)?)
}

fn dispatch(client: Client, url: &'static str, due: Instant, tx: mpsc::Sender<Observation>) {
    tokio::spawn(async move {
        let started = Instant::now();
        let handler = read(client, url).await;
        let sample = Observation {
            lag: started.duration_since(due),
            elapsed: started.elapsed(),
            handler,
        };
        if tx.send(sample).is_err() {
            eprintln!("collector closed");
        }
    });
}

fn pace(client: Client, url: &'static str, seconds: u64, rate: u64) -> Result<(), Failure> {
    let (tx, rx) = mpsc::channel();
    let mut counters = Counters::default();
    let start = Instant::now();
    for index in 0..seconds * rate {
        let due = start + Duration::from_nanos(index * 1_000_000_000 / rate);
        std::thread::sleep(due.saturating_duration_since(Instant::now()));
        while let Ok(observation) = rx.try_recv() {
            counters.receive(observation);
        }
        if index > 0 && index.is_multiple_of(rate * 60) {
            counters.emit(start);
        }
        if due.elapsed() > LATE {
            counters.late += 1;
            continue;
        }
        if counters.inflight >= 32 {
            counters.capacity += 1;
            continue;
        }
        counters.sent += 1;
        counters.inflight += 1;
        dispatch(client.clone(), url, due, tx.clone());
    }
    drop(tx);
    for observation in rx {
        counters.receive(observation);
    }
    std::thread::sleep(Duration::from_secs(seconds).saturating_sub(start.elapsed()));
    counters.emit(start);
    if counters.inflight != 0 {
        return Err("missing completions".into());
    }
    Ok(())
}

#[tokio::main(worker_threads = 1)]
async fn main() -> Result<(), Failure> {
    let mut args = std::env::args().skip(1);
    let url = match args.next().as_deref() {
        Some("18421") => "http://127.0.0.1:18421/api/status",
        Some("18422") => "http://127.0.0.1:18422/api/status",
        _ => return Err("local port required".into()),
    };
    let seconds: u64 = args.next().ok_or("duration")?.parse()?;
    let rate: u64 = args.next().ok_or("rate")?.parse()?;
    if !(1..=86400).contains(&seconds) || !(1..=500).contains(&rate) {
        return Err("profile".into());
    }
    let client = Client::builder()
        .no_proxy()
        .redirect(Policy::none())
        .timeout(Duration::from_secs(2))
        .build()?;
    pace(client, url, seconds, rate)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn nearest_rank_includes_tail() {
        let mut samples = Histogram::default();
        for us in 1..=100 {
            samples.record(Duration::from_micros(us));
        }
        assert_eq!(samples.summary(), [0.05, 0.095, 0.099]);
        assert_eq!(samples.percentile(100), 0.1);
    }
}
