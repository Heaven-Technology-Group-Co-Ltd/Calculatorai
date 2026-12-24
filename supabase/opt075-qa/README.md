# OPT-07.5 · Isolated Hosted QA

สถานะ HOLD สำหรับ Hosted QA และ Production ผลที่นี่มาจากฐานชั่วคราวในเครื่อง ข้อมูล OPT-07.4 เป็นภาพสถานะเดิม ไม่มีการตรวจ Hosted ซ้ำ

## สภาพแวดล้อมที่เสนอ

```text
[QA tester] -- Access --> [Dedicated QA Worker] --> [New Supabase QA project]
                              |                          [synthetic rows]
                              +--> [Local delivery sink]

[Existing status Worker] --> [PR25 QA + P3.2]     [Production] --> [Live DB]
```

```mermaid
graph LR
  A[Verify project and bindings] --> B[Review ledger and SQL drift]
  B --> C[Rehearse permissions]
  C --> D[Compare counts and audit writes]
  D --> E[Verify rollback]
  E --> F[Review release gates]
  B -->|Mismatch| H[HOLD]
  D -->|Mismatch| H
```

- ใช้ Worker และ Supabase project ใหม่แยก credentials, route, storage และ compute ไม่มี cron, status writer, public route หรือ service binding ไปสภาพแวดล้อมเดิม จำกัดการเข้าถึงด้วย Access และคง admin gate ของแอป
- การแบ่ง schema ใน PR25 QA ประหยัดกว่าแต่ยังใช้ทรัพยากรร่วมกับ P3.2 จึงไม่เข้าเกณฑ์ การใช้ project ใหม่อาจมีค่าใช้จ่าย ยังไม่ได้เปิดหรือจัดซื้อ
- เจ้าของระบบต้องยืนยัน project ref ด้วย allowlist ภายนอกฐาน เทียบกับ URL ของ Worker และบัญชี QA ก่อนสร้าง marker ตรวจว่าไม่มี production หรือ PR25 QA ในรายการ และตรวจ project ref ของ credential แยกกัน ชื่อ schema อย่างเดียวพิสูจน์ตัวตน project ไม่ได้
- เก็บ service credential ที่ฝั่ง server เท่านั้น Staging เดิมที่ใช้ publishable key สำหรับ status ไม่ใช่ template สำหรับ admin ปิด P52_REPORTING_RPC และ P53_ADMIN_STATE_RPC ทั้งตอน build และ runtime ในช่วงเตรียม ห้ามส่ง Discord, Email หรือ Stripe จริง ใช้ปลายทางจำลองและปิด outbound ที่ไม่จำเป็น
- ทดสอบเส้นทางแยกทีละ flag บน QA ที่ได้รับอนุมัติแล้วเท่านั้น หากไม่ผ่านให้ปิด traffic ก่อนย้อนสิทธิ์ การปิด flag อย่างเดียวไม่รับประกันว่า fallback ทำงาน

## Permission Matrix

ใช้เฉพาะ service_role ที่มี BYPASSRLS อยู่แล้ว ไม่มีการให้ role membership, BYPASSRLS, schema ownership หรือสิทธิ์แก่ anon และ authenticated ตารางทั้งแปดต้องเปิด RLS ต้องมี USAGE บน public

| ตาราง | SELECT ตามคอลัมน์ | สิทธิ์เขียน | จุดใช้งาน |
|---|---|---|---|
| users | id, name, email, is_admin, is_banned, created_at, last_active_at | ไม่มี | Admin, Stats, Finance และ Weekly |
| user_session_revocations | user_id, revoked_at | ไม่มี | ตรวจ session |
| payments | id, amount_cents, currency, status, created_at | ไม่มี | Payment months และการแบ่งหน้า |
| refunds | id, status, created_at | ไม่มี | จำนวนคืนเงิน |
| page_views | id, session_id, user_agent, country, created_at | ไม่มี | Stats และ Weekly |
| formula_usage | formula_id, created_at | ไม่มี | Weekly |
| discord_webhooks | id, url, status, event_type | ไม่มี | เลือกปลายทางจำลอง |
| admin_audit_log | id, action, created_at | INSERT เฉพาะ admin_user_id, action, target_type, target_id, metadata และ DELETE ระดับตาราง | บันทึกก่อนส่งและลบคืนเมื่อส่งล้มเหลว |

DELETE บน audit log มีผลได้ทุกแถวเพราะ service_role ข้าม RLS ต้องใช้ข้อมูลสังเคราะห์เท่านั้น หากรับความเสี่ยงนี้ไม่ได้ให้หยุดและออกแบบการชดเชยแบบจำกัดแถวก่อนใช้จริง ไม่มีการให้ UPDATE หรือสิทธิ์ทั้ง schema

EXECUTE ต้องมีอยู่ก่อนสำหรับ consume_rate_limit และ RPC ทั้งห้าของ 018 ได้แก่ p52_payment_months, p52_finance, p52_dashboard_counts, p52_weekly_counts และ p53_admin_state ตัวกู้สิทธิ์ไม่แก้ RPC ตัวตรวจเทียบ signature, ชื่อ argument, invoker, configuration, ACL และ checksum ของ body หลังปรับ CRLF ตาม 018 ใช้ checksum ตรวจความต่างของข้อความเท่านั้น การตรวจนี้ไม่ครอบคลุมทุก policy, index, constraint, session provider หรือทุก API ของเว็บ

