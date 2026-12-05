import type { Metadata } from "next";
import { PurchaseSuccessClient } from "@/components/purchase/PurchaseSuccessClient";

export const metadata: Metadata = {
  title: "สถานะการชำระเงิน | Payment Status",
  description: "ตรวจสอบสถานะรายการชำระเงินเดิมของ Calculatorai",
};

export default function PurchaseSuccessPage() {
  return <PurchaseSuccessClient />;
}
