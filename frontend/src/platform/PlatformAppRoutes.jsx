import React, { useState } from 'react'
import { Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom'
import { Calculator, ClipboardCheck, Package, Plus, Ruler, X } from 'lucide-react'

import './styles/lively-forms.css'
import './styles/table-freeze.css'
import './styles/platformTheme.css'

import { RequireAuth, RequireBuilderProfile, useAuth } from './auth/AuthContext.jsx'
import FingerInAirEstimator from './components/FingerInAirEstimator'
import { PublicLayout } from './components/ui/PublicLayout'
import { PortalShell } from './components/ui/PortalShell'

import LandingPage from './pages/Landing'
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
import BbsVerificationPage from './pages/bbs/BbsVerificationPage.jsx'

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

const PORTAL_VARIANTS = new Set(['architect', 'builder', 'dealer', 'client', 'admin', 'estimation'])

function RolePortalFrame({ portal = 'auto', children }) {
  const { user } = useAuth()
  const resolvedRole = String(user?.role || '').toLowerCase()
  const effectivePortal =
    portal !== 'auto'
      ? portal
      : PORTAL_VARIANTS.has(resolvedRole)
        ? resolvedRole
        : 'estimation'

  if (effectivePortal === 'architect') {
    return <ArchitectPortalFrame>{children}</ArchitectPortalFrame>
  }

  if (effectivePortal === 'builder') {
    return <BuilderPortalFrame>{children}</BuilderPortalFrame>
  }

  return (
    <PortalShell portal={effectivePortal} searchPlaceholder="Search TN prices or projects...">
      {children}
    </PortalShell>
  )
}

function ArchitectPortalFrame({ children }) {
  const navigate = useNavigate()
  const [quickEstimateOpen, setQuickEstimateOpen] = useState(false)

  return (
    <>
      <PortalShell
        portal="architect"
        searchPlaceholder="Search TN prices or SOR items..."
        headerActions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setQuickEstimateOpen(true)}
              className="posh-btn-ghost !min-h-[38px] !px-3 text-xs"
            >
              <Calculator size={14} className="text-[#f97316]" />
              <span className="hidden sm:inline">Quick Estimate</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/architect/takeoff')}
              className="posh-btn-charcoal !min-h-[38px] !px-3 text-xs"
            >
              <Ruler size={14} />
              <span className="hidden sm:inline">DXF Takeoff</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/architect/create')}
              className="posh-btn-olive !min-h-[38px] !px-3 text-xs"
            >
              <Plus size={14} />
              <span className="hidden sm:inline">New Project</span>
            </button>
          </div>
        }
      >
        {children}
      </PortalShell>
      {quickEstimateOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 grid place-items-center bg-slate-900/50 p-4"
          onClick={() => setQuickEstimateOpen(false)}
        >
          <div
            className="panel max-h-[90vh] w-full max-w-4xl overflow-auto p-5 sm:p-6 shadow-elevated"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#64748b]">
                  Instant Plinth Cost Tool
                </div>
                <h3 className="text-lg font-bold text-[#1e293b]">Quick Estimate</h3>
              </div>
              <button
                type="button"
                aria-label="Close quick estimate"
                onClick={() => setQuickEstimateOpen(false)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#1e293b]/15 bg-white text-[#1e293b] hover:bg-slate-50"
              >
                <X size={18} />
              </button>
            </div>
            <FingerInAirEstimator />
          </div>
        </div>
      ) : null}
    </>
  )
}

