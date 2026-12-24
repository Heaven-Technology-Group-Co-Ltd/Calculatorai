# P1 | /api/status — แยกเวลารายคำขอ

**ข้อสรุป ณ 20 ธ.ค. 2026** พบการรอ I/O หลายช่วงต่อเนื่องในเครื่องทดลอง การคำนวณสถิติใช้ไม่ถึง 2 ms ในสองรอบที่อ่าน 1,000 แถว ยังระบุส่วนประกอบของค่าเฉลี่ย 4,047 ms จาก [P0](p0-core-baseline.md) ไม่ได้ ตัวเลขนั้นมาจากคนละสถานที่และช่วงเวลา

## หลักฐานแยกตามสภาพแวดล้อม

### Production เวอร์ชันเดิมจากเครื่องเดียว ผ่าน HTTPS

วัด GET ปกติสองคู่ด้วย curl แต่ละคำขอใช้การเชื่อมต่อใหม่ ค่าในตารางเป็น ms เวลานอก handler โดยประมาณเท่ากับเวลารวมลบ totalLatencyMs เดิม ซึ่งหยุดจับเวลาก่อนสร้าง JSON

| UTC | ลำดับ | รวม | totalLatencyMs | ส่วนต่าง | DB / Stripe / Email ใน body |
|---|---|---:|---:|---:|---|
| 11:59:06 | 1 | 1,999 | 1,907 | 92 | 253 / 427 / 320 |
| 11:59:06 | 2 | 81 | 0 | 81 | 253 / 427 / 320 |
| 12:01:56 | 1 | 2,198 | 2,084 | 114 | 295 / 373 / 838 |
| 12:01:56 | 2 | 91 | 0 | 91 | 295 / 373 / 838 |

รอบแรกของแต่ละคู่ใช้เวลาราว 95% ภายใน handler รอบถัดมาคืนค่า probe เดิมได้แม้เวลาทำงานต่ำกว่าความละเอียดของนาฬิกา จึงห้ามใช้ latency ใน body แทนเวลารอของคำขอนั้นโดยตรง ตัวเลขเหล่านี้ไม่ใช่คำขอจาก UptimeRobot

### Local Node ผ่าน Vitest แบบอ่านอย่างเดียว

เปิด STATUS_TIMING ใน process ใหม่สองรอบ ใช้ client จริงเพื่ออ่าน maintenance, Supabase, Stripe, Email และประวัติ 1,000 แถว แทน RPC prune และ insert ด้วยการตอบทันทีเฉพาะการทดลอง ห้ามนำเวลาเขียนจำลองไปประเมิน production ค่าในตารางเป็น ms

| ช่วง | รอบ A | รอบ B |
|---|---:|---:|
| Client | 2.49 | 2.48 |
| Maintenance | 602.76 | 315.22 |
| Probes ทั้งกลุ่ม | 915.88 | 484.47 |
| ↳ DB | 382.28 | 308.00 |
| ↳ Stripe | 492.78 | 484.02 |
| ↳ Email | 915.42 | 391.05 |
| อ่านสถิติ | 414.42 | 239.51 |
| คำนวณสถิติ | 1.39 | 1.42 |
| JSON | 0.83 | 0.83 |
| Handler รวม | 1,938.39 | 1,044.57 |
| Handler รอบถัดมาที่ snapshot_hit | 0.34 | 0.35 |

Email จบช้าที่สุดในกลุ่มรอบ A ส่วน Stripe จบช้าที่สุดในรอบ B การปรับ query DB ที่อยู่ในกลุ่มขนานเพียงตัวเดียวจึงอาจไม่ลดเวลากลุ่ม ต้องแยก maintenance และ stats_read ที่รอตามลำดับด้วย

## วิธีวัดซ้ำบน staging ที่แยกฐานข้อมูลแล้ว

