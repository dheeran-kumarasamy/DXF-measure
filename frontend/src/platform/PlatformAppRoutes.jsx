import React, { useCallback, useEffect, useState } from 'react'
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom'
import { Ruler } from 'lucide-react'

import './styles/lively-forms.css'
import './styles/table-freeze.css'
import './styles/platformTheme.css'

import { RequireAuth, RequireBuilderProfile, useAuth } from './auth/AuthContext.jsx'
import { getRoleHomePath } from './rolePaths.js'
import { apiUrl } from './services/api'
import { safeReadJson } from './services/platformApi.js'
import { pageStyles } from './layouts/pageStyles'

import { BackButton } from './components/BackButton'
import GlobalLoadingOverlay from './components/GlobalLoadingOverlay'
import BrandLogo from '../components/BrandLogo.jsx'

import LoginPage from './pages/Login'
import AcceptInvite from './pages/auth/AcceptInvite'
import ProfilePage from './pages/ProfilePage'
import PriceTrackerPage from './pages/PriceTracker/PriceTrackerPage'
import DealerProfilePage from './pages/dealer/DealerProfilePage'
import ClientView from './pages/client/ClientView'
import EstimationProjectsPage from './pages/Estimation/EstimationProjectsPage'
import BOQWorkspacePage from './pages/Estimation/BOQWorkspacePage'
import TemplateEditorPage from './pages/Estimation/TemplateEditorPage'

import CreateProject from './pages/architect/CreateProject'
import BOQMapping from './pages/architect/BOQMapping'
import PricingEngine from './pages/architect/PricingEngine'
import ComparisonDashboard from './pages/architect/ComparisonDashboard'
import InviteBuilders from './pages/architect/InviteBuilders'
import ReceivedEstimates from './pages/architect/ReceivedEstimates'
import AuditTrail from './pages/architect/AuditTrail'
import ProjectsList from './pages/architect/ProjectsList'
import ProjectDetailsPage from './pages/architect/ProjectDetailsPage'
import ComparisonScreen from './pages/architect/ComparisonScreen'
import ArchitectBuilderDirectory from './pages/architect/ArchitectBuilderDirectory'
import PlanRequirementsModule from './pages/architect/PlanRequirementsModule.jsx'
import ArchitectDxfTakeoffPage from './pages/architect/ArchitectDxfTakeoffPage.jsx'
import ValidateBoqPage from './pages/architect/ValidateBoqPage'

import BuilderDashboard from './pages/builder/BuilderDashboard'
import BuilderBasePricing from './pages/builder/BuilderBasePricing'
import ApplyBasePricing from './pages/builder/ApplyBasePricing'
import MarginEngine from './pages/builder/MarginEngine'
import SubmitEstimate from './pages/builder/SubmitEstimate'
import BuilderProfileSetupPage from './pages/builder/BuilderProfileSetupPage'

import AdminDashboard from './pages/admin/AdminDashboard'
import AdminUsersPage from './pages/admin/AdminUsersPage'
import AdminOrganizationsPage from './pages/admin/AdminOrganizationsPage'
import AdminProjectsPage from './pages/admin/AdminProjectsPage'
import AdminInvitesPage from './pages/admin/AdminInvitesPage'
import AdminDealersPage from './pages/admin/AdminDealersPage'
import AdminRatesAnalysisPage from './pages/admin/AdminRatesAnalysisPage'
import AdminPricesPage from './pages/admin/AdminPricesPage'
import AdminAuditPage from './pages/admin/AdminAuditPage'
import AdminDeviationAlertsPage from './pages/admin/AdminDeviationAlertsPage'
import AdminBOQsPage from './pages/admin/AdminBOQsPage'
import AdminEstimationProjectsPage from './pages/admin/AdminEstimationProjectsPage'
import AdminEstimatesPage from './pages/admin/AdminEstimatesPage'
import AdminTeamPage from './pages/admin/AdminTeamPage'

