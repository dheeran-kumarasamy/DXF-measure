import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { apiUrl } from "../../services/api";
import { safeReadJson } from "../../services/platformApi.js";
import { useAuth } from "../../auth/AuthContext";
import { PublicLayout } from "../../components/ui/PublicLayout";
import GoogleLoginButton from "../../components/GoogleLoginButton";
import type { GoogleOAuthResult } from "../../services/googleOAuth";
import BrandLogo from "../../../components/BrandLogo.jsx";

interface InviteInfo {
  valid: boolean;
  status: string;
  alreadyAccepted?: boolean;
  email?: string;
  role?: string;
  existingUser?: boolean;
  hasPassword?: boolean;
  projectId?: string | null;
  projectName?: string | null;
  projectBlockName?: string | null;
  boqVersionNumber?: number | null;
  error?: string;
}

function formatProjectLabel(info: InviteInfo | null): string {
  if (!info?.projectName) return "";
  const name = String(info.projectName).trim();
  const block = String(info.projectBlockName || "").trim();
  const base = block ? `${name} - ${block}` : name;
  return info.boqVersionNumber ? `${base} · BOQ v${info.boqVersionNumber}` : base;
}

export default function AcceptInvite() {
  const navigate = useNavigate();
  const { login, googleClientId } = useAuth();
  const [params] = useSearchParams();
  const token = (params.get("token") || "").trim();

  const hasGoogleClientId = Boolean(
    String(import.meta.env.VITE_GOOGLE_CLIENT_ID || googleClientId || "").trim()
  );

  const [checkingInvite, setCheckingInvite] = useState(Boolean(token));
  const [inviteInfo, setInviteInfo] = useState<InviteInfo | null>(null);
  const [password, setPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [otpSending, setOtpSending] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [otpMessage, setOtpMessage] = useState("");
  const [consentChecked, setConsentChecked] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!token) {
      setCheckingInvite(false);
      setInviteInfo({
        valid: false,
        status: "not_found",
        error: "Invitation token is missing from this link.",
      });
      return;
    }

    let cancelled = false;
    setCheckingInvite(true);
    setError("");

    (async () => {
      try {
        const res = await fetch(apiUrl(`/auth/invite-info?token=${encodeURIComponent(token)}`));
        const data = (await safeReadJson(res)) as InviteInfo;
        if (cancelled) return;
        if (!res.ok) {
          setInviteInfo({
            valid: false,
            status: "error",
            error: data?.error || "Could not verify invitation link.",
          });
          return;
        }
        setInviteInfo(data);
      } catch {
        if (cancelled) return;
        setInviteInfo({
          valid: false,
          status: "error",
          error: "Could not reach the server to verify this invitation.",
        });
      } finally {
        if (!cancelled) setCheckingInvite(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [token]);

  const navigateAfterAuth = useCallback(
    (
      role: string,
      profileComplete: boolean,
      authenticatedEmail: string,
      projectId: string | null | undefined,
      boqVersionNumber: number | null | undefined
    ) => {
      const invitedEmail = String(inviteInfo?.email || "").trim().toLowerCase();
      const emailMatchesInvite =
        !invitedEmail || authenticatedEmail.trim().toLowerCase() === invitedEmail;

      if (role === "architect") {
        navigate("/architect");
      } else if (role === "builder") {
        if (!profileComplete) {
          navigate("/builder/profile/setup");
        } else if (projectId && emailMatchesInvite) {
          const versionQuery = boqVersionNumber ? `&version=${boqVersionNumber}` : "";
          navigate(`/builder/apply-pricing?projectId=${encodeURIComponent(projectId)}${versionQuery}`);
        } else {
          navigate("/builder");
        }
      } else if (role === "dealer") {
        navigate("/prices");
      } else if (role === "admin") {
        navigate("/admin");
      } else if (role === "client") {
        navigate("/client");
      } else {
        navigate("/");
      }
    },
    [inviteInfo?.email, navigate]
  );

  async function handleSendInviteOtp() {
    setOtpSending(true);
    setError("");
    setOtpMessage("");
    try {
      const res = await fetch(apiUrl("/auth/invite-otp/send"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = await safeReadJson(res);
      if (!res.ok) {
        throw new Error(data.error || "Failed to send verification code");
      }
      setOtpSent(true);
      setOtpMessage("Verification code sent to your invited email address.");
    } catch (err: any) {
      setError(err.message || "Failed to send verification code");
    } finally {
      setOtpSending(false);
    }
  }

  async function handleAccept(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteInfo?.existingUser) {
      if (!otp.trim()) {
        setError("Please verify your email by entering the 6-digit code sent to your inbox.");
        return;
      }
      if (!consentChecked) {
        setError("Please confirm that you own this email address and consent to creating this account.");
        return;
      }
    }
    setLoading(true);
    setError("");

    try {
      const res = await fetch(apiUrl("/auth/accept-invite"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          inviteInfo?.existingUser ? { token, password } : { token, password, otp: otp.trim() }
        ),
      });

      const data = await safeReadJson(res);
      if (!res.ok) throw new Error(data.error || "Failed to accept invite");

      const resolvedEmail = String(data.email || inviteInfo?.email || "invited-user").trim().toLowerCase();
      const profileComplete = Boolean(data.profileComplete);

      localStorage.setItem("token", data.token);
      localStorage.setItem("role", data.role);
      if (data.role === "builder") {
        localStorage.setItem("builder_profile_complete", profileComplete ? "1" : "0");
      }
      login(resolvedEmail, data.role, data.orgRole || null, data.adminRole || null);

      navigateAfterAuth(
        data.role,
        profileComplete,
        resolvedEmail,
        data.projectId ?? inviteInfo?.projectId,
        data.boqVersionNumber ?? inviteInfo?.boqVersionNumber
      );
    } catch (err: any) {
      setError(err.message || "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  const handleGoogleSuccess = useCallback(
    async (result: GoogleOAuthResult) => {
      try {
        setLoading(true);
        setError("");

        const profileComplete = Boolean(result.profileComplete);
        localStorage.setItem("token", result.token);
        localStorage.setItem("role", result.role);
        if (result.role === "builder") {
          localStorage.setItem("builder_profile_complete", profileComplete ? "1" : "0");
        }
        login(result.email, result.role, result.orgRole || null, result.adminRole || null);

        navigateAfterAuth(
          result.role,
          profileComplete,
          result.email,
          inviteInfo?.projectId,
          inviteInfo?.boqVersionNumber
        );
      } catch (err: any) {
        setError(err.message || "Failed to process Google sign-in");
      } finally {
        setLoading(false);
      }
    },
    [inviteInfo?.boqVersionNumber, inviteInfo?.projectId, login, navigateAfterAuth]
  );

  const projectLabel = formatProjectLabel(inviteInfo);
  const isExistingUser = Boolean(inviteInfo?.existingUser);
  const hasPassword = inviteInfo?.hasPassword !== false;
  const googleRole: "architect" | "builder" | "dealer" =
    inviteInfo?.role === "architect" || inviteInfo?.role === "dealer"
      ? inviteInfo.role
      : "builder";

  return (
    <PublicLayout>
      <div className="mx-auto flex min-h-[calc(100vh-11rem)] max-w-md items-center justify-center px-4 py-12">
        <div className="panel w-full space-y-5 p-6 sm:p-7">
          <div className="border-b border-[#1e293b]/10 pb-4 text-center">
            <div className="flex justify-center">
              <BrandLogo to="/" sizeClass="text-2xl" />
            </div>
          </div>

          {checkingInvite ? (
            <div className="space-y-2 py-6 text-center">
              <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
                Team &amp; Tender Invitation
              </div>
              <p className="text-sm font-medium text-[#64748b]">Checking your invitation...</p>
            </div>
          ) : !inviteInfo?.valid ? (
            <div className="space-y-4">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
                  Team &amp; Tender Invitation
                </div>
                <h1 className="mt-1.5 text-2xl font-extrabold tracking-[-0.02em] text-[#1e293b]">
                  Invitation Unavailable
                </h1>
                <p className="mt-2 text-sm font-medium leading-relaxed text-[#64748b]">
                  {inviteInfo?.error || "This invitation link is invalid or has expired."}
                </p>
              </div>

              <Link to="/login" className="posh-btn-olive flex w-full items-center justify-center">
                Go to Login
              </Link>
            </div>
          ) : isExistingUser ? (
            <form className="space-y-4" onSubmit={handleAccept}>
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
                  {inviteInfo.role === "builder" ? "Project Shared With You" : "Team Invitation"}
                </div>
                <h1 className="mt-1.5 text-2xl font-extrabold tracking-[-0.02em] text-[#1e293b]">
                  Sign In to Continue
                </h1>
                <p className="mt-1.5 text-sm font-medium leading-relaxed text-[#64748b]">
                  An account already exists for your email. Log in with your existing credentials
                  {projectLabel ? " to open this project and continue BOQ estimation." : " to access your workspace."}
                </p>
              </div>

              {projectLabel ? (
                <div className="rounded-xl border border-[#A8AE8A]/40 bg-[#f8fafc] px-3.5 py-2.5">
                  <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
                    Shared Project
                  </div>
                  <div className="mt-0.5 text-sm font-bold leading-snug text-[#1e293b] break-words">
                    {projectLabel}
                  </div>
                </div>
              ) : null}

              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
                  Account Email
                </label>
                <input
                  type="email"
                  value={inviteInfo.email || ""}
                  readOnly
                  className="posh-input bg-[#f8fafc] text-[#475569]"
                />
              </div>

              {hasPassword ? (
                <>
                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
                      Password
                    </label>
                    <input
                      type="password"
                      placeholder="Enter your existing password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      autoComplete="current-password"
                      required
                      className="posh-input"
                    />
                  </div>

                  {error && (
                    <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                      {error}
                    </div>
                  )}

                  <button disabled={loading} className="posh-btn-olive w-full">
                    {loading
                      ? "Signing in..."
                      : projectLabel
                        ? "Sign In & Open Project"
                        : "Sign In & Continue"}
                  </button>

                  {hasGoogleClientId ? (
                    <div className="space-y-2 pt-1">
                      <div className="text-center text-xs font-medium text-[#64748b]">
                        or sign in with Google
                      </div>
                      <GoogleLoginButton
                        role={googleRole}
                        text="continue_with"
                        onSuccess={handleGoogleSuccess}
                        onError={setError}
                      />
                    </div>
                  ) : null}
                </>
              ) : (
                <div className="space-y-3">
                  <div className="rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] px-3.5 py-2.5 text-sm font-medium leading-relaxed text-[#475569]">
                    This account signs in using Google. Continue below with Google to access your dashboard
                    {projectLabel ? " and this project." : "."}
                  </div>
                  {error && (
                    <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                      {error}
                    </div>
                  )}
                  {hasGoogleClientId ? (
                    <GoogleLoginButton
                      role={googleRole}
                      text="continue_with"
                      onSuccess={handleGoogleSuccess}
                      onError={setError}
                    />
                  ) : (
                    <Link to="/login" className="posh-btn-olive flex w-full items-center justify-center">
                      Go to Login
                    </Link>
                  )}
                </div>
              )}

              <div className="border-t border-[#1e293b]/10 pt-3 text-center text-xs font-medium text-[#64748b]">
                Forgot your password?{" "}
                <Link to="/login" className="font-bold text-[#1e293b] underline underline-offset-2 hover:text-[#788054]">
                  Reset on Login page
                </Link>
              </div>
            </form>
          ) : (
            <form className="space-y-4" onSubmit={handleAccept}>
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
                  Team &amp; Tender Invitation
                </div>
                <h1 className="mt-1.5 text-2xl font-extrabold tracking-[-0.02em] text-[#1e293b]">
                  Accept Invite
                </h1>
                <p className="mt-1.5 text-sm font-medium leading-relaxed text-[#64748b]">
                  Set a password to create your account
                  {projectLabel ? " and open the shared BOQ." : " and get started."}
                </p>
              </div>

              {projectLabel ? (
                <div className="rounded-xl border border-[#A8AE8A]/40 bg-[#f8fafc] px-3.5 py-2.5">
                  <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
                    Invited Project
                  </div>
                  <div className="mt-0.5 text-sm font-bold leading-snug text-[#1e293b] break-words">
                    {projectLabel}
                  </div>
                </div>
              ) : null}

              {inviteInfo.email ? (
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
                    Invited Email
                  </label>
                  <input
                    type="email"
                    value={inviteInfo.email}
                    readOnly
                    className="posh-input bg-[#f8fafc] text-[#475569]"
                  />
                </div>
              ) : null}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
                    Email Verification Code (OTP)
                  </label>
                  <button
                    type="button"
                    onClick={handleSendInviteOtp}
                    disabled={otpSending}
                    className="posh-btn-charcoal shrink-0"
                  >
                    {otpSending ? "Sending..." : otpSent ? "Resend Code" : "Send Code"}
                  </button>
                </div>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="Enter 6-digit code from your email"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  required
                  className="posh-input tabular-mono"
                />
                {otpMessage ? (
                  <p className="text-xs font-medium text-emerald-700">{otpMessage}</p>
                ) : (
                  <p className="text-xs text-[#64748b]">
                    For security, we verify ownership of your email inbox before creating your account.
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
                  New Password
                </label>
                <input
                  type="password"
                  placeholder="Set your password (min. 8 characters)"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                  minLength={8}
                  required
                  className="posh-input"
                />
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 text-xs font-medium leading-relaxed text-[#475569]">
                <input
                  type="checkbox"
                  checked={consentChecked}
                  onChange={(e) => setConsentChecked(e.target.checked)}
                  required
                  className="mt-0.5 h-4 w-4 shrink-0"
                />
                <span>
                  I confirm that I am the owner of this email address and consent to creating a PlanOHub account.
                </span>
              </label>

              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                  {error}
                </div>
              )}

              <button disabled={loading} className="posh-btn-olive w-full">
                {loading ? "Creating account..." : "Verify & Create Account"}
              </button>
            </form>
          )}
        </div>
      </div>
    </PublicLayout>
  );
}