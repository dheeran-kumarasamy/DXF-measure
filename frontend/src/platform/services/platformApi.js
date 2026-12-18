const configuredPlatformUrl = (import.meta.env?.VITE_PLATFORM_API_URL || '')
  .trim()
  .replace(/\/+$/, '')
const configuredDxfUrl = (import.meta.env?.VITE_API_BASE || '')
  .trim()
  .replace(/\/+$/, '')

const TOKEN_KEY = 'token'
const USER_KEY = 'auth_user'
const ROLE_KEY = 'role'
const BUILDER_PROFILE_COMPLETE_KEY = 'builder_profile_complete'

function isLocalHostname(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1'
}

function isHostedFrontendDomain(hostname) {
  const host = String(hostname || '').trim().toLowerCase()
  return (
    host === 'planohub.in' ||
    host === 'www.planohub.in' ||
    host.endsWith('.vercel.app')
  )
}

export function isPlatformApiConfigured() {
  if (configuredPlatformUrl) {
    return true
  }

  if (typeof window === 'undefined') {
    return true
  }

  const hostname = window.location.hostname || 'localhost'
  if (isLocalHostname(hostname) || isHostedFrontendDomain(hostname)) {
    return true
  }

  if (/^https?:\/\//i.test(configuredDxfUrl) || !configuredDxfUrl || configuredDxfUrl.startsWith('/')) {
    return true
  }

  try {
    return new URL(configuredDxfUrl, window.location.origin).origin === window.location.origin
  } catch {
    return false
  }
}

export function getPlatformApiBaseUrl(locOverride = undefined) {
  if (configuredPlatformUrl) {
    if (/^https?:\/\//i.test(configuredPlatformUrl) || configuredPlatformUrl.startsWith('/')) {
      return configuredPlatformUrl
    }
    return `https://${configuredPlatformUrl}`
  }

  const loc = locOverride ?? (typeof window !== 'undefined' ? window.location : undefined)
  if (loc) {
    const protocol = loc.protocol || 'http:'
    const hostname = loc.hostname || 'localhost'
    if (isLocalHostname(hostname)) {
      return `${protocol}//${hostname}:4000`
    }
    if (/^https?:\/\//i.test(configuredDxfUrl)) {
      return configuredDxfUrl
    }
    if (isHostedFrontendDomain(hostname)) {
      return 'https://api.planohub.in'
    }
    return `${protocol}//${hostname}`
  }

  return 'http://localhost:4000'
}

export async function safeReadJson(res) {
  const text = await res.text()
  if (!text) return {}
  try {
    const parsed = JSON.parse(text)
    if (
      !res.ok &&
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      parsed.error &&
      typeof parsed.error === 'object'
    ) {
      const message =
        parsed.error.message ||
        parsed.detail ||
        parsed.message ||
        `Request failed (HTTP ${res.status})`
      return {
        ...parsed,
        rawError: parsed.error,
        error: String(message),
      }
    }
    return parsed
  } catch {
    const contentType = res.headers?.get?.('content-type') || ''
    if (contentType.includes('text/html') || text.trimStart().startsWith('<')) {
      throw new Error(
        `Platform API (${res.url || getPlatformApiBaseUrl()}) returned HTML (HTTP ${res.status}) instead of JSON.`,
      )
    }
    throw new Error(`Invalid JSON response from server (HTTP ${res.status})`)
  }
}

export function platformApiUrl(path) {
  const normalized = path.startsWith('/') ? path : `/${path}`
  return `${getPlatformApiBaseUrl()}${normalized}`
}

export function getPlatformToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || ''
  } catch {
    return ''
  }
}

export function getPlatformUser() {
  try {
    const raw = localStorage.getItem(USER_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

export function setPlatformSession({ token, email, role, orgRole = null, adminRole = null, profileComplete }) {
  const userObj = {
    email: String(email || '').trim().toLowerCase(),
    role: String(role || ''),
    orgRole: orgRole || null,
    adminRole: adminRole || null,
  }
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    localStorage.setItem(USER_KEY, JSON.stringify(userObj))
    if (role) localStorage.setItem(ROLE_KEY, String(role))
    if (role === 'builder' && profileComplete !== undefined) {
      localStorage.setItem(BUILDER_PROFILE_COMPLETE_KEY, profileComplete ? '1' : '0')
    }
  } catch {
    // ignore storage restriction errors
  }
  return userObj
}

export function clearPlatformSession() {
  try {
    localStorage.removeItem(TOKEN_KEY)
    localStorage.removeItem(USER_KEY)
    localStorage.removeItem(ROLE_KEY)
    localStorage.removeItem(BUILDER_PROFILE_COMPLETE_KEY)
  } catch {
    // ignore
  }
}

export async function platformFetchJson(path, { method = 'GET', body, token } = {}) {
  if (!isPlatformApiConfigured()) {
    throw new Error(
      'Platform API URL is not configured (set VITE_PLATFORM_API_URL in your frontend deployment).',
    )
  }

  const authToken = token ?? getPlatformToken()
  const headers = {
    'Content-Type': 'application/json',
    ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
  }

  const res = await fetch(platformApiUrl(path), {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })

  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const message =
      (typeof data?.error === 'string' && data.error) ||
      data?.error?.message ||
      data?.detail ||
      data?.message ||
      `Platform request failed (${res.status})`
    throw new Error(String(message))
  }
  return data
}
