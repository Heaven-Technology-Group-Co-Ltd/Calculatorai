# Calculatorai: วิเคราะห์ UI/UX และแผนปรับปรุง

- **ฐานตรวจ:** GitHub `main` ที่ [`b9267ca`](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/commit/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4) หลัง PR #24 · **Branch รายงาน:** `mana/ui-ux-audit-20261204`
- **ขอบเขต:** เว็บ Calculatorai ทั้งผู้ใช้ทั่วไปและแอดมิน; ตรวจการปรับหน้าจอด้วย CSS/โค้ด; ไม่ประเมิน Android APK หรือ Tauri ว่าเป็นหน้าจอเดียวกับเว็บ
- **สถานะ:** รายงานและแผนเท่านั้น ไม่แก้โค้ดแอป ไม่เปิด localhost ไม่ push ไม่ deploy ไม่แตะ Windows

**ผลตรวจรอบถัดไป:** [หลักฐานทีละหน้าและทุกแท็บแอดมิน](./ui-ux-page-by-page-2026-12-04.md) แยกเว็บจริง, การจำลอง และข้อจำกัดให้ชัด

## สรุปสำหรับตัดสินใจ

**ยังไม่ควรรื้อหน้าตาทั้งหมด** ธีม Ursa และแนวเครื่องคิดเลขใช้ต่อได้ ปัญหาที่ควรแก้ก่อนคือผู้ใช้ไม่รู้ว่าจะเริ่มคำนวณได้เมื่อไร, เชื่อสถานะประวัติหรือการชำระเงินไม่ได้เมื่อระบบสะดุด และบางตัวควบคุมหายหรือโฟกัสไปในจุดที่มองไม่เห็น

**16 รายการ: 5 P1, 10 P2, 1 P3** · P1 = ขัดขวางงานสำคัญหรือทำให้ตัดสินใจผิดได้ · P2 = เพิ่มแรงเสียดทานหรือกระทบการเข้าถึง · P3 = ปรับความน่าเชื่อถือและความสม่ำเสมอ ไม่มี P0 ที่ยืนยันได้จากรอบนี้

### อะไรยืนยันแล้ว และอะไรยังไม่ได้ยืนยัน

