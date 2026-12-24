# P3 · คู่มือ Canary และ Rollback สำหรับ GET /api/status

**HOLD ที่ 0%** เตรียมและซ้อมบนเครื่องกับ QA เท่านั้น ไม่มีการต่อสวิตช์เข้า route จริง ไม่มีการส่ง traffic ไป Production การเปิดใช้ต้องผ่านการอนุมัติแยก ห้ามใช้ branch นี้ deploy โดยตรง

```text
+------------------+    +-----------------------+
| Trusted cohort   | -> | GET /api/status only  |
+------------------+    +-----------+-----------+
                         |                     |
                  origin reader         cached reader
                         |                     |
                         +--- same snapshot ---+
                                    ^
                              single writer
```

```mermaid
graph TD
    A[QA parity and rollback drill] --> B{Preflight and approval}
    B -->|Missing| H[Hold at zero]
    B -->|Pass| C[1 then 5 then 25 then 100 percent]
    C --> D{Closed windows and safety}
    D -->|Insufficient| E[Freeze current share]
    D -->|Breach| F[Restore origin reader and check writer]
    D -->|Pass| G[Require operator review before next step]
```

## ขอบเขตและทางเลือก

| ทางเลือก | ต้นทุนและความเสี่ยง | การย้อนกลับ |
|---|---|---|
| รุ่นเดิมบน Production | GET ทำ probe และเขียนประวัติ ถ้าส่งซ้ำจะเพิ่มงานและเสี่ยงเขียนซ้ำ | เก็บไว้ขณะรอ ห้ามใช้เป็น control คู่กับ scheduled writer |
| อ่าน snapshot ตรง | หนึ่ง RPC ต่อคำขอ ฐานมีปัญหาแล้วอ่านไม่ได้ | ใช้เป็น fallback เมื่อยืนยันความจุฐานที่ 100% แล้ว |
| อ่าน snapshot ผ่าน cache P2 | ลด RPC แต่ cache แยกตาม instance และอาจเห็นสถานะเก่าถึง 10 วินาที | เลือก origin สำหรับทุก bucket โดยคง writer เดิม |
| แบ่งทั้ง Worker | ครอบคลุมเส้นทางอื่นและอาจเรียก GET รุ่นที่เขียนข้อมูล | ตัดออกจากการทดลองนี้ |

การเทียบ origin กับ cached แยกผลของ cache เท่านั้น ทั้งคู่ใช้ parser และ schema เดียวกัน จึงป้องกันความเสียหายจาก schema ผิดหรือ DB ล่มร่วมกันไม่ได้ เมื่ออ่านไม่ได้ให้แสดงสถานะไม่พร้อมใช้งานและเปิด incident ห้ามกลับไปเขียนผ่าน GET อัตโนมัติ

## ก่อนเปิด 1%

1. SRE บันทึก version, binding, triggers, revision ของ control และ candidate พร้อมตรวจ URL และ keyword จริงกับเจ้าของ monitor ยืนยันว่า rollback artifact ใช้ origin แบบอ่านอย่างเดียว ห้ามใช้ SQL, token, config หรือ Worker ของ QA กับ Production
2. DBA ตรวจ schema แบบ additive, สิทธิ์อ่านอย่างเดียว, idempotency ต่อ UTC slot, retention, ความจุ RPC และ shadow 24 ชั่วโมงโดยไม่เขียนประวัติจริง ต้องมีหลักฐานว่า writer มีเพียงหนึ่งตัวระหว่างเปลี่ยนผ่าน ปิด inline write และรอคำขอเก่าจบก่อนเปิด scheduler ที่ถือ lease ได้ ตรวจ slot สุดท้ายและการส่งต่อให้เสร็จก่อนปล่อย reader
3. Web เตรียม release แยกสำหรับ GET เส้นทางนี้หลัง guard เดิม ใช้ cohortBucket จาก ID สุ่มคงที่ที่ระบบรับรอง ห้ามใช้ IP หรือรับน้ำหนักจาก header ของผู้ใช้ ID ว่างอ่าน origin คง bucket เดิมทุกขั้น เลือก selectReader แล้วส่งค่าเป็น argument ที่สี่ของ snapshotResponse เฉพาะโหมด scheduled ห้ามส่ง request ซ้ำไป GET รุ่นเดิม
4. เทียบ status, maintenance, checks, stats, freshness เมื่อ observedAt ตรงกัน กรณีคนละ slot ตรวจลำดับและเวลาซ้ำหลัง TTL หมด ห้ามนับเป็น parity ผ่านโดยอัตโนมัติ ต้องทดสอบ keyword, outage, ข้อมูลหมดอายุ, schema ผิด และสวิตช์ที่ edge จริงในระบบแยกก่อนเปิดจริง
5. SRE ตรวจ [เกณฑ์ RFC](core-latency-rust-strategy.md) รายภูมิภาค 7 วัน HTTP สำเร็จและความสด ≥99.9% แยกกัน p50 ≤300 ms, p95 <500 ms ที่ ≥1,000 ตัวอย่าง, p99 ≤1,000 ms ที่ ≥10,000 ตัวอย่าง ตรวจ login/history/checkout ไม่ช้าลงเกิน 5% และต้นทุนต่อหนึ่งล้านคำขอ ตั้ง prerequisitesMet เป็นจริงเฉพาะเมื่อมีหลักฐานและผู้รับผิดชอบอนุมัติครบ

