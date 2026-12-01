/**
 * Email transport — Resend HTTP API (Workers-compatible; no SMTP sockets).
 *
 * Env:
 *   EMAIL_API_KEY — Resend API key (required; missing key is a config error)
 *   EMAIL_FROM    — verified sender; falls back to SMTP_FROM for one release
 */

const RESEND_ENDPOINT = "https://api.resend.com/emails";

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

export function senderAddress(baseUrl: string): string {
  return process.env.EMAIL_FROM ?? process.env.SMTP_FROM ?? `"Premium Math Calculator" <noreply@${new URL(baseUrl).hostname}>`;
}

export async function sendEmail(message: EmailMessage): Promise<void> {
  const apiKey = process.env.EMAIL_API_KEY;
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
  });

  if (!response.ok) {
    throw new EmailSendError(`Resend rejected the email (${response.status})`, response.status);
  }
}
