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
      signal: expect.any(AbortSignal),
    });
  });
  it("wires the timeout signal through to fetch so a stalled send cannot hang the route", async () => {
    const controller = new AbortController();
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
    vi.mocked(fetch).mockImplementation((_url, init) => {
      const signal = init?.signal;
      return new Promise((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason));
      });
    });

    const pending = sendEmail(message);
    expect(timeoutSpy).toHaveBeenCalledWith(10_000);
    controller.abort(new DOMException("timed out", "TimeoutError"));

    await expect(pending).rejects.toMatchObject({ name: "TimeoutError" });
    timeoutSpy.mockRestore();
  });
  it("fails loudly when EMAIL_API_KEY is missing", async () => {
    delete process.env.EMAIL_API_KEY;
    await expect(sendEmail(message)).rejects.toBeInstanceOf(EmailConfigError);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("treats a whitespace-only EMAIL_API_KEY as missing", async () => {
    process.env.EMAIL_API_KEY = "   ";
    await expect(sendEmail(message)).rejects.toBeInstanceOf(EmailConfigError);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("trims a copy-pasted API key before building the auth header", async () => {
    process.env.EMAIL_API_KEY = "  test-key\n";
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 200 }));
    await sendEmail(message);
    expect(vi.mocked(fetch).mock.calls[0][1]?.headers).toMatchObject({ Authorization: "Bearer test-key" });
  });
  it("throws EmailSendError with the upstream status and body when Resend rejects", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response("domain not verified", { status: 422 }));
    await expect(sendEmail(message)).rejects.toMatchObject({
      name: "EmailSendError",
      status: 422,
      message: "Resend rejected the email (422): domain not verified",
    });
  });
  it("caps the upstream error body it echoes into logs", async () => {
    vi.mocked(fetch).mockResolvedValue(new Response("x".repeat(2_000), { status: 500 }));
    await expect(sendEmail(message)).rejects.toMatchObject({ message: `Resend rejected the email (500): ${"x".repeat(500)}` });
  });
  it("prefers EMAIL_FROM over SMTP_FROM and derives the default from the app URL", () => {
    expect(senderAddress("https://calculatorai.click")).toBe('"Calculator" <no-reply@calculatorai.click>');
    delete process.env.EMAIL_FROM;
    process.env.SMTP_FROM = '"Legacy" <legacy@calculatorai.click>';
    expect(senderAddress("https://calculatorai.click")).toBe('"Legacy" <legacy@calculatorai.click>');
    delete process.env.SMTP_FROM;
    expect(senderAddress("https://calculatorai.click")).toBe('"Premium Math Calculator" <noreply@calculatorai.click>');
  });
  it("skips an empty-string EMAIL_FROM instead of sending from an empty address", () => {
    process.env.EMAIL_FROM = "";
    process.env.SMTP_FROM = '"Legacy" <legacy@calculatorai.click>';
    expect(senderAddress("https://calculatorai.click")).toBe('"Legacy" <legacy@calculatorai.click>');
    process.env.SMTP_FROM = "";
    expect(senderAddress("https://calculatorai.click")).toBe('"Premium Math Calculator" <noreply@calculatorai.click>');
  });
  it("exports a typed send error", () => {
    expect(new EmailSendError("x", 500)).toMatchObject({ name: "EmailSendError", status: 500 });
  });
});