function BuilderPortalFrame({ children }) {
  const navigate = useNavigate()
  const [quickEstimateOpen, setQuickEstimateOpen] = useState(false)

  return (
    <>
      <PortalShell
        portal="builder"
        searchPlaceholder="Search TN prices or materials..."
        headerActions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setQuickEstimateOpen(true)}
              className="posh-btn-ghost !min-h-[38px] !px-3 text-xs"
            >
              <Calculator size={14} className="text-[#f97316]" />
              <span className="hidden sm:inline">Quick Estimate</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/builder/base-pricing')}
              className="posh-btn-charcoal !min-h-[38px] !px-3 text-xs"
            >
              <Package size={14} />
              <span className="hidden sm:inline">Base Pricing</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/builder/takeoff')}
              className="posh-btn-olive !min-h-[38px] !px-3 text-xs"
            >
              <Ruler size={14} />
              <span className="hidden sm:inline">DXF Takeoff</span>
            </button>
          </div>
        }
      >
        {children}
      </PortalShell>
      {quickEstimateOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 grid place-items-center bg-slate-900/50 p-4"
          onClick={() => setQuickEstimateOpen(false)}
        >
          <div
            className="panel max-h-[90vh] w-full max-w-4xl overflow-auto p-5 sm:p-6 shadow-elevated"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#64748b]">
                  Instant Plinth Cost Tool
                </div>
                <h3 className="text-lg font-bold text-[#1e293b]">Quick Estimate</h3>
              </div>
              <button
                type="button"
                aria-label="Close quick estimate"
                onClick={() => setQuickEstimateOpen(false)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#1e293b]/15 bg-white text-[#1e293b] hover:bg-slate-50"
              >
                <X size={18} />
              </button>
            </div>
            <FingerInAirEstimator />
          </div>
        </div>
      ) : null}
    </>
  )
}

function PublicPricesFrame({ children }) {
  return (
    <PublicLayout>
      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">{children}</div>
    </PublicLayout>
  )
}

function ComparisonScreenWithParams() {
  const { projectId } = useParams()
  return (
    <ArchitectPortalFrame>
      <ComparisonScreen projectId={projectId || ''} />
    </ArchitectPortalFrame>
  )
}

