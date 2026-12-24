# P0 | CalculatorAI Core Services — 20 ธันวาคม 2026

**เริ่ม P0 แล้ว เปิดให้เตรียม P1 เฉพาะงานวัดผล** ข้อมูลสนับสนุนว่า Core Services วัด `/api/status` ด้วยความมั่นใจสูง ยังไม่มีหลักฐานว่า login, history หรือ checkout ใช้เวลา 4 วินาที ห้ามใช้ค่านี้อนุมัติการย้าย Rust หรือเปลี่ยนฐานข้อมูล

## หลักฐานปลายทางและเวอร์ชัน

- [Core Services](https://stats.uptimerobot.com/yXrtOQbV1R/804885438) เป็น Keyword monitor รอบ 5 นาที region ที่รายงานคือ na ช่วงกราฟ 18 ธ.ค. 11:30 ถึง 20 ธ.ค. 11:27 UTC มี 308 จุด ส่วนสถิติแสดง 852 requests เฉลี่ย 4,047 ms ต่ำสุด 2,606 สูงสุด 15,197 ไม่ทราบวิธีจับคู่จุดกับคำขอรายตัว
- เทียบเวลา UTC วันที่ 20 ธ.ค. ช่วง [10:30, 11:30) จาก Cloudflare HTTP Adaptive Groups ที่ host ตรงและ user agent มี UptimeRobot กับเวลาบนกราฟ จับคู่แบบหนึ่งต่อหนึ่งภายในนาทีเดียวก่อน ค่อยตรวจคู่ที่เหลือภายใน ±1 นาที Core ตรงกับ `/api/status` 11/12 คู่ตรงนาที อีกคู่ edge 11:06 กับกราฟ 11:07 ส่วน [App Runtime](https://stats.uptimerobot.com/yXrtOQbV1R/804885448) ตรงกับ `/api/health` 11/11 คู่ ไม่มีคู่ตรงนาทีเมื่อสลับเส้นทาง
- การจับเวลาและ user agent ไม่ยืนยันการตั้งค่าในบัญชี URL สาธารณะเป็น null ต้องตรวจ path สุดท้ายหลัง redirect, keyword และเงื่อนไขตรง/ไม่ตรง, timeout, retry และตำแหน่งตรวจจากการตั้งค่าจริงก่อนสลับเส้นทาง ห้ามส่ง token หรือ URL ที่มีความลับ
- [Production job](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/actions/runs/50476601615/job/155749646485) บันทึก Version ID ตรงกับ Worker ที่รับ traffic 100% สำหรับ calculatorai.click เมื่ออ่านข้อมูลวันที่ 20 ธ.ค. เริ่มใช้ [dd232e2](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/commit/dd232e297f3f5cdc635524df468f905b6af3ed07) วันที่ 19 ธ.ค. 10:33:25 UTC ทั้งกราฟ 48 ชั่วโมงและตาราง 7 วันคร่อมการ deploy จึงใช้เป็นบริบทเท่านั้น

## ค่าฐานของ probe ใน 7 วัน UTC ที่ปิดแล้ว

อ่าน [history 7d](https://calculatorai.click/api/status/history?range=7d) วันที่ 20 ธ.ค. 2026 ใช้เฉพาะ series ในช่วง [13 ธ.ค. 00:00, 20 ธ.ค. 00:00) UTC ค่าเฉลี่ยหน่วย ms แต่ละบริการมีจำนวนตัวอย่างเท่ากันในแต่ละวัน ค่าเฉลี่ยรวมถ่วงน้ำหนักด้วยจำนวนตรวจ ค่ารายวันผ่านการปัดเศษแล้ว

| ธ.ค. | ครั้งต่อบริการ | Supabase | Stripe | Email | ตรวจไม่ผ่าน DB / Stripe |
|---|---:|---:|---:|---:|---:|
| 13 | 280 | 658 | 128 | 17 | 0 / 0 |
| 14 | 280 | 612 | 165 | 34 | 0 / 0 |
| 15 | 280 | 578 | 170 | 39 | 0 / 0 |
| 16 | 280 | 547 | 171 | 31 | 0 / 0 |
| 17 | 285 | 614 | 162 | 32 | 1 / 1 |
| 18 | 282 | 588 | 150 | 30 | 2 / 0 |
| 19 | 285 | 651 | 139 | 28 | 0 / 0 |
| รวม | 1,972 | ≈607 | ≈155 | ≈30 | 3 / 1 |

Email และ runtime ไม่มีผลตรวจล้มเหลวในตาราง ค่า runtime 0 ms เป็นการตรวจใน process จำนวนครั้งตรวจไม่ผ่านบอกจำนวนตัวอย่าง ไม่ระบุจำนวนเหตุขัดข้องแยกกัน ห้ามบวกค่าเฉลี่ยเหล่านี้หรือหักออกจาก 4,047 ms เพื่อคำนวณเวลาของ TypeScript

## ข้อค้นพบจากการทบทวน RFC เรียงตามความเสี่ยง

1. **ขวางการตัดสินใจเรื่อง performance** [RFC เกณฑ์ตัวอย่าง](core-latency-rust-strategy.md#L100) ต้องการ 10,000 คำขอต่อกลุ่มสำหรับ p99 แต่รอบ 5 นาทีให้เพียง 2,016 รอบตามกำหนดใน 7 วัน ก่อนแบ่ง region หรือ canary ที่ 1% คาดเพียง 20 รอบต่อสัปดาห์ ห้ามเร่ง monitor หรือรอครบ 1,000 แบบไม่กำหนดปลายทาง ให้ทดสอบโหลดใน staging แยก แล้วทบทวนขนาดตัวอย่างจริงก่อนอนุมัติ canary หากไม่พอคงสถานะยังสรุปไม่ได้
2. **ขอบเวลาคลาดเคลื่อน** [history บรรทัด 64–112](../src/app/api/status/history/route.ts#L64-L112) สร้างกราฟตามจำนวน bucket ที่ปิดแล้ว แต่ summary รวมทุกแถวจาก [SQL ที่มีเพียงขอบล่าง](../supabase/migrations/007_health_history.sql#L19-L30) ตอนอ่านพบ 2,111 เทียบกับ 1,972 ต่าง 139 ตัวอย่างต่อบริการ เพิ่มกรณีทดสอบขอบเวลาและตกลงนิยาม rolling กับ complete bucket ก่อนเปลี่ยน contract
3. **เปรียบเทียบ cache ผิดกลุ่มได้** [status บรรทัด 211–250](../src/app/api/status/route.ts#L211-L250) อ่าน maintenance ก่อน cache และอาจ prune, ตรวจขนาน, insert และอ่านสถิติในคำขอเดียว การเรียกห่าง 5 นาทีเกิน TTL 30 วินาที แต่คำขออื่นอาจเติม cache ก่อน จึงระบุ hit/miss หรือ cold start จากรอบตรวจไม่ได้
4. **ข้อมูลผู้ใช้ยังไม่พอ** ตรวจการกระจาย HTTP status จาก Cloudflare รายวัน พบจำนวนคำขอน้อยเกินไปสำหรับ [login](../src/components/login/LoginClient.tsx#L104) และ [history](../src/lib/calculator-history-store.ts#L121) ไม่พบกลุ่มของ [checkout และ portal ซึ่งใช้ path เดียวกัน](../src/components/purchase/PurchaseClient.tsx#L97-L114) ในผลรวมนี้ ไม่ตีความว่าไม่มีผู้ใช้หรือไม่มีปัญหา ไม่มีการสร้างธุรกรรมทดสอบจริง

## ส่งต่องานวัดผล

```text
  UptimeRobot UTC        Cloudflare edge        Worker
  minute + monitor  -->  path + colo + code --> version + duration
                                                   |
                                    cache / DB / probe / write
```

```mermaid
graph LR
    A[Match monitor] --> B[Validate configuration]
    B --> C[Collect matched timing]
    C --> D{Enough samples}
    D -->|No| E[Report gaps and hold rollout]
    D -->|Yes| F[Compare network, DB and CPU]
```

| ผู้รับผิดชอบที่เสนอ | งานและเกณฑ์ผ่าน |
|---|---|
| SRE | ยืนยันค่าตั้ง monitor แยก edge colo จากที่ตั้งผู้ใช้ เก็บช่วงหลัง deploy ต่อเนื่อง 7 วัน ถ้า version เปลี่ยนให้แยกช่วง เริ่มวันเต็มแรก 20 ธ.ค. 00:00 UTC และทบทวนหลัง 27 ธ.ค. 00:00 UTC |
| Web + SRE | Cloudflare ที่เชื่อมอยู่ไม่ให้ query ค่าเฉลี่ยและ p95 ของ edge TTFB ตรวจแหล่ง timing ที่มีสิทธิ์ หรือเตรียม P1 วัดเฉพาะเวลาโดยแยก process cold, snapshot hit, stats hit, maintenance และ probe รายตัว เทียบ trace ช้าและเร็วของรุ่นเดียวกัน ห้ามเก็บ request body หรือ cookie |
| Backend + DBA | เริ่มด้วยการวัดและตรวจ SQL เดิม ต้นทุนต่ำและย้อนกลับด้วยการปิด telemetry หากงาน DB ต่อเนื่องครองเวลาให้ลอง aggregate ก่อนเพิ่ม scheduler ซึ่งต้องดูแล writer และ stale state หาก CPU ครองเวลาจึงเปรียบเทียบ Rust ภายใต้ทรัพยากรเท่ากัน |

วิธีตรวจซ้ำ ใช้ Cloudflare GraphQL `httpRequestsAdaptiveGroups` แยกช่วง UTC รายวันแบบรวมต้นไม่รวมปลาย กรอง host และห้า path ข้างต้น แยกตาม path และ HTTP status ตรวจ avg(sampleInterval) ก่อนรวม บางกลุ่มมีค่าสูงกว่า 1 จึงเป็นค่าประมาณ สำหรับการจับคู่เวลาให้ใช้ datetimeMinute และ coloCode กับตัวกรอง user agent ข้างต้น แยกชุดจากข้อมูลผู้ใช้ อ่าน series ซ้ำจาก endpoint ประวัติโดยยึดวัน UTC เดิมจากช่วง 30d เมื่อ 7d เลื่อนไปแล้ว

**คำตัดสิน** แก้เกณฑ์ปริมาณตัวอย่างก่อน rollout เปิดงานเตรียม telemetry ได้ คง P0 เปิดจนตรวจการตั้งค่าและแยกข้อมูลหลัง deploy ได้ ไม่มีการเปิด collector, เปลี่ยน monitor หรือ deploy จากสาขานี้
