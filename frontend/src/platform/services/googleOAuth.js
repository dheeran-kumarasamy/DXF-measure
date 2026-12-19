import { isPlatformApiConfigured, platformApiUrl, safeReadJson } from './platformApi.js'

async function readOAuthResponse(response) {
  return typeof response?.text === 'function'
    ? safeReadJson(response)
    : response.json().catch(() => ({}))
}

function extractOAuthErrorMessage(data, fallback) {
  const msg =
    (typeof data?.error === 'string' && data.error) ||
    data?.error?.message ||
    data?.detail ||
    data?.message ||
    fallback
  return String(msg)
}

/**
 * Exchange a signed Google Identity Services credential token for a platform JWT.
 * Never decodes/trusts client-side JWT payloads; raw `credential` is verified
 * cryptographically by platform-backend (`POST /auth/oauth/google-callback`).
 */
export async function authenticatePlatformWithGoogle(
  googleCredential,
  role = 'architect',
  fetchImpl = globalThis.fetch,
) {
  const credential = String(googleCredential || '').trim()
  if (!credential) {
    throw new Error('Google credential token is required')
  }

  if (!['architect', 'builder', 'dealer'].includes(role)) {
    throw new Error('Role must be architect, builder, or dealer')
  }

  if (!isPlatformApiConfigured()) {
    throw new Error(
      'Platform API URL is not configured (set VITE_PLATFORM_API_URL in your frontend deployment).',
    )
  }

  const response = await fetchImpl(platformApiUrl('/auth/oauth/google-callback'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ credential, role }),
  })

  const data = await readOAuthResponse(response)
  if (!response.ok) {
    throw new Error(extractOAuthErrorMessage(data, 'Google OAuth callback failed'))
  }

  return data
}

/** Alias preserving GoogleLoginButton.tsx call signature while sending raw `credential`. */
export const handleGoogleOAuthCallback = authenticatePlatformWithGoogle

/** Validate an existing platform JWT token with the Express auth service. */
export async function validatePlatformToken(token, fetchImpl = globalThis.fetch) {
  const trimmed = String(token || '').trim()
  if (!trimmed) {
    throw new Error('Token is required')
  }

  const response = await fetchImpl(platformApiUrl('/auth/oauth/validate-token'), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${trimmed}`,
      'Content-Type': 'application/json',
    },
  })

  const data = await readOAuthResponse(response)
  if (!response.ok) {
    throw new Error(extractOAuthErrorMessage(data, 'Failed to validate token'))
  }

  return data
}

export const validateToken = validatePlatformToken
