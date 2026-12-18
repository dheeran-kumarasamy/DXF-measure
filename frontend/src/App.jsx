import React, { Suspense, lazy, useState } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { GoogleOAuthProvider } from '@react-oauth/google'
import { Loader2 } from 'lucide-react'
import { AuthProvider, RequireAuth, useAuth } from './platform/auth/AuthContext.jsx'
import { getRoleHomePath } from './platform/rolePaths.js'

const PlatformAppRoutes = lazy(() => import('./platform/PlatformAppRoutes.jsx'))

function RootRedirect() {
  const { platformUser } = useAuth()
  if (!platformUser) {
    return <Navigate to="/login" replace />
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
      <BrowserRouter>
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
      <AppRouterShell />
    </AuthProvider>
  )
}
