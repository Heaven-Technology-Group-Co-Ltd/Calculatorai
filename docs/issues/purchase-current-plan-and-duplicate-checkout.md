# Issue: `/purchase` Does Not Show Current Plan or Block Duplicate Purchases (e.g., Existing `lifetime` Users)

- **Date:** 2026-12-03
- **Status:** Open (Diagnosed, ready for PR)
- **Environment:** Production (`https://calculatorai.click/purchase`)
- **Affected Files:**
  - `src/lib/plans.ts`
  - `src/components/purchase/PurchaseClient.tsx` (+ `Purchase.module.css`)
  - `src/app/api/payments/create-checkout-session/route.ts`

---

## 1. Symptom

1. A signed-in user completes a Stripe Checkout purchase (e.g. **Lifetime Access — $199**) and is redirected back to `https://calculatorai.click`.
2. The Stripe webhook updates the user's account (`users.plan = "lifetime"`), and the Profile modal displays `Plan: Lifetime` / `Status: Active`.
3. However, when the user visits `/purchase`:
   - There is **no indication** of which plan the user currently owns.
   - All three plan cards (`Monthly Pro`, `Yearly Premium`, `Lifetime Access`) remain selectable.
   - The **`Proceed to Checkout (Lifetime Access • $199)`** button remains enabled, allowing the user to pay again for the same plan or a lower tier.

---

## 2. Root Cause Analysis

### 2.1 Session Already Exposes `user.plan`, but `PurchaseClient` Never Reads It

- `src/lib/auth-config.ts` (`customSessionPayload`, lines 22–37) already queries `users.is_admin, plan` and exposes `session.user.plan` to clients.
- Other client components (`ProfileModal.tsx`, `AuthButton.tsx`, `Sidebar.tsx`) read `authClient.useSession()` (`@/lib/auth-client`).
- `src/components/purchase/PurchaseClient.tsx` (lines 74–280) **never calls `authClient.useSession()`** and has no `currentPlan` state, so it always renders as if the visitor has no plan (`selectedPlan` hardcoded to `"yearly"` at line 79).

### 2.2 Checkout API Does Not Guard Against Duplicate / Downgrade Purchases

- `src/app/api/payments/create-checkout-session/route.ts` (lines 87–115) calls `getSessionFromRequest(request)` only to attach `client_reference_id` and `metadata.user_id`.
- It never checks `users.plan` in Supabase before creating a Stripe Checkout Session, so a user who already owns `lifetime` (or the same/higher tier) can still initiate a new payment.

---

## 3. Recommended Implementation Plan

### 3.1 Shared Plan Upgrade Rules (`src/lib/plans.ts`)

Add a single shared helper so the UI and API enforce identical rules:

```ts
const PLAN_RANK: Record<string, number> = {
  free: 0,
  monthly: 1,
  basic: 1,
  yearly: 2,
  pro: 2,
  enterprise: 2,
  lifetime: 3,
};

export function canPurchasePlan(
  currentPlan: string | null | undefined,
  targetPlan: CheckoutPlanId,
): boolean {
  const currentRank = PLAN_RANK[(currentPlan ?? "free").toLowerCase()] ?? 0;
  const targetRank = PLAN_RANK[targetPlan] ?? 0;
  return targetRank > currentRank;
}
```

Resulting behavior:
- `free` / `undefined` → can buy `monthly`, `yearly`, `lifetime`
- `monthly` → cannot re-buy `monthly`; can upgrade to `yearly` or `lifetime`
- `yearly` → cannot buy `monthly` or `yearly`; can upgrade to `lifetime`
- `lifetime` → cannot buy any plan (`canPurchasePlan` returns `false` for all)

### 3.2 Frontend UI (`src/components/purchase/PurchaseClient.tsx` & `Purchase.module.css`)

1. Read the current session via `authClient.useSession()`:
   ```ts
   const { data: session } = authClient.useSession();
   const currentPlan = (session?.user as { plan?: string } | undefined)?.plan ?? "free";
   ```
