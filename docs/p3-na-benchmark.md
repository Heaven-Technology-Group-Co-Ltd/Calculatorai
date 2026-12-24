# P3 · North America /api/status

**HOLD ที่ 0%** P95 รวม 988.542 ms เกินเป้า <500 ms แม้ P50 ผ่าน ดู [คู่มือและผลซ้อม Rollback](p3-canary.md)

[GitHub Actions 50635603595](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/actions/runs/50635603595) วัด 20 ธ.ค. 2026 เวลา 14:10:43–14:29:37 UTC จาก runner 4 เครื่องใน US ตรวจประเทศต้นและท้ายรอบ จุดรับ Cloudflare จาก CF-Ray ของแต่ละคำขอ P2 Staging เวอร์ชัน 64b4cb5c-4b5f-4fac-87a5-91d0db98e880 ผ่าน isolation gate ก่อนเริ่ม ใช้ IPv4 HTTPS เปิด connection ใหม่อ่านจนจบ response เว้น 2.5 วินาทีหลังจบแต่ละครั้ง ไม่มีการยิง Production หรือเปลี่ยน monitor

| กลุ่ม | จำนวน | เฉลี่ย ms | P50 ms | P95 ms | >500 ms |
|---|---:|---:|---:|---:|---:|
| รวม | 1,440 | 296.753 | 259.588 | 988.542 | 252 |
| IAD | 360 | 649.410 | 913.614 | 1,157.091 | 206 |
| DFW | 360 | 291.639 | 268.379 | 844.536 | 31 |
| MSP | 720 | 122.981 | 49.168 | 307.093 | 15 |
| Cache hit | 671 | 50.146 | 45.261 | 77.127 | 0 |
| Cache miss | 769 | 511.933 | 292.811 | 1,065.101 | 252 |

- รวมทุก request แบบ nearest rank ใช้ตัวอย่างเดียวกันจัดกลุ่มใหม่ตาม edge และ cache สัดส่วน MSP ครึ่งหนึ่งของชุดนี้ ไม่ถ่วงน้ำหนักตาม traffic จริง แต่ละกลุ่มย่อยต่ำกว่า 1,000 ใช้ชี้จุดทดสอบต่อ ไม่ตัดสิน SLO ราย edge และยังไม่สรุป P99 หรือ SLO 7 วัน
- HTTP 200, operational และสดทั้งหมด 1,440 ครั้ง อายุสูงสุด 67.881 วินาที ไม่พบ false green ตามเกณฑ์อายุ ไม่ได้พิสูจน์ว่า probe ด้านล่างรายงานสถานะถูกทุกครั้ง
- ช้าเกิน 500 ms จำนวน 17.5% ทั้งหมดเกิดเมื่ออ่านพลาด cache ใน 249 จาก 252 ครั้ง totalLatencyMs ภายใน handler ก็เกิน 500 ms เช่นกัน P95 handler ของ miss คือ 956 ms ตัวเลขนี้รวมหลายขั้นตอน จึงยังแยกเวลา network ไป Supabase, query และ runtime ไม่ได้
- IAD พลาด cache 295/360, DFW 289/360, MSP 185/720 ต่างจาก [P2 ที่วัดจากไทย](p2-status-benchmark.md) ซึ่งรวม P95 187.545 ms จาก 329 ครั้ง ห้ามอนุมานผลทั่วโลกจากภูมิภาคเดียว

## UptimeRobot

[Core Services](https://stats.uptimerobot.com/yXrtOQbV1R/804885438) ระบุ NA ทุก 5 นาที ค่าเฉลี่ย 4,041 ms จากสถิติ 995 requests เทียบกับค่าเฉลี่ย Staging 296.753 ms ส่วน [App Runtime](https://stats.uptimerobot.com/yXrtOQbV1R/804885448) เฉลี่ย 248 ms และเป็นคนละ monitor

ข้อมูลสาธารณะที่ดึงเวลา 14:31 UTC มี 316 จุดของ Core Services ถึง 14:06 UTC ก่อนเริ่มทดสอบ จึงไม่มีจุดเวลาเดียวกัน URL ปลายทางถูกซ่อน สภาพแวดล้อมและวิธีสุ่มต่างกัน ห้ามคำนวณ P95 จากค่าเฉลี่ยหรืออ้างผลลด latency ใน Production

## ทำซ้ำและเกณฑ์ปลด HOLD

1. ดาวน์โหลด artifacts ด้วย `gh run download 50635603595 -D .wrangler/p3/runs` ภายใน 7 วัน วาง JSON จากหน้าสาธารณะเฉพาะ name, region, timezone, stats และ points ใน .wrangler/p3/804885438.json และ 804885448.json ตามลำดับ ใช้ monitor.responseTimeStats เป็น stats และ monitor.responseTimes เป็น points
2. รัน `node scripts/p3/report.mjs` ด้วย Node 24 ตรวจไฟล์ครบ 4 ชุด ชุดละ 360 และประเทศก่อนอ่านผล ตรวจซ้ำอิสระจาก CSV แล้วจำนวน ค่าเฉลี่ยและ P95 รวม รวมถึง P95 รายกลุ่มตรงกัน
3. Web และ SRE เก็บ snapshot_read และเวลา RPC แยกจาก handler ที่ IAD/DFW ก่อนทดลอง cache ที่แชร์ใน edge แบบอ่านอย่างเดียว เทียบกับ P2 แบบจับคู่ คุม observedAt และทดสอบ outage ก่อนพิจารณาเพิ่ม TTL ห้ามเสิร์ฟเขียวเมื่อข้อมูลเก่า ตรวจ ≥1,000 คำขอต่อกลุ่มและครบทุกเกณฑ์ในคู่มือก่อนเสนอ 1%
