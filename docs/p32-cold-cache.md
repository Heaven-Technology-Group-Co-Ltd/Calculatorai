# P3.2 · Cold status benchmark

**PENDING · Canary 0%** วัดตามรอบเวลา 5 นาทีจาก 20 ธันวาคม 2026 16:00 UTC ถึง 27 ธันวาคม 2026 16:00 UTC (23:00 ไทย) รวม 2,016 รอบต่อจุด การวัดนี้ใช้ QA ของ Calculatorai แยกจาก UptimeRobot ไม่แก้ monitor ไม่เปลี่ยนเส้นทาง Production

## ขอบเขตและต้นทุน

- ฐาน P3.1 ที่ commit 80c53f8 คือ Worker calculatorai-staging-p31-shared เวอร์ชัน 1133bf73-1d2f-419c-997f-b1f3bfb70f55 อายุ cache ที่ edge ไม่เกิน 18 วินาที เมื่อข้อมูลในตัวกลางหมดอายุ จะรอ RPC
- P3.2 คือ calculatorai-staging-p32 เวอร์ชัน 660d86ad-c047-4910-9e71-6339ce679e92 ใช้ GET /api/status และสัญญา JSON เดียวกัน อ่าน snapshot QA ที่มีอยู่ผ่าน status_p2_read ใช้ publishable key ไม่มีการเปลี่ยน schema, probe, retention หรือ writer ที่เขียนประวัติ
- ทุกนาที publisher อ่าน QA หนึ่งครั้งแล้วกระจาย snapshot ที่ผ่านการตรวจ schema และอายุไปยัง 8 Durable Objects แยกภูมิภาค แต่ละแห่งเก็บเฉพาะข้อมูลล่าสุดและปฏิเสธการย้อนเวลา Edge Cache API เก็บได้ 10 วินาที ระหว่าง cache miss อ่านสำเนาโดยตรง ไม่มีการเรียก QA บนเส้นทางคำขอ เมื่ออายุเกิน 120 วินาทีหรือเวลาเกินอนาคต 5 วินาที จะรายงาน degraded และข้อมูลไม่พร้อม
- การลด latency แลกกับการอ่านล่วงหน้าประมาณ 10,081 รอบและส่งสำเนาสูงสุด 80,648 ครั้งต่อสัปดาห์แม้ไม่มี traffic รวมถึงการเก็บผลทดสอบและค่าใช้ Durable Objects ยังไม่ได้วัดใบเรียกเก็บเงินจริง หากการกระจายล้มเหลวอาจเห็นข้อมูลช้ากว่ารุ่นเดิม ต้องติดตามอายุข้อมูลควบคู่กับความเร็ว
- ระยะเวลา P3.2 วัด cold ที่ edge ส่วนสำเนาภูมิภาคเป็นข้อมูลเตรียมไว้ล่วงหน้า การทดลองไม่ได้ล้าง state ทุกชั้นหรือบังคับ cold start ของ runtime

## วิธีวัด

