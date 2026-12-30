import { useCallback, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Calculator, TrendingUp, X } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { apiUrl } from "../services/api";
import { safeReadJson } from "../services/platformApi.js";
import FingerInAirEstimator from "../components/FingerInAirEstimator";
import GoogleLoginButton from "../components/GoogleLoginButton";
import type { GoogleOAuthResult } from "../services/googleOAuth";
import { PublicLayout } from "../components/ui/PublicLayout";
import BrandLogo from "../../components/BrandLogo.jsx";

const AUTH_ROLE_OPTIONS: Array<{ value: "architect" | "builder"; label: string }> = [
  { value: "architect", label: "Architect" },
  { value: "builder", label: "Builder" },
];

export default function Login() {
  const navigate = useNavigate();
  const { login, googleClientId, dxfAuth } = useAuth();
  const effectiveGoogleClientId = String(import.meta.env.VITE_GOOGLE_CLIENT_ID || googleClientId || "").trim();
  const hasGoogleClientId = Boolean(effectiveGoogleClientId);
  const googleConfigLoading = Boolean(dxfAuth?.loading) && !hasGoogleClientId;

  const [mode, setMode] = useState<"login" | "register" | "reset">("login");
  const [registerRole, setRegisterRole] = useState<"architect" | "builder">("architect");
  const [loginRole, setLoginRole] = useState<"architect" | "builder">("architect");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [organizationName, setOrganizationName] = useState("");
  const [architectPhoneNumber, setArchitectPhoneNumber] = useState("");
  const [builderCompanyName, setBuilderCompanyName] = useState("");
  const [builderPhone, setBuilderPhone] = useState("");
  const [builderLocations, setBuilderLocations] = useState("");
  const [builderSpecialties, setBuilderSpecialties] = useState("");
  const [quickEstimateOpen, setQuickEstimateOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [registrationStep, setRegistrationStep] = useState<"form" | "otp">("form");
  const [resetStep, setResetStep] = useState<"form" | "otp">("form");
  const [otpCode, setOtpCode] = useState("");
  const [otpSending, setOtpSending] = useState(false);

  const resetRoleSpecificFields = useCallback(() => {
    setOrganizationName("");
    setArchitectPhoneNumber("");
    setBuilderCompanyName("");
    setBuilderPhone("");
    setBuilderLocations("");
    setBuilderSpecialties("");
  }, []);

  const resetAuthFormState = useCallback(() => {
    resetRoleSpecificFields();
    setPassword("");
    setRegistrationStep("form");
    setResetStep("form");
    setOtpCode("");
    setOtpSending(false);
    setLoginRole("architect");
    setError("");
    setSuccessMessage("");
    setLoading(false);
  }, [resetRoleSpecificFields]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    setSuccessMessage("");

    try {
      const normalizedEmail = email.trim().toLowerCase();

      const res = await fetch(apiUrl("/auth/login"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email: normalizedEmail, password }),
      });

      const data = await safeReadJson(res);

      if (!res.ok) {
        throw new Error(data.error || "Login failed");
      }

      localStorage.setItem("token", data.token);
      localStorage.setItem("role", data.role);
      if (data.role === "builder") {
        localStorage.setItem("builder_profile_complete", data.profileComplete ? "1" : "0");
      }
      login(normalizedEmail, data.role, data.orgRole || null, data.adminRole || null);

      resetAuthFormState();

      if (data.role === "architect") navigate("/architect");
      else if (data.role === "builder") {
        if (data.profileComplete) navigate("/builder");
        else navigate("/builder/profile/setup");
      } else if (data.role === "client") navigate("/client");
      else if (data.role === "dealer") navigate("/prices");
      else if (data.role === "admin") navigate("/admin");
      else navigate("/");
    } catch (err: any) {
      setError(err.message || "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  const handleGoogleLoginSuccess = useCallback(
    async (result: GoogleOAuthResult) => {
      try {
        setLoading(true);
        setError("");
        setSuccessMessage("");

        localStorage.setItem("token", result.token);
        localStorage.setItem("role", result.role);
        if (result.role === "builder") {
          localStorage.setItem("builder_profile_complete", result.profileComplete ? "1" : "0");
        }
        login(result.email, result.role, result.orgRole || null, result.adminRole || null);

        resetAuthFormState();

        if (result.role === "architect") navigate("/architect");
        else if (result.role === "builder") {
          if (result.profileComplete) navigate("/builder");
          else navigate("/builder/profile/setup");
        } else if (result.role === "client") navigate("/client");
        else if (result.role === "dealer") navigate("/prices");
        else if (result.role === "admin") navigate("/admin");
        else navigate("/");
      } catch (err: any) {
        setError(err.message || "Failed to process Google login");
      } finally {
        setLoading(false);
      }
    },
    [login, navigate, resetAuthFormState],
  );

  async function handleSendOtp(e: React.FormEvent) {
    e.preventDefault();
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      setError("Please enter your email address.");
      return;
    }
    setOtpSending(true);
    setError("");
    setSuccessMessage("");
    try {
      const res = await fetch(apiUrl("/auth/otp/send"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: normalizedEmail }),
      });
      const data = await safeReadJson(res);
      if (!res.ok) throw new Error(data.error || "Failed to send code");
      setOtpCode("");
      setRegistrationStep("otp");
      setSuccessMessage(`A 6-digit code was sent to ${normalizedEmail}`);
    } catch (err: any) {
      setError(err.message || "Could not send verification code");
    } finally {
      setOtpSending(false);
    }
  }

  async function handleRegisterWithOtp(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    setSuccessMessage("");
    try {
      const normalizedEmail = email.trim().toLowerCase();
      const payload: Record<string, any> = {
        email: normalizedEmail,
        password,
        role: registerRole,
        otp: otpCode.trim(),
      };
      if (registerRole === "architect") {
        payload.organizationName = organizationName.trim();
        payload.phoneNumber = architectPhoneNumber.trim() || undefined;
      } else if (registerRole === "builder") {
        payload.builderData = {
          companyName: builderCompanyName.trim(),
          contactPhone: builderPhone.trim() || undefined,
          serviceLocations: builderLocations.trim() || undefined,
          specialties: builderSpecialties.trim() || undefined,
        };
      }
      const res = await fetch(apiUrl("/auth/register"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await safeReadJson(res);
      if (!res.ok) throw new Error(data.error || "Registration failed");
      localStorage.setItem("token", data.token);
      localStorage.setItem("role", data.role);
      if (data.role === "builder") {
        localStorage.setItem("builder_profile_complete", data.profileComplete ? "1" : "0");
      }
      login(normalizedEmail, data.role, data.orgRole || null);

      resetAuthFormState();

      if (data.role === "architect") navigate("/architect");
      else if (data.role === "builder") {
        if (data.profileComplete) navigate("/builder");
        else navigate("/builder/profile/setup");
      } else if (data.role === "dealer") navigate("/prices");
      else navigate("/");
    } catch (err: any) {
      setError(err.message || "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  async function handleSendResetOtp(e: React.FormEvent) {
    e.preventDefault();
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      setError("Please enter your email address.");
      return;
    }
    setOtpSending(true);
    setError("");
    setSuccessMessage("");
    try {
      const res = await fetch(apiUrl("/auth/password-reset/otp/send"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: normalizedEmail }),
      });
      const data = await safeReadJson(res);
      if (!res.ok) {
        throw new Error(data.error || "Failed to send verification code");
      }
      setResetStep("otp");
      setSuccessMessage("If an account exists for that email, a 6-digit verification code has been sent.");
    } catch (err: any) {
      setError(err.message || "Failed to send verification code");
    } finally {
      setOtpSending(false);
    }
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    setSuccessMessage("");

    try {
      const normalizedEmail = email.trim().toLowerCase();

      const res = await fetch(apiUrl("/auth/reset-password"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: normalizedEmail,
          newPassword: password,
          otp: otpCode.trim(),
        }),
      });

      const data = await safeReadJson(res);

      if (!res.ok) {
        throw new Error(data.error || "Password reset failed");
      }

      resetAuthFormState();
      setMode("login");
      setSuccessMessage("Password reset successful. Please login with your new password.");
    } catch (err: any) {
      setError(err.message || "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  function renderRoleButtons(
    selectedRole: "architect" | "builder",
    onSelect: (role: "architect" | "builder") => void,
  ) {
    return (
      <div className="grid grid-cols-2 gap-2">
        {AUTH_ROLE_OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            className={selectedRole === option.value ? "posh-tab-selected" : "posh-tab-unselected"}
            onClick={() => {
              onSelect(option.value);
              resetRoleSpecificFields();
            }}
          >
            {option.label}
          </button>
        ))}
      </div>
    );
  }

  return (
    <PublicLayout onOpenQuickEstimate={() => setQuickEstimateOpen(true)}>
      <div className="blueprint-grid min-h-[calc(100vh-9rem)] px-4 py-10 sm:py-14">
        <div className="mx-auto max-w-md">
          <form
            className="panel space-y-4 p-6 sm:p-7 shadow-elevated"
            onSubmit={
              mode === "login"
                ? handleLogin
                : mode === "register"
                ? registrationStep === "form"
                  ? handleSendOtp
                  : handleRegisterWithOtp
                : resetStep === "form"
                ? handleSendResetOtp
                : handleResetPassword
            }
          >
            <div className="border-b border-[#1e293b]/10 pb-4 text-center">
              <div className="flex justify-center">
                <BrandLogo to="/" sizeClass="text-2xl" />
              </div>
              <p className="mt-1.5 text-xs font-medium text-[#64748b]">
                {mode === "login"
                  ? "Sign in to your Architect or Builder portal"
                  : mode === "register"
                  ? "Create an architect organization or builder account"
                  : "Reset your platform account password"}
              </p>
            </div>

            {/* Public tools preview */}
            <div className="rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] p-3">
              <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
                Try Public Tools Before Signing In
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setQuickEstimateOpen(true)}
                  className="posh-btn-ghost !px-2.5 text-xs"
                >
                  <Calculator size={14} className="text-[#f97316]" />
                  Quick Estimate
                </button>
                <button
                  type="button"
                  onClick={() => navigate("/market-prices")}
                  className="posh-btn-ghost !px-2.5 text-xs"
                >
                  <TrendingUp size={14} className="text-[#788054]" />
                  Material Prices
                </button>
              </div>
            </div>

            {/* Mode tabs */}
            <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[#f1f5f9] p-1">
              <button
                type="button"
                className={mode === "login" ? "posh-tab-selected" : "posh-tab-unselected"}
                onClick={() => {
                  resetAuthFormState();
                  setMode("login");
                }}
              >
                Login
              </button>
              <button
                type="button"
                className={mode === "register" ? "posh-tab-selected" : "posh-tab-unselected"}
                onClick={() => {
                  resetAuthFormState();
                  setMode("register");
                }}
              >
                Register
              </button>
              <button
                type="button"
                className={mode === "reset" ? "posh-tab-selected" : "posh-tab-unselected"}
                onClick={() => {
                  resetAuthFormState();
                  setMode("reset");
                }}
              >
                Reset
              </button>
            </div>

            {mode === "login" && (
              <div className="space-y-3">
                <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
                  Continue with Google as
                </div>
                {renderRoleButtons(loginRole, setLoginRole)}
                {hasGoogleClientId ? (
                  <GoogleLoginButton
                    role={loginRole}
                    text="continue_with"
                    onSuccess={handleGoogleLoginSuccess}
                    onError={setError}
                  />
                ) : googleConfigLoading ? (
                  <div className="text-center text-xs font-medium text-[#64748b]">
                    Loading Google Sign-In...
                  </div>
                ) : (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                    Google Sign-In is not configured on this server (missing GOOGLE_CLIENT_ID).
                  </div>
                )}
                <div className="text-center text-[11px] font-medium text-[#64748b]">
                  Existing accounts keep their saved role automatically.
                </div>
                <div className="relative py-1 text-center text-xs font-medium text-[#64748b]">
                  <span className="bg-white px-2">or sign in with email &amp; password</span>
                </div>
              </div>
            )}

            {mode === "register" && registrationStep === "form" && (
              <div className="space-y-3">
                <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
                  Quick Sign Up with Google ({registerRole})
                </div>
                {renderRoleButtons(registerRole, setRegisterRole)}
                {hasGoogleClientId ? (
                  <GoogleLoginButton
                    role={registerRole}
                    text="signup_with"
                    onSuccess={handleGoogleLoginSuccess}
                    onError={setError}
                  />
                ) : googleConfigLoading ? (
                  <div className="text-center text-xs font-medium text-[#64748b]">
                    Loading Google Sign-Up...
                  </div>
                ) : null}
                <div className="text-center text-xs font-medium text-[#64748b]">
                  or register with email verification
                </div>
              </div>
            )}

            <input
              id="login-email"
              name="email"
              aria-label="Email address"
              className="posh-input"
              type="email"
              placeholder="Email address"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
            />

            {mode === "register" && (
              <div className="space-y-3">
                {registrationStep === "otp" && (
                  <button
                    type="button"
                    className="posh-btn-ghost !min-h-[36px] text-xs"
                    onClick={() => {
                      resetRoleSpecificFields();
                      setRegistrationStep("form");
                      setError("");
                      setSuccessMessage("");
                      setOtpCode("");
                    }}
                  >
                    ← Back to Details
                  </button>
                )}

                {registrationStep === "otp" ? (
                  <div className="space-y-2.5">
                    <p className="text-xs font-medium text-[#64748b]">
                      Enter the 6-digit code sent to{" "}
                      <strong className="text-[#1e293b]">{email.trim().toLowerCase()}</strong>
                    </p>
                    <input
                      id="register-otp"
                      name="otp"
                      aria-label="6-digit verification code"
                      className="posh-input text-center text-xl font-bold tracking-[0.4em] tabular-mono"
                      type="text"
                      inputMode="numeric"
                      placeholder="000000"
                      maxLength={6}
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
                      autoFocus
                      required
                    />
                    <button
                      type="button"
                      className="posh-btn-ghost !min-h-[36px] text-xs"
                      disabled={otpSending}
                      onClick={async () => {
                        setOtpSending(true);
                        setError("");
                        setSuccessMessage("");
                        try {
                          const res = await fetch(apiUrl("/auth/otp/send"), {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ email: email.trim().toLowerCase() }),
                          });
                          const data = await safeReadJson(res);
                          if (!res.ok) throw new Error(data.error || "Failed to resend");
                          setOtpCode("");
                          setSuccessMessage("A new code was sent.");
                        } catch (err: any) {
                          setError(err.message || "Could not resend code");
                        } finally {
                          setOtpSending(false);
                        }
                      }}
                    >
                      {otpSending ? "Sending..." : "Resend Code"}
                    </button>
                  </div>
                ) : registerRole === "architect" ? (
                  <>
                    <input
                      className="posh-input"
                      type="text"
                      placeholder="Organization Name"
                      value={organizationName}
                      onChange={(e) => setOrganizationName(e.target.value)}
                      required
                    />
                    <input
                      className="posh-input"
                      type="tel"
                      placeholder="Head Phone Number for SMS (optional)"
                      value={architectPhoneNumber}
                      onChange={(e) => setArchitectPhoneNumber(e.target.value)}
                    />
                  </>
                ) : (
                  <>
                    <input
                      className="posh-input"
                      type="text"
                      placeholder="Company / Firm Name"
                      value={builderCompanyName}
                      onChange={(e) => setBuilderCompanyName(e.target.value)}
                      required
                    />
                    <input
                      className="posh-input"
                      type="tel"
                      placeholder="Contact Phone"
                      value={builderPhone}
                      onChange={(e) => setBuilderPhone(e.target.value)}
                      required
                    />
                    <input
                      className="posh-input"
                      type="text"
                      placeholder="Service Locations (e.g. Chennai, Coimbatore)"
                      value={builderLocations}
                      onChange={(e) => setBuilderLocations(e.target.value)}
                      required
                    />
                    <input
                      className="posh-input"
                      type="text"
                      placeholder="Specialties (e.g. Residential, Interiors)"
                      value={builderSpecialties}
                      onChange={(e) => setBuilderSpecialties(e.target.value)}
                      required
                    />
                  </>
                )}
              </div>
            )}

            {mode === "reset" && resetStep === "otp" && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
                    Verification Code (OTP)
                  </label>
                  <button
                    type="button"
                    onClick={handleSendResetOtp}
                    disabled={otpSending}
                    className="posh-btn-ghost shrink-0"
                  >
                    {otpSending ? "Sending..." : "Resend"}
                  </button>
                </div>
                <input
                  id="reset-otp"
                  name="resetOtp"
                  aria-label="Verification code OTP"
                  className="posh-input tabular-mono"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="Enter 6-digit code"
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  required
                />
              </div>
            )}

            {(mode !== "reset" || resetStep === "otp") && (
              <input
                id="login-password"
                name="password"
                aria-label={mode === "reset" ? "New Password" : "Password"}
                className="posh-input"
                type="password"
                placeholder={mode === "reset" ? "New Password (min. 8 characters)" : "Password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={mode === "reset" ? "new-password" : "current-password"}
                minLength={mode === "reset" ? 8 : undefined}
                required
              />
            )}

            {error && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                {error}
              </div>
            )}
            {successMessage && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
                {successMessage}
              </div>
            )}

            <button className="posh-btn-olive w-full" disabled={loading || otpSending}>
              {loading
                ? mode === "login"
                  ? "Signing in..."
                  : mode === "register"
                  ? "Creating account..."
                  : "Resetting password..."
                : mode === "login"
                ? "Sign In"
                : mode === "register"
                ? registrationStep === "form"
                  ? otpSending
                    ? "Sending code..."
                    : "Send Verification Code"
                  : "Verify & Create Account"
                : resetStep === "form"
                ? otpSending
                  ? "Sending code..."
                  : "Send Reset Code"
                : "Verify & Reset Password"}
            </button>
          </form>
        </div>
      </div>

      {quickEstimateOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 grid place-items-center bg-slate-900/50 p-4"
          onClick={() => setQuickEstimateOpen(false)}
        >
          <div
            className="panel max-h-[90vh] w-full max-w-4xl overflow-auto p-5 sm:p-6 shadow-elevated"
            onClick={(event) => event.stopPropagation()}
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
    </PublicLayout>
  );
}
