# Calculatorai: Backend and API Optimize

**ฐานตรวจ:** `main@b9267ca` · **วันที่:** 5 ธ.ค. 2026 (ไทย) · **วิธี:** ตรวจซอร์ส → ยืนยันด้วย fixture → แก้และทดสอบทีละรอบ
**สถานะ:** Draft สำหรับตรวจและวัดผล ไม่มีการ deploy หรือทดสอบโหลดกับ production
**ผลแต่ละรอบ:** [Implementation Log](./backend-api-pr26-implementation-log.md)

## สรุปสำหรับตัดสินใจ

- แก้จุดที่พิสูจน์แล้วได้ก่อน: รายละเอียดผู้ใช้ฝั่งแอดมินเคยรอ DB 4 ช่วงต่อกัน ทั้งที่หลังยืนยันว่ามีผู้ใช้แล้ว อีก 3 คำสั่งอ่านไม่พึ่งกัน ตอนนี้เหลือ **2 ช่วงรอ** ใน fixture โดยยังเป็น **4 คำสั่งอ่านเท่าเดิม** ไม่ใช่ตัวเลขความเร็วจริงบน production
- ความเสี่ยงถัดไปคือความถูกต้องของตัวเลข dashboard ก่อนเรื่องความเร็ว: หลาย API โหลดแถวจำนวนจำกัดมา aggregate ฝั่ง Worker จึงต้องพิสูจน์ว่ารายงานไม่ใช้ข้อมูลบางส่วนแทนทั้งช่วง โดยเฉพาะการดู 30 วัน
- ไม่เพิ่ม shared cache ให้บัญชี/แอดมิน/การชำระเงิน ไม่เพิ่ม retry ให้คำสั่งที่เขียนข้อมูล ไม่เปลี่ยนสิทธิ์ เงื่อนไขแพ็กเกจ หรือ JSON contract โดยพลการ

## ขอบเขตการตรวจ

สำรวจ **40 ไฟล์ route.ts** ใน `src/app/api` รวม catch-all; ตัวเลขนี้คือรายการเส้นทางจากซอร์ส ไม่ใช่การยิงทุก endpoint หรือการตรวจทุก HTTP method แบบ end-to-end รายละเอียดด้านล่างเป็นกลุ่มที่ตรวจเส้นทางคำสั่ง DB และเงื่อนไขของผลตอบกลับแล้วระดับหนึ่ง

| กลุ่ม | สิ่งที่ตรวจแล้ว | สิ่งที่จะพิสูจน์ต่อ |
|---|---|---|
| Users / admin | [withAdmin](../src/lib/admin/with-admin.ts) ตรวจสิทธิ์ก่อนเข้า handler; [รายการผู้ใช้](../src/app/api/users/route.ts) แบ่งหน้า; [รายละเอียดผู้ใช้](../src/app/api/users/%5Bid%5D/route.ts) ใช้รายชื่อคอลัมน์ที่อนุญาต | ผู้ใช้ไม่พบ/ไม่ใช่แอดมินต้องไม่เกิด read ส่วนเกิน; ตัวกรอง paid ต้องไม่ตกหล่นเมื่อมีหลายหน้า |
| Analytics / dashboard | [Weekly report](../src/app/api/analytics/report/route.ts), [Funnel](../src/app/api/analytics/funnel/route.ts), [Formulas](../src/app/api/analytics/formulas/route.ts), [Traffic](../src/app/api/analytics/traffic/route.ts), [Sessions](../src/app/api/analytics/sessions/route.ts), [Overview](../src/app/api/stats/route.ts) | fixture ข้อมูลเกินขนาดหน้า, ซ้ำ session, ID ว่าง, ขอบวันและ timezone; เปรียบเทียบกับผลอ้างอิงจากชุดข้อมูลครบ |
| Finance / payments | [Revenue](../src/app/api/finance/revenue/route.ts), [Invoices](../src/app/api/finance/invoices/route.ts), [Subscriptions](../src/app/api/finance/subscriptions/route.ts), [Refunds](../src/app/api/finance/refunds/route.ts), [Webhook](../src/app/api/payments/webhook/route.ts) | คงความหมายของรายได้และสกุลเงิน; ใช้ข้อมูลจำลองเท่านั้น; ประสาน PR #21/25 ก่อนแตะเส้นทางที่ซ้อนกัน |
| Public status / health | [Status](../src/app/api/status/route.ts) มี cache ตามอายุและตัวจำกัด burst; [History](../src/app/api/status/history/route.ts) aggregate ผ่าน RPC อยู่แล้ว | เทียบ cache hit/miss และจำนวนรอบ read/write; วัดพร้อมกันใน fixture/Worker ทดสอบก่อนออกแบบ ลดงานซ้ำโดยไม่ใช้ข้อมูลค้างกลบเหตุขัดข้อง |
| Auth / history / settings | [History](../src/app/api/history/route.ts) จำกัด 100 และผูกกับผู้ใช้; [Auth](../src/app/api/auth/%5B...all%5D/route.ts) และ [Settings](../src/app/api/settings/route.ts) มี flow ที่ต้องรักษา | ตรวจ query ownership, pagination และ feedback ที่กระทบ PR #25; ไม่เปลี่ยน session/cache policy และไม่แตะงาน reset ที่ซ้อนกับ PR #22 |

