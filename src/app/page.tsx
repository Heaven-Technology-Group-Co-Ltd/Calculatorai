import type { Metadata } from "next";
import { AppShell } from "@/components/AppShell";
import { SplashGate } from "@/components/SplashGate";

export const metadata: Metadata = {
  title: "Calculatorai | เครื่องคิดเลขคณิตศาสตร์ & วิทยาศาสตร์",
  description: "ค้นหาสูตรคณิตศาสตร์และวิทยาศาสตร์ แล้วคำนวณจากค่าที่คุณกรอก",
};

export default function Home() {
  return (
    <SplashGate>
      <AppShell />
    </SplashGate>
  );
}
