import React, { useCallback, useEffect, useState } from 'react'
import { Loader2, LogOut, Ruler } from 'lucide-react'
import UploadZone from './components/UploadZone.jsx'
import ResultsPanel from './components/ResultsPanel.jsx'
import GoogleLoginGate from './components/GoogleLoginGate.jsx'
import { DEFAULT_SYSTEM } from './units.js'
import {
  api,
  clearAuthSession,
  getStoredToken,
  getStoredUser,
  setAuthSession,
  setUnauthorizedHandler,
} from './apiClient.js'

export default function App() {
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [phase, setPhase] = useState('') // '', 'grouping', 'classifying', 'done'
  // Unit choice lives here so it persists across uploads (display-only; the
  // default on first load is feet-inches).
  const [units, setUnits] = useState(DEFAULT_SYSTEM)

  const [authState, setAuthState] = useState({
    loading: true,
    authEnabled: false,
    clientId: '',
    user: getStoredUser(),
    authError: '',
  })

  const signOut = useCallback((message = '') => {
    clearAuthSession()
    try {
      window.google?.accounts?.id?.disableAutoSelect()
    } catch {
      // ignore if GSI is unavailable
    }
    setResult(null)
    setError('')
    setPhase('')
    setAuthState((prev) => ({
      ...prev,
      loading: false,
      user: null,
      authError: message,
    }))
  }, [])

  useEffect(() => {
    setUnauthorizedHandler(() => {
      signOut('Your session has expired. Please sign in again.')
    })
    return () => setUnauthorizedHandler(null)
  }, [signOut])

  useEffect(() => {
    let cancelled = false

    async function bootstrapAuth() {
      try {
        const { data: cfg } = await api.get('/auth/config')
        if (cancelled) return

        if (!cfg.auth_enabled) {
          setAuthState({
            loading: false,
            authEnabled: false,
            clientId: '',
            user: null,
            authError: '',
          })
          return
        }

        const token = getStoredToken()
        if (!token) {
          setAuthState({
            loading: false,
            authEnabled: true,
            clientId: cfg.google_client_id || '',
            user: null,
            authError: '',
          })
          return
        }

        try {
          const { data: me } = await api.get('/auth/me')
          if (cancelled) return
          setAuthSession(token, me.user)
          setAuthState({
            loading: false,
            authEnabled: true,
            clientId: cfg.google_client_id || '',
            user: me.user,
            authError: '',
          })
        } catch {
          if (cancelled) return
          clearAuthSession()
          setAuthState({
            loading: false,
            authEnabled: true,
            clientId: cfg.google_client_id || '',
            user: null,
            authError: '',
          })
        }
      } catch {
        if (cancelled) return
        setAuthState({
          loading: false,
          authEnabled: false,
          clientId: '',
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

  function handleAuthenticated(token, user) {
    setAuthSession(token, user)
    setAuthState((prev) => ({
      ...prev,
      loading: false,
      user,
      authError: '',
    }))
  }

  async function analyze({ file, wallHeight, profile }) {
    setError('')
    setResult(null)
    setPhase('grouping')

    const form = new FormData()
    form.append('file', file)
    form.append('wall_height_mm', wallHeight)
    form.append('profile_name', profile)

    // Geometry runs locally; we surface the labels optimistically so the user
    // sees what is happening during the request.
    const phaseTimer = setTimeout(() => setPhase('classifying'), 1200)

    try {
      const { data } = await api.post('/analyze', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      setResult(data)
      setPhase('done')
    } catch (err) {
      const msg =
        err?.response?.data?.detail ||
        err?.message ||
        'Analysis failed. Check the backend is running.'
      setError(typeof msg === 'string' ? msg : JSON.stringify(msg))
      setPhase('')
    } finally {
      clearTimeout(phaseTimer)
    }
  }

  if (authState.loading) {
    return (
      <div className="flex min-h-screen items-center justify-center blueprint-grid text-sm text-ink/60">
        <span className="flex items-center gap-2">
          <Loader2 className="animate-spin text-blueprint" size={18} /> Checking session…
        </span>
      </div>
    )
  }

  if (authState.authEnabled && !authState.user) {
    return (
      <GoogleLoginGate
        clientId={authState.clientId}
        onAuthenticated={handleAuthenticated}
        initialError={authState.authError}
      />
    )
  }

  return (
    <div className="min-h-screen blueprint-grid">
      <header className="border-b border-border bg-white/70 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-md bg-blueprint text-white">
              <Ruler size={18} />
            </div>
            <div>
              <h1 className="text-lg font-semibold leading-tight">
                DXF Wall Measurement
              </h1>
              <p className="text-xs text-ink/50">
                Parse · group · measure net wall volume
              </p>
            </div>
          </div>

          {authState.authEnabled && authState.user && (
            <div className="flex items-center gap-3">
              <div className="hidden text-right sm:block">
                <div className="text-xs font-medium text-ink">{authState.user.name}</div>
                <div className="text-[11px] text-ink/50">{authState.user.email}</div>
              </div>
              {authState.user.picture && (
                <img
                  src={authState.user.picture}
                  alt={authState.user.name || 'User'}
                  className="h-8 w-8 rounded-full border border-border"
                  referrerPolicy="no-referrer"
                />
              )}
              <button
                type="button"
                onClick={() => signOut('')}
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-2.5 py-1.5 text-xs font-medium text-ink/70 transition-colors hover:border-blueprint hover:text-blueprint"
              >
                <LogOut size={13} /> Sign out
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-6 py-8">
        <UploadZone onAnalyze={analyze} phase={phase} error={error} />
        {result && (
          <ResultsPanel result={result} units={units} onUnitsChange={setUnits} />
        )}
      </main>
    </div>
  )
}