## เครื่องมือตรวจหลักฐานแบบออฟไลน์

Node 24 ที่ repo root ใช้ `Get-Content -Raw .wrangler/p3/evidence.json | node scripts/p3/review.mjs` ตรวจ JSON จากระบบวัดภายใน เครื่องมือไม่มีสิทธิ์สั่ง deploy และอ่านเวลาปัจจุบันจากเครื่อง

- signals ต้องมี boolean ครบ singleWriter, parity, falseGreen, accessViolation, duplicateCharge สัญญาณหายหรือผิดเงื่อนไขให้ rollback ทันที ที่ 0% ให้คงไว้และตรวจเหตุ
- metrics มี stage (0/1/5/25/100), started (Unix ms ตอนเข้า stage), candidateRequests (ยอดสะสมในขั้นนั้น), prerequisitesMet และ windows สองช่วงล่าสุดเรียงเก่าไปใหม่ ปิดตรง UTC ทุก 5 นาที แต่ละช่วงมี end (Unix ms), p95 (ms ของ candidate), candidate และ control ซึ่งต่างมี requests และ failures รวม timeout
- ที่ 0% ใช้ paired replay บน staging ประกอบคำขออนุมัติเท่านั้น ที่ 100% แยกเทียบกับ control ที่บันทึกก่อนตัดครบ ระบุข้อจำกัดของการเทียบข้ามเวลา ตรวจ SLO จริงต่อเนื่อง หากไม่มี reference ให้ hold และ SRE ตรวจทันที
- ขั้นละ ≥30 นาที และ ≥1,000 คำขอ candidate ทั้งสองช่วงต้องมี ≥100 คำขอต่อกลุ่ม หากข้อมูลน้อยให้คงสัดส่วน ขยายช่วงสังเกต ห้ามปรับความถี่ UptimeRobot
- p95 >500 ms หรือ failure rate สูงกว่า control เกิน 0.2 จุดเปอร์เซ็นต์ สองช่วงติดกันให้ rollback หนึ่งช่วงให้ hold ค่า 500 พอดียังไม่ผ่านเป้าหมาย
- exit 0 เสนอขั้นถัดไปให้คนตรวจ, 1 คงเดิม, 2 คืน origin, 3 อ่านไฟล์ไม่ได้ให้หยุดและแจ้ง SRE เครื่องมือไม่ได้ตรวจที่มาของ telemetry หรือสั่งสลับเอง

## ซ้อมและคืนบริการ

- รัน `pnpm exec vitest run src/lib/status/tests src/app/api/status/scheduled.test.ts` เพิ่ม P3_QA_DRILL=1 และ P3_QA_PUBLISHABLE_KEY จาก secret store ของ QA เฉพาะ process เพื่อซ้อมกับ RPC จริง จำกัดปลายทางที่ status_p2_read ของ QA และปฏิเสธ redirect หากชนรอยต่อ slot ให้เทียบ observedAt ก่อนวินิจฉัย
- ซ้อม 20 ธ.ค. 2026 บนเครื่อง 0 → 1 → 5 → 25 → 100 → 0 สำหรับ bucket 0 อ่าน QA จริงและจำลอง parity ผิด เวลาจากสัญญาณถึงได้ข้อมูลสดจาก origin รอบสุดท้าย 164.43 ms ยังไม่มีหลักฐาน propagation ที่ edge หรือเวลาตรวจพบเหตุ
- เมื่อหยุดจริง SRE บันทึกเวลาและสัดส่วนล่าสุด ระงับการเพิ่ม traffic ตั้งส่วนแบ่ง cached เป็น 0 ผ่านสวิตช์ที่ผ่านการทดสอบ ภายใน 5 นาทีต้องยืนยันทุก region ว่ากลับ origin แล้ว ตรวจ keyword, age, 5xx, p95, ประวัติและจำนวนแถวต่อ slot ตลอดสองหน้าต่างถัดไป หากเกินเวลาให้ยกระดับ incident
- กรณี writer ผิดปกติ ให้ DBA หยุด scheduler ยืนยันงานค้างสิ้นสุดและ lease หมด ตรวจ slot ล่าสุดและ duplicate ก่อนเปิด writer สำรองเพียงตัวเดียว คง schema ไว้ ห้าม restore ฐานทั้งก้อน หากสิทธิ์หรือยอดเงินผิดให้หยุดเส้นทางที่เกี่ยวข้องและส่งต่อเจ้าของระบบทันที
- P4 ทดลอง Rust ได้หลังมี baseline ที่ผ่านเกณฑ์แล้ว เปรียบเทียบภูมิภาค ปริมาณ cache miss ความสด ต้นทุน และการย้อนกลับแบบเดียวกัน
