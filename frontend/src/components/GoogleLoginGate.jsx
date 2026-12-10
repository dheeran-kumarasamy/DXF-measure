import React, { useEffect, useRef, useState } from 'react'
import { AlertCircle, Loader2, Ruler } from 'lucide-react'
import { api } from '../apiClient.js'

const GSI_SRC = 'https://accounts.google.com/gsi/client'

function loadGsiScript() {
  if (window.google?.accounts?.id) return Promise.resolve()
  const existing = document.querySelector(`script[src="${GSI_SRC}"]`)
  if (existing) {
    return new Promise((resolve, reject) => {
      existing.addEventListener('load', () => resolve(), { once: true })
      existing.addEventListener('error', () => reject(new Error('Failed to load Google Sign-In script.')), { once: true })
    })
  }
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = GSI_SRC
    script.async = true
    script.defer = true
    script.onload = () => resolve()
    script.onerror = () => reject(new Error('Failed to load Google Sign-In script.'))
    document.head.appendChild(script)
  })
}

export default function GoogleLoginGate({ clientId, onAuthenticated, initialError = '' }) {
  const buttonRef = useRef(null)
  const [busy, setBusy] = useState(false)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState(initialError)

  useEffect(() => {
    setError(initialError)
  }, [initialError])

  useEffect(() => {
    if (!clientId) return
    let cancelled = false

    async function init() {
      try {
        await loadGsiScript()
        if (cancelled || !window.google?.accounts?.id || !buttonRef.current) return

        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: async (response) => {
            if (!response?.credential) {
              setError('Google did not return a credential.')
              return
            }
            setBusy(true)
            setError('')
            try {
              const { data } = await api.post('/auth/google', {
                credential: response.credential,
              })
              onAuthenticated(data.token, data.user)
            } catch (err) {
              const msg =
                err?.response?.data?.detail ||
                err?.message ||
                'Google sign-in failed.'
              setError(typeof msg === 'string' ? msg : JSON.stringify(msg))
            } finally {
              if (!cancelled) setBusy(false)
            }
          },
        })

        buttonRef.current.innerHTML = ''
        window.google.accounts.id.renderButton(buttonRef.current, {
          theme: 'outline',
          size: 'large',
          text: 'signin_with',
          shape: 'rectangular',
          width: 280,
        })
        setReady(true)
      } catch (err) {
        if (!cancelled) setError(err?.message || 'Could not initialize Google Sign-In.')
      }
    }

    init()
    return () => {
      cancelled = true
    }
  }, [clientId, onAuthenticated])

  return (
    <div className="flex min-h-screen items-center justify-center blueprint-grid px-6">
      <div className="w-full max-w-md rounded-xl border border-border bg-white p-8 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-md bg-blueprint text-white">
            <Ruler size={20} />
          </div>
          <div>
            <h1 className="text-lg font-semibold leading-tight">DXF Wall Measurement</h1>
            <p className="text-xs text-ink/50">Sign in with Google to analyze drawings</p>
          </div>
        </div>

        <div className="mt-6 border-t border-border pt-6">
          {error && (
            <div className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-700">
              <AlertCircle size={16} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {!clientId ? (
            <div className="rounded-lg border border-amber/40 bg-amber/10 px-3 py-2.5 text-sm text-ink/80">
              Google authentication is required by the server, but <code>GOOGLE_CLIENT_ID</code> is not configured.
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center gap-3 py-2">
              <div ref={buttonRef} className="min-h-[44px]" />
              {(!ready || busy) && (
                <span className="flex items-center gap-2 text-xs text-ink/50">
                  <Loader2 className="animate-spin" size={14} />
                  {busy ? 'Verifying Google sign-in…' : 'Loading Google Sign-In…'}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