## สิ่งที่พบและลำดับแก้

| ID | หลักฐาน / ผลกระทบ | วิธีแก้และเงื่อนไขผ่าน |
|---|---|---|
| OPT-01 · ทำแล้ว | รายละเอียดผู้ใช้: หลัง profile ใช้ subscription, count และรายการสูตรต่อกัน ทั้งสามอ่านด้วย ID เดียวกันแต่ไม่ได้ใช้ผลซึ่งกันและกัน | อ่านพร้อมกันหลัง profile เท่านั้น; เฟกว่าทั้งสามคำขอยังไม่ตอบเพื่อยืนยันว่าถูกเริ่มครบ; รักษา filter ผู้ใช้/สถานะ active, shape และ admin gate |
| OPT-02 · รอบถัดไป | Weekly report รวม 7 DB reads ต่อกัน; ผู้ใช้ต้องรอก่อนเริ่มส่งรายงาน; การ fallback ให้ 0 อาจทำให้เข้าใจว่าไม่มีข้อมูลเมื่อบาง read มีปัญหา | ทดลองแบ่งกลุ่ม reads อิสระแบบจำกัด concurrency ไม่ใช่เปิดทุกคำขอพร้อมกัน; ใช้เวลาตัดชุดเดียว; ตรวจ payload/จำนวน read/peak concurrency; mock Discord เสมอและห้ามส่งจริง |
| OPT-03 · ต้องตรวจความถูกต้องก่อน | Analytics ใช้ทั้ง count แบบ exact และการโหลดแถวมา aggregate; เต็มช่วงไม่ได้ยืนยันจาก limit ที่เขียนในโค้ด | สร้าง fixture เกินขนาดหน้าและผลอ้างอิง; เลือก aggregate ที่ DB หรือ pagination ที่มีลำดับแน่นอนเมื่อวัดแล้วว่าจำเป็น; หากมี migration ให้ยืนยันสิทธิ์/แผน rollback ก่อนเสนอใช้จริง |
| OPT-04 · ต้องวัดก่อน | ตัวกรอง paid ดึงรายการ subscription ก่อนค้น users; การตอบกลับจำนวนมากอาจทำให้รายการที่กรองไม่ครบและเพิ่มงานข้ามเครือข่าย | ตรวจ fixture หลายหน้าและรายการซ้ำ เปรียบเทียบกับ filter แบบ DB-side; ตรวจผล total กับ pagination เดิม ไม่เพิ่ม index โดยยังไม่เห็น query plan |
| OPT-05 · ต้องวัดก่อน | Status cache ลดคำขอหลัง warm-up แต่เส้นทาง cache miss ยังมี probe, write และอ่านสถิติ; จากโค้ดยังสรุปภาระหรือ latency จริงไม่ได้ | วัด cache hit/miss และ cold burst ด้วย mocks; ปรับ timeout หรือการ aggregate ภายใน request ก่อนถ้าคุ้ม; อย่าเพิ่มการแชร์ network work ข้าม Worker requests จนกว่าจะยืนยันพฤติกรรม runtime และการยกเลิกคำขอ |
| OPT-06 · ตรวจ contract ก่อน | Finance list ตัดที่ 100 รายการ แต่ payload ยังไม่มีข้อมูล page แยกเหมือน users; เปลี่ยน response โดยตรงอาจกระทบ Dashboard | ยืนยันรูปแบบผู้เรียกและข้อกำหนดรายการเก่า; ถ้าต้องแบ่งหน้าให้เพิ่มแบบรักษาความเข้ากันได้ พร้อมกรณี 100/101 รายการ |
| OPT-07 · ติดขอบเขต PR | History UI ใน #25, recurring billing ใน #21, reset session ใน #22 มีงานกำลังดำเนินอยู่ | เช็ก diff ของแต่ละ PR ก่อนลงมือ; แยกงานอิสระที่ไม่แตะสัญญาเดิม ไม่ทำงานซ้อนเพื่อให้ตัวเลขดูดี |

## เกณฑ์ทดสอบก่อนเสนอ merge

1. วัดต่อกลุ่ม: จำนวนคำขอ DB/บริการภายนอก, จำนวนช่วงรอที่ต่อกัน, จำนวนแถว/ขนาด responses และ p50/p95 จาก fixture หรือ staging ที่ได้รับอนุญาต (ระบุข้อมูลและสภาพแวดล้อมทุกครั้ง)
2. เทียบ contract เดิมและกรณีข้อมูลว่าง/ผิดพลาด/เกินหน้า; endpoint private ต้องผ่าน auth/ownership เดิม ข้อมูล private ไม่เข้า shared cache
3. Vitest ทั้งเว็บ, TypeScript, scoped ESLint, Cloudflare build และ GitHub checks เมื่อพร้อม ผล build ไม่ใช่ผล deploy
4. งานที่เกี่ยวกับ DB migration, production telemetry, การทดสอบโหลดกับบริการจริง หรือ Stripe/Discord จริง ไม่ทำจาก PR นี้โดยไม่ได้รับอนุญาตและมีแผนแยก
