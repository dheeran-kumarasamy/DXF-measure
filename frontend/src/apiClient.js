import axios from 'axios'

const TOKEN_KEY = 'dxf_measure_auth_token'
const USER_KEY = 'dxf_measure_auth_user'

export const API_BASE = (import.meta.env?.VITE_API_BASE || '').trim().replace(/\/+$/, '')

let unauthorizedHandler = null

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = typeof fn === 'function' ? fn : null
}

export function getStoredToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || ''
  } catch {
    return ''
  }
}

export function getPlatformAuthToken() {
  try {
    return localStorage.getItem('token') || ''
  } catch {
    return ''
  }
}

export function getStoredUser() {
  try {
    const raw = localStorage.getItem(USER_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

export function setAuthSession(token, user) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user))
  } catch {
    // ignore storage errors in restricted contexts
  }
}

export function clearAuthSession() {
  try {
    localStorage.removeItem(TOKEN_KEY)
    localStorage.removeItem(USER_KEY)
  } catch {
    // ignore
  }
}

export const api = axios.create({
  baseURL: API_BASE || undefined,
})

api.interceptors.request.use((config) => {
  const token = getStoredToken() || getPlatformAuthToken()
  if (token) {
    config.headers = config.headers || {}
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error?.response?.status
    const url = String(error?.config?.url || '')
    if (status === 401 && !url.includes('/auth/google')) {
      clearAuthSession()
      unauthorizedHandler?.()
    }
    return Promise.reject(error)
  },
)
