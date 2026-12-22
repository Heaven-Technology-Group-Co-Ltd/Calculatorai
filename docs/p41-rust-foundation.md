# P4.1 · Rust QA status reader

**สถานะ** ใช้ทดสอบ QA ได้ คง Production Canary 0% ไม่มีการเปลี่ยน route, DNS, schema, writer, Cloudflare หรือการวัด P3.2

## โครงสร้าง

```text
   QA Supabase                   Rust service                Local client
+----------------+        +-------------------------+      +--------------+
| status_p2_read | <----- | 1 reader / 60 seconds   |      | /api/health  |
| publishable    |        | validated RAM snapshot  | <--- | /api/status  |
+----------------+        | /readyz      /metrics   |      | bench/run.mjs|
                          +-------------------------+      +--------------+
```

```mermaid
graph LR
  A[Start] --> B[Refresh from QA]
  B --> C{Schema and timestamp valid}
  C -->|Yes| D[Publish latest observation]
  C -->|No| E[Keep last valid observation]
  D --> F{Fresh at request time}
  E --> F
  F -->|No| G[Degraded and readiness 503]
  F -->|Yes| H[Return service and maintenance state]
```

[Crate](../backend/Cargo.toml) ใช้ Axum, Tokio, Rustls, Serde และ structured JSON logs กำหนด Rust 1.99.1 และล็อก dependency ใน Cargo.lock ไม่มี URL override สำหรับฐานข้อมูล ไม่มี client ที่มีสิทธิ์ admin ใช้ REST RPC เดียวแบบไม่ตาม redirect ไม่ใช้ proxy จำกัดเวลารวม 3 วินาทีและ body 128 KiB รันงานอ่านครั้งละหนึ่งต่อ process ไม่ยิงซ้ำเพื่อชดเชยรอบที่พลาด

| เส้นทาง | พฤติกรรม |
|---|---|
| GET /api/health | liveness ตอบ ok และ uptime หน่วยวินาที |
| GET /readyz | 200 เมื่อมี observation สด แม้บริการที่ตรวจมี incident อยู่ มิฉะนั้น 503 |
| GET /api/status | success และ data ตามสัญญา scheduled reader ของ P3.2 พร้อม no-store และ Server-Timing เมื่อไม่มีข้อมูลหรือเกิน 120 วินาทีหรืออยู่ในอนาคตเกิน 5 วินาที ตอบ degraded และ checks เป็น unknown |
| GET /metrics | ตัวนับ HTTP, errors, เวลา handler สะสม, รอบ refresh และอายุ snapshot เป็น ms ค่า -1 เมื่อไม่มีข้อมูล จำกัดการเข้าถึงที่เครือข่ายภายใน |

การอ่าน status จำกัดงานพร้อมกัน 64 งานต่อ process และตอบ 429 เมื่อเต็ม ต้องมี rate limit ต่อผู้ใช้และ TLS ที่ ingress ก่อนเปิดรับภายนอก ไม่มีการย้าย history, auth, billing หรือการเขียนข้อมูลในเฟสนี้ ค่า refresh เพิ่มตามจำนวน replica ต้องคิดต้นทุนต่อ replica เมื่อเทียบกับ P3.2 ซึ่งกระจาย snapshot จาก publisher เดียว

## รันในเครื่อง

เริ่มที่ backend ใช้ Rustup และ Node 24 กำหนด P41_QA_PUBLISHABLE_KEY จาก secret store ของ QA ให้ process ชั่วคราวเฉพาะการทดสอบที่ต้องใช้ QA ห้ามใส่ key ใน Git, image หรือ argument

```powershell
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
cargo build --locked --release
cargo run --locked --release -- --offline
```

ค่าเริ่มต้นฟังเฉพาะ 127.0.0.1 พอร์ต 18041 โหมด offline ไม่มีการติดต่อฐานข้อมูลและตั้งใจให้ readiness 503 หยุดด้วย Ctrl+C ก่อนรัน benchmark ที่เริ่ม process เอง สำหรับอ่าน QA จริงใช้คำสั่งด้านล่างแยกกัน

```powershell
cargo test --locked --test contract live_qa_contract -- --ignored --nocapture
node bench/run.mjs
cargo run --locked --release
```