function PlatformNavBanner() {
  const { user } = useAuth()
  const location = useLocation()

  if (location.pathname === '/login') {
    return (
      <div className="sticky top-0 z-30 border-b border-border bg-white/95 px-4 py-2 text-xs backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
          <BrandLogo to="/login" heightClass="h-7" subtitle="Construction Platform" />
          <Link to="/market-prices" className="inline-flex items-center gap-1.5 font-medium text-blueprint hover:underline">
            TN Material Prices
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="sticky top-0 z-30 border-b border-border bg-white/95 px-4 py-2 text-xs backdrop-blur">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <BrandLogo to={user ? getRoleHomePath(user.role) : '/login'} heightClass="h-7" />
          {user?.role === 'architect' && (
            <Link
              to="/architect/takeoff"
              className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1 font-medium text-blueprint hover:border-blueprint"
            >
              <Ruler size={13} /> DXF Takeoff &amp; BOQ
            </Link>
          )}
          {user && (
            <Link to={getRoleHomePath(user.role)} className="font-medium text-ink/75 hover:text-blueprint">
              Dashboard
            </Link>
          )}
          <Link to="/prices" className="font-medium text-ink/75 hover:text-blueprint">
            TN Material Prices
          </Link>
          <Link to="/estimation" className="font-medium text-ink/75 hover:text-blueprint">
            PWD SOR Estimation
          </Link>
        </div>
        {!user && (
          <Link to="/login" className="font-medium text-blueprint hover:underline">
            Sign in
          </Link>
        )}
      </div>
    </div>
  )
}

function DashboardButton() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [fabHovered, setFabHovered] = useState(false)
  const [profileSnapshot, setProfileSnapshot] = useState(null)
  const token = localStorage.getItem('token')

  const roleLabel = String(user?.role || '').toUpperCase()
  const profileEditPath =
    user?.role === 'builder'
      ? '/builder/profile'
      : user?.role === 'dealer'
        ? '/dealer/profile'
        : '/profile'

  const loadProfileSnapshot = useCallback(async () => {
    if (!user || !token) {
      setProfileSnapshot(null)
      return
    }

    try {
      const res = await fetch(apiUrl('/auth/platform-me'), {
        headers: { Authorization: `Bearer ${token}` },
      })
      if (!res.ok) return
      const data = await safeReadJson(res)

      let companyName = null
      if (String(data.role || user.role || '').toLowerCase() === 'builder') {
        try {
          const profileRes = await fetch(apiUrl('/api/builder/profile'), {
            headers: { Authorization: `Bearer ${token}` },
          })
          if (profileRes.ok) {
            const profileData = await safeReadJson(profileRes)
            companyName = String(profileData?.companyName || '').trim() || null
          }
        } catch {
          // ignore fallback
        }
      }

      setProfileSnapshot({
        email: String(data.email || user.email || ''),
        role: String(data.role || user.role || ''),
        organizationName: data.organizationName || null,
        companyName,
      })
    } catch {
      // ignore offline snapshot failure
    }
  }, [token, user])

  useEffect(() => {
    if (!user) {
      setProfileSnapshot(null)
      return undefined
    }
    void loadProfileSnapshot()
    const onUpdated = () => void loadProfileSnapshot()
    window.addEventListener('builder-profile-updated', onUpdated)
    return () => window.removeEventListener('builder-profile-updated', onUpdated)
  }, [loadProfileSnapshot, location.pathname, user])

  if (!user || location.pathname === '/login') {
    return null
  }

  const userIdLabel = profileSnapshot?.email || user.email || ''
  const isBuilder = String(user?.role || '').toLowerCase() === 'builder'
  const orgLabel = isBuilder
    ? profileSnapshot?.companyName || profileSnapshot?.organizationName || ''
    : profileSnapshot?.organizationName || ''

  return (
    <>
      <div
        style={{
          position: 'fixed',
          right: 72,
          bottom: 22,
          zIndex: 1200,
          pointerEvents: 'none',
          maxWidth: 'calc(100vw - 88px)',
        }}
      >
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 10,
            padding: '6px 12px 6px 6px',
            borderRadius: '999px',
            border: '1px solid #e5d7f7',
            background: 'rgba(255, 255, 255, 0.96)',
            color: '#1a1626',
            boxShadow: '0 6px 18px rgba(15, 23, 42, 0.10)',
            fontSize: 13,
            fontWeight: 500,
            pointerEvents: 'auto',
            maxWidth: '100%',
          }}
        >
          <button
            type="button"
            aria-label="Edit profile"
            title="Edit profile"
            onClick={() => navigate(profileEditPath)}
            style={{
              width: 30,
              height: 30,
              minWidth: 30,
              borderRadius: '999px',
              border: '1px solid #c9b3eb',
              background: 'linear-gradient(135deg, #ede9fe, #fdf4ff)',
              color: '#3f2d5c',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
              padding: 0,
            }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="8" r="4" />
              <path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8" />
            </svg>
          </button>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <strong style={{ maxWidth: 'min(200px, 28vw)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {userIdLabel || '—'}
            </strong>
            <span style={{ color: '#6b5b7f' }}>({roleLabel || '—'})</span>
            {orgLabel ? <span style={{ color: '#6b5b7f' }}>· {orgLabel}</span> : null}
          </span>
        </div>
      </div>

      <div style={{ position: 'fixed', right: 16, bottom: 16, zIndex: 1200 }}>
        <button
          type="button"
          aria-label="Logout"
          title="Platform Logout"
          onMouseEnter={() => setFabHovered(true)}
          onMouseLeave={() => setFabHovered(false)}
          onClick={() => {
            logout()
            navigate('/login')
          }}
          style={{
            ...pageStyles.primaryBtn,
            width: 48,
            height: 48,
            minWidth: 48,
            borderRadius: '999px',
            padding: 0,
            background: '#b91c1c',
            border: '1px solid rgba(255, 255, 255, 0.24)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#ffffff',
            boxShadow: fabHovered ? '0 0 0 4px rgba(248, 113, 113, 0.25)' : '0 8px 18px rgba(2, 6, 23, 0.3)',
          }}
        >
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
            <path d="M7.05 7.05a7 7 0 1 0 9.9 0" />
            <line x1="12" y1="3" x2="12" y2="12" />
          </svg>
        </button>
      </div>
    </>
  )
}

function ComparisonScreenWithParams() {
  const { projectId } = useParams()
  return <ComparisonScreen projectId={projectId || ''} />
}

export default function PlatformAppRoutes({
  latestAnalysis = null,
  setLatestAnalysis = null,
  requirementsRefreshKey = 0,
  onRequirementsSaved = null,
}) {
  return (
    <div className="platform-shell">
      <PlatformNavBanner />
      <GlobalLoadingOverlay />
      <BackButton />
      <DashboardButton />
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/accept-invite" element={<AcceptInvite />} />

        {/* Admin */}
        <Route path="/admin" element={<RequireAuth role="admin"><AdminDashboard /></RequireAuth>} />
        <Route path="/admin/users" element={<RequireAuth role="admin"><AdminUsersPage /></RequireAuth>} />
        <Route path="/admin/organizations" element={<RequireAuth role="admin"><AdminOrganizationsPage /></RequireAuth>} />
        <Route path="/admin/projects" element={<RequireAuth role="admin"><AdminProjectsPage /></RequireAuth>} />
        <Route path="/admin/invites" element={<RequireAuth role="admin"><AdminInvitesPage /></RequireAuth>} />
        <Route path="/admin/dealers" element={<RequireAuth role="admin"><AdminDealersPage /></RequireAuth>} />
        <Route path="/admin/rates-analysis" element={<RequireAuth role="admin"><AdminRatesAnalysisPage /></RequireAuth>} />
        <Route path="/admin/prices" element={<RequireAuth role="admin"><AdminPricesPage /></RequireAuth>} />
        <Route path="/admin/deviations" element={<RequireAuth role="admin"><AdminDeviationAlertsPage /></RequireAuth>} />
        <Route path="/admin/boqs" element={<RequireAuth role="admin"><AdminBOQsPage /></RequireAuth>} />
        <Route path="/admin/estimation-projects" element={<RequireAuth role="admin"><AdminEstimationProjectsPage /></RequireAuth>} />
        <Route path="/admin/estimates" element={<RequireAuth role="admin"><AdminEstimatesPage /></RequireAuth>} />
        <Route path="/admin/audit" element={<RequireAuth role="admin"><AdminAuditPage /></RequireAuth>} />
        <Route path="/admin/team" element={<RequireAuth role="admin"><AdminTeamPage /></RequireAuth>} />

        {/* Architect */}
        <Route path="/architect" element={<RequireAuth role="architect"><ProjectsList /></RequireAuth>} />
        <Route
          path="/architect/takeoff"
          element={
            <RequireAuth role="architect">
              <ArchitectDxfTakeoffPage
                result={latestAnalysis}
                setResult={setLatestAnalysis}
                onRequirementsSaved={onRequirementsSaved}
              />
            </RequireAuth>
          }
        />
        <Route
          path="/architect/project/:id/takeoff"
          element={
            <RequireAuth role="architect">
              <ArchitectDxfTakeoffPage
                result={latestAnalysis}
                setResult={setLatestAnalysis}
                onRequirementsSaved={onRequirementsSaved}
              />
            </RequireAuth>
          }
        />
        <Route path="/architect/project/:id/validate-boq" element={<RequireAuth role="architect"><ValidateBoqPage /></RequireAuth>} />
        <Route path="/architect/create" element={<RequireAuth role="architect"><CreateProject /></RequireAuth>} />
        <Route path="/architect/boq-mapping" element={<RequireAuth role="architect"><BOQMapping /></RequireAuth>} />
        <Route path="/architect/pricing" element={<RequireAuth role="architect"><PricingEngine /></RequireAuth>} />
        <Route path="/architect/invite" element={<RequireAuth role="architect"><InviteBuilders /></RequireAuth>} />
        <Route path="/architect/comparison" element={<RequireAuth role="architect"><ComparisonDashboard /></RequireAuth>} />
        <Route path="/architect/received" element={<RequireAuth role="architect"><ReceivedEstimates /></RequireAuth>} />
        <Route path="/architect/audit" element={<RequireAuth role="architect"><AuditTrail /></RequireAuth>} />
        <Route path="/architect/projects" element={<RequireAuth role="architect"><ProjectsList /></RequireAuth>} />
        <Route
          path="/architect/plan-requirements"
          element={
            <RequireAuth role="architect">
              <div className="mx-auto max-w-5xl px-6 py-8">
                <PlanRequirementsModule latestAnalysis={latestAnalysis} refreshKey={requirementsRefreshKey} />
              </div>
            </RequireAuth>
          }
        />
        <Route path="/architect/project/:id" element={<RequireAuth role="architect"><ProjectDetailsPage /></RequireAuth>} />
        <Route path="/architect/builders" element={<RequireAuth role="architect"><ArchitectBuilderDirectory /></RequireAuth>} />
        <Route path="/architect/prices" element={<RequireAuth role="architect"><PriceTrackerPage /></RequireAuth>} />
        <Route path="/architect/estimation" element={<RequireAuth role="architect"><EstimationProjectsPage /></RequireAuth>} />
        <Route path="/architect/estimation/:projectId" element={<RequireAuth role="architect"><BOQWorkspacePage /></RequireAuth>} />
        <Route path="/architect/estimation/templates" element={<RequireAuth role="architect"><TemplateEditorPage /></RequireAuth>} />
        <Route path="/architect/comparison/:projectId" element={<ComparisonScreenWithParams />} />

        {/* Builder */}
        <Route path="/builder/profile/setup" element={<RequireAuth role="builder"><BuilderProfileSetupPage /></RequireAuth>} />
        <Route path="/builder/profile" element={<RequireAuth role="builder"><BuilderProfileSetupPage /></RequireAuth>} />
        <Route path="/builder" element={<RequireAuth role="builder"><RequireBuilderProfile><BuilderDashboard /></RequireBuilderProfile></RequireAuth>} />
        <Route path="/builder/base-pricing" element={<RequireAuth role="builder"><RequireBuilderProfile><BuilderBasePricing /></RequireBuilderProfile></RequireAuth>} />
        <Route path="/builder/apply-pricing" element={<RequireAuth role="builder"><RequireBuilderProfile><ApplyBasePricing /></RequireBuilderProfile></RequireAuth>} />
        <Route path="/builder/margins" element={<RequireAuth role="builder"><RequireBuilderProfile><MarginEngine /></RequireBuilderProfile></RequireAuth>} />
        <Route path="/builder/submit" element={<RequireAuth role="builder"><RequireBuilderProfile><SubmitEstimate /></RequireBuilderProfile></RequireAuth>} />
        <Route path="/builder/prices" element={<RequireAuth role="builder"><RequireBuilderProfile><PriceTrackerPage /></RequireBuilderProfile></RequireAuth>} />
        <Route path="/builder/estimation" element={<RequireAuth role="builder"><RequireBuilderProfile><EstimationProjectsPage /></RequireBuilderProfile></RequireAuth>} />
        <Route path="/builder/estimation/:projectId" element={<RequireAuth role="builder"><RequireBuilderProfile><BOQWorkspacePage /></RequireBuilderProfile></RequireAuth>} />
        <Route path="/builder/estimation/templates" element={<RequireAuth role="builder"><RequireBuilderProfile><TemplateEditorPage /></RequireBuilderProfile></RequireAuth>} />

        {/* Shared / Dealer / Client / Estimation */}
        <Route path="/prices" element={<RequireAuth><PriceTrackerPage /></RequireAuth>} />
        <Route path="/market-prices" element={<PriceTrackerPage />} />
        <Route path="/profile" element={<RequireAuth><ProfilePage /></RequireAuth>} />
        <Route path="/dealer/profile" element={<RequireAuth role="dealer"><DealerProfilePage /></RequireAuth>} />
        <Route path="/client" element={<RequireAuth role="client"><ClientView /></RequireAuth>} />
        <Route path="/estimation" element={<RequireAuth><EstimationProjectsPage /></RequireAuth>} />
        <Route path="/estimation/:projectId" element={<RequireAuth><BOQWorkspacePage /></RequireAuth>} />
        <Route path="/estimation/templates" element={<RequireAuth><TemplateEditorPage /></RequireAuth>} />

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </div>
  )
}
