import type { Metadata } from "next";
import { Suspense } from "react";
import { StatusClient } from "./StatusClient";

export const metadata: Metadata = {
  title: "สถานะระบบ | System Status",
  description: "ตรวจสอบความพร้อมใช้งานและสถานะการทำงานของบริการทั้งหมดแบบเรียลไทม์",
};

export default function StatusPage() {
  return <Suspense fallback={null}><StatusClient /></Suspense>;
}
