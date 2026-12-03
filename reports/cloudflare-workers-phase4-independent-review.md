# Code Review อิสระและเปรียบเทียบ — Cloudflare Workers Phase 4

วันที่ตรวจ: 2026-12-02  
ขอบเขต: commit `9d2c148` เทียบ `8920548`, สถานะ HEAD `9d2c148`, เอกสาร `docs/cloudflare-workers-phase4.md` และรายงาน `reports/cloudflare-workers-phase4-code-review.md` ที่มีอยู่ใน workspace

## ผลการประเมิน

**ยังไม่พร้อมสำหรับ cutover:** พบ 2 ประเด็น P1 และ 2 ประเด็น P2 เพิ่มเติมจากรายงานเดิม โดยเฉพาะลำดับ deploy ที่อาจนำ production traffic ไป Worker ก่อน smoke test และการไม่ได้เตรียม Preview secrets แยก ทั้งนี้ Phase 4 ระบุสถานะ PREPARED อยู่แล้ว ไม่ใช่หลักฐานว่า deploy สำเร็จ

## ข้อค้นพบ

### P1-1 — ผูก production domain ก่อนผ่าน smoke test

- หลักฐาน: `cloudflare.config.ts:16` ระบุ custom domain; `docs/cloudflare-workers-phase4.md:93-97,118-120` ให้ deploy/promote พร้อม domain ก่อน smoke test แต่ `:139-141` กลับระบุให้ switch ภายหลัง
- ผลกระทบ: การตั้ง Custom Domain สามารถสร้าง DNS ที่ชี้ไป Worker ได้ตั้งแต่ขั้น deploy หรืออาจชน DNS เดิมจนตั้งค่าไม่สำเร็จ จึงไม่รับประกันว่า Netlify จะยังรับ traffic จนถึงขั้น 6 ตาม runbook [Cloudflare Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
- แนวทาง: แยกการ upload/deploy เพื่อทดสอบออกจากการตั้ง production trigger/domain; ยืนยันว่ามีทาง rollback ที่ทดสอบได้ และตั้ง domain หลัง gate ที่ต้องผ่านเท่านั้น ยังไม่ได้ทดลองกับ zone จริง

### P1-2 — Preview ไม่ได้เตรียม secrets แยกและใช้ URL production

- หลักฐาน: `docs/cloudflare-workers-phase4.md:77-90` ตั้ง secrets สำหรับ Worker แล้วสั่ง Preview โดยไม่มีขั้นตอน provision secrets ของ Preview; `cloudflare.config.ts:21` กำหนด URL production คงที่ และ `src/lib/auth.ts:14` ใช้เป็น Better Auth baseURL
- ผลกระทบ: Cloudflare ระบุว่าแต่ละ Preview มี variables, secrets และ bindings ของตนเอง จึงไม่อาจสรุปว่า Preview จะได้รับ production secrets จากคำสั่งที่ระบุ การทดสอบ auth, redirect และ email ด้วย preview hostname ก็ไม่ยืนยัน parity เมื่อ base URL ยังชี้ production และอาจกระทบข้อมูลจริงหากใช้บริการ production ร่วมกัน [Cloudflare Previews](https://developers.cloudflare.com/workers/previews/)
- แนวทาง: กำหนด preview-specific secrets, base URL, OAuth callback และ test resources โดยไม่เผย secret; ทดสอบ login, email และ checkout บน Preview ก่อนใช้ผล smoke เป็น gate

### P2-1 — ค่า env ที่จำเป็นหายไปยัง build/deploy ได้

- หลักฐาน: `cloudflare.config.ts:23-27` ใช้ `?? ""` กับทุกตัวแปร; `src/lib/supabase-client.ts:14-17` จะ throw เมื่อไม่มี `SUPABASE_URL`; runbook `docs/cloudflare-workers-phase4.md:100-109` บอกให้ export แต่ไม่มีขั้นตรวจค่าก่อน promotion และยอมรับว่ายังไม่ยืนยัน vars ที่อัปโหลด
- ผลกระทบ: shell ที่ลืม export อาจสร้าง config ด้วยค่าว่างและ promote version ที่บริการสำคัญใช้ไม่ได้ แม้ build ผ่าน; ยังไม่ได้ยืนยัน vars บน Worker จริง
- แนวทาง: เพิ่ม preflight ตรวจตัวแปรที่จำเป็นแบบไม่แสดงค่า และตรวจ bindings ของ version ที่จะ promote ก่อนนำ traffic เข้า

### P2-2 — คำอธิบาย TCP ของ Workers กว้างเกินหลักฐาน

- หลักฐาน: `docs/cloudflare-workers-phase4.md:56-65` ระบุว่า Workers ไม่มี raw TCP และ `nodejs_compat` ไม่รองรับ ขณะที่ [เอกสาร TCP sockets](https://developers.cloudflare.com/workers/runtime-apis/tcp-sockets/) ระบุว่ามี outbound TCP โดยมีข้อจำกัด เช่น port 25 ถูกห้ามโดยปริยาย
- ผลกระทบ: ข้อสรุปว่าวิธีตรวจ SMTP ใช้ไม่ได้ทุกกรณีอาจทำให้เลือกแนวทางผิด รายงานเดิมก็ยืนยันว่า `net.connect` ไม่รองรับโดยไม่แสดง runtime evidence การทำงานของ `net.connect` และ endpoint ที่ใช้จริงยังต้องตรวจเฉพาะกรณีบน Workers
- แนวทาง: แก้คำอธิบายให้แยก API, port และข้อจำกัดจริง พร้อมพิสูจน์ probe หรือเลือก health check ของบริการ email ที่สอดคล้องกับระบบปัจจุบัน

## เปรียบเทียบกับรายงานเดิม

| รายการในรายงานเดิม | ผลตรวจรอบนี้ |
| --- | --- |
| Deploy, secrets, staging และ cutover ยังไม่รัน | เห็นตรงกัน เป็นงานค้างตามสถานะ PREPARED; เพิ่ม P1 เรื่องลำดับ domain และ Preview secrets |
| SMTP health probe ยังไม่ตัดสินใจ | เห็นตรงกันว่าเป็น gate ที่ยังเปิด แต่ไม่ยืนยันข้ออ้างว่า Workers ไม่มี raw TCP; ดู P2-2 |
| Var propagation ยังไม่ยืนยัน | เห็นตรงกัน; เพิ่ม P2-1 เรื่อง config ยอมรับค่าว่างและไม่มี preflight |
| Env audit ตก `SMTP_PORT`, `NEXT_PUBLIC_URL`; เพิ่ม `.env`-only key | เห็นตรงกันตามขอบเขตที่เอกสารอ้าง `NEXT_PUBLIC_URL` ที่พบอยู่ใน test เท่านั้น; เป็นความคลาดเคลื่อนใน audit ไม่ใช่หลักฐานว่า runtime ต้องตั้งค่านี้ |
| `SMTP_FROM`, `NODE_ENV`, `NEXT_RUNTIME` ใช้สัญลักษณ์ V ไม่ตรง legend | เห็นตรงกันว่า legend/ตารางไม่สอดคล้อง; ไม่สรุปว่า runtime binding เหล่านั้นมีอยู่จริง |
| `NEXTAUTH_URL` ยังอยู่ใน test | เห็นตรงกันสำหรับ test; ไม่พบเหตุให้ถือว่า runtime ต้องใช้ |
| ไม่มี `Log.txt` / vault session ใน diff | ยืนยันว่าไม่อยู่ใน commit ที่ตรวจ เป็นข้อสังเกตด้านกระบวนการ ไม่ใช่ runtime finding |
| รูปแบบ commit message และ duplicated config | เป็นข้อสังเกตด้านรูปแบบ/ดุลยพินิจ ไม่พบผลกระทบที่เพียงพอจะจัดเป็น defect |
| ไม่มี scope creep | เห็นตรงกันสำหรับ commit ที่ตรวจ: เปลี่ยน config กับเอกสาร |

## การตรวจและข้อจำกัด

- `pnpm verify:vinext` ผ่าน type-check, 75 test files / 307 tests และ vinext build; build มี warning รวมทั้ง route classification บางรายการเป็น unknown
- `pnpm lint` ผ่าน exit 0 มี 16 warnings รวมไฟล์ `.claude` ใน workspace
- ตรวจ syntax `vinext-cloudflare previews deploy --help` และ `cf workers secrets update --help` จาก CLI ที่ติดตั้ง แต่ไม่ได้ส่งคำสั่ง deploy หรือเปลี่ยน secrets
- ไม่ได้ตรวจ Cloudflare account, DNS, production traffic, Preview secrets, Stripe, OAuth หรือ Netlify runtime; ไม่ยืนยันว่า cutover เกิดขึ้นแล้ว
- พยายามรัน `codex review --commit 9d2c148` ด้วย model ที่ skill ระบุ แต่บัญชีไม่รองรับ `gpt-5.3-codex` (`model_not_found`); ผลนี้จึงเป็นการตรวจ repository และเอกสารด้วยตนเองและการตรวจอิสระ ไม่ใช่ผลสำเร็จจาก Codex CLI
- ไม่ stage ไฟล์ untracked เดิมหรือรัน `lint:fix` เพราะการตรวจและเปรียบเทียบครั้งนี้ต้องรักษาไฟล์ใน workspace; รายงานเดิมไม่ถูกแก้ไข

## บริบท Second Brain

- Known Knowledge / Relevant Project History: session Phase 1 ระบุการเปลี่ยน transport จาก SMTP เป็น Resend; เป็นข้อมูลประวัติ
- Current Context: ใช้ไฟล์ repository และ commit ข้างต้นเป็นหลัก
- Related Notes: `math-calculator-vault/03-Sessions/2026-12-02--cf-phase1-email-resend.md`
- Unknown / Unverified: สถานะ deployment, bindings, DNS, branch protection และ credentials จริง