## ขอบเขตและผลตรวจ

- ฐานใหม่ 001–018 จำลอง auth.uid() ในเครื่อง ตรวจ 31 สิทธิ์อ่านรายคอลัมน์, INSERT 5 คอลัมน์และ DELETE 1 ตาราง รวม 37 จุด
- จำลอง SELECT เดิมบน users และ user_session_revocations พร้อม payments.id ตามข้อมูลบางส่วนจาก OPT-07.4 เหลือ 27 จุด เป็นจำนวนใน fixture เท่านั้น ประวัติ Hosted ที่เห็นเพียงสองรายการไม่เพียงพอให้อนุมานว่าขาด migration ใด ห้ามรัน 001–018 ทับฐานเดิม
- สิทธิ์เดิมที่กว้างกว่า matrix ต้องทบทวนแยก โดยเฉพาะ SELECT ทั้งตาราง users ตัวกู้เพิ่มเฉพาะสิ่งที่ขาด ไม่ถอนสิทธิ์เดิม
- OPT-07.6 accepts an optional UUID string for webhook_id. Invalid values (including numbers) return 422. Omission or a missing UUID uses the default analytics webhook. Database errors stop delivery.
- With P52 off the four weekly exact-count HEAD reads select only id. With P52 on the handler uses p52_weekly_counts. Neither path requires password_hash.
- OPT-07.7 replays 001–018 first, then tests 019 inside a rolled-back transaction and again with committed synthetic rows. 019 fills NULL names from UUIDs and adds a nullable updated_at for PUT. Existing names and timestamps stay intact. The 001 rename path still requires explicit event_type, supplied by POST.
- Run 019 transactionally. Before commit, check audit.sql for application_drift and roll back on failure. After commit keep both additive columns when reverting the app. Dropping either could lose edits. No grants change in 019.
- Only the disposable --weekly suite grants webhook SELECT/INSERT/UPDATE after permission checks. This does not authorize hosted writes. Set OPT077_PSQL to an absolute psql executable if the temporary server distribution lacks a client.
- The optional local suite uses the application handler and Supabase client against PostgREST on loopback. Session issuance and Discord delivery are simulated. It does not exercise a hosted gateway, Better Auth login or external delivery.

## การทดสอบและกู้คืน

จาก root ใช้ Node และ PostgreSQL 17 ที่มี uuid-ossp กับ pgcrypto ระบุ PGBIN เป็นโฟลเดอร์ bin หากไม่ได้อยู่ใน PATH

```powershell
$env:PGBIN = 'C:\Program Files\PostgreSQL\17\bin'
node supabase/opt075-qa/tests/local.mjs
# Optional P52 and P53 matrix. Put PostgREST 16.8 on PATH or set POSTGREST_BIN to the executable.
node supabase/opt075-qa/tests/local.mjs --weekly
```

ตัวทดสอบสร้าง cluster ใหม่ที่ 127.0.0.1 ใช้พอร์ตและรหัสผ่านสุ่ม ล้าง PG environment และยืนยัน data_directory ก่อนสร้างฐาน ทดสอบการปฏิเสธเมื่อไม่มี marker, เติมสิทธิ์, รันซ้ำ, ย้อนกลับ และจำลอง drift ห้ามใช้ไฟล์ใน tests กับฐานที่มีอยู่

1. DBA ใช้ psql -X กับ audit.sql เพื่ออ่าน metadata ใน read-only transaction ตรวจ ledger แยกจากโครงสร้างจริง ตรวจรายการ blocker, missing, table grants และ default privileges ด้วยตนเอง ไม่มี ledger ให้ถือว่ายังไม่ยืนยัน
2. DBA ต้องตรวจและรับรองฐานแยกก่อน marker opt075_isolated_qa ซึ่งต้องเป็น schema ที่ migration owner เป็นเจ้าของ ตัวกู้ไม่สร้าง marker ให้ และปฏิเสธเมื่อพบวัตถุ status หรือ fixture P1 ที่รู้จัก
3. recover.sql อยู่นอก migrations ปกติ ใช้ psql -X ใน session ใหม่ ค่าเริ่มต้นซ้อม GRANT แล้ว ROLLBACK บันทึกผล undo ที่ไม่ว่างครั้งแรกกับ target และ snapshot เดิมให้ครบก่อนอนุมัติ การตั้ง opt075_commit เป็น on จึงจะ commit รอบจริง ระหว่างซ้อมและใช้จริงต้องไม่มีการเปลี่ยนสิทธิ์อื่น
4. เมื่อถอยกลับ ปิด traffic เทียบ ACL ปัจจุบันกับหลังติดตั้งก่อน ใช้เฉพาะ REVOKE ... RESTRICT จาก delta เดิมใน transaction ของ target เดิม ตรวจ audit ซ้ำก่อน commit ถ้ามีสิทธิ์เปลี่ยนแทรกให้หยุดทบทวน ห้ามใช้ undo จากฐานอื่น
5. Backend ตรวจยอดอ้างอิงตรงกันทุก flag, admin denial และ audit compensation ต้องผ่านทั้งหมด Release owner ยืนยันไม่มีการผูกกับ Production หรือ P3.2 และไม่มี blocker ทั้งระดับ SQL กับ API จึงพิจารณาขั้นถัดไป
