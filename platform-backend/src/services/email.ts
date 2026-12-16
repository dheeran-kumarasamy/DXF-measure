import nodemailer from "nodemailer";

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
      name: options.fromName || process.env.APP_NAME || "Construction App",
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
  const appName = process.env.APP_NAME || "Construction App";
  const fromRaw =
    process.env.SMTP_FROM ||
    process.env.BREVO_SMTP_FROM ||
    process.env.SMTP_USER ||
    process.env.BREVO_SMTP_LOGIN ||
    "no-reply@example.com";
  const parsedFrom = parseFromAddress(fromRaw);
  const from = parsedFrom.email ? fromRaw : "no-reply@example.com";
  const roleLabel = input.inviteeRole === "builder" ? "Builder" : "Architect Team";
  const invitedBy = input.invitedByEmail ? ` from ${input.invitedByEmail}` : "";

  const subject = `${appName}: ${roleLabel} invite`;
  const text = [
    `You have been invited as ${roleLabel}${invitedBy}.`,
    "",
    "Use the link below to sign up and accept your invite:",
    input.inviteLink,
    "",
    "This invite expires in 7 days.",
  ].join("\n");

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.5; color: #0f172a;">
      <h2 style="margin: 0 0 12px;">${appName} Invite</h2>
      <p>You have been invited as <strong>${roleLabel}</strong>${invitedBy}.</p>
      <p>Click the button below to sign up and accept your invite:</p>
      <p style="margin: 20px 0;">
        <a href="${input.inviteLink}" style="background:#0f766e;color:#fff;padding:10px 14px;border-radius:6px;text-decoration:none;display:inline-block;">Accept Invite</a>
      </p>
      <p>If the button doesn't work, use this link:</p>
      <p><a href="${input.inviteLink}">${input.inviteLink}</a></p>
      <p style="color:#64748b;">This invite expires in 7 days.</p>
    </div>
  `;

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
  const appName = process.env.APP_NAME || "Construction App";
  const fromRaw =
    process.env.SMTP_FROM ||
    process.env.BREVO_SMTP_FROM ||
    process.env.SMTP_USER ||
    process.env.BREVO_SMTP_LOGIN ||
    "no-reply@example.com";
  const parsedFrom = parseFromAddress(fromRaw);
  const from = parsedFrom.email ? fromRaw : "no-reply@example.com";

  const subject = `${appName}: Your verification code`;
  const text = [
    `Your ${appName} verification code is: ${input.otp}`,
    "",
    "This code expires in 10 minutes. Do not share it with anyone.",
  ].join("\n");

  const html = `
    <div style="font-family: Arial, sans-serif; line-height: 1.5; color: #0f172a;">
      <h2 style="margin: 0 0 12px;">${appName} — Email Verification</h2>
      <p>Use the code below to complete your registration:</p>
      <p style="font-size: 36px; font-weight: bold; letter-spacing: 8px; color: #0f766e; margin: 20px 0;">
        ${input.otp}
      </p>
      <p style="color:#64748b;">This code expires in <strong>10 minutes</strong>. Do not share it with anyone.</p>
    </div>
  `;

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
