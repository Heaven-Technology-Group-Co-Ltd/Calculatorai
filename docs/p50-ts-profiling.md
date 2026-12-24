# P5.0 โปรไฟล์ Backend TypeScript

ฐาน P3.2 ที่ 51a7076 ตรวจวันที่ 21 ธันวาคม 2026 บน Node 24.21.0 Windows โดยแยก worktree และจำกัดงานไว้ที่ logical CPU 0–3 ระดับ Idle ไม่มีการเปลี่ยน handler, schema, Worker หรือข้อมูลจริง

## ข้อเสนอ

รักษา TypeScript เป็นฐาน วัดผลการแก้ทีละเรื่องก่อนตัดสินใจลงทุนใน Rust งานแรกของทีม Auth คือแก้ข้อผิดพลาดของ sign-in ที่จำลองได้ ทีม Analytics ทดลองใช้ formatter ซ้ำได้แยกกันโดยไม่เปลี่ยนฐานข้อมูล เลื่อนการเปลี่ยน SQL และ cache จนกว่าจะมีผลบน QA แยกที่ยืนยันปริมาณข้อมูลจริง

```text
+-------------------- P5.0 local --------------------+
| NextRequest -> route export -> Supabase client     |
|                                  |                 |
|                          in-memory fetch recorder  |
| fixtures -> providers             |                |
|                     .wrangler/p50/matrix.md        |
+----------------------------------------------------+
  Production / P3.2 / P4.2   outside the request path
```

## ขอบเขตและวิธีอ่าน

พบ 40 route modules ใน src/app/api และ 62 method exports ผ่าน import.meta.glob เรียก handler โดยตรง รวมการอ่าน response body ไม่รวม cold boot, proxy, TLS, Worker, การเดินทางข้าม region หรือ SQL จริง จากสามรอบได้ 52 เส้นทางตัวอย่างที่ตอบ 2xx และ 10 แบบที่ตอบ 404 ตามที่ทดสอบ ได้แก่ fallback 7 methods และ PATCH/PUT/DELETE ที่ get-session จำนวนนี้ไม่ใช่การไล่ครบทุก URL ย่อยหรือทุกสถานะของระบบ

แต่ละรอบใช้ครั้งแรกแยกจาก warm 30 ครั้งต่อ method รายงานมัธยฐานของ p50 และ p95 แบบ nearest rank ของสามรอบ ใช้ข้อมูลขนาดเล็กเป็นฐาน รวมการสร้าง JSON จำลองใน transport ทดสอบความไวต่อ I/O อีก 3 ครั้งต่อ method ด้วย timer ที่ขอ 10 ms ต่อ fetch ซึ่ง Windows ใช้จริงประมาณ 15 ms ในหลายตัวอย่าง ห้ามแปลงเป็นเวลา DB จริง เครื่องหมาย + ใน matrix หมายถึง fetch ซ้อนเวลากัน ส่วนลูกศรแยกช่วงที่ไม่ซ้อนกัน กลุ่มซ้อนเวลาอาจมีการพึ่งพากันบางส่วน

ใช้ client Supabase จริงกับ fetch จำลองทั้งหมด รวม rate limit, admin gate, audit และ session revocation ใช้ session จำลองสำหรับ app handlers และแทน Stripe, mail, log delivery, bcrypt ด้วย fixtures ในการวัดเส้นทาง Better Auth ใช้ handler จริงที่ get-session และ sign-out แบบไม่มี session จริง การทดสอบ webhook เลือก payment_intent.payment_failed และ checkout เลือกกรณีซื้อใหม่ ไม่รวม OAuth, invoice settlement, managed portal, provider retries หรือ network ภายนอก ใช้ scheduled source เฉพาะ status การทดสอบไม่แตะ Worker lab ของ P3.2

## หลักฐานสำคัญ

| เส้นทาง | p50 ฐาน ms | p95 ฐาน ms | p50 เมื่อหน่วง fetch ms | p50 ข้อมูลเพิ่ม ms |
|---|---:|---:|---:|---:|
| POST analytics/report | 0.846 | 1.519 | 182.994 | 3.235 |
| GET analytics/formulas | 0.441 | 0.777 | 45.617 | 44.244 |
| GET analytics/funnel | 0.421 | 0.923 | 76.740 | 2.650 |
| GET analytics/sessions | 0.319 | 0.491 | 45.676 | 2.362 |
| GET analytics/traffic | 0.230 | 0.499 | 46.034 | 1.131 |
| GET stats | 0.412 | 0.640 | 46.087 | 11.471 |
| GET finance/revenue | 0.241 | 0.453 | 45.681 | 1.812 |
| GET users/[id] | 0.259 | 0.531 | 91.463 | – |
| POST auth/register | 0.379 | 0.576 | 91.887 | – |

