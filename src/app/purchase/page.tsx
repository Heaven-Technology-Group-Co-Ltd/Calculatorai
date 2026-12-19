import type { Metadata } from "next";
import { Suspense } from "react";
import { recurringEnabled } from "@/lib/recurring-billing";
import { newCheckoutEnabled } from "@/lib/payment-checkout-availability";
import { PurchaseClient } from "@/components/purchase/PurchaseClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "แพ็กเกจและราคา | Calculatorai",
  description: "เปรียบเทียบราคา ระยะเวลาใช้งาน และเงื่อนไขการต่ออายุของแพ็กเกจ Calculatorai",
};

export default function PurchasePage() {
  return (
    <Suspense fallback={null}>
      <PurchaseClient recurringBilling={recurringEnabled()} checkoutEnabled={newCheckoutEnabled()} />
    </Suspense>
  );
}
