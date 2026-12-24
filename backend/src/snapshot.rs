use chrono::{DateTime, FixedOffset, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

#[derive(Clone, Default, Deserialize, Serialize)]
struct Services<T> {
    supabase: T,
    stripe: T,
    smtp: T,
    nextjs: T,
}

impl<T> Services<T> {
    fn each(&self) -> [&T; 4] {
        [&self.supabase, &self.stripe, &self.smtp, &self.nextjs]
    }
}

#[derive(Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Health {
    Ok,
    Error,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Check {
    status: Health,
    latency_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Metrics {
    checks: u64,
    incidents: u64,
    avg_latency_ms: f64,
    #[serde(deserialize_with = "Option::deserialize")]
    uptime_pct: Option<f64>,
}

impl Metrics {
    fn valid(&self) -> bool {
        self.incidents <= self.checks
            && self.avg_latency_ms >= 0.0
            && self
                .uptime_pct
                .is_none_or(|pct| (0.0..=100.0).contains(&pct))
    }
}

#[derive(Clone, Default, Deserialize, Serialize)]
struct Range {
    #[serde(flatten)]
    totals: Metrics,
    services: Services<Metrics>,
}

#[derive(Clone, Default, Deserialize, Serialize)]
struct Stats {
    #[serde(rename = "24h")]
    day: Range,
    #[serde(rename = "7d")]
    week: Range,
    #[serde(rename = "30d")]
    month: Range,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    observed_at: DateTime<FixedOffset>,
    maintenance_mode: bool,
    checks: Services<Check>,
    stats: Stats,
}

impl Snapshot {
    pub fn fresh(&self, now: DateTime<Utc>) -> bool {
        let age = now.timestamp_millis() - self.observed_at.timestamp_millis();
        (-5000..=120000).contains(&age)
    }

    fn valid(&self) -> bool {
        [&self.stats.day, &self.stats.week, &self.stats.month]
            .into_iter()
            .all(|range| {
                range.totals.valid() && range.services.each().into_iter().all(Metrics::valid)
            })
    }

    fn healthy(&self) -> bool {
        !self.maintenance_mode
            && self
                .checks
                .each()
                .into_iter()
                .all(|check| check.status == Health::Ok)
    }

    pub fn observed_ms(&self) -> i64 {
        self.observed_at.timestamp_millis()
    }
}

pub fn decode(bytes: &[u8]) -> Result<Snapshot, &'static str> {
    let report: Snapshot = serde_json::from_slice(bytes).map_err(|_| "invalid_schema")?;
    if !report.valid() {
        return Err("invalid_metrics");
    }
    Ok(report)
}

fn unknown() -> Value {
    let check = json!({"status":"unknown","latencyMs":0});
    json!({"supabase":check,"stripe":check,"smtp":check,"nextjs":check})
}

pub fn render(report: Option<&Snapshot>, now: DateTime<Utc>, elapsed: u128) -> Value {
    let current = report.filter(|s| s.fresh(now));
    let checks = current.map_or_else(unknown, |s| json!(s.checks));
    let stats = report.map_or_else(|| json!(Stats::default()), |s| json!(s.stats));
    json!({"success":true, "data":{
        "status": if current.is_some_and(Snapshot::healthy) {"operational"} else {"degraded"},
        "checks":checks, "maintenanceMode":report.is_some_and(|s| s.maintenance_mode),
        "maintenanceMessage":null, "stale":current.is_none(),
        "observedAt":report.map(|s| s.observed_at), "stats":stats,
        "timestamp":now.to_rfc3339_opts(chrono::SecondsFormat::Millis,true), "totalLatencyMs":elapsed
    }})
}