## Docker และการส่งมอบ

[Workflow](../.github/workflows/p41-rust.yml) ตรวจ format, Clippy, tests และ release build ใน Docker จากนั้นเปิด image ชั่วคราวบน runner แบบ non-root, read-only, จำกัด CPU/RAM, ปิด capabilities และตรวจ health, stale, readiness, metrics, SIGTERM กับ offline benchmark ลบ container หลังจบ ส่งมอบ image tar.gz และ SHA256SUMS สำหรับ push ของ branch นี้เท่านั้น อายุ artifact 7 วัน ไม่มี secret QA บน runner ไม่ publish ไป registry หรือ deploy ขึ้นระบบถาวร

```powershell
docker build -t calculatorai-status:qa .
docker run --rm --read-only --cap-drop=ALL --security-opt no-new-privileges --memory=128m --cpus=1 -p 127.0.0.1:18041:8080 calculatorai-status:qa --offline
```

ใช้ `node bench/run.mjs --container --offline` จากอีก terminal หากต้องการทดสอบ container ที่เปิดไว้ สำหรับ QA จริงส่งเฉพาะชื่อ env ด้วย `-e P41_QA_PUBLISHABLE_KEY` ก่อนชื่อ image และตัด --offline ออก ห้ามเปิดพอร์ตสาธารณะ การย้อนกลับคือหยุด process หรือ container นี้ ระบบเดิมไม่ต้องเปลี่ยนค่า

## Benchmark เริ่มต้น 21 ธ.ค. 2026

Windows x64 release, HTTP loopback, keep-alive, concurrency 8, warmup 100 ครั้ง, 3 รอบต่อเนื่องใน process เดียว ทุกคำขออยู่บน snapshot สดจาก QA เดียวกัน ระหว่าง benchmark ตัวนับ refresh เท่ากับ 1 เวลาเริ่มถึง readiness ที่ตรวจพบ 532.8 ms รวมการรอ polling มี 503 จาก readiness ก่อนพร้อม 4 ครั้ง หักออกจากชุดวัด status ตามขอบเขตการทดลอง

| รอบ | จำนวน | P50 ms | P95 ms | P99 ms | requests/s | status ล้มเหลว |
|---|---:|---:|---:|---:|---:|---:|
| 1 | 10,000 | 0.496 | 0.979 | 1.369 | 13,652 | 0 |
| 2 | 10,000 | 0.390 | 0.762 | 1.183 | 17,414 | 0 |
| 3 | 10,000 | 0.364 | 0.534 | 0.828 | 19,827 | 0 |

[Benchmark](../backend/bench/run.mjs) จำกัดปลายทางที่ localhost เท่านั้น ปรับ P41_SAMPLES, P41_CONCURRENCY, P41_ROUNDS ได้ ผลดิบและ metrics อยู่ใน backend/evidence แยกแต่ละรอบการรัน สคริปต์วัดแบบ closed loop ใช้ nearest rank ไม่ใช่การวัดกำลังรับโหลดสูงสุดหรือ latency จากผู้ใช้ผ่านอินเทอร์เน็ต Docker stats ใน CI เป็นภาพขณะเก็บตัวอย่าง ไม่ใช่ peak RSS

## เกณฑ์ P4.2

- Web ตรวจสัญญาเทียบ TypeScript รวม history ก่อนพิจารณาย้าย route เพิ่มกรณี upstream ล่มและ recovery บน QA แยก
- Platform เทียบ Rust และ TypeScript ด้วย region, transport, cache policy, snapshot และทรัพยากรเท่ากันตาม [RFC](core-latency-rust-strategy.md) เก็บ CPU, RSS, คิว, connections และค่าใช้จ่ายต่อหนึ่งล้าน requests วัดที่ 0.5×, 1×, 2× peak อย่างน้อย 3 รอบและ soak 24 ชั่วโมง
- SRE คง HOLD หากมี false green, regression ด้านสิทธิ์หรือสัญญา หรือไม่มีหลักฐานลด P95 หรือต้นทุนอย่างน้อย 20% ซ้ำได้ ต้องอนุมัติแยกก่อนให้ traffic จริงเข้าระบบ