เปิดตัวแปรฝั่ง server `STATUS_TIMING=1` เฉพาะสภาพแวดล้อมทดสอบที่จำกัดการเข้าถึงและเริ่ม process ใหม่ ปิดโดยลบตัวแปรแล้วเริ่มใหม่ ไม่มีการตั้งค่าผ่าน query หรือ request header เมื่อเปิด ทุกคนที่เข้าถึง route จะเห็นเวลาผ่าน Server-Timing ไม่มีข้อมูลดังกล่าวเพิ่มใน JSON

**ข้อควรระวัง** GET ปกติอาจล้างและเขียน health_checks ใช้ข้อมูล staging แยกจาก production ตรวจค่า configuration ก่อนทดลอง คำสั่งต่อไปนี้สำหรับเซิร์ฟเวอร์ทดสอบบนเครื่องที่เปิดไว้แล้ว

```powershell
curl.exe -sS -D - -o NUL -w 'dns=%{time_namelookup} tcp=%{time_connect} tls=%{time_appconnect} ttfb=%{time_starttransfer} total=%{time_total}\n' http://localhost:3000/api/status |
  Select-String '^(HTTP/|Server-Timing:|dns=)'
```

ค่า curl เป็นวินาทีสะสมตั้งแต่เริ่ม ส่วน Server-Timing เป็น ms จับคู่จาก response เดียวกัน เก็บเวลา UTC, เวอร์ชัน, จุดวัด, HTTP code และสถานะ operational/degraded แยกกัน ไม่เก็บ cookie หรือ response body เต็ม

```text
handler
  guard -> client -> maintenance -> snapshot_hit -------------------> json
                                  \ snapshot_miss
                                    prune? -> probes -> insert -> stats_read? -> stats_compute? -> json
                                                |
                                          db | stripe | email
                                                + runtime
```

```mermaid
graph LR
    A[Compare elapsed and handler] --> B{Where is the wait}
    B -->|Outside| C[Check network, edge and framework]
    B -->|Inside| D[Split hits and misses]
    D --> E[Compare serial stages and probe group]
    E --> F[Check slow and fast traces of same version]
```

- รวมเฉพาะ guard, client, maintenance, prune, probes, insert, stats_read, stats_compute, json เทียบกับ handler ส่วนต่างคือขั้นตอนย่อยที่ไม่ได้จับและการปัดเศษ อย่าบวก db, stripe, email หรือ runtime ซ้ำกับ probes
- handler เริ่มใน GET และจบหลังสร้าง response ก่อนส่ง header ไม่รวม proxy, การโหลดโมดูลก่อน GET, network และการส่ง body ค่า first_request คือครั้งแรกของ module เท่านั้น เวลาใน runtime ที่มีความละเอียดจำกัดอาจเป็นศูนย์
- snapshot_hit ข้าม probe และงานเขียนทั้งหมด maintenance_hit, stripe_hit, email_hit และ stats_hit ระบุการใช้ cache ย่อย ช่วงที่ไม่ปรากฏอาจถูกข้ามหรือจบด้วยข้อผิดพลาด ตรวจ HTTP 429/500 และ marker ลงท้าย _error ร่วมด้วย
- เทียบคำขอติดกัน ภายหลัง 31 วินาที และหลัง 61 วินาทีบน instance เดียวกัน ตรวจ marker จริงทุกครั้ง การทดสอบ 4,000 ms ใน [route.test.ts](../src/app/api/status/route.test.ts) เป็นกรณีจำลองเพื่อพิสูจน์การนับเวลา

## จุดตัดสินใจ

Web และ SRE เทียบรุ่น P0, P1 ปิด และ P1 เปิดบน staging เดียวกันด้วยโหลดเท่ากัน แยก hit/miss ก่อนเทียบ p95 เป้าหมาย overhead ต่ำกว่า 5% ตาม RFC เมื่อมีตัวอย่างเพียงพอ ตรวจว่า header ผ่าน proxy และจับคู่ช่วงช้ากับช่วงเร็วได้ หากขาดข้อมูลให้คง P1 เปิดเป็นงานที่ยังไม่จบ ห้ามเปลี่ยนเส้นทาง production จากสองตัวอย่างนี้
