/**
 * Email transport — Resend HTTP API (Workers-compatible; no SMTP sockets).
 *
 * Env:
 *   EMAIL_API_KEY — Resend API key (required; missing key is a config error)
 *   EMAIL_FROM    — verified sender; falls back to SMTP_FROM for one release
 */

const RESEND_ENDPOINT = "https://api.resend.com/emails";
const SEND_TIMEOUT_MS = 10_000;
const MAX_ERROR_BODY = 500;

export class EmailConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailConfigError";
  }
}

export class EmailSendError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "EmailSendError";
  }
}

interface EmailMessage {
  to: string;
  subject: string;
  html: string;
}

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

export function senderAddress(baseUrl: string): string {
  return (
    nonEmpty(process.env.EMAIL_FROM) ??
    nonEmpty(process.env.SMTP_FROM) ??
    `"Premium Math Calculator" <noreply@${new URL(baseUrl).hostname}>`
  );
}

export async function sendEmail(message: EmailMessage): Promise<void> {
  const apiKey = nonEmpty(process.env.EMAIL_API_KEY);
  if (!apiKey) throw new EmailConfigError("EMAIL_API_KEY is not set");

  const response = await fetch(RESEND_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: senderAddress(process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"),
      to: [message.to],
      subject: message.subject,
      html: message.html,
    }),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    const trimmed = detail.trim().slice(0, MAX_ERROR_BODY);
    throw new EmailSendError(
      trimmed
        ? `Resend rejected the email (${response.status}): ${trimmed}`
        : `Resend rejected the email (${response.status})`,
      response.status,
    );
  }
}
