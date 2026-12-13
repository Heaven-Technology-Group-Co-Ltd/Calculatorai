import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Verification } from "./payment-verification";

const fixture = vi.hoisted(() => ({
  sessionId: "cs_test_original" as string | null,
  lang: "en",
  status: { kind: "pending" } as Verification,
  attempts: [] as unknown[],
  index: 0,
  focus: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => ({ get: () => fixture.sessionId }) }));
vi.mock("@/lib/LanguageContext", () => ({ useLanguage: () => ({ language: fixture.lang }) }));
vi.mock("react", async (original) => ({
  ...(await original<typeof React>()),
  useState(initial: unknown) {
    const index = fixture.index++;
    return [index === 1 ? fixture.status : initial, (value: unknown) => fixture.attempts.push(value)];
  },
  useEffect() {},
  useRef: () => ({ current: { focus: fixture.focus } }),
}));
vi.mock("framer-motion", () => ({
  motion: { div: ({ children }: { children: React.ReactNode }) => <div>{children}</div> },
  useReducedMotion: () => true,
}));

import { PurchaseSuccessClient } from "./PurchaseSuccessClient";
import { metadata } from "@/app/purchase/success/page";

function paymentReturn() {
  const element = PurchaseSuccessClient() as React.ReactElement<{ sessionId: string | null }>;
  return (element.type as (props: typeof element.props) => React.ReactElement)(element.props);
}

function locate(node: React.ReactNode, type: string): React.ReactElement<{ onClick?: () => void }> | undefined {
  if (Array.isArray(node)) return node.map((n) => locate(n, type)).find(Boolean);
  if (!React.isValidElement<{ children?: React.ReactNode; onClick?: () => void }>(node)) return;
  return node.type === type ? node : locate(node.props.children, type);
}

describe("payment return UI", () => {
  beforeEach(() => {
    fixture.lang = "en";
    fixture.status = { kind: "pending" };
    fixture.index = 0;
    fixture.attempts = [];
    fixture.sessionId = "cs_test_original";
  });
  afterEach(() => vi.clearAllMocks());

  it("uses a neutral document title and makes the pending state explicit", () => {
    expect(metadata.title).toBe("สถานะการชำระเงิน | Payment Status");
    const markup = renderToStaticMarkup(paymentReturn());
    expect(markup).toContain("Payment not yet confirmed");
    expect(markup).toMatch(/<h1[^>]*tabindex="-1"/i);
    expect(markup).toContain("don&#x27;t pay again");
    expect(markup).not.toContain('href="/purchase"');
  });

  it("the retry button re-runs verification instead of navigating to buy", () => {
    const button = locate(paymentReturn(), "button");
    expect(button).toBeDefined();
    button?.props.onClick?.();
    expect(fixture.focus).toHaveBeenCalledOnce();
    expect(fixture.attempts[0]).toEqual({ kind: "checking" });
    expect((fixture.attempts[1] as (n: number) => number)(0)).toBe(1);
  });

  it("shows a received payment but no entitlement promise", () => {
    fixture.status = { kind: "paid", payment: {
      status: "complete", paymentStatus: "paid", amountTotal: 999, currency: "usd",
    } };
    const markup = renderToStaticMarkup(paymentReturn());
    expect(markup).toContain("Payment received");
    expect(markup).toContain("can&#x27;t yet confirm");
    expect(markup).toContain("9.99");
    expect(markup).not.toContain("Your premium features are now active");
  });

  it("renders missing-link recovery in Thai without a retry or purchase CTA", () => {
    fixture.lang = "th";
    fixture.sessionId = null;
    fixture.status = { kind: "missing" };
    const markup = renderToStaticMarkup(paymentReturn());
    expect(markup).toContain("ไม่พบลิงก์รายการชำระ");
    expect(markup).not.toContain("<button");
    expect(markup).not.toContain('href="/purchase"');
  });
});
