import type { Role, OrgRole, AdminRole } from '../auth/AuthContext'

export interface GoogleOAuthResult {
  token: string
  role: Role
  orgRole?: OrgRole | null
  adminRole?: AdminRole | null
  profileComplete?: boolean
  email: string
  isNewUser: boolean
  needsProfileSetup?: boolean
}

export function authenticatePlatformWithGoogle(
  googleCredential: string,
  role?: 'architect' | 'builder' | 'dealer',
  fetchImpl?: typeof fetch,
): Promise<GoogleOAuthResult>

export const handleGoogleOAuthCallback: typeof authenticatePlatformWithGoogle

export function validatePlatformToken(token: string, fetchImpl?: typeof fetch): Promise<any>
export const validateToken: typeof validatePlatformToken
