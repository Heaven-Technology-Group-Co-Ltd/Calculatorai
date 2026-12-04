# Calculatorai UI/UX: Log การแก้ใน Draft PR #25

ทำงานเป็นรอบบน Cloud: เช็กหลักฐาน → หาเหตุ → แก้แบบจำกัดขอบเขต → ทดสอบซ้ำ → เขียนผลที่ยืนยันได้ ห้าม merge/deploy จากงานนี้

## รอบ 1 · 4 ธ.ค. 2026 · หน้าเริ่มและ Sign In

| ขั้น | ผล |
|---|---|
| เช็ก | ฐาน `508c00e` (หัว Draft PR เดิม): 354 tests ผ่าน; splash มี timer เทียมประมาณ 4.8 วิก่อนเปิด Explore; Sign In ไม่มี heading และ placeholder จาง |
| ตรวจสาเหตุ | ปุ่มรอ requestAnimationFrame จนถึง 100% + timer ทั้งที่ session เป็นสัญญาณความพร้อมที่แท้จริง; การกดตอน session pending ทำให้ปลายทางต่างกัน; placeholder คูณ opacity ซ้ำ |
| แก้ | ถอด progress เทียมและ delay; ใช้สถานะ checking / เริ่มคำนวณ / เข้าสู่ระบบเพื่อเริ่มคำนวณ วาง CTA ตามปลายทางจริง; แอนิเมชันแบรนด์สั้นและเคารพ reduced motion; รักษาธีม Ursa และเส้นทาง login เดิมของผู้ใช้ใหม่ ไม่เปลี่ยนสิทธิ์หรือเงื่อนไขหลังบ้าน |
| แก้ | เพิ่ม H1 ให้ Sign In/Password Recovery, แปลชื่อปุ่มแสดงรหัสผ่านตามภาษาหน้า, เพิ่มเป้าแตะ Forgot Password และทำ placeholder ชัดขึ้น (ประมาณ 2.38:1 → 5.09:1 จากสี CSS ไม่ใช่การรับรอง WCAG) |
| เทสต์ซ้ำ | รอบแรก design gate จับ breakpoint/type scale นอกชุดมาตรฐาน; เปลี่ยนกลับไปใช้ token และ breakpoint 640 px ของโปรเจกต์แล้วตรวจซ้ำผ่าน |
| ผลที่ยืนยัน | **359 tests ผ่าน (78 ไฟล์)** รวม 5 เคสใหม่; TypeScript, lint ไฟล์ที่แก้ และ diff check ผ่าน ไม่เปิด localhost ไม่แก้ Windows ไม่ deploy |
| ยังไม่ปิด | production-shaped Cloudflare Vite build ผ่านหลังใช้ตำแหน่งเขียน log ที่เขียนได้; browser หลังลง staging, keyboard/Safari และ screen reader ยังไม่รันในรอบนี้ |

**งานถัดไป:** ให้ความสำคัญกับการบอกสถานะประวัติ (UX-02), ทางตรวจการชำระเดิม (UX-03), focus เมนูและช่วงวันแอดมินจอเล็ก (UX-04/05) แล้วไล่ UX-06–16 ใน [รายงานหลัก](./ui-ux-audit-2026-12-04.md) ตามผลกระทบ ไม่เปลี่ยนนโยบายบัญชี การคิดเงิน หรือข้อมูลจริงโดยพลการ
