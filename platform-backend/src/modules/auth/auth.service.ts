import { pool } from "../../config/db";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { signAuthToken } from "../../config/jwt";
import { sendInviteEmail, sendOtpEmail } from "../../services/email";

function getFrontendBaseUrl(referer?: string): string {
  // Try to use the referer header first (most reliable in production)
  if (referer) {
    try {
      const url = new URL(referer);
      return `${url.protocol}//${url.host}`;
    } catch (e) {
      // Fall through to env variables
    }
  }

  // Fall back to environment variables
  const envUrl = process.env.FRONTEND_URL || process.env.VITE_FRONTEND_URL;
  if (envUrl) {
    return envUrl.replace(/\/$/, "");
  }

  // Final fallback for local development
  return "http://localhost:5173";
}

function buildInviteLink(token: string, referer?: string): string {
  const baseUrl = getFrontendBaseUrl(referer);
  return `${baseUrl}/accept-invite?token=${token}`;
}

function normalizeOrgRole(role?: string | null): "head" | "member" | null {
  const raw = String(role || "").trim().toLowerCase();
  if (raw === "head") return "head";
  if (raw === "member") return "member";
  return null;
}

async function createBuilderOrganization(
  client: { query: (sql: string, params?: any[]) => Promise<any> },
  email: string,
  preferredName?: string | null,
  userId?: string | null
): Promise<string> {
  let orgName = String(preferredName || "").trim();

  if (!orgName && userId) {
    const profile = await client.query(
      `SELECT company_name FROM builder_profiles WHERE user_id = $1 LIMIT 1`,
      [userId]
    );
    orgName = String(profile.rows[0]?.company_name || "").trim();
  }

  if (!orgName) {
    const emailPrefix = String(email || "").trim().toLowerCase().split("@")[0] || "builder";
    orgName = `${emailPrefix.replace(/[^a-z0-9]+/g, " ").trim() || "Builder"} Builder`;
  }

  const organization = await client.query(
    `INSERT INTO organizations (name, type)
     VALUES ($1, 'builder')
     RETURNING id`,
    [orgName]
  );

  return organization.rows[0].id;
}

export async function sendRegistrationOtp(email: string): Promise<{ sent: boolean }> {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  if (!normalizedEmail) throw new Error("Email is required");

  // Rate-limit: block if a valid (unused, non-expired) OTP was issued within the last 60 seconds
  const recent = await pool.query(
    `SELECT created_at FROM email_otps
     WHERE email = $1 AND purpose = 'registration' AND used_at IS NULL AND expires_at > NOW()
     ORDER BY created_at DESC LIMIT 1`,
    [normalizedEmail]
  );
  if (recent.rows.length > 0) {
    const secondsAgo = (Date.now() - new Date(recent.rows[0].created_at).getTime()) / 1000;
    if (secondsAgo < 60) {
      throw new Error("Please wait before requesting another code");
    }
  }

  // Invalidate any previous unused OTPs for this email
  await pool.query(
    `UPDATE email_otps SET used_at = NOW()
     WHERE email = $1 AND purpose = 'registration' AND used_at IS NULL`,
    [normalizedEmail]
  );

  const otp = String(Math.floor(100000 + Math.random() * 900000));
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

  const insertResult = await pool.query(
    `INSERT INTO email_otps (email, otp_code, purpose, expires_at)
     VALUES ($1, $2, 'registration', $3)
     RETURNING id`,
    [normalizedEmail, otp, expiresAt]
  );

  try {
    await sendOtpEmail({ to: normalizedEmail, otp });
  } catch (error: any) {
    await pool.query(`DELETE FROM email_otps WHERE id = $1`, [insertResult.rows[0].id]);
    const message = String(error?.message || error || "Failed to send verification code");
    throw new Error(message.startsWith("Email delivery failed") ? message : `Email delivery failed: ${message}`);
  }

  return { sent: true };
}

