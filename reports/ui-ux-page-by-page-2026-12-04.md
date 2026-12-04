# Calculatorai: ตรวจ UI/UX ทีละหน้าและรายงานผลเช็ก

รอบต่อจาก [รายงาน 16 จุดและแผน 6 PR](./ui-ux-audit-2026-12-04.md) · ซอร์สที่ตรวจ: [`b9267ca`](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/commit/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4) · Branch: `mana/ui-ux-audit-20261204` · รายงานและเช็กลิสต์เท่านั้น ไม่มีการแก้แอป

**สรุปการครอบคลุม:** เปิดดู **8 หน้าสาธารณะ + 404** โดยนับหลักฐานจากทั้งสองรอบ ตรวจมุมมองลืมรหัสผ่านเพิ่มในหน้า Login ตรวจเส้นทางแอดมิน **5 แท็บ + ทางเข้าหลัก `/dashboard`** แบบไม่ล็อกอิน และเรนเดอร์หน้าภายในทั้ง 5 แท็บกับหน้าตั้งค่าย่อย 4 หน้าด้วยข้อมูลจำลอง ไม่ใช่การทดสอบหลังล็อกอินจริง

| ป้าย | ความหมาย |
|---|---|
| **จริง** | Cloud Chromium เปิดดูหน้าบน `calculatorai.click` โดยไม่ล็อกอิน ใช้จอเดสก์ท็อปเท่านั้น |
| **จริง: ทางเข้าที่ถูกกั้น** | URL แอดมินพาไปหน้า Login; ยืนยันเส้นทางของผู้ไม่ล็อกอิน ไม่ใช่ผลของผู้ใช้ธรรมดาที่ล็อกอินหรือบัญชีแอดมิน |
| **จำลอง** | Tests/React render-to-static-markup ไม่รันเซิร์ฟเวอร์ ไม่ใช้บัญชีหรือข้อมูลจริง; ไม่ยืนยันหน้าตา CSS, การกดจริง, การทำงานของ effect หรือ API |
| **ซอร์ส** | อ่านโค้ด/สไตล์และรายการเส้นทาง; เป็นหลักฐานของเงื่อนไขในโค้ด ไม่แปลว่าทำซ้ำอาการบน production แล้ว |

## ผู้ใช้ทั่วไป · ทุกหน้าและมุมมองสำคัญ

