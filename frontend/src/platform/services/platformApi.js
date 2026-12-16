const configuredPlatformUrl = (import.meta.env?.VITE_PLATFORM_API_URL || '')
  .trim()
  .replace(/\/+$/, '')

const TOKEN_KEY = 'token'
const USER_KEY = 'auth_user'
const ROLE_KEY = 'role'
const BUILDER_PROFILE_COMPLETE_KEY = 'builder_profile_complete'

function isLocalHostname(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1'
}

export function getPlatformApiBaseUrl() {
  if (configuredPlatformUrl) {
    if (/^https?:\/\//i.test(configuredPlatformUrl) || configuredPlatformUrl.startsWith('/')) {
      return configuredPlatformUrl
    }
    return `https://${configuredPlatformUrl}`
  }

  if (typeof window !== 'undefined') {
    const protocol = window.location.protocol || 'http:'
    const hostname = window.location.hostname || 'localhost'
    if (isLocalHostname(hostname)) {
      return `${protocol}//${hostname}:4000`
    }
    return `${protocol}//${hostname}`
  }

  return 'http://localhost:4000'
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
    throw new Error(data?.error || data?.message || `Platform request failed (${res.status})`)
  }
  return data
}
