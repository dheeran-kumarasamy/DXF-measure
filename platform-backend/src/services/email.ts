import nodemailer from "nodemailer";

const DEFAULT_APP_NAME = "Planohub.in";
const PLANOHUB_URL = "https://www.planohub.in";
const BUILDOHUB_URL = "https://Buildohub.in";

function resolveAppName(): string {
  const raw = String(process.env.APP_NAME || "").trim();
  if (!raw || raw.toLowerCase() === "construction app") return DEFAULT_APP_NAME;
  return raw;
}

function escapeHtml(value: string): string {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderEmailShell(input: { appName: string; badge: string; title: string; bodyHtml: string }): string {
  const wordmark =
    input.appName.toLowerCase() === "planohub.in" || input.appName.toLowerCase() === "planohub"
      ? `<span style="font-size:22px;font-weight:800;letter-spacing:-0.02em;color:#ffffff;">Plan<span style="color:#A8AE8A;">O</span>Hub<span style="font-size:12px;font-weight:600;color:#A8AE8A;margin-left:1px;">.in</span></span>`
      : `<span style="font-size:20px;font-weight:800;letter-spacing:-0.02em;color:#ffffff;">${escapeHtml(input.appName)}</span>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(input.title)}</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#1e293b;">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:#f1f5f9;padding:28px 14px;">
    <tr>
      <td align="center">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="width:100%;max-width:600px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="background-color:#1e293b;padding:20px 28px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
                <tr>
                  <td align="left" style="vertical-align:middle;"><a href="${PLANOHUB_URL}" style="text-decoration:none;">${wordmark}</a></td>
                  <td align="right" style="vertical-align:middle;"><span style="display:inline-block;background-color:rgba(249,115,22,0.18);border:1px solid rgba(249,115,22,0.45);color:#fdba74;font-size:10px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;padding:5px 10px;border-radius:999px;">${escapeHtml(input.badge)}</span></td>
                </tr>
              </table>
            </td>
          </tr>
          <tr><td style="height:3px;background-color:#f97316;font-size:0;line-height:0;">&nbsp;</td></tr>
          <tr>
            <td style="padding:30px 28px 20px;">
              <h1 style="margin:0 0 14px;font-size:21px;line-height:1.3;font-weight:800;color:#1e293b;">${escapeHtml(input.title)}</h1>
              ${input.bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:0 28px 26px;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:#fff7ed;border:1px solid #fed7aa;border-left:4px solid #f97316;border-radius:8px;">
                <tr>
                  <td style="padding:14px 16px;">
                    <div style="font-size:12px;font-weight:800;color:#9a3412;margin-bottom:4px;">All Your Building Material Needs</div>
                    <div style="font-size:13px;line-height:1.5;color:#475569;">
                      Looking to source cement, TMT steel, bricks, tiles, paints, plumbing, or electrical supplies? Visit
                      <a href="${BUILDOHUB_URL}" style="color:#ea580c;font-weight:700;text-decoration:underline;">${BUILDOHUB_URL}</a>
                      for reliable pricing and procurement for your projects.
                    </div>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="background-color:#f8fafc;border-top:1px solid #e2e8f0;padding:18px 28px;text-align:center;">
              <div style="font-size:12px;font-weight:700;color:#1e293b;margin-bottom:6px;">${escapeHtml(input.appName)} &middot; <span style="font-weight:500;color:#64748b;">DXF Geometry &middot; Validated BOQs &middot; Tamil Nadu Market Rates</span></div>
              <div style="font-size:11px;color:#64748b;">
                <a href="${PLANOHUB_URL}" style="color:#475569;text-decoration:none;font-weight:600;">Planohub.in</a> &nbsp;&bull;&nbsp;
                <a href="${BUILDOHUB_URL}" style="color:#ea580c;text-decoration:none;font-weight:600;">Buildohub.in</a>
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

type InviteEmailInput = {
  to: string;
  inviteLink: string;
  inviteeRole: "builder" | "architect";
  invitedByEmail?: string | null;
};

let transporter: nodemailer.Transporter | null = null;

function parseBool(value: string | undefined, defaultValue: boolean): boolean {
  if (value === undefined) return defaultValue;
  return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
}

let warnedMissingConfig = false;

function getBrevoApiKey(): string {
  return String(process.env.BREVO_API_KEY || process.env.BREVO_API_V3_KEY || "").trim();
}

function hasBrevoApiConfigured(): boolean {
  return Boolean(getBrevoApiKey());
}

function getBrevoApiUrl(): string {
  return String(process.env.BREVO_API_URL || "https://api.brevo.com/v3/smtp/email").trim();
}

function parseFromAddress(value: string | undefined): { email: string; name?: string } {
  const raw = String(value || "").trim();
  if (!raw) return { email: "" };

  const match = raw.match(/^(.*)<([^>]+)>$/);
  if (match) {
    const name = match[1].trim().replace(/^"|"$/g, "");
    const email = match[2].trim();
    return name ? { email, name } : { email };
  }

  return { email: raw };
}

async function sendViaBrevoApi(options: {
  to: string;
  subject: string;
  html: string;
  text: string;
  fromEmail: string;
  fromName?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const apiKey = getBrevoApiKey();
  if (!apiKey) return { ok: false, error: "Missing BREVO_API_KEY" };

  const body = {
    sender: {
      email: options.fromEmail,
      name:
        options.fromName && options.fromName.trim().toLowerCase() !== "construction app"
          ? options.fromName
          : resolveAppName(),
    },
    to: [{ email: options.to }],
    subject: options.subject,
    htmlContent: options.html,
    textContent: options.text,
  };

  try {
    const timeoutMs = Number(process.env.BREVO_API_TIMEOUT_MS || 8000);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    const response = await fetch(getBrevoApiUrl(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-key": apiKey,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!response.ok) {
      const errorText = (await response.text().catch(() => "")).trim();
      const detail = `Brevo API status=${response.status}${errorText ? ` ${errorText}` : ""}`;
      console.error(
        `[email] Brevo API send failed for ${options.to}: ${detail}`
      );
      return { ok: false, error: detail };
    }

    return { ok: true };
  } catch (error: any) {
    const isAbort = error?.name === "AbortError";
    const detail = isAbort ? "Brevo API request timeout" : `Brevo API request error: ${error?.message || error}`;
    console.error(
      `[email] Brevo API request failed for ${options.to}: ${detail}`
    );
    return { ok: false, error: detail };
  }
}

function isLikelySmtpConnectivityError(error: any): boolean {
  const msg = String(error?.message || "").toLowerCase();
  const code = String(error?.code || "").toLowerCase();
  return (
    msg.includes("timeout") ||
    msg.includes("timed out") ||
    msg.includes("connection") ||
    msg.includes("enotfound") ||
    msg.includes("esocket") ||
    msg.includes("econn") ||
    code.includes("timeout") ||
    code.includes("econn") ||
    code.includes("esocket")
  );
}

export type EmailDeliveryHealth = {
  smtp: {
    configured: boolean;
    host: string;
    port: number;
    secure: boolean;
    hasUser: boolean;
    hasPass: boolean;
    from: string;
  };
  brevoApi: {
    configured: boolean;
    url: string;
  };
  strategy: "smtp" | "brevo_api" | "unconfigured";
};

export function getEmailDeliveryHealth(): EmailDeliveryHealth {
  const host = String(process.env.SMTP_HOST || process.env.BREVO_SMTP_HOST || "smtp-relay.brevo.com").trim();
  const port = Number(process.env.SMTP_PORT || process.env.BREVO_SMTP_PORT || 587);
  const user = String(process.env.SMTP_USER || process.env.BREVO_SMTP_LOGIN || "").trim();
  const pass = String(process.env.SMTP_PASS || process.env.BREVO_SMTP_KEY || "").trim();
  const secure = parseBool(process.env.SMTP_SECURE, port === 465);
  const from = String(
    process.env.SMTP_FROM ||
      process.env.BREVO_SMTP_FROM ||
      process.env.SMTP_USER ||
      process.env.BREVO_SMTP_LOGIN ||
      ""
  ).trim();
  const brevoApiUrl = getBrevoApiUrl();
  const hasBrevoApiKey = Boolean(getBrevoApiKey());
  const hasSmtpUser = Boolean(user);
  const hasSmtpPass = Boolean(pass);
  const smtpConfigured = Boolean(host && hasSmtpUser && hasSmtpPass);

  const strategy: EmailDeliveryHealth["strategy"] = hasBrevoApiKey
    ? "brevo_api"
    : smtpConfigured
      ? "smtp"
      : "unconfigured";

  return {
    smtp: {
      configured: smtpConfigured,
      host,
      port,
      secure,
      hasUser: hasSmtpUser,
      hasPass: hasSmtpPass,
      from,
    },
    brevoApi: {
      configured: hasBrevoApiKey,
      url: brevoApiUrl,
    },
    strategy,
  };
}

function getTransporter(): nodemailer.Transporter | null {
  if (transporter) return transporter;

  // Generic SMTP envs (preferred), with Brevo-specific fallbacks for convenience.
  const host = process.env.SMTP_HOST || process.env.BREVO_SMTP_HOST || "smtp-relay.brevo.com";
  const port = Number(process.env.SMTP_PORT || process.env.BREVO_SMTP_PORT || 587);
  const user = process.env.SMTP_USER || process.env.BREVO_SMTP_LOGIN;
  const pass = process.env.SMTP_PASS || process.env.BREVO_SMTP_KEY;

  if (!host || !user || !pass) {
    if (!warnedMissingConfig) {
      const missing: string[] = [];
      if (!host) missing.push("SMTP_HOST (or BREVO_SMTP_HOST)");
      if (!user) missing.push("SMTP_USER (or BREVO_SMTP_LOGIN)");
      if (!pass) missing.push("SMTP_PASS (or BREVO_SMTP_KEY)");
      console.warn(
        `[email] SMTP transporter NOT configured — invite emails will not send. Missing env: ${missing.join(", ")}. ` +
          "Set these in backend/.env to enable email delivery."
      );
      warnedMissingConfig = true;
    }
    return null;
  }

  transporter = nodemailer.createTransport({
    host,
    port,
    secure: parseBool(process.env.SMTP_SECURE, port === 465),
    // Keep SMTP wait bounded so API fallback can run quickly when SMTP is blocked.
    connectionTimeout: Number(process.env.SMTP_CONNECTION_TIMEOUT_MS || 10000),
    greetingTimeout: Number(process.env.SMTP_GREETING_TIMEOUT_MS || 10000),
    socketTimeout: Number(process.env.SMTP_SOCKET_TIMEOUT_MS || 15000),
    auth: {
      user,
      pass,
    },
  });

  console.log(`[email] SMTP transporter configured: ${host}:${port} as ${user}`);
  return transporter;
}

export async function sendInviteEmail(input: InviteEmailInput): Promise<boolean> {
  const tx = getTransporter();
  const appName = resolveAppName();
  const fromRaw =
    process.env.SMTP_FROM ||
    process.env.BREVO_SMTP_FROM ||
    process.env.SMTP_USER ||
    process.env.BREVO_SMTP_LOGIN ||
    "noreply@planohub.in";
  const parsedFrom = parseFromAddress(fromRaw);
  const fromEmail = parsedFrom.email || "noreply@planohub.in";
  const fromName =
    parsedFrom.name && parsedFrom.name.trim().toLowerCase() !== "construction app"
      ? parsedFrom.name
      : appName;
  const from = `${fromName} <${fromEmail}>`;
  const roleLabel = input.inviteeRole === "builder" ? "Builder" : "Architect Team";
  const invitedBy = input.invitedByEmail ? ` from ${input.invitedByEmail}` : "";
  const safeLink = escapeHtml(input.inviteLink);

  const subject = `${appName}: ${roleLabel} invitation`;
  const text = [
    "Hello,",
    "",
    `You have been invited to join ${appName} as ${roleLabel}${invitedBy}.`,
    "",
    "Use the link below to accept your invitation and get started:",
    input.inviteLink,
    "",
    "This invitation expires in 7 days.",
    "",
    `For all your building material needs, visit: ${BUILDOHUB_URL}`,
    "",
    `— ${appName}`,
  ].join("\n");

  const html = renderEmailShell({
    appName,
    badge: `${roleLabel} Invite`,
    title: `You're Invited to ${appName}`,
    bodyHtml: `
      <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#334155;">Hello, you have been invited to collaborate on <strong>${escapeHtml(appName)}</strong> as <strong>${escapeHtml(roleLabel)}</strong>${input.invitedByEmail ? ` by <strong>${escapeHtml(input.invitedByEmail)}</strong>` : ""}.</p>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0;">
        <tr>
          <td align="center" style="border-radius:8px;background-color:#f97316;">
            <a href="${safeLink}" style="display:inline-block;padding:12px 24px;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:8px;">Accept Invitation</a>
          </td>
        </tr>
      </table>
      <p style="margin:14px 0 4px;font-size:12px;color:#64748b;">If the button doesn&rsquo;t work, copy and paste this link:</p>
      <p style="margin:0 0 12px;font-size:12px;word-break:break-all;"><a href="${safeLink}" style="color:#2563eb;text-decoration:underline;">${safeLink}</a></p>
      <p style="margin:0;font-size:12px;color:#64748b;">This invitation expires in 7 days.</p>`,
  });

  if (hasBrevoApiConfigured()) {
    const sentViaApi = await sendViaBrevoApi({
      to: input.to,
      subject,
      text,
      html,
      fromEmail: parsedFrom.email || "no-reply@example.com",
      fromName: parsedFrom.name || appName,
    });
    if (sentViaApi.ok) {
      console.log(`[email] Invite email sent to ${input.to} via Brevo API`);
      return true;
    }
    console.warn(`[email] Invite Brevo API send failed for ${input.to}: ${sentViaApi.error || "Unknown error"}`);
    return false;
  }

  if (!tx) {
    // SMTP config is optional in local/dev. Try Brevo API fallback if configured.
    return sendViaBrevoApi({
      to: input.to,
      subject,
      text,
      html,
      fromEmail: from,
      fromName: appName,
    }).then((result) => result.ok);
  }

  try {
    const result = await tx.sendMail({
      from,
      to: input.to,
      subject,
      text,
      html,
    });
    console.log(`[email] Invite email sent to ${input.to} (messageId=${result.messageId})`);
    return true;
  } catch (sendErr: any) {
    console.error(
      `[email] sendMail failed for ${input.to}: ${sendErr?.code || ""} ${sendErr?.message || sendErr}`
    );
    if (isLikelySmtpConnectivityError(sendErr)) {
      const sentViaApi = await sendViaBrevoApi({
        to: input.to,
        subject,
        text,
        html,
        fromEmail: from,
        fromName: appName,
      });
      if (sentViaApi) {
        console.log(`[email] Invite email fallback via Brevo API succeeded for ${input.to}`);
        return true;
      }
    }
    return false;
  }
}