| หน้า / มุมมอง | หลักฐานและผล | สิ่งที่ควรปรับหรือยืนยันก่อนปิดงาน |
|---|---|---|
| **/** หน้าเริ่ม | **จริง:** รอ splash จนขึ้น Ready to Calculate; กด Explore ไป Sign In | **UX-01:** ตกลง Guest vs login-first; ตัดเวลารอเทียม; CTA ต้องสื่อปลายทางจริง |
| **/** เครื่องคำนวณหลังเข้าใช้งาน | **ซอร์ส + จำลอง:** ไล่ shell, ค้นหา, ระดับ/แผนก, สูตร, ผลและ restore; tests เดิมยืนยันแก้ตัวเลขแล้วคำนวณใหม่และเลือกประวัติรายการเดิมอีกครั้งได้ | **UX-06–08/15:** ฟิลเตอร์ที่ล้างได้, ชี้ช่องผิดและประกาศผล, รักษา draft, ปุ่มไม่โดน keyboard บัง; ยังไม่เทสต์เซสชันจริง |
| **/** ประวัติ + ยืนยันลบ | **ซอร์ส + จำลอง:** tests เดิมแยก action คืนค่า/ลบ ไม่ซ้อนปุ่ม; ไล่ empty, drawer และ bottom sheet, การยืนยันล้างทั้งหมด | **UX-02/09:** เพิ่มปุ่มปิดมือถือ, สถานะโหลด/ซิงก์/ลบผิดพลาด และทาง retry; ยังไม่ทดสอบการลบหรือซิงก์กับข้อมูลจริง |
| **/** Info / ภาษา / โปรไฟล์ / ยืนยันออกจากระบบ | **ซอร์ส + จำลองบางส่วน:** ตรวจการเปิด dialog, tab คู่มือมือถือ/PC, ตัวเลือกภาษา 5 แบบ, profile และ logout confirmation; accessibility จาก source ไม่ใช่การเดิน Tab จริง | **UX-04/12:** ปุ่มเมนูและคืน focus, ชื่อฟังก์ชันอ่านรู้เรื่องทุกภาษา; ต้องทดสอบ profile/logout แยกด้วยบัญชี staging |
| **/login** | **จริง:** email/password มี label/autocomplete, Google button และ Sign Up; แอปไม่มี H1 ตาม DOM รอบก่อน | **UX-10/11:** H1, แยก field error, ขนาด Forgot และคอนทราสต์; ยังไม่กด Sign In หรือ Google |
| **/login → Forgot Password** | **จริง:** กดเปิดมุมมองได้โดยอยู่ URL เดิม เห็น Send Reset Link และ Back to Sign In; **จำลอง:** tests เดิมแยกข้อความ server error กับ network failure | **UX-10:** คืน focus ไปที่ email และกลับตำแหน่งถูกต้อง; สถานะส่ง/โหลดผิดพลาดชัด; ไม่ส่งเมลจริง |
| **/signup** | **จริง:** เปิดได้ มี Name, Email, Password, Confirm Password และปุ่ม Google; **ซอร์ส:** ตรวจ validation, สถานะรออีเมล และทาง Sign In | **UX-10/12:** อธิบายข้อกำหนดก่อนกรอก, required semantics, localize label/คำแนะนำ; ยังไม่สมัครจริง |
| **/verify** | **จริง (ไม่มี token):** เห็น Verification Failed, ข้อความให้ใช้ลิงก์จากอีเมล, Go Home และ Back to Sign Up | เพิ่มทางขออีเมลยืนยันใหม่ที่หาเจอง่ายโดยไม่เปิดเผยว่ามีบัญชี; ลิงก์ valid/expired/ใช้แล้วต้องทดสอบที่ staging |
| **/reset-password** | **จริง (ไม่มี token):** เห็น Invalid reset link และมีลิงก์ Sign In; **ซอร์ส:** มี form และ success เมื่อผ่านเงื่อนไข | เพิ่มทาง “ขอลิงก์ใหม่” ที่ตรงกว่า Sign In, อธิบายว่าลิงก์อาจหมดอายุหรือไม่ครบ; ยังไม่ได้รีเซ็ตรหัสผ่านจริง |
| **/purchase** | **จริง:** เห็น Monthly/Yearly/Lifetime; เลือก Monthly แล้ว CTA เปลี่ยนเป็น Monthly Pro $9.99 โดยไม่กดชำระ; **จำลอง:** tests เดิมตรวจสถานะแพ็กเกจที่มีแล้ว | **UX-13:** ประกาศแพ็กเกจที่เลือกแก่ screen reader, ใส่รอบจ่ายในสรุปก่อน checkout และรักษาแพ็กเกจเมื่อกลับจาก Login; ยังไม่ทดสอบ Stripe หรือ billing flag |
| **/purchase/success** | **จริง (ไม่มี session ID):** ขึ้น Verifying Payment → Verification Failed → Try Again แต่ **ชื่อแท็บยังเป็น Purchase Successful** | **UX-03:** ปรับ title ให้กลางหรือสะท้อนสถานะ, เทียบ “ตรวจรายการเดิม” กับ “เริ่มซื้อใหม่”, ไม่ชวนซื้อซ้ำเมื่อยังยืนยันไม่ได้; ยังไม่เทสต์ paid/pending ด้วย Stripe |
| **/status** | **จริง:** เห็น KPI, การ์ดบริการ, กราฟและ Incident timeline; เปลี่ยน 24H → 7D → 30D แล้ว selection กับป้ายช่วงกราฟเปลี่ยนตรงกันหลังอัปเดต | **UX-14:** ยังต้องจำลองข้อมูลตอบช้าและ stale/error; การสลับสำเร็จรอบนี้ไม่ยืนยันว่าไม่มีข้อมูลเก่าค้างทุกกรณี |
| **404 (เส้นทางทดสอบที่ไม่มีอยู่)** | **จริง:** เห็น Page not found และ Back to Calculator | รักษาทางกลับหลักและตรวจว่า focus กลับไปยังหัวหน้าถูกต้อง; มีชื่อหัวหน้าและข้อความช่วยแก้ที่อ่านได้ ไม่ต้องเดาจากกราฟิก |
| **Loading (สถานะ ไม่ใช่หน้าที่มี URL แยก)** | **ซอร์ส:** route fallback หลัก [คืน `null`](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/app/loading.tsx#L1-L3) ขณะที่บางหน้ามี spinner ของตัวเอง | ใช้ fallback ที่บอกว่าโหลดอะไรเฉพาะจุดที่รอนาน เข้าถึงได้ และแยกจาก splash เปิดแอป; ต้องทดสอบด้วยเน็ตจำลอง |

## แอดมิน · ครบทุกแท็บและทุกหน้าตั้งค่าย่อย

ก่อนล็อกอิน เปิดทั้ง `/dashboard` และ `/dashboard/{overview,analytics,finance,users,settings}` แล้วทุกเส้นทางไป `/login` ตามที่เห็นจริง ส่วนตารางด้านล่างมาจากซอร์สและ render ด้วยบัญชีจำลองเท่านั้น ไม่ใช้ข้อมูลลูกค้า

| หน้าภายใน | หลักฐาน | สิ่งที่ต้องปรับ/ยืนยัน |
|---|---|---|
| **Overview** | **จำลอง:** render โครง KPI/Traffic/Devices/Top Pages/Conversion/Revenue/Activity/Health ในสภาวะ loading/ไม่มีข้อมูล/error | **UX-05:** เลือกช่วงวันบนมือถือ; บอกสถานะ refresh, ช่วงวัน และแยกส่วนที่โหลดไม่ได้ออกจากตัวเลข 0 |
| **Analytics** | **จำลอง:** render ทั้ง 3 สภาวะ; กรณี API error มีข้อความกู้คืน/ลองใหม่ใน markup | เพิ่มสรุปข้างกราฟและคำอธิบาย metric/ช่วงวัน; ตรวจ tab order และหน่วยใน tooltip บน staging |
| **Finance** | **จำลอง:** render KPI, revenue และ plan breakdown ทั้ง 3 สภาวะ; **ซอร์ส:** ป้ายยอดถูกระบุว่า Gross payments (selected range) แล้ว แต่ Churn ยังแสดงขีดคงที่ | แยก “ยังไม่ได้คำนวณ” ออกจาก 0% และไม่แสดง placeholder เหมือน metric จริง; ยืนยันสกุลเงินและช่วงวันด้วย fixture |
| **Users** | **จำลอง:** ตาราง render ใน loading/ไม่มีข้อมูล/error; tests เดิมตรวจข้อความสถานะและข้อความผิดพลาดของ action dialog | ตรวจค้นหา กรอง แบ่งหน้า อ่านตารางมือถือ และคืน focus หลังปิด dialog; ทดสอบ action ด้วยข้อมูลจำลอง ไม่ส่งข้อความหรือเปลี่ยนสถานะผู้ใช้จริง |
| **Settings** | **จำลอง:** shell render และนำแต่ละ panel ด้านล่างมา render แยก; **ซอร์ส:** active ปัจจุบันบอกผ่าน CSS แต่ไม่มี selected semantics | เพิ่มสถานะที่โปรแกรมอ่านจออ่านได้, ป้าย “บันทึกแล้ว/บันทึกไม่สำเร็จ” และแยกค่าที่ยังไม่ได้บันทึกจากค่าปัจจุบัน |
| ↳ **General** | **จำลอง:** panel render โดยมี ToastProvider; **ซอร์ส:** แยก load/save states | pending, error และ status ต้องเห็นชัด; ห้ามบันทึกทับจากหน้าที่ยังโหลดข้อมูลเดิมไม่ครบ |
| ↳ **Security** | **จำลอง:** panel render ได้ | ระบุส่วนที่ดูอย่างเดียว/เปลี่ยนได้ให้ชัด; ไม่เปลี่ยนกฎความปลอดภัยจริงเพื่อเทสต์ UX |
| ↳ **Billing** | **จำลอง:** panel render ได้ | อธิบายว่าสถานะไหนมาจากระบบและทำอะไรได้บ้าง; ไม่ทดสอบกับข้อมูลการเงินจริง |
| ↳ **Webhooks** | **จำลอง:** panel render ได้โดยไม่ส่ง request | ตรวจ empty/error, คำยืนยันการลบและข้อความหลังทดสอบกับปลายทางจำลอง; ไม่เปิดดูปลายทางจริง ไม่ส่ง webhook |

อ้างซอร์สทางเข้าและแท็บ: [เส้นทาง dashboard](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/app/dashboard/%5B%5B...tab%5D%5D/page.tsx#L10-L37) · [Settings tabs](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/dashboard/pages/SettingsPage.tsx#L11-L43) · [Finance tiles](https://github.com/Heaven-Technology-Group-Co-Ltd/Calculatorai/blob/b9267cab4f2ddaab3dbb3bca1e97a59c12c433c4/src/components/dashboard/pages/FinancePage.tsx#L11-L27)

## หลักฐานการตรวจและรายการที่ยังเปิดอยู่

- **39 tests ผ่านจาก 13 ไฟล์ที่มีอยู่แล้ว:** ฟอร์มบัญชี, formula restoration, HistorySidebar, การเลือกแพ็กเกจตามสิทธิ์, โมเดล/ตัวเลข Status และบางส่วนของแอดมิน tests ชุดนี้ไม่ได้ยืนยันหน้าตาทุกหน้า
- **19 การตรวจ mock render ผ่าน:** 5 dashboard panels × 3 สถานะ (loading/empty/error) และ Settings ย่อยอีก 4 panels; stub fetch ให้ล้มเหลวถ้ามีการเรียก และตรวจว่าไม่ได้เรียก ไม่มีการแนบ harness ชั่วคราวไว้ใน PR
- **ยังไม่ผ่าน end-to-end:** Desktop และมือถือหลังล็อกอินด้วยบัญชีผู้ใช้/แอดมินจริงใน staging, mobile keyboard/safe area, screen reader บนอุปกรณ์จริง, email token จริงและ Stripe test-mode ไม่ได้ทดสอบ จึงไม่ควรติ๊ก “ครบทุกสถานการณ์”
- **เกณฑ์ปิดก่อนเริ่ม merge งานแก้:** ใช้บัญชี staging สองระดับสำหรับหน้าที่ถูกกั้น, เทสต์ที่ 320/390/768/900/901 px, สลับช่วงวัน/ภาษา, เทสต์ checkout เดิมด้วย Stripe test mode, และใช้ fixtures สำหรับ outage / history sync error ไม่ใช้ production data
- **ไม่มีการแก้ UI รอบนี้:** Draft PR ใช้เก็บ audit และแผนแก้เท่านั้น; ถ้าจะลงมือให้เริ่มจากเส้นทางคำนวณครั้งแรก แล้วไปจัดการประวัติและ flow หลังชำระเงินตามลำดับ
