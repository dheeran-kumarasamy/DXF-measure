import crypto from "crypto";
import jwt, { JwtPayload, SignOptions } from "jsonwebtoken";
import { loadEnvOnce } from "./env";

loadEnvOnce();

let warnedFallback = false;
const EPHEMERAL_DEV_SECRET = crypto.randomBytes(32).toString("hex");

export interface AuthTokenPayload {
  userId: string;
  email?: string;
  role: string;
  organizationId?: string | null;
  orgRole?: "head" | "member" | null;
  adminRole?: "super_admin" | "admin_team" | null;
}

/**
 * Resolve the JWT signing secret.
 * Production environments must explicitly configure JWT_SECRET.
 */
export function getJwtSecret(): string {
  const configured = String(process.env.JWT_SECRET || "").trim();
  if (configured) {
    return configured;
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error("JWT_SECRET environment variable is required when NODE_ENV=production.");
  }

  if (!warnedFallback) {
    warnedFallback = true;
    console.warn("[Auth] JWT_SECRET is not set; using an ephemeral process-local secret for non-production mode.");
  }

  return EPHEMERAL_DEV_SECRET;
}

/** Sign an application bearer JWT using the shared secret and 7-day default lifetime. */
export function signAuthToken(
  payload: AuthTokenPayload,
  expiresIn: SignOptions["expiresIn"] = "7d"
): string {
  return jwt.sign(payload, getJwtSecret(), { expiresIn });
}

/** Verify and decode an application bearer JWT. */
export function verifyAuthToken<T extends JwtPayload = JwtPayload & AuthTokenPayload>(token: string): T {
  return jwt.verify(token, getJwtSecret()) as T;
}
