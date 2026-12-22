use crate::snapshot::{Snapshot, decode};
use reqwest::{Client, header::HeaderValue, redirect::Policy};
use std::time::Duration;

const RPC: &str = "https://bbsqdzlzusljoglencmn.supabase.co/rest/v1/rpc/status_p2_read";
const LIMIT: usize = 128 * 1024;

pub struct Reader {
    client: Client,
    key: HeaderValue,
}

impl Reader {
    pub fn new(key: &str) -> Result<Self, &'static str> {
        if !key.starts_with("sb_publishable_") || key.len() < 32 {
            return Err("QA publishable key required");
        }
        let mut key = HeaderValue::from_str(key).map_err(|_| "invalid_key")?;
        key.set_sensitive(true);
        let client = Client::builder()
            .redirect(Policy::none())
            .no_proxy()
            .https_only(true)
            .connect_timeout(Duration::from_secs(2))
            .timeout(Duration::from_secs(3))
            .pool_max_idle_per_host(1)
            .build()
            .map_err(|_| "client_initialization_failed")?;
        Ok(Self { client, key })
    }

    pub async fn fetch(&self) -> Result<Snapshot, &'static str> {
        let mut response = self
            .client
            .post(RPC)
            .header("apikey", self.key.clone())
            .json(&serde_json::json!({}))
            .send()
            .await
            .map_err(|_| "transport_failed")?;
        if response.status() != reqwest::StatusCode::OK {
            return Err("rpc_failed");
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| "body_failed")? {
            if bytes.len() + chunk.len() > LIMIT {
                return Err("body_too_large");
            }
            bytes.extend_from_slice(&chunk);
        }
        decode(&bytes)
    }
}
