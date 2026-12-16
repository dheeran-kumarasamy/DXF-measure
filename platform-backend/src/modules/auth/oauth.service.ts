import { OAuth2Client } from "google-auth-library";
import { pool } from "../../config/db";
import { loadEnvOnce } from "../../config/env";
import { signAuthToken, verifyAuthToken } from "../../config/jwt";

loadEnvOnce();

export interface VerifiedGoogleIdentity {
  googleId: string;
  email: string;
  displayName: string;
}

interface OAuthLoginResult {
  token: string;
  role: string;
  orgRole?: string | null;
  adminRole?: string | null;
  profileComplete?: boolean;
  email: string;
  isNewUser: boolean;
  needsProfileSetup?: boolean;
}

/** Verify a Google Identity Services ID token cryptographically against GOOGLE_CLIENT_ID. */
export async function verifyGoogleIdToken(idToken: string): Promise<VerifiedGoogleIdentity> {
  const googleClientId = String(process.env.GOOGLE_CLIENT_ID || "").trim();
  if (!googleClientId) {
    throw new Error("GOOGLE_CLIENT_ID is not configured on the server");
  }

  const trimmedToken = String(idToken || "").trim();
  if (!trimmedToken) {
    throw new Error("Google ID token is required");
  }

  const client = new OAuth2Client(googleClientId);
  const ticket = await client.verifyIdToken({
    idToken: trimmedToken,
    audience: googleClientId,
  });

  const payload = ticket.getPayload();
  if (!payload || !payload.sub || !payload.email) {
    throw new Error("Invalid Google ID token payload");
  }

  if (!payload.email_verified) {
    throw new Error("Google account email is not verified");
  }

  const email = payload.email.toLowerCase().trim();
  const displayName = String(payload.name || email.split("@")[0] || "User").trim();

  return {
    googleId: String(payload.sub),
    email,
    displayName,
  };
}

async function buildOAuthLoginResponse(
  user: any,
  isNewUser: boolean,
  needsProfileSetup?: boolean
): Promise<OAuthLoginResult> {
  const token = signAuthToken({
    userId: user.id,
    email: user.email,
    role: user.role,
    organizationId: user.organization_id,
    orgRole: user.org_role,
    adminRole: user.admin_role,
  });

  let profileComplete = !isNewUser;
  if (user.role === "builder") {
    const builderProfile = await pool.query(
      `SELECT id FROM builder_profiles WHERE user_id = $1 LIMIT 1`,
      [user.id]
    );
    profileComplete = builderProfile.rows.length > 0;
  }

  return {
    token,
    role: user.role,
    orgRole: user.org_role,
    adminRole: user.admin_role,
    profileComplete,
    email: user.email,
    isNewUser,
    ...(needsProfileSetup !== undefined ? { needsProfileSetup } : {}),
  };
}

/** Handle Google OAuth login/signup using a server-verified Google ID token. */
export async function handleGoogleOAuthCallback(
  idToken: string,
  userRole: "architect" | "builder" | "dealer",
  verifier: (token: string) => Promise<VerifiedGoogleIdentity> = verifyGoogleIdToken
): Promise<OAuthLoginResult> {
  const { googleId, email, displayName } = await verifier(idToken);

  // 1. Existing user matched by verified google_id
  let userRow = await pool.query(
    `SELECT id, email, role, organization_id, org_role, admin_role, COALESCE(is_active, true) AS is_active
     FROM users WHERE google_id = $1`,
    [googleId]
  );

  if (userRow.rows.length > 0) {
    const user = userRow.rows[0];
    if (user.is_active === false) {
      throw new Error("User account is deactivated");
    }
    await pool.query(`UPDATE users SET last_login_at = now() WHERE id = $1`, [user.id]).catch(() => {});
    return buildOAuthLoginResponse(user, false);
  }

  // 2. Existing user matched by verified email — bind google_id securely
  userRow = await pool.query(
    `SELECT id, email, role, google_id, organization_id, org_role, admin_role, COALESCE(is_active, true) AS is_active
     FROM users WHERE LOWER(TRIM(email)) = $1`,
    [email]
  );

  if (userRow.rows.length > 0) {
    const user = userRow.rows[0];
    if (user.is_active === false) {
      throw new Error("User account is deactivated");
    }
    if (!user.google_id) {
      await pool.query(`UPDATE users SET google_id = $1, last_login_at = now() WHERE id = $2`, [googleId, user.id]);
    } else {
      await pool.query(`UPDATE users SET last_login_at = now() WHERE id = $1`, [user.id]).catch(() => {});
    }
    return buildOAuthLoginResponse(user, false);
  }

  // 3. New user — provision organization cleanly for architect/builder roles
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    let newOrgId: string | null = null;
    if (userRole === "architect" || userRole === "builder") {
      const fallbackOrgName =
        userRole === "builder" ? `${displayName} Builder` : displayName;
      const orgResult = await client.query(
        `INSERT INTO organizations (name, type) VALUES ($1, $2) RETURNING id`,
        [fallbackOrgName, userRole]
      );
      newOrgId = orgResult.rows[0].id;
    }

    const insertResult = await client.query(
      `INSERT INTO users (email, role, google_id, organization_id, org_role, password_hash)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, email, role, organization_id, org_role, admin_role`,
      [email, userRole, googleId, newOrgId, userRole === "architect" ? "head" : null, null]
    );

    await client.query("COMMIT");
    return buildOAuthLoginResponse(insertResult.rows[0], true, userRole === "builder");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/** Verify and decode an application JWT token. */
export function verifyToken(token: string) {
  try {
    return verifyAuthToken(token);
  } catch {
    throw new Error("Invalid or expired token");
  }
}
