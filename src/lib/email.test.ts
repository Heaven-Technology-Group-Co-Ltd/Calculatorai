import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EmailConfigError, EmailSendError, sendEmail, senderAddress } from "./email";

const message = { to: "user@example.com", subject: "Hi", html: "<p>Hello</p>" };

describe("email transport (Resend HTTP API)", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
    process.env.EMAIL_API_KEY = "test-key";
    process.env.EMAIL_FROM = '"Calculator" <no-reply@calculatorai.click>';
    delete process.env.SMTP_FROM;
    delete process.env.NEXT_PUBLIC_APP_URL;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.EMAIL_API_KEY;
    delete process.env.EMAIL_FROM;
    delete process.env.SMTP_FROM;
  });
  it("posts the message to the Resend API with the bearer key", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 200 }));
    await sendEmail(message);
    expect(fetch).toHaveBeenCalledWith("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer test-key", "Content-Type": "application/json" },
      body: JSON.stringify({ from: '"Calculator" <no-reply@calculatorai.click>', to: ["user@example.com"], subject: "Hi", html: "<p>Hello</p>" }),
    });
  });
  it("fails loudly when EMAIL_API_KEY is missing", async () => {
    delete process.env.EMAIL_API_KEY;
    await expect(sendEmail(message)).rejects.toBeInstanceOf(EmailConfigError);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("throws EmailSendError with the upstream status when Resend rejects", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response("bad key", { status: 401 }));
    await expect(sendEmail(message)).rejects.toMatchObject({ name: "EmailSendError", status: 401 });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("prefers EMAIL_FROM over SMTP_FROM and derives the default from the app URL", () => {
    expect(senderAddress("https://calculatorai.click")).toBe('"Calculator" <no-reply@calculatorai.click>');
    delete process.env.EMAIL_FROM;
    process.env.SMTP_FROM = '"Legacy" <legacy@calculatorai.click>';
    expect(senderAddress("https://calculatorai.click")).toBe('"Legacy" <legacy@calculatorai.click>');
    delete process.env.SMTP_FROM;
    expect(senderAddress("https://calculatorai.click")).toBe('"Premium Math Calculator" <noreply@calculatorai.click>');
  });
  it("exports a typed send error", () => {
    expect(new EmailSendError("x", 500)).toMatchObject({ name: "EmailSendError", status: 500 });
  });
});