1. ใช้ [Cloudflare alarms](https://developers.cloudflare.com/durable-objects/api/alarms/) อิง UTC แทนการนับจากเวลาจบรอบ ตั้ง alarm ถัดไปก่อนเริ่มงาน หยุดเองเมื่อจบหน้าต่าง ใช้เลขรอบเป็น key และไม่ยิงย้อนหลังเมื่อพลาด
2. เครื่องวัด 8 ตัวเริ่มห่างกัน 33 วินาที ขอ [location hints](https://developers.cloudflare.com/durable-objects/reference/data-location/) apac-se, apac-ne, apac, oc, wnam, enam, weur, eeur ตรวจ edge จริงจาก CF-Ray กับ X-QA-Colo บันทึกรหัสที่ซ้ำกันและห้ามอ้างว่าทุกเมืองได้รับการทดสอบ
3. เรียกทั้งสอง Worker พร้อมกันผ่าน public fetch วัดจนอ่าน response body จบ เก็บ HTTP, cache mode, observedAt, อายุ, status และ Server-Timing ของ handler, shield, replica, RPC หน่วย ms เวลาต่างชั้นอาจทับกัน ห้ามบวก percentile ระหว่างชั้น
4. แยกเครื่อง Windows สำหรับ HTTPS IPv4 เปิดการเชื่อมต่อใหม่ทุกครั้ง บันทึกผลใน .wrangler/p32/bangkok งาน Calculatorai-P32-QA-BKK-20261220 เริ่มเวลาไทย 23:04:30 ใช้เวลาเครื่องและสิทธิ์ผู้ใช้ที่ลงชื่อเข้าใช้ ถ้าเครื่องหลับหรือปิดอาจขาดรอบ อ้างอิงเมืองจริงจาก CF-Ray เท่านั้น
5. เทียบเฉพาะคู่ที่ทั้งสอง arm พลาด cache บน edge เดียวกัน คิด P95 แบบ nearest rank และรายงานเวลารวมทุกคำขอแยกกัน ข้อมูลน้อยกว่า 1,000 คู่ต่อกลุ่มใช้ดูแนวโน้ม ต้องตรวจครบ 2,016 รอบต่อเครื่องภายในหน้าต่าง พร้อมเทียบจำนวนข้อมูลขาด HTTP error, delayed, degraded, stale และ false green โดยตรง การวัดล้มเหลวไม่ถือว่าผ่านเพราะ latency ต่ำ
6. เป้าหมาย P95 <500 ms ตรวจแยกตามตำแหน่งจริงและเครื่องวัด หากพบ false green ห้ามปล่อย Canary ให้ SRE ตรวจสอบทันที ผลวัดที่ผ่านไม่ใช่สิทธิ์เปิด Production ต้องผ่าน [เกณฑ์ P3](p3-canary.md) และได้รับอนุมัติก่อน

## ตรวจผลและหยุดงาน

### ตัวเก็บข้อมูล Windows

งานเดิมเรียก wscript.exe ด้วย //B //NoLogo และใช้ [bangkok-hidden.vbs](../scripts/p32/bangkok-hidden.vbs) เปิด Node ด้วย window style 0 โดยตรง รอจนจบแล้วคืน exit code ให้ Task Scheduler ไม่ต้องเปิด cmd.exe หรือ PowerShell สำหรับรอบเก็บข้อมูล ไฟล์สำหรับรันจริงเป็นสำเนา bangkok-hidden.vbs และ bangkok.mjs ใน .wrangler/p32/background เพื่อให้การเปลี่ยน Git branch ไม่ทำให้ตัวเก็บข้อมูลหยุด ตั้ง working directory เป็น repo root คงไฟล์ผลเดิมไว้ใน .wrangler/p32/bangkok

วันที่ 21 ธ.ค. เวลาไทย ขาดรอบ 01:59:30 ถึง 02:34:30 รวม 8 รอบ ตรงกับช่วงที่ Windows Event Log หยุด 01:54:47 และเริ่มอีกครั้ง 02:35:03 น. ระบบไม่เติมข้อมูลย้อนหลัง คอลัมน์ Missing นับช่องว่างถึงรอบล่าสุดที่ได้รับ และตรวจครบทุกช่องเมื่อจบสัปดาห์ จึงต้องรายงานความต่อเนื่องของกรุงเทพฯ แยกจากผลบน Cloudflare

### การติดตาม

- จาก repo root ใช้ PowerShell 7 และ Node 24 รัน `./scripts/p32/collect.ps1` อ่านผลแบบแบ่งหน้าและสร้าง benchmark.md, pairs.csv, summary.json ใน .wrangler/p32 ที่ Git ไม่ติดตาม ใช้ credential ที่เข้ารหัสในบัญชี Windows เดิม ห้ามส่งไฟล์ control.xml หรือเผยแพร่ token
- SRE ตรวจจำนวนรอบและ alarm ล่าสุดของทุก station จาก JSON รายสถานี ตรวจ publisher.failed, การกระจายครบและอายุข้อมูล ประเมิน edge ที่สลับระหว่างรอบแยกต่างหาก ใช้ไฟล์ดิบตรวจว่าเมื่อ observedAt ตรงกัน สถานะที่รายงานตรงกัน
- หากจำเป็นต้องหยุดก่อนกำหนด ให้หยุดงาน Windows เฉพาะชื่อนี้ ใช้ POST ที่ยืนยันตัวตนกับ /__lab?station=ชื่อสถานี&stop=1 ของ P3.2 ให้ครบ publisher และ 8 จุด ตรวจ next เป็น null เก็บหลักฐานก่อนปิด workers.dev เฉพาะ Worker P3.2 การหยุด benchmark ไม่ต้องย้อนข้อมูลหรือเปลี่ยน P3.1
- สิ้นสุดสัปดาห์ให้เก็บผลและปิดการเข้าถึง Worker ทดลองหลังตรวจหลักฐาน ไม่มีการขยายการทดลองอัตโนมัติ
