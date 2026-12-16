import React, { Suspense, lazy, useState } from 'react'
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom'
import { GoogleOAuthProvider } from '@react-oauth/google'
import { Building2, ClipboardList, Loader2, LogOut, Ruler } from 'lucide-react'
import UploadZone from './components/UploadZone.jsx'
import ResultsPanel from './components/ResultsPanel.jsx'
import GoogleLoginGate from './components/GoogleLoginGate.jsx'
import BrandLogo from './components/BrandLogo.jsx'
import { AuthProvider, useAuth } from './platform/auth/AuthContext.jsx'
import { getRoleHomePath } from './platform/rolePaths.js'
import { DEFAULT_SYSTEM } from './units.js'
import { api } from './apiClient.js'

const PlanRequirementsModule = lazy(() =>
  import('./platform/pages/architect/PlanRequirementsModule.jsx'),
)
const PlatformAppRoutes = lazy(() => import('./platform/PlatformAppRoutes.jsx'))

function DxfWorkspace({
  result,
  setResult,
  requirementsRefreshKey,
  onRequirementsSaved,
}) {
  const { dxfAuth, platformUser, handleDxfAuthenticated, signOutAll } = useAuth()
  const [activeTab, setActiveTab] = useState('dxf') // 'dxf' | 'requirements'
  const [error, setError] = useState('')
  const [phase, setPhase] = useState('') // '', 'grouping', 'classifying', 'done'
  const [units, setUnits] = useState(DEFAULT_SYSTEM)

  async function analyze({ file, wallHeight, profile }) {
    setError('')
    setResult(null)
    setPhase('grouping')

    const form = new FormData()
    form.append('file', file)
    form.append('wall_height_mm', wallHeight)
    form.append('profile_name', profile)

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

  if (dxfAuth.loading) {
    return (
      <div className="flex min-h-screen items-center justify-center blueprint-grid text-sm text-ink/60">
        <span className="flex items-center gap-2">
          <Loader2 className="animate-spin text-blueprint" size={18} /> Checking session…
        </span>
      </div>
    )
  }

  if (dxfAuth.authEnabled && !dxfAuth.user) {
    return (
      <GoogleLoginGate
        clientId={dxfAuth.clientId}
        onAuthenticated={handleDxfAuthenticated}
        initialError={dxfAuth.authError}
      />
    )
  }

  const platformPortalPath = platformUser ? getRoleHomePath(platformUser.role) : '/login'

  function handleReturnHome() {
    setResult(null)
    setError('')
    setPhase('')
    setActiveTab('dxf')
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }

  return (
    <div className="min-h-screen blueprint-grid">
      <header className="sticky top-0 z-30 border-b border-border bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-6 py-3">
          <BrandLogo
            to="/"
            onClick={handleReturnHome}
            heightClass="h-8 sm:h-9"
            subtitle="DXF Takeoff · Parse · Group · Bridge to BOQ"
          />

          <div className="flex flex-wrap items-center gap-3">
            <nav className="inline-flex rounded-md border border-border bg-paper p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setActiveTab('dxf')}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 font-medium transition-colors ${
                  activeTab === 'dxf' ? 'bg-white text-blueprint shadow-sm' : 'text-ink/65 hover:text-ink'
                }`}
              >
                <Ruler size={13} /> DXF Takeoff
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('requirements')}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 font-medium transition-colors ${
                  activeTab === 'requirements'
                    ? 'bg-white text-blueprint shadow-sm'
                    : 'text-ink/65 hover:text-ink'
                }`}
              >
                <ClipboardList size={13} /> Plan Requirements
              </button>
            </nav>

            <Link
              to={platformPortalPath}
              className="inline-flex items-center gap-1.5 rounded-md border border-blueprint/30 bg-blueprint/5 px-2.5 py-1.5 text-xs font-medium text-blueprint transition-colors hover:bg-blueprint hover:text-white"
            >
              <Building2 size={13} />
              {platformUser ? `Platform (${platformUser.role})` : 'PlanoHub Platform'}
            </Link>

            {dxfAuth.authEnabled && dxfAuth.user && (
              <div className="flex items-center gap-3 border-l border-border pl-3">
                <div className="hidden text-right sm:block">
                  <div className="text-xs font-medium text-ink">{dxfAuth.user.name}</div>
                  <div className="text-[11px] text-ink/50">{dxfAuth.user.email}</div>
                </div>
                {dxfAuth.user.picture && (
                  <img
                    src={dxfAuth.user.picture}
                    alt={dxfAuth.user.name || 'User'}
                    className="h-8 w-8 rounded-full border border-border"
                    referrerPolicy="no-referrer"
                  />
                )}
                <button
                  type="button"
                  onClick={() => {
                    setResult(null)
                    setError('')
                    setPhase('')
                    signOutAll('')
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-2.5 py-1.5 text-xs font-medium text-ink/70 transition-colors hover:border-blueprint hover:text-blueprint"
                >
                  <LogOut size={13} /> Sign out
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-6 py-8">
        {activeTab === 'dxf' ? (
          <>
            {!result && (
              <section className="mb-6 overflow-hidden rounded-xl border border-border bg-white shadow-sm">
                <div className="grid items-center gap-4 md:grid-cols-12">
                  <div className="px-6 py-6 md:col-span-7">
                    <span className="inline-flex items-center rounded-full border border-[#ea580c]/25 bg-[#fff7ed] px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-[#ea580c]">
                      PlanOhub.in · Construction Intelligence
                    </span>
                    <h1 className="mt-2.5 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
                      Instant DXF Wall Measurement &amp; BOQ Takeoff
                    </h1>
                    <p className="mt-2 text-sm leading-relaxed text-ink/65">
                      Upload CAD floor plans to detect walls, columns, doors, windows, and net masonry volume automatically—then bridge quantities directly into Plan Requirements, BOQs, and Tamil Nadu PWD SOR estimates.
                    </p>
                    <div className="mt-4 flex flex-wrap items-center gap-2.5">
                      <Link
                        to="/market-prices"
                        className="inline-flex items-center gap-1.5 rounded-md border border-border bg-paper px-3 py-1.5 text-xs font-medium text-ink/80 transition-colors hover:border-blueprint hover:text-blueprint"
                      >
                        TN Material Prices
                      </Link>
                      <button
                        type="button"
                        onClick={() => setActiveTab('requirements')}
                        className="inline-flex items-center gap-1.5 rounded-md border border-border bg-paper px-3 py-1.5 text-xs font-medium text-ink/80 transition-colors hover:border-blueprint hover:text-blueprint"
                      >
                        <ClipboardList size={13} /> Plan Requirements
                      </button>
                    </div>
                  </div>
                  <Link
                    to="/"
                    onClick={handleReturnHome}
                    aria-label="PlanOhub.in Home"
                    className="flex h-full items-center justify-center border-t border-border bg-white p-4 transition-opacity hover:opacity-90 md:col-span-5 md:border-l md:border-t-0"
                  >
                    <img
                      src="/planohub-hero.jpg"
                      alt="PlanOhub.in Hero"
                      className="max-h-48 w-full object-contain"
                    />
                  </Link>
                </div>
              </section>
            )}
            <UploadZone onAnalyze={analyze} phase={phase} error={error} />
            {result && (
              <ResultsPanel
                result={result}
                units={units}
                onUnitsChange={setUnits}
                onRequirementsSaved={onRequirementsSaved}
              />
            )}
          </>
        ) : (
          <Suspense fallback={<div className="py-12 text-center text-xs text-ink/55">Loading Plan Requirements…</div>}>
            <PlanRequirementsModule
              latestAnalysis={result}
              refreshKey={requirementsRefreshKey}
            />
          </Suspense>
        )}
      </main>
    </div>
  )
}

function AppRouterShell() {
  const { googleClientId } = useAuth()
  const [result, setResult] = useState(null)
  const [requirementsRefreshKey, setRequirementsRefreshKey] = useState(0)

  const handleRequirementsSaved = () => setRequirementsRefreshKey((k) => k + 1)

  return (
    <GoogleOAuthProvider
      key={googleClientId || 'unconfigured'}
      clientId={googleClientId || 'unconfigured-client-id'}
    >
      <BrowserRouter>
        <Routes>
          <Route
            path="/"
            element={
              <DxfWorkspace
                result={result}
                setResult={setResult}
                requirementsRefreshKey={requirementsRefreshKey}
                onRequirementsSaved={handleRequirementsSaved}
              />
            }
          />
          <Route
            path="/dxf"
            element={
              <DxfWorkspace
                result={result}
                setResult={setResult}
                requirementsRefreshKey={requirementsRefreshKey}
                onRequirementsSaved={handleRequirementsSaved}
              />
            }
          />
          <Route
            path="/*"
            element={
              <Suspense
                fallback={
                  <div className="flex min-h-screen items-center justify-center text-sm text-ink/60">
                    <Loader2 className="mr-2 animate-spin text-blueprint" size={18} /> Loading PlanoHub Platform…
                  </div>
                }
              >
                <PlatformAppRoutes
                  latestAnalysis={result}
                  requirementsRefreshKey={requirementsRefreshKey}
                />
              </Suspense>
            }
          />
        </Routes>
      </BrowserRouter>
    </GoogleOAuthProvider>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <AppRouterShell />
    </AuthProvider>
  )
}
