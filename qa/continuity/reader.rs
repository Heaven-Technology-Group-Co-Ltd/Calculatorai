#[path = "../../backend/src/snapshot.rs"]
mod snapshot;

use chrono::DateTime;
use std::cell::RefCell;

thread_local! {
    static OUTPUT: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

fn report() -> Option<Vec<u8>> {
    let original = include_str!("../../backend/bench/p42/fixtures/report.json");
    let fixture = original.replacen('{', r#"{"observedAt":"2026-12-01T00:00:00.123Z","#, 1);
    let reading = snapshot::decode(fixture.as_bytes()).ok()?;
    let now = DateTime::from_timestamp_millis(reading.observed_ms() + 1000)?;
    serde_json::to_vec(&snapshot::render(Some(&reading), now, 0)).ok()
}

#[unsafe(no_mangle)]
pub extern "C" fn render() -> usize {
    let Some(bytes) = report() else { return 0 };
    OUTPUT.with_borrow_mut(|buffer| {
        *buffer = bytes;
        buffer.as_ptr() as usize
    })
}

#[unsafe(no_mangle)]
pub extern "C" fn length() -> usize {
    OUTPUT.with_borrow(Vec::len)
}
