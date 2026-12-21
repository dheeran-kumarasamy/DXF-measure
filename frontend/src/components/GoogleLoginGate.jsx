import React, { useEffect, useRef, useState } from 'react'
import { AlertCircle, ExternalLink, Loader2, ShoppingCart } from 'lucide-react'
import { api } from '../apiClient.js'
import { loadGsiScript } from '../platform/auth/gsiClient.js'
import BrandLogo from './BrandLogo.jsx'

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
              onAuthenticated(data.token, data.user, response.credential)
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
    <div className="flex min-h-screen items-center justify-center blueprint-grid px-6 py-10">
      <div className="panel w-full max-w-md overflow-hidden">
        <div className="border-b border-[#1e293b]/10 bg-white px-6 py-6 text-center">
          <div className="flex items-center justify-between gap-2 pb-3">
            <BrandLogo to="/" sizeClass="text-2xl" />
            <a
              href="https://buildohub.in"
              target="_blank"
              rel="noopener noreferrer"
              className="posh-btn-charcoal !min-h-[34px] !px-3 text-xs"
              style={{ textDecoration: 'none' }}
            >
              <ShoppingCart size={13} className="text-[#f97316]" />
              <span>Order on BuildOHub.in</span>
              <ExternalLink size={11} className="opacity-75" />
            </a>
          </div>
          <h1 className="mt-3 text-lg font-bold leading-tight text-[#1e293b]">DXF Wall Measurement</h1>
          <p className="mt-1 text-xs font-medium text-[#64748b]">
            Sign in with Google to analyze drawings &amp; access BOQ tools
          </p>
        </div>

        <div className="p-7 pt-5">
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