export default function PlatformAppRoutes({
  latestAnalysis = null,
  setLatestAnalysis = null,
  requirementsRefreshKey = 0,
  onRequirementsSaved = null,
}) {
  return (
    <div className="platform-shell">
      <Routes>
        <Route path="/landing" element={<LandingPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/accept-invite" element={<AcceptInvite />} />

        {/* Admin (uses AdminShell -> PortalShell portal="admin") */}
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
        <Route path="/architect" element={<RequireAuth role="architect"><ArchitectPortalFrame><ProjectsList /></ArchitectPortalFrame></RequireAuth>} />
        <Route
          path="/architect/takeoff"
          element={
            <RequireAuth role="architect">
              <ArchitectPortalFrame>
                <ArchitectDxfTakeoffPage
                  result={latestAnalysis}
                  setResult={setLatestAnalysis}
                  onRequirementsSaved={onRequirementsSaved}
                />
              </ArchitectPortalFrame>
            </RequireAuth>
          }
        />
        <Route
          path="/architect/project/:id/takeoff"
          element={
            <RequireAuth role="architect">
              <ArchitectPortalFrame>
                <ArchitectDxfTakeoffPage
                  result={latestAnalysis}
                  setResult={setLatestAnalysis}
                  onRequirementsSaved={onRequirementsSaved}
                />
              </ArchitectPortalFrame>
            </RequireAuth>
          }
        />
        <Route path="/architect/project/:id/validate-boq" element={<RequireAuth role="architect"><ArchitectPortalFrame><ValidateBoqPage /></ArchitectPortalFrame></RequireAuth>} />
        <Route path="/architect/bbs" element={<RequireAuth role="architect"><ArchitectPortalFrame><BbsVerificationPage /></ArchitectPortalFrame></RequireAuth>} />
        <Route path="/architect/bbs/:projectId" element={<RequireAuth role="architect"><ArchitectPortalFrame><BbsVerificationPage /></ArchitectPortalFrame></RequireAuth>} />
        <Route path="/architect/create" element={<RequireAuth role="architect"><ArchitectPortalFrame><CreateProject /></ArchitectPortalFrame></RequireAuth>} />
        <Route path="/architect/boq-mapping" element={<RequireAuth role="architect"><ArchitectPortalFrame><BOQMapping /></ArchitectPortalFrame></RequireAuth>} />
        <Route path="/architect/pricing" element={<RequireAuth role="architect"><ArchitectPortalFrame><PricingEngine /></ArchitectPortalFrame></RequireAuth>} />
        <Route path="/architect/invite" element={<RequireAuth role="architect"><ArchitectPortalFrame><InviteBuilders /></ArchitectPortalFrame></RequireAuth>} />
        <Route path="/architect/comparison" element={<RequireAuth role="architect"><ArchitectPortalFrame><ComparisonDashboard /></ArchitectPortalFrame></RequireAuth>} />
        <Route path="/architect/received" element={<RequireAuth role="architect"><ArchitectPortalFrame><ReceivedEstimates /></ArchitectPortalFrame></RequireAuth>} />
        <Route path="/architect/audit" element={<RequireAuth role="architect"><ArchitectPortalFrame><AuditTrail /></ArchitectPortalFrame></RequireAuth>} />
        <Route path="/architect/projects" element={<RequireAuth role="architect"><ArchitectPortalFrame><ProjectsList /></ArchitectPortalFrame></RequireAuth>} />
        <Route
          path="/architect/plan-requirements"
          element={
            <RequireAuth role="architect">
              <ArchitectPortalFrame>
                <PlanRequirementsModule latestAnalysis={latestAnalysis} refreshKey={requirementsRefreshKey} />
              </ArchitectPortalFrame>
            </RequireAuth>
          }
        />
        <Route path="/architect/project/:id" element={<RequireAuth role="architect"><ArchitectPortalFrame><ProjectDetailsPage /></ArchitectPortalFrame></RequireAuth>} />
        <Route path="/architect/builders" element={<RequireAuth role="architect"><ArchitectPortalFrame><ArchitectBuilderDirectory /></ArchitectPortalFrame></RequireAuth>} />
        <Route path="/architect/prices" element={<RequireAuth role="architect"><ArchitectPortalFrame><PriceTrackerPage /></ArchitectPortalFrame></RequireAuth>} />
        <Route path="/architect/estimation" element={<RequireAuth role="architect"><ArchitectPortalFrame><EstimationProjectsPage /></ArchitectPortalFrame></RequireAuth>} />
        <Route path="/architect/estimation/:projectId" element={<RequireAuth role="architect"><ArchitectPortalFrame><BOQWorkspacePage /></ArchitectPortalFrame></RequireAuth>} />
        <Route path="/architect/estimation/templates" element={<RequireAuth role="architect"><ArchitectPortalFrame><TemplateEditorPage /></ArchitectPortalFrame></RequireAuth>} />
        <Route path="/architect/comparison/:projectId" element={<ComparisonScreenWithParams />} />

        {/* Builder */}
        <Route path="/builder/profile/setup" element={<RequireAuth role="builder"><BuilderPortalFrame><BuilderProfileSetupPage /></BuilderPortalFrame></RequireAuth>} />
        <Route path="/builder/profile" element={<RequireAuth role="builder"><BuilderPortalFrame><BuilderProfileSetupPage /></BuilderPortalFrame></RequireAuth>} />
        <Route path="/builder" element={<RequireAuth role="builder"><RequireBuilderProfile><BuilderPortalFrame><BuilderDashboard /></BuilderPortalFrame></RequireBuilderProfile></RequireAuth>} />
        <Route path="/builder/base-pricing" element={<RequireAuth role="builder"><RequireBuilderProfile><BuilderPortalFrame><BuilderBasePricing /></BuilderPortalFrame></RequireBuilderProfile></RequireAuth>} />
        <Route path="/builder/apply-pricing" element={<RequireAuth role="builder"><RequireBuilderProfile><BuilderPortalFrame><ApplyBasePricing /></BuilderPortalFrame></RequireBuilderProfile></RequireAuth>} />
        <Route path="/builder/margins" element={<RequireAuth role="builder"><RequireBuilderProfile><BuilderPortalFrame><MarginEngine /></BuilderPortalFrame></RequireBuilderProfile></RequireAuth>} />
        <Route path="/builder/submit" element={<RequireAuth role="builder"><RequireBuilderProfile><BuilderPortalFrame><SubmitEstimate /></BuilderPortalFrame></RequireBuilderProfile></RequireAuth>} />
        <Route
          path="/builder/takeoff"
          element={
            <RequireAuth role="builder">
              <RequireBuilderProfile>
                <BuilderPortalFrame>
                  <ArchitectDxfTakeoffPage
                    result={latestAnalysis}
                    setResult={setLatestAnalysis}
                    onRequirementsSaved={onRequirementsSaved}
                    allowBoqGeneration={false}
                  />
                </BuilderPortalFrame>
              </RequireBuilderProfile>
            </RequireAuth>
          }
        />
        <Route path="/builder/bbs" element={<RequireAuth role="builder"><RequireBuilderProfile><BuilderPortalFrame><BbsVerificationPage /></BuilderPortalFrame></RequireBuilderProfile></RequireAuth>} />
        <Route path="/builder/bbs/:projectId" element={<RequireAuth role="builder"><RequireBuilderProfile><BuilderPortalFrame><BbsVerificationPage /></BuilderPortalFrame></RequireBuilderProfile></RequireAuth>} />
        <Route path="/builder/prices" element={<RequireAuth role="builder"><RequireBuilderProfile><BuilderPortalFrame><PriceTrackerPage /></BuilderPortalFrame></RequireBuilderProfile></RequireAuth>} />
        <Route path="/builder/estimation" element={<RequireAuth role="builder"><RequireBuilderProfile><BuilderPortalFrame><EstimationProjectsPage /></BuilderPortalFrame></RequireBuilderProfile></RequireAuth>} />
        <Route path="/builder/estimation/:projectId" element={<RequireAuth role="builder"><RequireBuilderProfile><BuilderPortalFrame><BOQWorkspacePage /></BuilderPortalFrame></RequireBuilderProfile></RequireAuth>} />
        <Route path="/builder/estimation/templates" element={<RequireAuth role="builder"><RequireBuilderProfile><BuilderPortalFrame><TemplateEditorPage /></BuilderPortalFrame></RequireBuilderProfile></RequireAuth>} />

        {/* Shared / Dealer / Client / Estimation */}
        <Route path="/prices" element={<RequireAuth><RolePortalFrame portal="auto"><PriceTrackerPage /></RolePortalFrame></RequireAuth>} />
        <Route path="/market-prices" element={<PublicPricesFrame><PriceTrackerPage /></PublicPricesFrame>} />
        <Route path="/profile" element={<RequireAuth><RolePortalFrame portal="auto"><ProfilePage /></RolePortalFrame></RequireAuth>} />
        <Route path="/dealer/profile" element={<RequireAuth role="dealer"><RolePortalFrame portal="dealer"><DealerProfilePage /></RolePortalFrame></RequireAuth>} />
        <Route path="/client" element={<RequireAuth role="client"><RolePortalFrame portal="client"><ClientView /></RolePortalFrame></RequireAuth>} />
        <Route path="/estimation" element={<RequireAuth><RolePortalFrame portal="auto"><EstimationProjectsPage /></RolePortalFrame></RequireAuth>} />
        <Route path="/estimation/:projectId" element={<RequireAuth><RolePortalFrame portal="auto"><BOQWorkspacePage /></RolePortalFrame></RequireAuth>} />
        <Route path="/estimation/templates" element={<RequireAuth><RolePortalFrame portal="auto"><TemplateEditorPage /></RolePortalFrame></RequireAuth>} />

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </div>
  )
}
