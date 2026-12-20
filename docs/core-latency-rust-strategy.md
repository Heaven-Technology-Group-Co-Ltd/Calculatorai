# RFC 01 — CalculatorAI | ลดเวลารอ Core Services และตัดสินใจย้าย API ไป Rust

สถานะ **เสนอเพื่อทบทวน** · ฐานโค้ด `dd232e2` · 20 ธันวาคม 2026 · ขอบเขต Web Repository

**ข้อเสนอ** ลงทุนรอบแรกกับการวัดเวลาและแยกงานตรวจสุขภาพออกจากการอ่านผล เก็บ TypeScript ที่ปรับแล้วเป็นฐานเปรียบเทียบ Rust หากบรรลุเป้าหมายและ Rust ไม่มีข้อได้เปรียบที่วัดได้ ให้หยุดที่ระบบเดิมได้ การย้ายเพราะต้องการมาตรฐานภาษาเดียวใน Backend เป็นการตัดสินใจต่างหากที่ต้องระบุต้นทุน

## 1. หลักฐานและข้อจำกัด

[UptimeRobot](https://stats.uptimerobot.com/yXrtOQbV1R) ช่วงกราฟ 18–20 ธ.ค. 2026 UTC ประมาณ 48 ชั่วโมง ค่าจากหน้าสาธารณะเปลี่ยนตามเวลา

| Monitor | เฉลี่ย (ms) | ต่ำสุด–สูงสุด (ms) | ใช้ตีความอะไร |
|---|---:|---:|---|
| [Core Services](https://stats.uptimerobot.com/yXrtOQbV1R/804885438) | 4,047 | 2,606–15,197 | เส้นทางตรวจรวมจากภายนอก |
| [App Runtime](https://stats.uptimerobot.com/yXrtOQbV1R/804885448) | 258 | 24–569 | ตัวเปรียบเทียบเบื้องต้น |
| [Web App](https://stats.uptimerobot.com/yXrtOQbV1R/804885372) | 341 | 35–1,082 | หน้าเว็บ |
| [Status Dashboard](https://stats.uptimerobot.com/yXrtOQbV1R/804885460) | 373 | 27–1,256 | หน้าแสดงผล แยกจากคำขอข้อมูล |

Core มี 308 จุดกราฟ แต่สถิติระบุ 852 requests ดังนั้น p95 ประมาณ 5.44 วินาทีของจุดกราฟเป็นเพียงค่าประกอบ ห้ามใช้เป็น p95 ของคำขอจริงหรือของผู้ใช้ทุกคน URL ของ monitor ถูกซ่อน ต้องยืนยัน path, redirect, keyword, region, timeout และรอบตรวจจากเจ้าของ monitor ก่อนผูกกับโค้ด ถ้าเป้าหมายต่างจาก `/api/status` ให้ไล่ trace เส้นทางจริงก่อนเปิดงานแก้ status

[API สาธารณะ](https://calculatorai.click/api/status) รายงาน Supabase เฉลี่ย 681 ms จาก 250 ตัวอย่างในช่อง 24h ขณะตรวจ ทั้งสามช่วงรายงานจำนวนเท่ากัน ต้องตรวจช่วงเวลาที่ครอบคลุมและเพดานแถวจริงก่อนสรุปแนวโน้ม การเฉลี่ย probe หลายตัวไม่ใช่เวลาตอบ HTTP และการตรวจอีเมลวัดเพียงการเข้าถึง API

## 2. เส้นทางปัจจุบันและการทดลองที่หักล้างได้

[StatusClient](../src/app/status/StatusClient.tsx) เรียกทั้ง [status](../src/app/api/status/route.ts) และ [history](../src/app/api/status/history/route.ts) รอบอัตโนมัติ 1 ชั่วโมง ส่วน [health](../src/app/api/health/route.ts) ตรวจ runtime แยกต่างหาก แผนภาพแสดงกรณี cache หมดอายุ

```text
 Browser / monitor (target pending)
              |
              v
 +-----------------------+      +-----------------------------+
 | GET /api/status       |----->| maintenance setting (15 s)  |
 | local snapshot (30 s) |      +-----------------------------+
 +------------+----------+
              | miss
              v
    prune if due -> [ DB | Stripe | Email ] -> insert -> stats -> JSON
                     parallel probes             |       60 s
                                                 v
 GET /api/status/history -----------------> health_checks
```

[Maintenance](../src/lib/admin/state.ts) คืนสถานะเดิมได้เมื่ออ่านล้มเหลว ตัวตรวจ Stripe และ Email เก็บผล 60 วินาที การ prune จำกัดต่อ instance การอ่านสถิติขอได้ถึง 10,000 แถว ขณะที่ [health_history](../supabase/migrations/007_health_history.sql) รวมข้อมูลใน SQL อยู่แล้ว ตรวจ schema จริงก่อนใช้ซ้ำ

| สมมติฐาน | วิธีแยกสาเหตุ | ผลที่เปลี่ยนการตัดสินใจ |
|---|---|---|
| เสียเวลานอก application | จับคู่ client DNS/TLS/TTFB/total กับ edge และ server duration ผ่าน request ID | หากส่วนต่างครองเวลาส่วนใหญ่ ให้ทดสอบเส้นทางเครือข่ายและตำแหน่งรันก่อน |
| DB หลายรอบต่อเนื่อง | บันทึกเวลา maintenance, prune, probe, insert, stats และจำนวนแถวต่อ trace | หากผลรวมช่วง DB ต่อเนื่องต่ำ ให้ลดลำดับความสำคัญของการย้าย DB |
| cache เย็นหรือ refresh ซ้ำ | แยก hit/miss ต่อ region และทดสอบคำขอพร้อมกันใน staging | หาก hit ยังช้าใกล้ miss ให้ตรวจขั้นตอนก่อนอ่าน cache |
| CPU ของ runtime | เทียบ CPU/request, เวลารอ I/O และเวลาสร้าง JSON ภายใต้ input เดียวกัน | ถ้าเวลารอครองสัดส่วนหลัก ห้ามประมาณผล Rust จาก benchmark CPU |

คำนวณ critical path ต่อคำขอก่อนหา percentile ใช้เวลาของ probe ที่เสร็จช้าที่สุดสำหรับช่วงขนาน ห้ามบวก p95 รายขั้น จับเวลาตั้งแต่เข้า middleware จนส่ง response เพราะ `totalLatencyMs` ใน body ครอบคลุมเพียงบางช่วง แยก timeout, 429, 5xx และ degraded ออกจากกัน เก็บเฉพาะ route template, region, version, outcome, cache state และเวลา ใช้ ID ใน trace เท่านั้น ห้ามเก็บ cookie, token, raw body หรือข้อมูลผู้ใช้

## 3. แบบที่เสนอหากยืนยันว่า status เป็นจุดช้า

```mermaid
graph LR
    Timer[Scheduler 60s] --> Lease[Claim UTC slot]
    Lease --> Probe[Parallel probes with deadlines]
    Probe --> Store[(Observations and latest snapshot)]
    Store --> Aggregate[Window aggregates]
    Aggregate --> Read[Status reader]
    Store --> Read
    Settings[Maintenance state] --> Read
    Read --> Client[Dashboard and keyword monitor]
    Store --> Watch[Independent freshness alert]
    Retention[Daily retention job] --> Store
```

- **ผู้เขียนหนึ่งราย** ให้ scheduler ใกล้ DB เริ่มทุก 60 วินาที ใช้ lease มีวันหมดอายุและ unique key ตาม service กับ UTC slot รับงานซ้ำได้ เผยแพร่เฉพาะรอบที่ใหม่กว่า ปิดการเขียนจาก GET ตอนสลับจริง งานทดลองใช้พื้นที่แยก ห้ามนับตัวอย่างซ้ำ
- **กำหนดเวลา** ทดลอง deadline 3 วินาทีต่อ probe และ 5 วินาทีต่อรอบ บันทึก timeout อย่างชัดเจน การตรวจ runtime ต้องวัดแอปเป้าหมายผ่าน health endpoint ถ้า scheduler อยู่คนละ process ทดสอบการล้มของ DB ที่เก็บ snapshot โดยมีตัวเตือนภายนอกแยก
- **อ่านอย่างเดียว** อ่านผลล่าสุดและสถิติที่เตรียมไว้ แยก maintenance ที่ต้องสะท้อนภายใน 15 วินาที ห้าม cache สถานะพร้อมใช้งานเกินอายุข้อมูลต้นทาง เริ่มด้วยฐานข้อมูลเดิม เพิ่ม shared cache เฉพาะเมื่อวัดแล้วจำเป็น
- **ความสด** คง `timestamp` เป็นเวลาตอบ เพิ่ม `observedAt` และ `stale` แบบรองรับ client เดิม ใช้อายุตัวอย่างเก่าสุดของบริการบังคับ หากไม่มีผลหรือเกิน 120 วินาที ห้ามตอบ operational แสดง degraded พร้อมเวลาล่าสุดหรือไม่มีข้อมูล คง HTTP 200 สำหรับ degraded ที่ตอบได้และคงสัญญา error เดิมเมื่ออ่านไม่ได้ ทดสอบ keyword จริงกับ JSON ทุกสถานะ
- **การแจ้งเตือน** ตรวจอายุทุก 30 วินาทีจากระบบอิสระ เป้าหมายแจ้งภายใน 150 วินาทีหลังตัวอย่างสุดท้าย Monitor รอบ 5 นาทีและหน้าเว็บรอบ 1 ชั่วโมงทำหน้าที่นี้ลำพังไม่ได้ แยกเวลาที่ UI รับข้อมูลออกจากเวลาที่ตรวจจริง ปรับ polling เฉพาะแท็บที่เปิดดูพร้อม backoff
- **ความถูกต้องของสถิติ** 4 บริการ × 1,440 รอบ × 30 วัน = 172,800 แถว หากดึง 10,000 แถวจะครอบคลุมเพียงประมาณ 42 ชั่วโมง ย้ายการรวม 24h/7d/30d ไป SQL ตรวจจำนวนที่คาดเทียบจำนวนจริง แสดงช่องว่างเป็น unknown และรักษา null เมื่อไม่มีข้อมูล แยกช่วงก่อนและหลังเปลี่ยนความถี่ เก็บ retention นอก request

## 4. ลำดับส่งมอบและสิทธิ์หยุดงาน

ทุกแถวเป็น PR แยกในอนาคต ผู้รับผิดชอบเป็นบทบาทที่เสนอ ระยะเวลารอเก็บหลักฐานแยกจากเวลาพัฒนา

| งาน | เจ้าของ | ผลส่งมอบและเงื่อนไขผ่าน |
|---|---|---|
| P0 ระบุเป้าหมาย | SRE | ยืนยัน monitor และ revision ที่รันจริง เก็บ baseline 7 วัน แยก region, cold/warm, ปริมาณงาน และเส้นทางผู้ใช้ login/history/checkout จาก telemetry ที่มี ห้ามยิงธุรกรรมจริง |
| P1 วัด | Web + SRE | เพิ่มช่วงเวลาใน trace และ dashboard เปรียบเทียบ release ตรวจ overhead ต่ำกว่า 5% ใน staging ระบุสาเหตุพร้อม trace ช้าและเร็วที่เทียบกันได้ |
| P2 ลดงานใน request | Backend + DBA | หากหลักฐานรองรับ ให้ทดสอบ SQL aggregates, query plan, index และ retention ก่อน เปิด scheduler แยกแบบ shadow 24h โดยไม่เขียนประวัติจริง |
| P3 เปลี่ยนผู้อ่าน | Web + SRE | ทดสอบ failure matrix และ rollback ก่อนสลับ writer หนึ่งครั้ง ให้ reader ทั้งสองรุ่นอ่านผลเดียวกันได้ แล้วเริ่ม canary |
| P4 ทดลอง Rust | Platform | สร้างต้นแบบ Axum + Tokio ใน staging เทียบกับ P3 ที่ปรับแล้ว จัดทำบันทึกต้นทุนและผลทดลองก่อนรับภาระดูแล runtime เพิ่ม |
| P5 ย้ายตามโดเมน | เจ้าของแต่ละระบบ | ย้ายทีละกลุ่มตามตารางด้านล่าง อนุมัติแยกสำหรับ session และการเงิน เก็บเส้นทางเดิมจนผ่านช่วงเฝ้าดู |
| P6 ปิดเส้นทางเดิม | Platform + Security | ตรวจว่าไม่มี traffic ตกค้างอย่างน้อย 14 วันและผ่านหนึ่งรอบต่ออายุจริงสำหรับ billing ซ้อมกู้คืนก่อนถอด dependency หรือสิทธิ์เก่า |

### ค่าเป้าหมายที่เสนอ

| ตัวชี้วัด | เกณฑ์ตัดสิน |
|---|---|
| เวลาอ่าน status จากภายนอก | p50 ≤ 300 ms, p95 ≤ 500 ms, p99 ≤ 1,000 ms ในแต่ละ region หลัก ครบ 7 วัน แยกจากเวลาทำ probe |
| ความพร้อมของ reader | HTTP สำเร็จ ≥ 99.9% นับ timeout เป็นล้มเหลว รายงาน degraded และสัดส่วนข้อมูลสดแยก เพื่อไม่ให้ 200 ปิดบัง outage |
| ความสด | ≥ 99.9% ของรอบที่คาดมีข้อมูลอายุ ≤ 120 วินาที จำนวน false operational ในการทดสอบต้องเป็นศูนย์ |
| ผู้ใช้จริง | p95 ของ login/history/checkout ถอยได้ไม่เกิน 5% เทียบกลุ่มควบคุมช่วงเดียวกัน ไม่มีการเพิ่มสิทธิ์หรือยอดเงินผิด |
| ต้นทุน | บันทึก compute, DB, egress, observability ต่อ 1 ล้านคำขอสำเร็จ และชั่วโมงดูแลต่อเดือน แยกค่า migration ครั้งเดียว |

ใช้ request ดิบอย่างน้อย 1,000 รายการต่อกลุ่มก่อนสรุป p95 และ 10,000 ก่อนใช้ p99 ตัดสิน หาก traffic ต่ำให้ขยายช่วงหรือใช้ replay ใน staging พร้อมแยกรายงาน ห้ามแทนผล production ด้วยผลจำลอง

### การปล่อยและย้อนกลับ

```mermaid
graph TD
    A[Confirm target and collect traces] --> B{Status dominates}
    B -->|No| C[Investigate measured path]
    B -->|Yes| D[Optimize TypeScript and SQL]
    D --> E[Verify freshness and parity]
    E --> F[Canary 1% to 5% to 25% to 100%]
    F --> G{Guardrails pass}
    G -->|No| H[Restore previous reader and single writer]
    G -->|Yes| I[Compare Rust with optimized baseline]
    I --> J{Economic or strategic case}
    J -->|Yes| K[Approve next domain]
    J -->|No| L[Retain optimized implementation]
```

1. ทำ schema แบบเพิ่มอย่างเดียว เตรียมตัวเลือก reader, writer และเส้นทางเดิมแยกกัน เตรียมรุ่น fallback ที่ปิดการเขียนจาก GET ได้ ห้ามส่งคำขอซ้ำไป endpoint ที่มี side effect แม้ใช้ GET
2. เพิ่ม traffic ตามลำดับด้านบน ใช้ cohort คงที่ เฝ้าแต่ละขั้นอย่างน้อย 30 นาทีและ 1,000 คำขอที่เข้ารุ่นใหม่ หากปริมาณต่ำให้ใช้ staging ก่อนและขยายเวลาจริง ห้ามเพิ่มความถี่ monitor ภายนอกเพื่อเร่งผ่านเกณฑ์
3. หยุดทันทีเมื่อพบข้อมูลเก่าแสดงเขียว สิทธิ์ผิด หรือผลทางการเงินซ้ำ ย้อนเมื่อ p95 เกิน 500 ms หรือ error rate สูงกว่ากลุ่มควบคุม 0.2 จุดเปอร์เซ็นต์สองช่วง 5 นาทีติดกันที่มีอย่างน้อย 100 คำขอต่อกลุ่ม หากตัวอย่างน้อยให้หยุดขยายและตรวจรายเหตุ
4. SRE สลับ reader กลับภายใน 5 นาที ถ้าต้องคืน writer ให้หยุด scheduler ยืนยัน lease หมดและตรวจ slot ล่าสุดก่อนเปิดการเขียนเดิม ตรวจ keyword, freshness, duplicate และ history หลังคืนระบบ เก็บ schema เพิ่มไว้ ห้ามย้อนธุรกรรมการเงินด้วยการ restore ฐานข้อมูลทั้งชุด

## 5. เกณฑ์ตัดสิน Rust และขอบเขตปลายทาง

ทดลองสามชุด A โค้ดเดิม, B TypeScript ที่ปรับแล้ว, C Rust ที่ใช้วิธีอ่านเดียวกับ B เปรียบเทียบ B/C บนทรัพยากรและ region เดียวกัน ใช้ DB snapshot, สิทธิ์, pool limit, query, cache policy และ payload เดียวกัน หากเปลี่ยนจาก Supabase HTTP เป็น SQLx ให้แยกทดสอบ transport อีกชุด ห้ามยกผลต่างจาก hosting หรือการข้าม RLS ให้ภาษา

เริ่มด้วย status reader และ history แบบอ่านอย่างเดียวบนบัญชีทดสอบใน staging รันอย่างน้อย 3 รอบต่อระดับ 0.5×, 1×, 2× ของ peak ที่วัดได้ อุ่นระบบ 5 นาที วัด 20 นาทีต่อรอบ แยก cold start และทดสอบต่อเนื่อง 24h บันทึก percentile, errors, CPU, RSS, DB connections, queue time และค่าใช้จ่าย

**ผ่านเมื่อ** สัญญาและสิทธิ์ตรงครบ ไม่มี regression ที่เกินเกณฑ์ และ Rust ลด p95 หรือค่าใช้จ่ายต่อคำขออย่างน้อย 20% ซ้ำได้ทั้ง 3 รอบที่โหลดปกติและ peak ประเมินระยะคืนทุนจากต้นทุนย้ายหารด้วยเงินประหยัดสุทธิต่อเดือน หากประหยัดไม่ได้ให้เสนอเหตุผลเชิงกลยุทธ์กับผู้ตัดสินใจโดยตรง

หากผ่าน ใช้ Rust บริการเดียวแยกโมดูลหลังเส้นทาง same-origin `/api/*` คง Next.js สำหรับ UI, PostgreSQL และ SQL functions เดิม ตรวจ network และ connection budget ก่อนเลือกที่รัน ตั้งจำนวน connection สูงสุดรวมทุก replica ให้เหลือส่วนสำรองสำหรับ web เดิมและงานดูแล ห้ามส่ง service role ไป browser

| ลำดับ | กลุ่มงาน | เงื่อนไขก่อนสลับ |
|---|---|---|
| R1 | health, status, status/history | คงความหมาย runtime ที่ monitor ต้องการ เพิ่ม liveness ของ Rust แยก รักษา null, timezone, 429 และ degraded |
| R2 | history, stats, analytics แบบอ่าน | ยืนยัน session ผ่านฝั่งเดิมชั่วคราว ทดสอบข้ามบัญชีและสิทธิ์ admin ปฏิเสธเมื่อยืนยันไม่ได้ |
| R3 | page-views, history writes, reports, settings, admin/control | รักษา CSRF, rate limit, audit, ลายเซ็น raw bytes และ replay checks ทดสอบสัญญากับ bot แยกก่อนเปลี่ยน ห้าม shadow ส่งอีเมลหรือ webhook |
| R4 | auth และ users | ทดสอบ Google OAuth, bcrypt เดิม, cookies, revoke, ban, impersonation และ atomic reset ทั้งสองทิศทาง เตรียมแผนเข้าระบบใหม่หาก session ไม่เข้ากัน ห้ามเปลี่ยน hash จนรุ่น fallback อ่านได้ |
| R5 | finance และ payments | ทดสอบ Stripe test mode ทั้ง event ซ้ำ ผิดลำดับ ลายเซ็นผิด timeout หลัง commit การคืนเงินและต่ออายุ มี writer เดียว ตรวจยอดกับ provider ก่อนและหลังสลับ |
| R6 | fallback และตัดระบบเดิม | รักษา JSON 404, HEAD, OPTIONS และ route precedence ตรวจว่าไม่มี Better Auth handler หรือ API proxy ที่ยังพึ่ง Node โดยไม่ตั้งใจ |

**ขอบเขต 100%** หมายถึงเจ้าของ HTTP API และงานเบื้องหลังเป็น Rust ทั้งหมด SQL ยังคงอยู่ใน PostgreSQL หน้า [purchase](../src/app/purchase/page.tsx) อ่าน configuration ฝั่งเซิร์ฟเวอร์ และ [proxy](../src/proxy.ts) ตรวจ CSRF ต้องย้ายการบังคับใช้สิทธิ์ไปจุดที่ครอบคลุม Rust ก่อนเปลี่ยน routing การกำจัด JavaScript ฝั่ง SSR เป็นอีกโครงการหนึ่ง

## 6. หลักฐานที่ต้องส่งก่อนอนุมัติแต่ละระยะ

- **SRE** ส่งค่าก่อนและหลังแยกตามเส้นทาง พร้อมขนาดตัวอย่าง ช่วง UTC, revision, region, timeout และกราฟอายุข้อมูล ซ้อมหยุด scheduler, DB อ่านไม่ได้, งานซ้ำ, ผลมาช้า และ maintenance ระหว่าง cache hit
- **DBA** เปรียบเทียบผลรวมกับ SQL อ้างอิงที่ขอบเวลา 24h/7d/30d, ข้อมูลว่าง, เกิน 10,000 แถว และการขาดช่วง ตรวจ query plan และสิทธิ์เรียก RPC
- **Web** ทดสอบ [status](../src/app/api/status/route.test.ts), [history](../src/app/api/status/history/route.test.ts), [proxy](../src/proxy.test.ts) และหน้าเว็บจริงเมื่อ offline, stale และ recovery ตรวจทั้ง Next และ Vinext
- **Security / Billing** ตรวจ [auth](../src/lib/auth.ts), [reset](../supabase/migrations/013_atomic_password_reset.sql), [billing](../supabase/migrations/014_recurring_billing.sql) และ [admin contract](../src/contracts/admin-control.ts) พร้อมผล negative tests และการซ้อมย้อนกลับ
- **CI** คง `pnpm type-check`, `pnpm lint`, `pnpm test`, `pnpm build` และ `pnpm verify:vinext` ในขั้นย้าย เพิ่ม format, clippy, tests และ contract diff เมื่อมี Rust crate จริง

## ภาคผนวก — เส้นทางที่ต้องตรวจ

อ่านจาก export ใน [src/app/api](../src/app/api) รวม 40 ไฟล์ ณ revision ฐาน ตารางนี้ระบุ method ที่ประกาศโดยตรง ต้องขยาย catch-all ของ Better Auth จากพฤติกรรม client และทดสอบ HEAD/OPTIONS ที่ framework เติมให้ด้วย ก่อนย้ายให้บันทึก caller, สิทธิ์, status, headers, cookies, response schema, ผลข้างเคียง และเจ้าของ rollback ต่อ method

| Path | Methods |
|---|---|
| `/api/[...path]` | GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD |
| `/api/admin/control` | POST |
| `/api/analytics/formulas` | GET |
| `/api/analytics/funnel` | GET |
| `/api/analytics/report` | GET, POST |
| `/api/analytics/sessions` | GET |
| `/api/analytics/traffic` | GET |
| `/api/auth/[...all]` | GET, POST, PATCH, PUT, DELETE |
| `/api/auth/admin-check` | GET |
| `/api/auth/forgot-password` | POST |
| `/api/auth/register` | POST |
| `/api/auth/reset-password` | POST |
| `/api/auth/verify` | POST |
| `/api/finance/invoices` | GET, POST |
| `/api/finance/refunds` | GET, POST |
| `/api/finance/revenue` | GET |
| `/api/finance/subscriptions/[id]` | PUT |
| `/api/finance/subscriptions` | GET, POST |
| `/api/health` | GET |
| `/api/history/[id]` | DELETE |
| `/api/history` | GET, POST, DELETE |
| `/api/page-views` | POST |
| `/api/payments/create-checkout-session` | POST |
| `/api/payments/status` | GET |
| `/api/payments/webhook` | POST |
| `/api/settings` | GET, POST |
| `/api/settings/webhooks/[id]` | PUT, DELETE |
| `/api/settings/webhooks/[id]/test` | POST |
| `/api/settings/webhooks` | GET, POST |
| `/api/stats` | GET |
| `/api/status/history` | GET |
| `/api/status` | GET |
| `/api/users/[id]/ban` | POST |
| `/api/users/[id]/impersonate` | POST, DELETE |
| `/api/users/[id]/message` | POST |
| `/api/users/[id]/plan` | POST |
| `/api/users/[id]` | GET, PUT |
| `/api/users/[id]/sessions` | POST, DELETE |
| `/api/users/[id]/unban` | POST |
| `/api/users` | GET |

**สถานะ P0** ดู [หลักฐานและข้อจำกัดของค่าฐาน](p0-core-baseline.md) ก่อนใช้เกณฑ์ในส่วนที่ 4 หากปริมาณจริงต่ำ ให้ทบทวนเมื่อครบ 7 วันและหยุดขยาย rollout จนกว่าจะมีหลักฐานเพียงพอ แยกผล staging ออกจาก production เสมอ
