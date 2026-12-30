import React, { Suspense, lazy, useState } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { GoogleOAuthProvider } from '@react-oauth/google'
import { Loader2 } from 'lucide-react'
import { AuthProvider, RequireAuth, useAuth } from './platform/auth/AuthContext.jsx'
import { WorkspacePreferencesProvider } from './platform/context/WorkspacePreferencesContext.jsx'
import { getRoleHomePath } from './platform/rolePaths.js'

const PlatformAppRoutes = lazy(() => import('./platform/PlatformAppRoutes.jsx'))
const LandingPage = lazy(() => import('./platform/pages/Landing'))

function RootRedirect() {
  const { platformUser } = useAuth()
  if (!platformUser) {
    return (
      <Suspense
        fallback={
          <div className="flex min-h-screen items-center justify-center text-sm text-ink/60">
            <Loader2 className="mr-2 animate-spin text-[#f97316]" size={18} /> Loading PlanOHub.in…
          </div>
        }
      >
        <LandingPage />
      </Suspense>
    )
  }
  return <Navigate to={getRoleHomePath(platformUser.role)} replace />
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
      <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route path="/" element={<RootRedirect />} />
          <Route
            path="/dxf"
            element={
              <RequireAuth role="architect">
                <Navigate to="/architect/takeoff" replace />
              </RequireAuth>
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
                  setLatestAnalysis={setResult}
                  requirementsRefreshKey={requirementsRefreshKey}
                  onRequirementsSaved={handleRequirementsSaved}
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
      <WorkspacePreferencesProvider>
        <AppRouterShell />
      </WorkspacePreferencesProvider>
    </AuthProvider>
  )
}