ข้อมูลเพิ่มใช้ 9 ครั้งต่อรอบ คืน 1,000 แถวต่อการอ่าน page_views หรือ formula_usage และ 3,000 payments แบ่งหน้า 1,000 แถว ปิดท้ายด้วยหน้าเปล่า ผู้ใช้และตารางอื่นใช้ fixture เดิม ขนาดที่คืนเป็นการทดลองเพิ่มภาระฝั่งแอป ไม่จำลองตัวกรอง SQL ทุกเงื่อนไข

- **ความถูกต้องก่อนความเร็ว** การทดสอบแยก POST auth/sign-in/email ด้วย email_verified=false และ is_banned=false ผ่านสอง rate limit RPC และอ่าน users จากนั้นพบ HTTP 500 แทน 403 พร้อม headers.forEach is not a function ที่ mergeResponseHeaders ใน better-auth 1.7.29 ตรวจสัญญาการคืน APIError ของ hooks.before ใน src/lib/auth.ts ต่อ ไม่ได้ยืนยันว่าเกิดบน Production ไม่จัด error นี้เป็นตัวอย่างคำขอสำเร็จ
- **CPU** ใน src/app/api/analytics/formulas/route.ts มี toLocaleDateString ต่อแถว การทดลองแยก 11 คู่ที่ 1,000 ค่าได้มัธยฐาน 40.608 ms เทียบกับ 0.704 ms เมื่อใช้ Intl.DateTimeFormat ซ้ำ ได้ weekday เหมือนกันทุกค่า ตัวเลขเป็นเฉพาะส่วนจัดรูปแบบ ต้องตรวจ timezone และขอบวันก่อนใช้จริง
- **งานรอต่อเนื่อง** POST analytics/report มี 13 fetch ใน 12 ช่วง รวมการอ่านรายงาน 7 ครั้งต่อเนื่องและการส่ง webhook แบบรอผล ไม่มี timeout ที่จุดส่งใน route ชุดทดสอบส่งไปยัง transport ในหน่วยความจำเท่านั้น
- **ภาระร่วม** 33 method มี consume_rate_limit ตามด้วย user_session_revocations และ users พร้อมกัน ก่อนงานธุรกิจ อย่าตัดสิทธิ์หรือ cache ผล admin ข้ามคำขอเพื่อให้กราฟดีขึ้น
- **ต้นทุนแฝง** GET stats มี 11 fetch รวม guard ในตัวอย่างเล็ก แม้ทำพร้อมกันหลายรายการ payments เพิ่มจาก 1 เป็น 4 fetch เมื่อมี 3,000 แถวใน stats และ finance/revenue ทั้งสองใช้ src/lib/finance/payment-revenue.ts ยังไม่มีข้อมูลบิลหรือ query plan จริง

## งานที่ควรทดลองและเจ้าของ

| ลำดับ | เจ้าของและ API | การทดลองและเงื่อนไขผ่าน |
|---|---|---|
| 0 | Auth ดูแล sign-in/email, session และ admin-check | ทำให้ diagnostic ได้ 403 ตรวจ banned, verified, invalid credentials และ rate limit ครบ ห้ามลดการตรวจสิทธิ์ |
| 1 | Analytics ดูแล formulas | ใช้ formatter ซ้ำโดยคง locale และ timezone เทียบผลทุกวันและจุดข้ามเที่ยงคืน เป้าลด p95 ที่ 1,000 แถวอย่างน้อย 30% ทั้งสามรอบ |
| 2 | Analytics ดูแล report, funnel, sessions, traffic | เปรียบเทียบ bounded concurrency กับ aggregate RPC ก่อนเพิ่ม queue เป้าลดช่วงรอ report เหลือไม่เกิน 7 และ p95 ลง 25% โดย audit มาก่อนส่งเสมอ ต้องป้องกันส่งซ้ำเมื่อ retry |
| 3 | Data ดูแล stats และ finance/revenue | เปรียบเทียบการรวมยอดที่ DB กับแบ่งหน้าเดิม ตรวจช่วงเวลา สกุลเงิน refund และเศษเซนต์ เป้าคงจำนวน RPC อ่านรายได้ที่ 1 แม้เพิ่มแถว ต้องวัด DB CPU และ bytes ด้วย |
| 4 | Admin ดูแล users และ users/[id] | ตรวจ paid filter ที่ดึงรายการ ID และการอ่านรายละเอียด 4 ช่วงหลัง guard รวมการนับและ top formula ฝั่ง DB เมื่อเหมาะสม ทดสอบ pagination และผู้ใช้ที่ไม่มี subscription |
| 5 | Identity ดูแล register, forgot-password, reset-password, verify | วัด session, token, SMTP และ bcrypt แยกกัน bcrypt cost 12 ที่วัดแยก 5 ครั้งมีมัธยฐาน 246 ms บนเครื่องนี้ คง cost และการป้องกัน enumeration พิจารณา outbox ถ้าส่งเมลเป็นตัวหลัก |
| 6 | Billing ดูแล payments ทั้งสาม route และ finance invoices/refunds/subscriptions | แยก Stripe time, claim และการบันทึก ตรวจ retry ซ้ำและยอดเงินก่อนลดรอบเขียน คง audit และ idempotency |
| 7 | Admin ดูแล control, settings, webhooks, ban/unban, plan, message, sessions, impersonate และ profile PUT | วัดเวลา guard กับ audit แยกจาก mutation คงลำดับ revoke และการตรวจสิทธิ์ ตรวจ timeout ของ webhook โดยไม่ retry แบบซ้ำซ้อน |
| 8 | Core ดูแล history, history/[id], page-views, health, status, status/history และ fallback | วัด history ด้วยข้อมูลตามผู้ใช้จริงบน QA ตรวจ index และ pagination ก่อนแก้ แยก cache miss ของ status_p2_read และ status_p2_history ออกจาก warm hit ไม่สรุปค่า edge จากเครื่องนี้ |