2. **Current Plan Banner (when `currentPlan !== "free"`):**
   - Display a clear status banner above the plan grid showing the active plan (EN/TH), e.g.:
     - EN: `Current Plan: Lifetime Access` (or `Monthly Pro` / `Yearly Premium`)
     - TH: `แพ็กเกจปัจจุบันของคุณ: ตลอดชีพ`
3. **Plan Cards (`plans.map(...)`):**
   - Compute `isCurrentPlan = pkg.id === currentPlan` and `isPurchasable = canPurchasePlan(currentPlan, pkg.id)`.
   - If `isCurrentPlan`:
     - Show a **"Current Plan" / "แพ็กเกจปัจจุบัน"** badge on the card.
     - Disable card selection (`aria-disabled="true"`, no `onClick` / `onKeyDown` selection).
   - If `!isPurchasable` (e.g. `monthly` when user has `yearly`, or any card when user has `lifetime`):
     - Visually mute/disable the card and prevent selection.
4. **Default Selection & Checkout CTA:**
   - Ensure `selectedPlan` defaults to the first purchasable plan (e.g. `yearly` if purchasable, otherwise `lifetime`, or `null` if `currentPlan === "lifetime"`).
   - When `currentPlan === "lifetime"` (or no purchasable plan is selected):
     - Disable the Checkout button (`disabled={loading || !selectedPurchasablePlan}`) and update its label to e.g.:
       - EN: `You already have Lifetime Access`
       - TH: `คุณมีแพ็กเกจตลอดชีพแล้ว`

### 3.3 Backend Guard (`src/app/api/payments/create-checkout-session/route.ts`)

When `userId` is present (logged-in checkout):

1. Query the user's current plan from Supabase:
   ```ts
   const { data: userRow, error: userError } = await getSupabaseAdmin()
     .from("users")
     .select("plan")
     .eq("id", userId)
     .single();
   ```
2. Check `canPurchasePlan(userRow?.plan, planId)`:
   - If `false`, return `409 Conflict` (or `400` via `badRequestResponse`) with a clear error message, e.g. `"You already have this plan or a higher-tier plan."`
3. Keep guest checkout (`!userId`) working as before.

*(Optional UI polish noticed during testing: in `ProfileModal`, text contrast on the light gray card background is low because text is light/white — consider adjusting text color in a follow-up or same PR.)*

---

## 4. Tests to Add / Update

1. **`src/lib/plans.test.ts`:**
   - Test `canPurchasePlan` across `free`, `monthly`, `yearly`, `lifetime`, and admin plans (`basic`, `pro`, `enterprise`).
2. **`src/components/purchase/PurchaseClient.test.tsx`:**
   - Mock `authClient.useSession()` (`@/lib/auth-client`):
     - Guest / `free`: all 3 plans selectable, `Proceed to Checkout` enabled.
     - `monthly`: `Monthly Pro` marked as current/disabled, `Yearly` / `Lifetime` selectable.
     - `lifetime`: `Lifetime Access` marked as current, Checkout CTA disabled.
3. **`src/app/api/payments/create-checkout-session/route.test.ts`:**
   - Rejects checkout when `users.plan === "lifetime"` or `users.plan === planId`.
   - Allows upgrade (`monthly` → `yearly` / `lifetime`) and guest checkout (`!userId`).

---

## 5. Verification Checklist

1. Run unit tests & build gate:
   ```pwsh
   pnpm vitest run src/lib/plans.test.ts src/components/purchase/PurchaseClient.test.tsx src/app/api/payments/create-checkout-session/route.test.ts
   pnpm verify:vinext
   ```
2. Deploy to Cloudflare production and test on `https://calculatorai.click/purchase` while signed in as `krmamusicnightcore@gmail.com` (`lifetime`):
   - `Lifetime Access` card shows **Current Plan / แพ็กเกจปัจจุบัน**.
   - Checkout CTA is disabled and cannot initiate a duplicate Stripe Checkout session.