async function validateRegistrationOtp(email: string, otp: string): Promise<void> {
  const { rows } = await pool.query(
    `SELECT id, otp_code, attempts FROM email_otps
     WHERE email = $1 AND purpose = 'registration' AND used_at IS NULL AND expires_at > NOW()
     ORDER BY created_at DESC LIMIT 1`,
    [email]
  );

  if (rows.length === 0) {
    throw new Error("OTP expired or not found. Please request a new code.");
  }

  const record = rows[0];

  if (record.attempts >= 5) {
    throw new Error("Too many incorrect attempts. Please request a new code.");
  }

  if (record.otp_code !== String(otp).trim()) {
    await pool.query(
      `UPDATE email_otps SET attempts = attempts + 1 WHERE id = $1`,
      [record.id]
    );
    const remaining = 4 - record.attempts;
    throw new Error(`Incorrect verification code. ${remaining} attempt${remaining === 1 ? "" : "s"} remaining.`);
  }

  // Mark as used
  await pool.query(
    `UPDATE email_otps SET used_at = NOW() WHERE id = $1`,
    [record.id]
  );
}

export async function registerUser(input: {
  email: string;
  password: string;
  role: "architect" | "builder" | "dealer" | "admin";
  otp?: string;
  organizationName?: string;
  phoneNumber?: string;
  dealerData?: {
    shopName: string;
    productCategoryId?: string;
    productCategoryIds?: string[];
    location?: string;
    contactNumber?: string;
    city?: string;
    state?: string;
  };
  builderData?: {
    companyName?: string;
    contactPhone?: string;
    serviceLocations?: string;
    specialties?: string;
  };
}) {
  const email = String(input.email || "").trim().toLowerCase();
  const password = String(input.password || "");
  const requestedRole = String(input.role || "").trim().toLowerCase();
  const organizationName = String(input.organizationName || "").trim();
  const phoneNumberRaw = String(input.phoneNumber || "").trim();
  const phoneNumber = phoneNumberRaw || null;
  const dealerData = input.dealerData;
  const builderData = input.builderData;
  const hasDealerProfile = Boolean(String(dealerData?.shopName || "").trim());

  // Backward-compatible normalization for older clients that may still send role=builder.
  let role = requestedRole;
  if (requestedRole === "builder" && hasDealerProfile) {
    role = "dealer";
  }
  if (requestedRole === "builder" && organizationName) {
    role = "architect";
  }

  if (!email || !password || !role) {
    throw new Error("email, password and role are required");
  }

  if (requestedRole === "admin" || role === "admin") {
    throw new Error("Admin self-registration is disabled. Admin accounts must be provisioned by CLI or seed script");
  }

  if (password.length < 6) {
    throw new Error("Password must be at least 6 characters");
  }

  // Validate OTP before doing any account creation work
  if (!input.otp) {
    throw new Error("Verification code is required. Please request a code and try again.");
  }
  await validateRegistrationOtp(email, input.otp);

  if (role === "builder" && !String(builderData?.companyName || "").trim()) {
    throw new Error("companyName is required for builder registration");
  }

  if (role === "architect" && !organizationName) {
    throw new Error("organizationName is required for architect registration");
  }

  if (role === "architect" && phoneNumber && !/^\+?[0-9]{8,15}$/.test(phoneNumber)) {
    throw new Error("phoneNumber must be 8-15 digits and may start with +");
  }

  if (role === "dealer" && !dealerData?.shopName) {
    throw new Error("shopName is required for dealer registration");
  }

  const dealerCategoryIds = Array.from(
    new Set(
      [
        ...((dealerData?.productCategoryIds || []).map((id) => String(id || "").trim())),
        String(dealerData?.productCategoryId || "").trim(),
      ].filter(Boolean)
    )
  );

  if (role === "dealer" && dealerCategoryIds.length === 0) {
    throw new Error("At least one product category is required for dealer registration");
  }

  if (role !== "architect" && role !== "dealer" && role !== "builder") {
    throw new Error("Invalid role. Supported roles are: architect, builder, dealer");
  }

  const existing = await pool.query(
    `SELECT id, role FROM users WHERE LOWER(TRIM(email)) = $1 LIMIT 1`,
    [email]
  );

  const passwordHash = await bcrypt.hash(password, 10);
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    let organizationId: string | null = null;
    let orgRole: string | null = null;
    let userRes: any;

    if (role === "architect") {
      const orgRes = await client.query(
        `INSERT INTO organizations (name, type)
         VALUES ($1, 'architect')
         RETURNING id`,
        [organizationName]
      );

      organizationId = orgRes.rows[0].id;
      orgRole = "head";

      if (existing.rows.length > 0) {
        const existingRole = String(existing.rows[0].role || "").toLowerCase();

        if (existingRole !== "builder") {
          throw new Error("User already exists with this email");
        }

        userRes = await client.query(
          `UPDATE users
           SET password_hash = $1,
               role = 'architect',
               organization_id = $2,
               org_role = $3,
               phone_number = $4
           WHERE id = $5
           RETURNING id, role, organization_id, org_role`,
          [passwordHash, organizationId, orgRole, phoneNumber, existing.rows[0].id]
        );
      } else {
        userRes = await client.query(
          `INSERT INTO users (email, password_hash, role, organization_id, org_role, phone_number)
           VALUES ($1, $2, 'architect', $3, $4, $5)
           RETURNING id, role, organization_id, org_role`,
          [email, passwordHash, organizationId, orgRole, phoneNumber]
        );
      }
    } else if (role === "builder") {
      if (existing.rows.length > 0) {
        throw new Error("User already exists with this email");
      }

      organizationId = await createBuilderOrganization(
        client,
        email,
        String(builderData?.companyName || "").trim() || null
      );

      userRes = await client.query(
        `INSERT INTO users (email, password_hash, role, organization_id)
         VALUES ($1, $2, 'builder', $3)
         RETURNING id, role, organization_id, org_role`,
        [email, passwordHash, organizationId]
      );

      const newBuilderId = userRes.rows[0].id;

      // Create builder profile row (may be partially filled at signup)
      await client.query(
        `INSERT INTO builder_profiles
           (user_id, company_name, contact_phone, service_locations, specialties)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id) DO NOTHING`,
        [
          newBuilderId,
          String(builderData?.companyName || "").trim() || null,
          String(builderData?.contactPhone || "").trim() || null,
          String(builderData?.serviceLocations || "").trim() || null,
          String(builderData?.specialties || "").trim() || null,
        ]
      );
    } else if (role === "dealer") {
      if (existing.rows.length > 0) {
        throw new Error("User already exists with this email");
      }

      const productCategoryId = dealerCategoryIds[0];
      const categoryResult = await client.query(
        `SELECT id FROM material_categories WHERE id = ANY($1::uuid[])`,
        [dealerCategoryIds]
      );
      if (categoryResult.rows.length !== dealerCategoryIds.length) {
        throw new Error("One or more productCategoryIds are invalid for dealer registration");
      }

      userRes = await client.query(
        `INSERT INTO users (email, password_hash, role)
         VALUES ($1, $2, 'dealer')
         RETURNING id, role`,
        [email, passwordHash]
      );

      const userId = userRes.rows[0].id;

      // Create dealer profile
      await client.query(
        `INSERT INTO dealers (user_id, shop_name, email, location, contact_number, city, state, product_category_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          userId,
          dealerData!.shopName,
          email,
          dealerData?.location || null,
          dealerData?.contactNumber || null,
          dealerData?.city || null,
          dealerData?.state || null,
          productCategoryId,
        ]
      );

      if (dealerCategoryIds.length > 0) {
        await client.query(
          `INSERT INTO dealer_product_categories (dealer_id, category_id)
           SELECT d.id, cat_id
           FROM dealers d
           CROSS JOIN UNNEST($2::uuid[]) AS cat_id
           WHERE d.user_id = $1
           ON CONFLICT (dealer_id, category_id) DO NOTHING`,
          [userId, dealerCategoryIds]
        );
      }
    }

    await client.query("COMMIT");

    const user = userRes.rows[0];
    const token = signAuthToken({
      userId: user.id,
      role: user.role,
      organizationId: user.organization_id || null,
      orgRole: user.org_role || null,
    });

    return {
      token,
      role: user.role,
      organizationId: user.organization_id || null,
      orgRole: user.org_role || null,
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function loginUser(email: string, password: string) {
  const normalizedEmail = String(email || "").trim().toLowerCase();

  if (!normalizedEmail || !password) {
    throw new Error("Email and password required");
  }

  try {
    let rows: any[] = [];

    try {
      const result = await pool.query(
        `SELECT u.id, u.password_hash, u.role, u.organization_id, u.org_role, u.admin_role
         FROM users u
         WHERE LOWER(TRIM(u.email)) = $1`,
        [normalizedEmail]
      );
      rows = result.rows;
    } catch (queryErr: any) {
      // Backward compatibility for DBs that have not applied migration 024 yet.
      if (queryErr?.code !== "42703") {
        throw queryErr;
      }

      const legacyResult = await pool.query(
        `SELECT u.id, u.password_hash, u.role, u.organization_id, u.org_role
         FROM users u
         WHERE LOWER(TRIM(u.email)) = $1`,
        [normalizedEmail]
      );
      rows = legacyResult.rows;
    }

  if (rows.length === 0) {
    console.warn("Login failed: user not found", { email: normalizedEmail });
    throw new Error("Invalid credentials");
  }

  const user = rows[0];

  if (!user.password_hash) {
    console.warn("Login failed: user not activated", { email: normalizedEmail });
    throw new Error("User not activated");
  }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      console.warn("Login failed: invalid password", { email: normalizedEmail });
      throw new Error("Invalid credentials");
    }

    try {
      await pool.query(
        `UPDATE users
         SET last_login_at = now()
         WHERE id = $1`,
        [user.id]
      );
    } catch {
      // Ignore if migration 014 has not yet been applied.
    }

    const adminRole: string | null = user.role === "admin" ? (user.admin_role || "super_admin") : null;

    const token = signAuthToken({
      userId: user.id,
      role: user.role,
      organizationId: user.organization_id,
      orgRole: user.org_role,
      ...(adminRole ? { adminRole: adminRole as "super_admin" | "admin_team" } : {}),
    });

    let profileComplete: boolean | undefined;
    if (user.role === "builder") {
      try {
        const profileRes = await pool.query(
          `SELECT company_name, contact_phone, service_locations, specialties
           FROM builder_profiles WHERE user_id = $1 LIMIT 1`,
          [user.id]
        );
        const p = profileRes.rows[0];
        profileComplete = Boolean(
          p &&
          String(p.company_name || "").trim() &&
          String(p.contact_phone || "").trim() &&
          String(p.service_locations || "").trim() &&
          String(p.specialties || "").trim()
        );
      } catch {
        profileComplete = false;
      }
    }

    return { token, role: user.role, organizationId: user.organization_id, orgRole: user.org_role, adminRole: adminRole || undefined, profileComplete };
  } catch (err: any) {
    if (err.message === "Invalid credentials" || err.message === "User not activated" || err.message === "Email and password required") {
      throw err;
    }
    console.error("[Auth Service] Database error during login:", err.message);
    throw new Error("Authentication service unavailable");
  }
}

export async function resetPassword(email: string, newPassword: string) {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  const password = String(newPassword || "");

  if (!normalizedEmail || !password) {
    throw new Error("Email and new password are required");
  }

  if (password.length < 6) {
    throw new Error("Password must be at least 6 characters");
  }

  const existingUser = await pool.query(
    `SELECT id FROM users WHERE LOWER(TRIM(email)) = $1 LIMIT 1`,
    [normalizedEmail]
  );

  if (!existingUser.rows.length) {
    throw new Error("User not found");
  }

  const passwordHash = await bcrypt.hash(password, 10);

  await pool.query(
    `UPDATE users
     SET password_hash = $1
     WHERE id = $2`,
    [passwordHash, existingUser.rows[0].id]
  );

  return { ok: true };
}

export async function acceptInvite(token: string, password: string) {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    let rows: any[] = [];
    try {
      const result = await client.query(
        `SELECT *
         FROM user_invites
         WHERE token = $1
           AND accepted_at IS NULL
           AND cancelled_at IS NULL
           AND expires_at > NOW()`,
        [token]
      );
      rows = result.rows;
    } catch (err: any) {
      // Backward compatibility for DBs without migration 036.
      if (err?.code !== "42703") {
        throw err;
      }
      const result = await client.query(
        `SELECT * FROM user_invites WHERE token = $1 AND accepted_at IS NULL AND expires_at > NOW()`,
        [token]
      );
      rows = result.rows;
    }

    if (rows.length === 0) throw new Error("Invalid or expired invite");

    const invite = rows[0];
    const passwordHash = await bcrypt.hash(password, 10);
    const inviteOrgRole = normalizeOrgRole(invite.org_role);
    const inviteRole = String(invite.role || "").trim().toLowerCase();

    const existingUserResult = await client.query(
      `SELECT id, role, organization_id, org_role FROM users WHERE email = $1`,
      [invite.email]
    );

    let userId: string;
    let user: any;

    if (existingUserResult.rows.length > 0) {
      user = existingUserResult.rows[0];
      userId = user.id;

      const nextOrganizationId = inviteRole === "builder"
        ? (user.organization_id || await createBuilderOrganization(client, invite.email, null, userId))
        : (invite.organization_id || user.organization_id || null);
      const nextOrgRole = inviteRole === "architect" ? inviteOrgRole || "member" : null;

      await client.query(
        `UPDATE users
         SET password_hash = $1,
             role = COALESCE($2, role),
             organization_id = COALESCE($3, organization_id),
             org_role = $4
         WHERE id = $5`,
        [passwordHash, invite.role || null, nextOrganizationId, nextOrgRole, userId]
      );

      const refreshed = await client.query(
        `SELECT id, role, organization_id, org_role FROM users WHERE id = $1`,
        [userId]
      );
      user = refreshed.rows[0];
    } else {
      const organizationId = inviteRole === "builder"
        ? await createBuilderOrganization(client, invite.email)
        : invite.organization_id || null;

      const userInsert = await client.query(
        `INSERT INTO users (email, password_hash, role, organization_id, org_role)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, role, organization_id, org_role`,
        [invite.email, passwordHash, invite.role, organizationId, inviteRole === "architect" ? inviteOrgRole || "member" : null]
      );

      user = userInsert.rows[0];
      userId = user.id;
    }

    await client.query(
      `UPDATE user_invites SET accepted_at = NOW(), user_id = $1 WHERE id = $2`,
      [userId, invite.id]
    );

    if (user.role === "builder") {
      try {
        await client.query(
          `INSERT INTO builder_profiles (user_id)
           VALUES ($1)
           ON CONFLICT (user_id) DO NOTHING`,
          [userId]
        );
      } catch {
        // Ignore if migration 017 has not yet been applied
      }
    }

    await client.query("COMMIT");

    const jwtToken = signAuthToken({
      userId: user.id,
      role: user.role,
      organizationId: user.organization_id,
      orgRole: user.org_role,
    });

    return { token: jwtToken, role: user.role, organizationId: user.organization_id, orgRole: user.org_role, profileComplete: false };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function createInvite(
  email: string,
  role: string,
  organizationId: string,
  projectId?: string | null,
  orgRole?: "head" | "member" | null,
  referer?: string,
  invitedByEmail?: string | null,
  boqVersionNumber?: number | null
) {
  const token = crypto.randomBytes(32).toString("hex");

  const expiresAt = new Date();
  expiresAt.setDate(expiresAt.getDate() + 7);

  try {
    const insertResult = await pool.query(
      `INSERT INTO user_invites
         (email, role, organization_id, project_id, org_role, token, expires_at, boq_version_number)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [
        email,
        role,
        organizationId || null,
        projectId || null,
        orgRole || null,
        token,
        expiresAt,
        boqVersionNumber ?? null,
      ]
    );

    const inviteId = insertResult.rows[0]?.id || null;

    const inviteLink = buildInviteLink(token, referer);

    let emailSent = false;
    try {
      if (role === "builder" || role === "architect") {
        emailSent = await sendInviteEmail({
          to: email,
          inviteLink,
          inviteeRole: role,
          invitedByEmail: invitedByEmail || null,
        });
      }
    } catch (error) {
      // Do not fail invite creation if SMTP provider is unavailable.
      console.error("Failed to send invite email", { email, role, error });
    }

    return { inviteId, inviteLink, emailSent };
  } catch (err: any) {
    // Migration 034 not yet applied — insert without the column. Any requested
    // version pinning is silently ignored in this case.
    if (err?.code !== "42703") throw err;
    const insertResult = await pool.query(
      `INSERT INTO user_invites
         (email, role, organization_id, project_id, org_role, token, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        email,
        role,
        organizationId || null,
        projectId || null,
        orgRole || null,
        token,
        expiresAt,
      ]
    );
    const inviteId = insertResult.rows[0]?.id || null;
    const inviteLink = buildInviteLink(token, referer);

    let emailSent = false;
    try {
      if (role === "builder" || role === "architect") {
        emailSent = await sendInviteEmail({
          to: email,
          inviteLink,
          inviteeRole: role,
          invitedByEmail: invitedByEmail || null,
        });
      }
    } catch (sendError) {
      // Do not fail invite creation if SMTP provider is unavailable.
      console.error("Failed to send invite email", { email, role, error: sendError });
    }

    return { inviteId, inviteLink, emailSent };
  }
}

export async function listInvites(
  organizationId: string,
  filters?: {
    role?: string;
    projectId?: string;
    status?: "open" | "accepted" | "expired" | "canceled";
    referer?: string;
  }
) {
  const { role, projectId, status } = filters || {};

  const buildQuery = (versionColumn: string) => `
    SELECT
      ui.id,
      ui.email,
      ui.role,
      ui.project_id,
      ${versionColumn} AS boq_version_number,
      ui.token,
      ui.expires_at,
      ui.accepted_at,
      ui.cancelled_at,
      ui.created_at,
      p.name AS project_name,
      p.block_name AS project_block_name,
      CASE
        WHEN ui.cancelled_at IS NOT NULL THEN 'canceled'
        WHEN ui.accepted_at IS NOT NULL THEN 'accepted'
        WHEN ui.expires_at <= NOW() THEN 'expired'
        ELSE 'open'
      END AS status
    FROM user_invites ui
    LEFT JOIN projects p ON p.id = ui.project_id
    WHERE ui.organization_id = $1
      AND ($2::text IS NULL OR ui.role = $2)
      AND ($3::uuid IS NULL OR ui.project_id = $3)
      AND (
        $4::text IS NULL
        OR (
          CASE
            WHEN ui.cancelled_at IS NOT NULL THEN 'canceled'
            WHEN ui.accepted_at IS NOT NULL THEN 'accepted'
            WHEN ui.expires_at <= NOW() THEN 'expired'
            ELSE 'open'
          END
        ) = $4
      )
    ORDER BY ui.created_at DESC
  `;

  let rows: any[];
  try {
    const result = await pool.query(buildQuery("ui.boq_version_number"), [
      organizationId,
      role || null,
      projectId || null,
      status || null,
    ]);
    rows = result.rows;
  } catch (err: any) {
    if (err?.code !== "42703") throw err;

    // Backward compatibility when either migration 034 (boq_version_number)
    // or migration 036 (cancelled_at) hasn't been applied yet.
    const legacyQuery = `
      SELECT
        ui.id,
        ui.email,
        ui.role,
        ui.project_id,
        NULL::int AS boq_version_number,
        ui.token,
        ui.expires_at,
        ui.accepted_at,
        NULL::timestamp AS cancelled_at,
        ui.created_at,
        p.name AS project_name,
        p.block_name AS project_block_name,
        CASE
          WHEN ui.accepted_at IS NOT NULL THEN 'accepted'
          WHEN ui.expires_at <= NOW() THEN 'expired'
          ELSE 'open'
        END AS status
      FROM user_invites ui
      LEFT JOIN projects p ON p.id = ui.project_id
      WHERE ui.organization_id = $1
        AND ($2::text IS NULL OR ui.role = $2)
        AND ($3::uuid IS NULL OR ui.project_id = $3)
        AND (
          $4::text IS NULL
          OR (
            CASE
              WHEN ui.accepted_at IS NOT NULL THEN 'accepted'
              WHEN ui.expires_at <= NOW() THEN 'expired'
              ELSE 'open'
            END
          ) = $4
        )
      ORDER BY ui.created_at DESC
    `;

    const fallbackStatus = status === "canceled" ? "__none__" : status || null;
    const result = await pool.query(legacyQuery, [
      organizationId,
      role || null,
      projectId || null,
      fallbackStatus,
    ]);
    rows = result.rows;
  }

  return rows.map((row) => ({
    id: row.id,
    email: row.email,
    role: row.role,
    projectId: row.project_id,
    projectName: row.project_name,
    projectBlockName: row.project_block_name,
    boqVersionNumber: row.boq_version_number,
    status: row.status,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    acceptedAt: row.accepted_at,
    canceledAt: row.cancelled_at,
    inviteLink: buildInviteLink(row.token, filters?.referer),
  }));
}

export async function cancelInvite(inviteId: string, organizationId: string) {
  let result: any;
  let usedLegacyFallback = false;
  try {
    result = await pool.query(
      `UPDATE user_invites
       SET cancelled_at = NOW()
       WHERE id = $1
         AND organization_id = $2
         AND accepted_at IS NULL
         AND cancelled_at IS NULL
         AND expires_at > NOW()
       RETURNING id, email, role, project_id, cancelled_at`,
      [inviteId, organizationId]
    );
  } catch (err: any) {
    // Backward compatibility for DBs where migration 036 is not applied yet.
    if (err?.code !== "42703") {
      throw err;
    }

    usedLegacyFallback = true;
    result = await pool.query(
      `UPDATE user_invites
       SET expires_at = NOW() - INTERVAL '1 second'
       WHERE id = $1
         AND organization_id = $2
         AND accepted_at IS NULL
         AND expires_at > NOW()
       RETURNING id, email, role, project_id`,
      [inviteId, organizationId]
    );
  }

  if (!result.rows.length) {
    let existing: any;
    try {
      existing = await pool.query(
        `SELECT id, accepted_at, cancelled_at, expires_at
         FROM user_invites
         WHERE id = $1 AND organization_id = $2
         LIMIT 1`,
        [inviteId, organizationId]
      );
    } catch (err: any) {
      if (err?.code !== "42703") {
        throw err;
      }
      existing = await pool.query(
        `SELECT id, accepted_at, expires_at
         FROM user_invites
         WHERE id = $1 AND organization_id = $2
         LIMIT 1`,
        [inviteId, organizationId]
      );
    }

    if (!existing.rows.length) {
      throw new Error("Invite not found");
    }

    throw new Error("Only open invites can be canceled");
  }

  const row = result.rows[0];
  return {
    id: row.id,
    email: row.email,
    role: row.role,
    projectId: row.project_id,
    status: usedLegacyFallback ? ("expired" as const) : ("canceled" as const),
    canceledAt: usedLegacyFallback ? null : row.cancelled_at,
  };
}

export async function getMyProfile(userId: string) {
  const { rows } = await pool.query(
    `SELECT
       u.id,
       u.email,
       u.role,
       u.organization_id,
       u.org_role,
       u.phone_number,
       o.name AS organization_name
     FROM users u
     LEFT JOIN organizations o ON o.id = u.organization_id
     WHERE u.id = $1
     LIMIT 1`,
    [userId]
  );

  if (!rows.length) {
    throw new Error("User not found");
  }

  const row = rows[0];
  return {
    id: row.id,
    email: row.email,
    role: row.role,
    organizationId: row.organization_id,
    organizationName: row.organization_name || null,
    orgRole: row.org_role,
    phoneNumber: row.phone_number || null,
  };
}

export async function updateMyPhoneNumber(userId: string, phoneNumber: string) {
  const normalized = String(phoneNumber || "").trim();
  if (!normalized) {
    throw new Error("phoneNumber is required");
  }

  if (!/^\+?[0-9]{8,15}$/.test(normalized)) {
    throw new Error("phoneNumber must be 8-15 digits and may start with +");
  }

  const result = await pool.query(
    `UPDATE users
     SET phone_number = $1
     WHERE id = $2
     RETURNING id, email, role, organization_id, org_role, phone_number`,
    [normalized, userId]
  );

  if (!result.rows.length) {
    throw new Error("User not found");
  }

  const row = result.rows[0];
  return {
    id: row.id,
    email: row.email,
    role: row.role,
    organizationId: row.organization_id,
    orgRole: row.org_role,
    phoneNumber: row.phone_number || null,
  };
}
