import React, { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { Navigate } from 'react-router-dom'
import {
  api,
  clearAuthSession,
  getStoredToken,
  getStoredUser,
  setAuthSession,
  setUnauthorizedHandler,
} from '../../apiClient.js'
import {
  clearPlatformSession,
  getPlatformToken,
  getPlatformUser,
  isPlatformApiConfigured,
  platformApiUrl,
  platformFetchJson,
  safeReadJson,
  setPlatformSession,
} from '../services/platformApi.js'
import { authenticatePlatformWithGoogle } from '../services/googleOAuth.js'
import { getRoleHomePath } from '../rolePaths.js'

const AuthContext = createContext(undefined)

export function AuthProvider({ children }) {
  const [dxfAuth, setDxfAuth] = useState({
    loading: true,
    authEnabled: false,
    clientId: String(import.meta.env?.VITE_GOOGLE_CLIENT_ID || '').trim(),
    user: getStoredUser(),
    authError: '',
  })

  const [platformUser, setPlatformUser] = useState(() => getPlatformUser())
  const [platformToken, setPlatformToken] = useState(() => getPlatformToken())

  const clearDxfAndSignOut = useCallback((message = '') => {
    clearAuthSession()
    clearPlatformSession()
    try {
      window.google?.accounts?.id?.disableAutoSelect()
    } catch {
      // ignore when GSI is not loaded
    }
    setPlatformUser(null)
    setPlatformToken('')
    setDxfAuth((prev) => ({
      ...prev,
      loading: false,
      user: null,
      authError: message,
    }))
  }, [])

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearDxfAndSignOut('Your session has expired. Please sign in again.')
    })
    return () => setUnauthorizedHandler(null)
  }, [clearDxfAndSignOut])

  useEffect(() => {
    let cancelled = false
    const envClientId = String(import.meta.env?.VITE_GOOGLE_CLIENT_ID || '').trim()

    async function bootstrapAuth() {
      let cfg = null
      try {
        const res = await api.get('/auth/config')
        if (res?.data && typeof res.data === 'object' && 'auth_enabled' in res.data) {
          cfg = res.data
        }
      } catch {
        // Fallback to direct platform API URL below when rewrite/proxy is absent
      }

      if (!cfg && isPlatformApiConfigured()) {
        try {
          const fallbackRes = await fetch(platformApiUrl('/auth/config'))
          if (fallbackRes.ok) {
            const parsed = await safeReadJson(fallbackRes)
            if (parsed && typeof parsed === 'object' && 'auth_enabled' in parsed) {
              cfg = parsed
            }
          }
        } catch {
          // Handled below via envClientId fallback
        }
      }

      if (cancelled) return

      if (!cfg) {
        setDxfAuth({
          loading: false,
          authEnabled: false,
          clientId: envClientId,
          user: null,
          authError: '',
        })
        return
      }

      try {
        const resolvedClientId = cfg.google_client_id || envClientId

        if (!cfg.auth_enabled) {
          setDxfAuth({
            loading: false,
            authEnabled: false,
            clientId: resolvedClientId,
            user: null,
            authError: '',
          })
          return
        }

        const token = getStoredToken()
        if (!token) {
          setDxfAuth({
            loading: false,
            authEnabled: true,
            clientId: resolvedClientId,
            user: null,
            authError: '',
          })
          return
        }

        try {
          const { data: me } = await api.get('/auth/me')
          if (cancelled) return
          setAuthSession(token, me.user)
          setDxfAuth({
            loading: false,
            authEnabled: true,
            clientId: resolvedClientId,
            user: me.user,
            authError: '',
          })
        } catch {
          if (cancelled) return
          clearAuthSession()
          setDxfAuth({
            loading: false,
            authEnabled: true,
            clientId: resolvedClientId,
            user: null,
            authError: '',
          })
        }
      } catch {
        if (cancelled) return
        setDxfAuth({
          loading: false,
          authEnabled: false,
          clientId: envClientId,
          user: null,
          authError: '',
        })
      }
    }

    bootstrapAuth()
    return () => {
      cancelled = true
    }
  }, [])

  const applyPlatformAuthResult = useCallback((email, data) => {
    const userObj = setPlatformSession({
      token: data.token,
      email: data.email || email,
      role: data.role,
      orgRole: data.orgRole || null,
      adminRole: data.adminRole || null,
      profileComplete: data.profileComplete,
    })
    setPlatformToken(data.token)
    setPlatformUser(userObj)
    return userObj
  }, [])

  /** Legacy/compatible setter used by imported platform Login & AcceptInvite pages. */
  const login = useCallback((email, role, orgRole = null, adminRole = null) => {
    const token = getPlatformToken()
    const userObj = setPlatformSession({
      token,
      email,
      role,
      orgRole,
      adminRole,
    })
    setPlatformUser(userObj)
    if (token) setPlatformToken(token)
  }, [])

  const loginPlatformWithPassword = useCallback(
    async (email, password) => {
      const normalizedEmail = String(email || '').trim().toLowerCase()
      const data = await platformFetchJson('/auth/login', {
        method: 'POST',
        body: { email: normalizedEmail, password },
        token: '',
      })
      const userObj = applyPlatformAuthResult(normalizedEmail, data)
      return { ...data, user: userObj }
    },
    [applyPlatformAuthResult],
  )

  const loginPlatformWithGoogle = useCallback(
    async (googleCredential, role = 'architect') => {
      const data = await authenticatePlatformWithGoogle(googleCredential, role)
      const userObj = applyPlatformAuthResult(data.email, data)
      return { ...data, user: userObj }
    },
    [applyPlatformAuthResult],
  )

  const handleDxfAuthenticated = useCallback(
    (token, user, rawGoogleCredential = '') => {
      setAuthSession(token, user)
      setDxfAuth((prev) => ({
        ...prev,
        loading: false,
        user,
        authError: '',
      }))

      if (rawGoogleCredential && !getPlatformToken() && isPlatformApiConfigured()) {
        void authenticatePlatformWithGoogle(rawGoogleCredential, 'architect')
          .then((data) => {
            applyPlatformAuthResult(data.email || user?.email || '', data)
          })
          .catch(() => {
            // Standalone DXF mode continues seamlessly even if platform-backend is offline.
          })
      }
    },
    [applyPlatformAuthResult],
  )

  const logoutPlatform = useCallback(() => {
    clearPlatformSession()
    setPlatformToken('')
    setPlatformUser(null)
  }, [])

  return (
    <AuthContext.Provider
      value={{
        // Platform-compatible API (matches imported construction-abc pages)
        user: platformUser,
        login,
        logout: logoutPlatform,
        // Unified DXF + Platform API
        dxfAuth,
        platformUser,
        platformToken: platformToken || getPlatformToken(),
        googleClientId: dxfAuth.clientId,
        handleDxfAuthenticated,
        loginPlatformWithPassword,
        loginPlatformWithGoogle,
        logoutPlatform,
        signOutAll: clearDxfAndSignOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider')
  }
  return ctx
}

export function RequireAuth({ children, role }) {
  const { user } = useAuth()
  if (!user) {
    return <Navigate to="/login" replace />
  }
  if (role && user.role !== role) {
    return <Navigate to={getRoleHomePath(user.role)} replace />
  }
  return children
}

export function RequireBuilderProfile({ children }) {
  const { user } = useAuth()
  if (user?.role === 'builder') {
    const complete = localStorage.getItem('builder_profile_complete')
    if (!complete || complete === '0') {
      return <Navigate to="/builder/profile/setup" replace />
    }
  }
  return children
}