type OtpEmailInput = {
  to: string;
  otp: string;
  purpose?: string;
};

export async function sendOtpEmail(input: OtpEmailInput): Promise<void> {
  const tx = getTransporter();
  const appName = resolveAppName();
  const fromRaw =
    process.env.SMTP_FROM ||
    process.env.BREVO_SMTP_FROM ||
    process.env.SMTP_USER ||
    process.env.BREVO_SMTP_LOGIN ||
    "noreply@planohub.in";
  const parsedFrom = parseFromAddress(fromRaw);
  const fromEmail = parsedFrom.email || "noreply@planohub.in";
  const fromName =
    parsedFrom.name && parsedFrom.name.trim().toLowerCase() !== "construction app"
      ? parsedFrom.name
      : appName;
  const from = `${fromName} <${fromEmail}>`;

  const subject = `${appName}: Your verification code`;
  const text = [
    `Your ${appName} verification code is: ${input.otp}`,
    "",
    "This code expires in 10 minutes. Do not share it with anyone.",
    "",
    `For all your building material needs, visit: ${BUILDOHUB_URL}`,
    "",
    `— ${appName}`,
  ].join("\n");

  const html = renderEmailShell({
    appName,
    badge: "Verification Code",
    title: "Verify Your Email Address",
    bodyHtml: `
      <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#334155;">Use the verification code below to verify your email on <strong>${escapeHtml(appName)}</strong>:</p>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:#f8fafc;border:2px dashed #A8AE8A;border-radius:10px;margin:0 0 18px;">
        <tr><td align="center" style="padding:18px 16px;"><div style="font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:34px;font-weight:800;letter-spacing:8px;color:#1e293b;">${escapeHtml(input.otp)}</div></td></tr>
      </table>
      <p style="margin:0;font-size:13px;color:#64748b;">This code expires in <strong>10 minutes</strong>. Do not share it with anyone.</p>`,
  });

  if (hasBrevoApiConfigured()) {
    const sentViaApi = await sendViaBrevoApi({
      to: input.to,
      subject,
      text,
      html,
      fromEmail: parsedFrom.email || "no-reply@example.com",
      fromName: parsedFrom.name || appName,
    });
    if (sentViaApi.ok) {
      console.log(`[email] OTP email sent to ${input.to} via Brevo API`);
      return;
    }
    throw new Error(`Email delivery failed: ${sentViaApi.error || "Brevo API request failed"}`);
  }

  if (!tx) {
    const sentViaApi = await sendViaBrevoApi({
      to: input.to,
      subject,
      text,
      html,
      fromEmail: from,
      fromName: appName,
    });
    if (sentViaApi.ok) {
      console.log(`[email] OTP email sent to ${input.to} via Brevo API fallback`);
      return;
    }
    throw new Error(
      `Email service is not configured. ${sentViaApi.error || "Please contact support or try again later."}`
    );
  }

  try {
    await tx.sendMail({ from, to: input.to, subject, text, html });
    console.log(`[email] OTP email sent to ${input.to}`);
  } catch (sendErr: any) {
    const code = String(sendErr?.code || "").trim();
    const responseCode = sendErr?.responseCode ? ` responseCode=${sendErr.responseCode}` : "";
    const detail = String(sendErr?.response || sendErr?.message || sendErr || "Unknown SMTP error").trim();
    console.error(`[email] OTP send failed for ${input.to}: ${code}${responseCode} ${detail}`);
    if (isLikelySmtpConnectivityError(sendErr)) {
      const sentViaApi = await sendViaBrevoApi({
        to: input.to,
        subject,
        text,
        html,
        fromEmail: from,
        fromName: appName,
      });
      if (sentViaApi.ok) {
        console.log(`[email] OTP email fallback via Brevo API succeeded for ${input.to}`);
        return;
      }
      const apiDetail = sentViaApi.error ? `; ${sentViaApi.error}` : "";
      throw new Error(`Email delivery failed: ${code || "SMTP"}: ${detail}${apiDetail}`);
    }
    const prefix = code ? `${code}: ` : "";
    throw new Error(`Email delivery failed: ${prefix}${detail}`);
  }
}
