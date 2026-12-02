# บันทึกการย้าย CalculatorAI ไป Cloudflare Workers

วันที่: 2 ธันวาคม 2026 (เวลาประเทศไทย)  
โปรเจกต์: `Calculatorai-cf-p2`  
สถานะเมื่อสิ้นสุดการทำงาน: production domain ชี้ไปที่ Cloudflare Worker แล้ว และเว็บไซต์เปิดให้เข้าถึงได้

## ขอบเขต

บันทึกนี้สรุปงานแก้ไขและตรวจสอบในการนำแอปขึ้น Cloudflare รวมถึงข้อจำกัดที่ยังไม่ได้ตรวจสอบ ผลที่ระบุเป็นผล ณ เวลาทำงาน ไม่ใช่การรับประกันสถานะปัจจุบัน

## การ deploy

- จัดเตรียม Worker แยกสำหรับ staging (`calculatorai-staging`) และ production (`calculatorai`) พร้อมไฟล์ `wrangler.staging.toml` และ `wrangler.production.toml` และกำหนดให้ Vite เลือก config ตาม environment
- ผู้ใช้ตั้งค่า secrets ผ่าน Cloudflare Dashboard โดยไม่บันทึกค่าความลับในรายงานนี้
- ปัญหาเดิมที่ตัว deploy ของ Vinext หา Cloudflare Build Output ไม่พบ บันทึกไว้ใน `docs/cloudflare-workers-deploy-incident.md` ซึ่งเป็นรายงานเหตุการณ์ก่อนแก้ไข ไม่ใช่สถานะล่าสุด ใช้ Wrangler deploy จาก config ที่ build สร้างขึ้นแทน
- ผู้ใช้ยืนยันให้สลับโดเมนจริงหลังได้รับแจ้งว่าเว็บไซต์เดิมยังเข้าถึงได้ จึงนำ DNS A record เดิมที่ชี้ไป Netlify ออก แล้วผูก `calculatorai.click` เป็น Cloudflare Worker custom domain
- Deploy production สำเร็จ โดย version ที่ตรวจสอบคือ `f6f7f946-0255-4c9d-83ca-653cf49186df` และ `workers.dev` ของ production ถูกปิด
- ทดสอบ DNS และ HTTP หลังสลับแล้วพบว่าโดเมนตอบผ่าน Cloudflare; DNS cache ของแต่ละเครือข่ายอาจอัปเดตต่างเวลากัน

## การเข้าสู่ระบบและฐานข้อมูล

- แก้ Google OAuth โดยใช้ cookie สำหรับ OAuth state และปรับ auth adapter ให้รองรับการเชื่อมข้อมูล user, account และ session
- ปรับ schema สำหรับ Better Auth ในฐานข้อมูลจริงตามที่ผู้ใช้อนุมัติ รวมถึงตาราง `ba_sessions`, RLS และข้อมูลที่จำเป็นสำหรับบัญชีเดิม รายละเอียด SQL อยู่ใน `docs/cloudflare-auth-migration-review.sql`
- ตรวจสอบ Google login บน staging และ production สำเร็จ บน production พบชื่อบัญชีผู้ใช้ เมนูออกจากระบบ และลิงก์ Admin Dashboard หลังเข้าสู่ระบบ
- ผู้ใช้อนุญาตให้ลบข้อมูล K6 Test: ลบผู้ใช้ทดสอบ 897 รายและ verification tokens ที่เกี่ยวข้อง พร้อมข้อมูล account ที่ลบตามความสัมพันธ์ หลังตรวจสอบไม่พบผู้ใช้ K6 Test เหลือ และพบผู้ใช้ 8 ราย รวม admin 1 ราย ณ เวลาตรวจสอบ

## หน้า System Status

- แก้การตรวจ runtime ให้รองรับ `process.uptime()` ที่มีค่าเป็นศูนย์บน Workers แทนการแสดงว่า Next.js outage
- เปลี่ยนการตรวจ SMTP แบบเดิมเป็นตรวจการเชื่อมต่อ Resend API และตรวจว่ามี `EMAIL_API_KEY` โดยคงชื่อ key เดิมใน API และประวัติไว้เพื่อความเข้ากันได้
- เปลี่ยนชื่อบนหน้าจอเป็น Resend API และ App server; ขณะตรวจสอบ status ทั้ง Supabase, Stripe, Resend API และ runtime รายงาน `ok` และสถานะรวมเป็น Operational
- การตรวจ Resend ยืนยันเพียงการเชื่อมต่อ API และการมี key ไม่ได้ยืนยันว่า key ใช้งานได้จริง โดเมนผู้ส่งผ่านการยืนยัน หรืออีเมลส่งถึงผู้รับ ประวัติ outage เดิมยังคงอยู่

## ผลตรวจสอบ

- `pnpm verify:vinext` ผ่าน 75 test files รวม 314 tests และ build ผ่าน
- `pnpm build` สำหรับ Next.js ผ่าน
- ตรวจหน้าแรก หน้า login และ health บน production ได้ HTTP 200 และทดสอบ Google login จนเห็น session ของบัญชีในหน้าเว็บ
- การตรวจ Stripe ในหน้า status เป็นการตรวจ API แบบอ่านข้อมูล ไม่ใช่การทดสอบชำระเงินหรือ webhook

## รายการที่ยังไม่ได้ยืนยัน

- การชำระเงินจริงและการรับ Stripe webhook แบบครบวงจร
- การส่งอีเมลจริงถึงผู้รับและความถูกต้องของการตั้งค่าโดเมนผู้ส่ง
- Discord admin allowlist ยังไม่ได้ตั้งค่า จึงไม่เปิดสิทธิ์ควบคุมผ่าน Discord
- การแก้ CORS สำหรับแอปเดสก์ท็อปจาก `fix/desktop-cors` ยังไม่ได้รวม
- ไม่ได้ยืนยันว่ามี backup อัตโนมัติของ Supabase; แผนที่ใช้อยู่ไม่มี automatic backups ตามข้อมูลที่ตรวจระหว่างงาน

## สถานะไฟล์

ไฟล์โค้ด การตั้งค่า รายงาน review และ migration ที่เกี่ยวข้องยังเป็นการเปลี่ยนแปลงใน working tree และยังไม่ได้ commit ระหว่างงานนี้ ตรวจ `git status` ก่อนดำเนินการต่อ และหลีกเลี่ยงการนำ secrets เข้าสู่ repository
