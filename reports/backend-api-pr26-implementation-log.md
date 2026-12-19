# Backend and API Optimize: Implementation Log

ทำงานบน Mana Cloud จาก GitHub main แยกจาก Draft PR #25 ไม่เปิด localhost ไม่แตะ Windows ไม่ merge/deploy ผลของแต่ละรอบต้องแยกสิ่งที่วัดแล้วออกจากสิ่งที่ยังต้องพิสูจน์

## รอบ 1 · 5 ธ.ค. 2026 · รายละเอียดผู้ใช้ฝั่ง Admin (OPT-01)

[2026-12-05 12:04] ลดช่วงรอ DB ต่อกันจาก 4 เหลือ 2 — สามคำสั่งอ่านหลังตรวจพบผู้ใช้ไม่พึ่งกัน — src/app/api/users/[id]/route.ts, src/app/api/users/[id]/route.test.ts — Mana Assistance

- **เช็กและยืนยัน:** main `b9267ca` ผ่าน 354 เทสต์ (77 ไฟล์); เพิ่ม fixture ที่บังคับให้สามคำขอหลัง profile ยังไม่ตอบ เทสต์ใหม่ล้มเหลวบนโค้ดก่อนแก้ เพราะมีเพียง subscription ที่เริ่มก่อน
- **แก้:** ใช้ `Promise.all` เฉพาะ subscription, exact count และรายการสูตร หลัง lookup ผู้ใช้สำเร็จ ไม่เปลี่ยนจำนวน query, admin gate, ตัวกรอง, คอลัมน์ข้อมูล หรือรูปแบบผลตอบกลับ
- **วัดผล:** ใน fixture ช่วงรอคำสั่งอ่านต่อกันลดจาก 4 → 2 (ไม่รวม admin gate); คำสั่งอ่านยัง 4; จำนวนคำสั่งที่เริ่มพร้อมกันได้เพิ่มจาก 1 เป็นสูงสุด 3 ต่อคำขอ ไม่มีการอ้างว่า production เร็วขึ้นเป็นเปอร์เซ็นต์
- **เทสต์ซ้ำ:** 357 เทสต์ผ่าน (77 ไฟล์), TypeScript, scoped ESLint, diff check และ Cloudflare Vite build ด้วย production config ผ่าน ไม่ใช้ข้อมูลบัญชีจริง และไม่ได้ deploy
- **ทดสอบยังไม่ครอบคลุม:** latency p50/p95, โหลดสะสมต่อ DB, แถวข้อมูลจริง และ GitHub checks ณ เวลาบันทึก ไม่มี SQL migration และไม่มีการส่งข้อมูล Discord/Stripe
- **รอบถัดไป:** [OPT-02](./backend-api-optimize-2026-12-05.md) weekly report ใช้ fixture ตรวจคำสั่งอ่านต่อกัน, ขนาด batch และ payload เดิม โดยไม่ส่ง webhook จริง