| ระดับหลักฐาน | สิ่งที่ตรวจ |
|---|---|
| **LIVE** | Cloud Chromium ที่ **1363 × 936 CSS px** แบบไม่ลงชื่อเข้าใช้: [หน้าแรก](https://calculatorai.click/) → กด Explore → [Sign In](https://calculatorai.click/login) → เปิด [Sign Up](https://calculatorai.click/signup) → กลับ Sign In ตรวจภาพ, accessibility tree, heading, label, autocomplete และขนาดปุ่มจาก DOM ไม่ส่งฟอร์มหรือข้อมูลบัญชี |
| **SOURCE** | ไล่โค้ดและ CSS ของหน้าคำนวณ, สูตร, ประวัติ, recovery, แพ็กเกจและ payment return, สถานะระบบ และ dashboard รวม breakpoint, roles, focus และ state |
| **ESTIMATE** | คำนวณเวลา splash ตาม animation constants และคำนวณ contrast จากสีที่ render/โทเคน ไม่ใช่ผล performance หรือ accessibility certification |
| **ยังไม่ทดสอบ** | จอมือถือจริงและคีย์บอร์ด, VoiceOver/NVDA, session หลังล็อกอิน, Google sign-in, อีเมลจริง, admin runtime, Stripe และ analytics funnel ไม่ได้ตรวจว่า feature flag ของ billing เปิดบน production หรือไม่ |

**เก็บสิ่งที่ทำดีไว้:** ฟอร์มล็อกอินมี label และ autocomplete จริง; CTA หลักชัด; LevelFilter ส่ง `aria-pressed`; ประวัติและ confirmation ใช้ native dialog; มีโทเคนเป้าแตะ 44 px และบางส่วนรองรับ reduced motion แล้ว; PR #20 ปรับการคืนค่าจากประวัติให้เริ่มจากการเลือกอย่างชัดเจน ไม่ควรถอยกลับไปให้สูตรดึงประวัติมาทับค่าที่กำลังพิมพ์

## P1 · แก้ก่อนเพิ่มฟีเจอร์

### UX-01 · «พร้อมคำนวณ» แต่พาไปล็อกอิน [LIVE + SOURCE]

- **เห็นจริง:** หน้าแรกแสดง progress จนถึง “READY TO CALCULATE” แล้วจึงเปิดปุ่ม **EXPLORE**; กดแล้วไป `/login` ไม่เห็นตัวคำนวณหรือปุ่มลองแบบ Guest บนหน้าแรก ค่า animation ให้เวลาเปิดปุ่มประมาณ **4.8 วิ** ตามโค้ด (ไม่ใช่เวลาที่จับจาก production)
- **เหตุในซอร์ส:** การนับเปอร์เซ็นต์ไม่ได้ผูกกับความพร้อมของข้อมูล; `handleEnter` เช็ก session ครั้งเดียวตอนกด และจำว่าเคยผ่าน splash ก่อนจบการตรวจ session ทางกลับอาจให้ผลคนละแบบตาม tab และช่วงที่ session ยัง pending [splash gate](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/SplashGate.tsx#L9-L38) · [animation](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/features/loading/LoadingScreen.tsx#L22-L54) · [timing](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/features/loading/LoadingScreen.config.ts#L34-L39)
- **ปรับ:** Mana แนะนำให้เปิดสูตรพื้นฐานทันที และให้ลงชื่อเข้าใช้ตอนต้องซิงก์ประวัติหรือใช้สิทธิ์บัญชี **ถ้าทีมตั้งใจกั้นทุกสูตร** ให้เปลี่ยนเป็นหน้าเริ่มที่ระบุ “เข้าสู่ระบบเพื่อเริ่มคำนวณ” ตั้งแต่แรก ไม่ใช้ Explore กับปลายทางที่คาดไม่ถึง และไม่บังคับรอแอนิเมชัน
- **ผ่านเมื่อ:** ผู้ใช้ใหม่, ผู้ใช้เดิม, session pending และ reduce motion เข้าปลายทางที่สอดคล้องกับ CTA; สิ่งสำคัญกดได้ทันทีที่ระบบพร้อม ไม่ต้องรอ timer ตกแต่ง

### UX-02 · ประวัติที่โหลดไม่ได้ดูเหมือนประวัติว่าง และซิงก์ไม่สำเร็จไม่แจ้ง [SOURCE]

- **หลักฐาน:** GET ล้มเหลวถูกกลืน; POST ล้มเหลวเก็บรายการไว้ใน UI เหมือนบันทึกแล้ว; ลบรายการ/ลบทั้งหมดล้มเหลวแล้วคืนรายการโดยไม่มีข้อความให้ผู้ใช้ [โหลด](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/hooks/useHistory.ts#L88-L110) · [บันทึก/ลบ](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/hooks/useHistory.ts#L147-L216) · [empty UI](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/features/history/HistorySidebar.tsx#L82-L103)
- **ปรับ:** แยก Loading / ไม่มีรายการ / โหลดไม่ได้ / รอซิงก์ / บันทึกไม่ได้; แสดง retry สำหรับการอ่านและปุ่มกู้ผลที่ยังไม่ซิงก์โดยไม่กดซ้ำจนได้รายการซ้ำ; การลบล้มเหลวแสดงข้อความชัดเจน ไม่ใช้ console เป็น feedback; บอกแยก “ประวัติแท็บนี้” กับ “ประวัติในบัญชี”
- **ผ่านเมื่อ:** ใน fixture ที่ตอบ timeout, offline, 401 และ 500 ผู้ใช้ยังเห็นผลคำนวณและสถานะที่แท้จริง เปิดประวัติซ้ำ/รีเฟรชแล้วไม่เกิดความเข้าใจว่าบันทึกเข้าบัญชีสำเร็จ และแต่ละ failure มีทางกลับ

### UX-03 · หน้าเช็กการจ่ายเงินชวนเริ่มซื้อใหม่ แทนการเช็กการจ่ายเดิม [SOURCE]

- **หลักฐาน:** UI poll `unpaid` สูงสุดสี่ครั้ง; หลัง pending/error ปุ่ม **Try Again** กลับ `/purchase` ไม่เช็กธุรกรรมเดิม; หน้า success บอกว่าสิทธิ์พร้อมใช้ทันทีเมื่อ Checkout ตอบ paid โดยผล API ที่หน้านี้ใช้ไม่มีข้อมูลการเปิดสิทธิ์ และข้อความ amount ใช้ USD คงที่ [payment return](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/purchase/PurchaseSuccessClient.tsx#L28-L58) · [success/error actions](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/purchase/PurchaseSuccessClient.tsx#L92-L135) · [API response](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/app/api/payments/status/route.ts#L64-L69)
- **ปรับ:** ปุ่มหลัก “ตรวจสถานะการชำระเงินอีกครั้ง” เช็ก session เดิม; แยก “รอชำระ / รับเงินแล้ว รอเปิดสิทธิ์ / ใช้งานได้แล้ว / ยืนยันไม่ได้”; เตือนอย่าจ่ายซ้ำเมื่อสถานะยังไม่ชัด; แสดงสกุลเงินที่ระบบส่งจริงและช่องทางช่วยเหลือ
- **ผ่านเมื่อ:** Stripe test mode หรือ fixtures ครอบคลุม paid ทันที, paid ช้า, canceled, stale session และ entitlement pending; ปุ่มเช็กสถานะไม่สร้าง Checkout ใหม่
- **ขอบเขต:** นี่เป็นความเสี่ยงด้าน flow ไม่ใช่หลักฐานว่าลูกค้าถูกคิดเงินซ้ำหรือ production มีสกุลเงินอื่น

### UX-04 · เมนูที่ปิดแล้วอาจยังรับ Tab ทั้งหน้าคำนวณและแอดมิน [SOURCE]

- **หลักฐาน:** sidebar ยัง render ลูกเมื่อปิด โดยย่อ width/opacity และปิดเฉพาะ pointer; Escape ของ AppShell ไม่ปิด sidebar; drawer แอดมินและ backdrop ยังอยู่ใน DOM โดย backdrop มี `tabIndex=0` และซ่อนด้วย opacity/transform [sidebar markup](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/Sidebar.tsx#L83-L128) · [sidebar CSS](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/app/globals.css#L268-L303) · [Escape](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/AppShell.tsx#L78-L95) · [admin drawer](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/dashboard/DashboardShell.tsx#L131-L164) · [drawer CSS](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/dashboard/styles/dashboard-shell.module.css#L247-L280)
- **ปรับ:** ตอนปิดให้ unmount หรือ `inert` ส่วนที่ซ่อน; ตอนเปิดมือถือให้ใช้ dialog/focus management เดียวกับประวัติ, Escape ปิดชั้นบนสุดและคืนโฟกัสปุ่มเดิม; ปุ่มเปิดบอก `aria-expanded`; เพิ่ม landmark/skip link ให้เข้าหน้าสูตรโดยไม่ต้อง Tab ผ่านเมนูยาว
- **ผ่านเมื่อ:** Tab และ Shift+Tab ไม่เข้าเมนูปิด; ตอนเปิดโฟกัสอยู่ในเมนู, ปิดด้วย Escape/ปุ่มปิดได้ และย้อนโฟกัสถูกตำแหน่งทั้งก่อนและหลังเปลี่ยน breakpoint

### UX-05 · แอดมินจอ ≤640 px เปลี่ยนช่วงวันที่ผ่านแถบหลักไม่ได้ [SOURCE]

- **หลักฐาน:** มี 7/30/90 วันใน desktop DateOptions แต่ CSS ซ่อน `.datePills` ที่ ≤640 px โดยใน shell ไม่มีตัวเลือกช่วงวันทดแทน; ค่าเริ่มคือ 7 วันและ hooks ใช้ช่วงวันไปโหลดข้อมูล [controls](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/dashboard/DashboardShell.tsx#L63-L75) · [render](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/dashboard/DashboardShell.tsx#L198-L218) · [CSS](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/dashboard/styles/dashboard-shell.module.css#L311-L324) · [default](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/dashboard/DashboardProvider.tsx#L24-L31)
- **ปรับ:** มือถือแสดงปุ่มหรือ select “ช่วงเวลา: 7 วัน” ที่เลือก 30/90 ได้; active state อ่านได้ทั้งภาพและ screen reader; ข้อมูลแสดงช่วงวันที่จริงประกอบตัวเลข
- **ผ่านเมื่อ:** ที่ 320, 390 และ 640 px เลือกได้ครบ, เปลี่ยนหน้าแล้วอยู่ช่วงเดิมตามพฤติกรรมที่กำหนด, และช่วงที่โชว์ตรงกับข้อมูลที่โหลดใน Overview / Analytics / Finance ที่ใช้ shared range

## P2 · ลดแรงเสียดทาน และแก้ความสม่ำเสมอ

### UX-06 · ค้นหา/กรองสัญญากว้างกว่าที่ทำ และไม่มีปุ่มออกจากผลลัพธ์ว่าง [SOURCE]

- Placeholder บอกค้นหาตามระดับชั้น แต่ search index เช็ก title/category/สูตร ไม่เช็กชื่อระดับชั้นโดยตรง; ตัวกรองระดับและแผนกตัดกันแบบ AND; breadcrumb ไม่แสดงแผนก; empty state ไม่มีปุ่มแก้ [search placeholder](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/HomeHero.tsx#L27-L32) · [filter/breadcrumb](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/AppShell.tsx#L142-L181) · [empty renderer](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/formulas/FormulaGrid.tsx#L20-L30)
- **ปรับ/ผ่านเมื่อ:** เพิ่มผลค้นหาระดับ/สาขาหรือแก้คำอธิบายตามที่รองรับ; แสดงชิปที่ active พร้อมล้างทีละตัวและ “ล้างตัวกรองทั้งหมด”; แสดงจำนวนผล; พิมพ์ไทย/อังกฤษและกลับจาก 0 ผลได้ในจุดเดียว ไม่ต้องหาเมนูอีก

### UX-07 · ฟอร์มสูตรไม่ผูก label กับ input และผลสำเร็จไม่ถูกประกาศ [SOURCE]

- ช่องมี accessible name ด้วย `aria-label` อยู่แล้ว แต่ label ที่แสดงไม่ได้ใช้ `htmlFor`/ID, หน่วยอยู่เฉพาะข้อความข้าง label, error เป็น alert รวม ไม่ชี้ field ที่แก้; ผลสำเร็จไม่อยู่ใน live region ต่างจาก error [formula fields/results](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/formulas/FormulaCard.tsx#L287-L363)
- **ปรับ/ผ่านเมื่อ:** คลิก label แล้วเข้า input; อ่านชื่อพร้อมหน่วย/คำแนะนำ; ช่องผิดมี `aria-invalid` และข้อความตรงช่อง; เมื่อคำนวณให้ประกาศผลครั้งเดียวและเก็บโฟกัสอย่างคาดเดาได้ ตรวจทั้งค่าติดลบ ทศนิยม สูตรหลายผลลัพธ์ และตัวเลขยาวบนมือถือ

### UX-08 · ค่าที่กำลังกรอกผูกกับอายุการแสดงการ์ด [SOURCE]

- ค่า input อยู่ใน component; filter หรือปิด “แสดงสูตร” เอาการ์ดออกจาก tree; การคืนประวัติเปิดการ์ดจาก revision และล้างตัวกรอง แต่ไม่มีจุดโฟกัส/เลื่อนให้เห็นการ์ดในรายการยาว [local state](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/formulas/FormulaCard.tsx#L105-L121) · [grid keys](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/formulas/FormulaGrid.tsx#L28-L55) · [restore](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/AppShell.tsx#L116-L131) · [show/hide](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/AppShell.tsx#L301-L319)
- **ปรับ/ผ่านเมื่อ:** เก็บ draft ต่อสูตรในหน่วยความจำระดับหน้า; พิมพ์ → กรองออก → กลับมาแล้วค่าเดิมยังอยู่; กดคืนประวัติแล้วระบุชื่อสูตรและพาไปที่การ์ด; PR #20 ยังผ่านกรณีคำนวณแล้วแก้ค่าได้ และไม่มีการคืนประวัติเอง

### UX-09 · History บนมือถือไม่มีปุ่มปิดชัดเจน [SOURCE]

- Desktop มีปุ่ม Close; mobile sheet แสดงขีด handle ที่ไม่ใช่ตัวควบคุมและมีเพียง Clear All ใน header เมื่อมีรายการ; ผู้ใช้แตะนอก dialog ได้ตาม hook แต่ affordance ไม่ชัด และ icon นาฬิกาสำหรับ restore อาจถูกอ่านว่า “เวลา” [mobile/desktop history](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/features/history/HistorySidebar.tsx#L65-L164) · [sheet sizing](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/features/history/HistorySidebar.module.css#L192-L241)
- **ปรับ/ผ่านเมื่อ:** เพิ่ม “ปิด” ที่แตะง่ายแม้รายการว่าง; ใช้คำ “กรอกค่าเดิม” ชัดเจน; แยกปุ่มลบจากคืนค่า; bottom inset และรายการสุดท้ายไม่ถูกบังในแนวตั้ง/แนวนอน; โฟกัสกลับไปที่ History เมื่อปิด

### UX-10 · ฟอร์มบัญชีมี label แล้ว แต่ semantic และการฟื้นตัวจาก error ยังไม่สม่ำเสมอ [LIVE + SOURCE]

- **เห็นจริง:** Sign In ไม่มี H1/H2 ใน DOM; Sign Up มี H1 แต่สี่ช่องไม่มี required semantics ใน DOM, และไม่มี `aria-describedby` ก่อนเกิด error; ชื่อปุ่มแสดงรหัสผ่านเป็นภาษาไทยบนหน้าอังกฤษ
- **จากโค้ด:** Sign In ทำเครื่องหมาย invalid ทั้ง email/password จาก error เดียว; resend verification ตั้งสถานะเหมือนส่งสำเร็จทั้งเมื่อ request สำเร็จและเมื่อ catch; signup ตรวจเงื่อนไขก่อนส่งแต่ยังไม่ผูกคำแนะนำกับฟิลด์ตั้งแต่แรก [heading](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/login/LoginClient.tsx#L145-L164) · [login error/fields](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/login/LoginClient.tsx#L216-L275) · [resend](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/login/LoginClient.tsx#L101-L112) · [signup validation](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/signup/SignUpClient.tsx#L72-L114) · [signup fields](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/signup/SignUpClient.tsx#L205-L287)
- **ปรับ/ผ่านเมื่อ:** ใส่ H1/milestone และ required semantics; แยก field กับ form errors; ผูกคำแนะนำรหัสผ่านก่อนกรอก; คืนโฟกัสที่ช่องผิดหรือหัวฟอร์มใหม่; แสดง “รับคำขอแล้ว” ตามจริง ไม่แย้มว่ามีบัญชี และแยก network failure ออกจากข้อความสำเร็จ

### UX-11 · ปุ่มช่วยกู้บัญชีเล็ก และ placeholder อ่านยาก [LIVE + ESTIMATE]

- **วัดจากหน้า Sign In:** Forgot Password ประมาณ **102 × 15 CSS px**, ปุ่มรูปตา **24 × 24**, Sign In **370 × 52**; placeholder ประมาณ **2.38:1** จากสีชั้นพื้นหลังและ alpha ใน CSS; label หลักประมาณ **4.60:1** และตัวอักษรบน CTA หลักประมาณ **7.65:1** การวัดขนาด Forgot เพียงอย่างเดียวไม่สรุปว่าละเมิด WCAG เพราะต้องดูข้อยกเว้นระยะห่างด้วย [auth CSS](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/login/Login.module.css#L67-L116) · [tokens](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/app/globals.css#L12-L43)
- **ปรับ/ผ่านเมื่อ:** label ที่มองเห็นคงอยู่และ hint ที่จำเป็นผ่าน 4.5:1 สำหรับข้อความขนาดปกติ; ยกเป้าแตะรูปตาและ Forgot ไปที่ 44 px ตามโทเคนโครงการหากพื้นที่รองรับ (เกณฑ์ผลิตภัณฑ์ ไม่ใช่เกณฑ์ WCAG AA 44 px); focus ring ไม่โดนขอบตัดและไม่พึ่งสีอย่างเดียว

### UX-12 · เปลี่ยนภาษาได้ในเครื่องคำนวณ แต่ไม่ต่อเนื่องข้ามหน้า [LIVE + SOURCE]

- Sign In/Sign Up ที่ตรวจเป็นอังกฤษ แต่คำอ่านรูปตาเป็นไทย; ภาษาใน calculator มีห้าแบบ แต่วิธี fallback ใน pricing/status/payment return ไม่เหมือนกัน; dropdown ใช้ธงและตัวย่อ และเปิดโดยยังไม่ย้ายโฟกัสไปที่ option ที่เลือก โค้ดอัปเดต `document.lang` ตาม BCP 47 อยู่แล้ว ควรรักษาไว้ [language selector](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/features/language/LanguageDropdown.tsx#L16-L24) · [keyboard](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/features/language/LanguageDropdown.tsx#L53-L125) · [document language](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/lib/LanguageContext.tsx#L22-L45) · [price locale](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/purchase/PurchaseClient.tsx#L182-L190) · [status copy](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/app/status/StatusClient.tsx#L109-L126)
- **ปรับ/ผ่านเมื่อ:** ให้ตัวเลือกภาษาแบบชื่อเต็มอยู่ที่ entry/account; เริ่มจาก TH/EN ครบทุก flow สำคัญและประกาศขอบเขตของภาษาอื่นอย่างตรงไปตรงมา; ใช้ `Intl` สำหรับเวลา/ราคา; เปิดรายการด้วยปุ่มแล้วโฟกัสอยู่ที่ค่าปัจจุบัน, ลูกศรเลื่อนได้และ Escape กลับปุ่มเดิม

### UX-13 · การเลือกแพ็กเกจต้องสื่อสิทธิ์ รูปแบบบิล และตัวที่เลือกให้ชัด [SOURCE]

- Card เป็น `role=button` แต่ active state อยู่ใน CSS ไม่บอก selection แก่โปรแกรมอ่านจอ; ส่วน Checkout CTA แสดงชื่อกับราคาแต่ไม่แสดงรอบจ่ายซ้ำในตัวสรุป; ถ้าต้องล็อกอินเมื่อเปิด recurring จะไป `/login` และ login กลับ `/` ไม่เก็บแพ็กเกจที่เลือก; Back ใช้ history อย่างเดียวจึงไม่รับประกันปลายทางเมื่อเปิด deep link [plans](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/purchase/PurchaseClient.tsx#L25-L73) · [redirect/back](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/purchase/PurchaseClient.tsx#L97-L147) · [plan selection](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/purchase/PurchaseClient.tsx#L167-L209) · [CTA](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/purchase/PurchaseClient.tsx#L307-L359) · [sign-in destination](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/login/LoginClient.tsx#L62-L97)
- **ปรับ/ผ่านเมื่อ:** ใช้ native radio group และสรุป “จ่ายวันนี้ / รอบถัดไป / ยกเลิกได้อย่างไร / สิทธิ์ที่เพิ่ม” ตาม config ฝั่ง server; recover แพ็กเกจเมื่อกลับจากการล็อกอินด้วยปลายทางภายในที่กำหนดไว้; deep link มีลิงก์กลับที่แน่นอน; ไม่เปลี่ยนนโยบายบิลก่อนเจ้าของยืนยัน

### UX-14 · หน้า Status ต้องบอกว่าข้อมูลเดิมอยู่คนละช่วงหรืออัปเดตไม่สำเร็จ [SOURCE]

- SWR เก็บข้อมูลเดิมขณะเปลี่ยน range; ป้าย range เปลี่ยนทันทีและ chart/model รับข้อมูล cache เดิมคู่กับ range ใหม่ได้ชั่วคราว; ถ้ามีข้อมูลอยู่แล้ว error ครั้งต่อไปมี live announcement แต่หน้าหลักยังอาจเห็น banner สีเขียวและเวลาสั้น ๆ โดยไม่มีป้ายว่าข้อมูลเก่า [fetch and state](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/app/status/StatusClient.tsx#L23-L55) · [updated UI](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/app/status/StatusClient.tsx#L109-L126) · [date labels/series](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/lib/status/status-model.ts#L109-L124) · [charts](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/app/status/StatusClient.tsx#L235-L251)
- **ปรับ/ผ่านเมื่อ:** เปลี่ยน 24h→7d ขณะตอบช้าแล้วกราฟเก่าต้องมีป้ายช่วงเก่าหรือ skeleton; error คงข้อมูลล่าสุดพร้อม “อัปเดตไม่ได้ • ครั้งล่าสุด …” ที่เห็นด้วยตา; แสดงวัน/เวลา/เขตเวลา, retry และข้อความสรุปหลักข้างกราฟ; ไม่ตีความว่าบริการล่มหรือปกติเมื่อยังไม่มีข้อมูล

### UX-15 · Tablet และมือถือมี CSS ซ้อนกัน ทำให้คุม layout ยาก [SOURCE]

- FormulaGrid ระบุสองคอลัมน์ที่ ≤900 px แล้วถูก rule ≤900 px ตัวถัดไปทับเป็นหนึ่งคอลัมน์; หน้า login มี block ที่คอมเมนต์ “≤400px” แต่จริง ๆ เป็น ≤640px และใช้ 80 px เผื่อ bottom nav ที่ไม่ปรากฏบนหน้า login ที่ตรวจ; shell มือถือมี fixed bottom nav กับ padding content คงที่คนละสูตร [formula grid](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/formulas/FormulaGrid.module.css#L18-L39) · [login breakpoint](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/login/Login.module.css#L278-L308) · [small-frame rule](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/login/Login.module.css#L409-L438) · [nav and clearance](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/app/globals.css#L1018-L1053)
- **ปรับ/ผ่านเมื่อ:** ทำ mobile-first จากพื้นที่ที่คอนเทนต์มีจริง ไม่ตัดสินจากชื่ออุปกรณ์; หนึ่งคอลัมน์ที่จอแคบ สองคอลัมน์เมื่อกว้างพอ; รวมความสูง nav และ safe area ไว้ตัวแปรเดียว; ที่ 320/360/390/768/900/901 px ไม่มี global horizontal scroll, โฟกัสและปุ่มสุดท้ายไม่ถูกบัง และไม่มีพื้นที่ว่างผิดจังหวะในหน้า auth

## P3 · ความน่าเชื่อถือของข้อความและ design system

### UX-16 · ตัวเลข “99.9% Accuracy” และคำสัญญา Premium ต้องมีหลักฐาน [SOURCE]

- 99.9% เป็นตัวเลขฝังตายตัวใน hero ไม่ได้มาจากผลทดสอบในโค้ดส่วนนั้น; metadata ซื้อแพ็กเกจระบุประวัติไม่จำกัด ขณะที่ endpoint ดึงล่าสุด 100 รายการต่อคำขอและ UI ที่ตรวจไม่ได้เสนอ pagination ตรงนี้; “ประหยัด 33%” สอดคล้องกับตัวเลขหน้าราคา (ประมาณ 33.27%) จึงไม่ใช่ประเด็นเดียวกัน [hero claim](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/HomeHero.tsx#L75-L87) · [pricing metadata](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/app/purchase/page.tsx#L8-L17) · [history list cap](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/app/api/history/route.ts#L40-L57) · [pricing copy](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/purchase/PurchaseClient.tsx#L25-L68)
- **ปรับ/ผ่านเมื่อ:** แทน 99.9% ด้วยข้อมูลที่พิสูจน์ได้ เช่น จำนวนสูตรหรือประเภทการคำนวณ; ทำตาราง Free/Pro/Premium ที่เทียบกับสิทธิ์จริง; ถ้าเก็บได้มากกว่า 100 แต่แสดงล่าสุด 100 ให้บอกอย่างนั้น ไม่สรุปว่า server ลบเกิน 100; คุมคำศัพท์ Calculatorai / Premium Math Calculator / MathCalc ให้มีแบรนด์หลักหนึ่งชื่อ

## แผนทำต่อแบบแยกงาน

| ลำดับ | ขอบเขตที่เสนอ | เกณฑ์จบและขอบเขตที่ไม่ควรเปลี่ยนพร้อมกัน |
|---|---|---|
| **PR A: First calculation** | UX-01 + UX-06 และตัด claim ใน UX-16 ที่ไม่มีหลักฐาน | ตัดสินใจ Guest/auth ก่อน; 5 คนลองหาและคำนวณสูตรแรกโดยไม่ต้องมีคนบอกทาง; ยังไม่แก้ backend หรือ redesign dashboard |
| **PR B: Keyboard + layout** | UX-04, 05, 09, 11, 15 | ใช้ checklists ด้านล่าง; คงธีมและโครงข้อมูล; แก้ state/focus และ CSS ก่อนเปลี่ยน layout ใหญ่ |
| **PR C: Calculator + history trust** | UX-02, 07, 08 | ใช้ fixture แทน production history; แยกผลการคำนวณออกจากผลการบันทึก; รักษาพฤติกรรมที่ PR #20 แก้แล้ว |
| **PR D: Account + localization** | UX-10, 12 | TH/EN core flow, ข้อความกู้บัญชีที่ไม่เปิดเผยข้อมูล, auth session transition; เทสต์ด้วยบัญชี staging |
| **PR E: Billing clarity** | UX-03, 13 และส่วน claims ของ UX-16 | ยืนยันเงื่อนไขแพ็กเกจก่อน; test mode/fixtures เท่านั้น; แยกเงื่อนไขบิลออกจากการปรับหน้าตา |
| **PR F: Status confidence** | UX-14 | ตรวจ stale/unknown, date range change และ retry ด้วย fixtures; ไม่ปรับ health checks ส่วน backend ใน PR นี้ |

**ข้อเสนอภาพรวม UI:** ใช้ครีมพีชกับ action หลักและ state ที่เลือกจริง; Login รักษาแผงทรงเครื่องคิดเลขแต่ลด animation ที่ขวางงาน; หน้า Formula ให้ search/filter อยู่เหนือรายการและให้ action คำนวณมองเห็นทันที; มือถือเก็บ 4 entry เดิมได้ แต่ใช้ panel ที่มีชื่อและปุ่มปิดชัด; Dashboard เน้นชื่อช่วงเวลาควบคู่ข้อมูลแทนตกแต่งเพิ่ม

## Acceptance matrix ก่อนขอ review งานแก้

| ตรวจอะไร | ตัวอย่างที่ต้องผ่าน |
|---|---|
| Responsive desktop + phone | 320, 360, 390, 768, 900, 901, 1280, 1440 CSS px; แนวนอน 740×390; 200% zoom และ reflow เทียบ 320 CSS px; ไม่บังปุ่มด้วย nav, keyboard หรือ notch |
| Keyboard | Tab/Shift+Tab/Escape, arrow navigation, focus visible, ไม่เข้าเมนูปิด, คืนโฟกัสหลังปิด dialog; shortcut Ctrl+K/⌘K บอกตรงกับเครื่อง |
| Screen reader / motion | VoiceOver iOS + NVDA Windows อย่างน้อยหนึ่งรอบใน staging; locale, ชื่อช่อง/หน่วย, error/ผลลัพธ์ และ reduced motion |
| Task scenarios | ผู้ใช้ใหม่ค้นและคำนวณ, ค่ายังกรอกค้างหลังกรอง, เปิดประวัติตอน offline, กลับจาก login, เปลี่ยนช่วงแอดมินบนมือถือ, range สถานะโหลดช้า, ตรวจการจ่ายเดิมโดยไม่สร้างรายการใหม่ |
| Data and audit limits | ใช้ข้อมูลจำลองหรือบัญชี staging, ไม่มีเงินจริง; ทดสอบ iOS Safari/Android Chrome บนเครื่องจริงก่อนประกาศรองรับ; รอบนี้ยังไม่ได้ทำขั้นตอนเหล่านี้ |

**ตัวชี้วัดที่เสนอ:** เวลาจนได้ผลคำนวณแรก, สัดส่วนผู้ใช้ที่หลุดก่อนเริ่มคำนวณ, อัตรา 0 ผลใน search, อัตราซิงก์ประวัติล้มเหลว และสัดส่วน payment return ที่ต้องกดตรวจใหม่ เปรียบเทียบก่อน/หลังโดยไม่เก็บสูตรที่กรอก อีเมล รหัสผ่าน หรือตัวระบุธุรกรรมดิบใน event

**มาตรฐานอ้างอิง:** [WCAG 2.2](https://www.w3.org/TR/WCAG22/) โดยเฉพาะ 1.4.3 Contrast (Minimum), 1.4.10 Reflow, 2.1.1 Keyboard, 2.4.11 Focus Not Obscured, 2.5.8 Target Size (Minimum), 3.3.1 Error Identification, 3.3.2 Labels or Instructions และ 4.1.3 Status Messages รายงานนี้เป็น UX audit ไม่ใช่การรับรองว่าเว็บผ่าน WCAG ครบทุกข้อ