```mermaid
graph LR
  A[Reproduce in isolation] --> B[Verify contract and authorization]
  B --> C[Compare baseline and candidate]
  C --> D{Three valid matched trials}
  D -->|Yes| E[Review QA latency and cost]
  D -->|No| F[Keep baseline]
  E --> G{Meet target without regression}
  G -->|Yes| H[Request rollout decision]
  G -->|No| F
```

สำหรับงานที่ไม่ได้ระบุเป้าเฉพาะ ให้ทดสอบที่โหลด ข้อมูล และ region เดียวกัน 3 รอบบน QA แยกหลังการทดสอบเดิมสิ้นสุด ตั้งเป้าลด p95 หรือ CPU ต่อคำขอสำเร็จอย่างน้อย 20% โดย p99 ไม่เพิ่มเกิน 5% ไม่มี error เพิ่ม และผลลัพธ์กับสิทธิ์ตรงกัน เก็บจำนวน RPC, DB time, response bytes และค่าใช้จ่ายต่อหนึ่งล้านคำขอจริงก่อนตัดสินใจ ทีม Platform ดูแลการประเมินและ rollback แยกแต่ละการทดลองด้วย branch หรือ flag กลับไปใช้เส้นทางเดิมได้ทันที P5.0 ไม่มีการ deploy

## ทำซ้ำใน worktree แยก

ใช้ pnpm install --frozen-lockfile ตาม lockfile ไม่คัดลอก .env หรือข้อมูลจริง เก็บ raw evidence และ matrix ไว้เฉพาะใน .wrangler/p50/

```powershell
foreach ($trial in 1..3) {
  pnpm exec vitest run --config scripts/p50/vitest.config.mjs
  if ($LASTEXITCODE) { throw "Profile failed" }
  Copy-Item .wrangler/p50/profile.json ".wrangler/p50/run$trial.json"
}
node scripts/p50/summarize.mjs
node scripts/p50/tests/cpu.mjs
```

## P5.0.1 ผลตรวจซ้ำของ sign-in

ที่ฐาน P5.0 (`4ce62e1`) การทดสอบด้านล่างได้ 500 แทน 403 เพราะ hook คืน `APIError` เป็นค่าปกติ Better Auth 1.7.29 จึงอ่าน `result.headers` แล้วเรียก `forEach` ไม่สำเร็จ เส้นทางปฏิเสธด้วย 429 มีอาการเดียวกัน

บน `fix/p5-0-1-better-auth-403` ใช้ `createAuthMiddleware` และโยนข้อผิดพลาดที่ guard คืนมาให้ Better Auth แปลงเป็น HTTP response ผู้ใช้ที่ผ่าน guard ยังต้องตรวจรหัสผ่านตามเดิม ข้อความ `USER_BANNED` และ `EMAIL_UNVERIFIED` ตรงกับที่ LoginClient อ่าน

เดิม unit test ตรวจเพียงค่าที่คืนจาก guard และชุดทดสอบ login แบบ in-memory ไม่ได้ติดตั้ง hook นี้ ตอนนี้ทั้ง flow และ route ทดสอบผ่าน middleware จริง ชุด `credential-http.test.ts` จำลองเฉพาะการติดต่อฐานข้อมูลและตรวจว่าไม่มีการตั้ง cookie เมื่อปฏิเสธคำขอ

ทีม Auth ควรรัน `pnpm exec vitest run credential-http auth-flow auth-credentials-guard` ทุกครั้งที่อัปเกรด Better Auth และตรวจซ้ำบน QA แยกก่อน rollout หากสถานะ ข้อความ หรือ session เปลี่ยนโดยไม่คาดหมายให้ระงับการนำขึ้นระบบ ผลชุดนี้มาจากเครื่องทดสอบเท่านั้น

ใช้คำสั่งเดิมของ P5.0 เพื่อตรวจว่ากรณีอีเมลยังไม่ยืนยันได้ 403

```powershell
$env:P50_AUTH_CHECK="1"
try { pnpm exec vitest run --config scripts/p50/vitest.config.mjs }
finally { Remove-Item Env:P50_AUTH_CHECK }
```
