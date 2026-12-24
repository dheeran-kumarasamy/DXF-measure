import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Building2, CheckCircle2, Images, LogOut, Settings2, Trash2, Upload, User } from "lucide-react";
import { useAuth } from "../../auth/AuthContext";
import { apiUrl } from "../../services/api";

interface ProfileForm {
  companyName: string;
  contactPhone: string;
  serviceLocations: string;
  specialties: string;
  pastProjects: string;
  portfolioLinks: string;
  teamSize: string;
  minProjectBudget: string;
  isVisibleToArchitects: boolean;
  portfolioPhotos: string[];
}

const EMPTY: ProfileForm = {
  companyName: "",
  contactPhone: "+91 ",
  serviceLocations: "",
  specialties: "",
  pastProjects: "",
  portfolioLinks: "",
  teamSize: "",
  minProjectBudget: "",
  isVisibleToArchitects: true,
  portfolioPhotos: [],
};

function sanitizePhoneInput(value: string): string {
  return String(value || "").replace(/[^0-9+\-\s]/g, "");
}

function extractIndianLocalDigits(value: string): string {
  const digits = sanitizePhoneInput(value).replace(/\D/g, "");
  if (!digits) return "";

  if (digits === "91") {
    return "";
  }

  if (digits.startsWith("91") && digits.length <= 12) {
    return digits.slice(2, 12);
  }

  if (digits.length > 10) {
    return digits.slice(-10);
  }

  return digits;
}

function formatIndianPhone(value: string): string {
  const localNumber = extractIndianLocalDigits(value);
  return `+91 ${localNumber}`;
}

function Required() {
  return <span className="ml-0.5 text-red-600">*</span>;
}

function focusAndScroll(target: HTMLInputElement | HTMLTextAreaElement | null) {
  if (!target) return;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ behavior: "smooth", block: "center" });
}

export default function BuilderProfileSetupPage() {
  const navigate = useNavigate();
  const { logout } = useAuth();
  const didLoadRef = useRef(false);
  const companyNameRef = useRef<HTMLInputElement | null>(null);
  const contactPhoneRef = useRef<HTMLInputElement | null>(null);
  const serviceLocationsRef = useRef<HTMLInputElement | null>(null);
  const specialtiesRef = useRef<HTMLInputElement | null>(null);
  const [form, setForm] = useState<ProfileForm>(EMPTY);
  const [loading, setLoading] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [pendingPhotos, setPendingPhotos] = useState<File[]>([]);

  useEffect(() => {
    if (didLoadRef.current) return;
    didLoadRef.current = true;
    void loadExisting();
  }, []);

  function clearSessionAndRedirect() {
    localStorage.removeItem("token");
    localStorage.removeItem("role");
    localStorage.removeItem("auth_user");
    localStorage.removeItem("builder_profile_complete");
    navigate("/login", { replace: true });
  }

  async function loadExisting() {
    setInitialLoading(true);
    try {
      const token = localStorage.getItem("token");
      if (!token || token === "undefined" || token === "null") {
        clearSessionAndRedirect();
        return;
      }

      const res = await fetch(apiUrl("/api/builder/profile"), {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (res.status === 401) {
        clearSessionAndRedirect();
        return;
      }

      if (res.ok) {
        const data = await res.json();
        if (data) {
          setForm({
            companyName: data.companyName || "",
            contactPhone: formatIndianPhone(data.contactPhone || ""),
            serviceLocations: data.serviceLocations || "",
            specialties: data.specialties || "",
            pastProjects: data.pastProjects || "",
            portfolioLinks: data.portfolioLinks || "",
            portfolioPhotos: Array.isArray(data.portfolioPhotos) ? data.portfolioPhotos : [],
            teamSize: data.teamSize != null ? String(data.teamSize) : "",
            minProjectBudget: data.minProjectBudget != null ? String(data.minProjectBudget) : "",
            isVisibleToArchitects: Boolean(data.isVisibleToArchitects),
          });
        }
      }
    } catch {
      // silently ignore — form stays blank
    } finally {
      setInitialLoading(false);
    }
  }

  function set(field: keyof ProfileForm, value: string | boolean) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  function removePortfolioPhoto(photoPath: string) {
    setForm((prev) => ({
      ...prev,
      portfolioPhotos: prev.portfolioPhotos.filter((item) => item !== photoPath),
    }));
  }

  function handlePhotoSelection(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const oversized = files.find((file) => file.size > 5 * 1024 * 1024);
    if (oversized) {
      setError("Each portfolio photo must be 5MB or smaller");
      e.target.value = "";
      return;
    }

    const total = form.portfolioPhotos.length + pendingPhotos.length + files.length;
    if (total > 10) {
      setError("You can keep a maximum of 10 portfolio photos");
      e.target.value = "";
      return;
    }

    setError("");
    setPendingPhotos((prev) => [...prev, ...files]);
    e.target.value = "";
  }

  function removePendingPhoto(index: number) {
    setPendingPhotos((prev) => prev.filter((_, idx) => idx !== index));
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSuccess("");

    if (!form.companyName.trim()) {
      setError("Company / Firm Name is required");
      focusAndScroll(companyNameRef.current);
      return;
    }
    if (!extractIndianLocalDigits(form.contactPhone)) {
      setError("Contact Phone is required");
      focusAndScroll(contactPhoneRef.current);
      return;
    }
    if (!form.serviceLocations.trim()) {
      setError("Service Locations is required");
      focusAndScroll(serviceLocationsRef.current);
      return;
    }
    if (!form.specialties.trim()) {
      setError("Specialties is required");
      focusAndScroll(specialtiesRef.current);
      return;
    }

    const normalizedPhone = formatIndianPhone(form.contactPhone);
    if (extractIndianLocalDigits(form.contactPhone).length !== 10 || !/^\+91\s\d{10}$/.test(normalizedPhone)) {
      setError("Contact Phone must be a valid Indian number in format +91 8765434556");
      focusAndScroll(contactPhoneRef.current);
      return;
    }

    setLoading(true);
    try {
      const token = localStorage.getItem("token");
      if (!token || token === "undefined" || token === "null") {
        clearSessionAndRedirect();
        return;
      }

      const res = await fetch(apiUrl("/api/builder/profile"), {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          companyName: form.companyName.trim(),
          contactPhone: normalizedPhone,
          serviceLocations: form.serviceLocations.trim(),
          specialties: form.specialties.trim(),
          pastProjects: form.pastProjects.trim() || null,
          portfolioLinks: form.portfolioLinks.trim() || null,
          portfolioPhotos: form.portfolioPhotos,
          teamSize: form.teamSize ? parseInt(form.teamSize, 10) : null,
          minProjectBudget: form.minProjectBudget ? parseFloat(form.minProjectBudget) : null,
          isVisibleToArchitects: form.isVisibleToArchitects,
        }),
      });

      if (res.status === 401) {
        clearSessionAndRedirect();
        return;
      }

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to save profile");

      let mergedPhotos = Array.isArray(data.portfolioPhotos) ? data.portfolioPhotos : form.portfolioPhotos;

      if (pendingPhotos.length > 0) {
        const uploadForm = new FormData();
        pendingPhotos.forEach((file) => uploadForm.append("photos", file));

        const uploadRes = await fetch(apiUrl("/api/builder/profile/photos"), {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
          },
          body: uploadForm,
        });

        const uploadData = await uploadRes.json();
        if (!uploadRes.ok) {
          throw new Error(uploadData.error || "Failed to upload portfolio photos");
        }

        mergedPhotos = Array.isArray(uploadData.portfolioPhotos) ? uploadData.portfolioPhotos : mergedPhotos;
        setPendingPhotos([]);
      }

      setForm((prev) => ({
        ...prev,
        portfolioPhotos: mergedPhotos,
      }));

      // Mark profile as complete in local storage
      localStorage.setItem("builder_profile_complete", "1");
      window.dispatchEvent(new Event("builder-profile-updated"));
      setSuccess("Profile saved successfully!");
      setTimeout(() => navigate("/builder"), 1200);
    } catch (err: any) {
      setError(err.message || "Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  const profileComplete =
    typeof window !== "undefined" && localStorage.getItem("builder_profile_complete") === "1";

  if (initialLoading) {
    return (
      <div className="builder-theme space-y-4">
        <div className="panel p-5 sm:p-6">
          <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
            PlanOHub.in · Builder Workspace
          </div>
          <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] leading-[1.15] text-[#1e293b]">
            Company Profile
          </h1>
          <p className="mt-2 text-sm font-medium text-[#64748b]">Loading your profile...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="builder-theme space-y-4">
      {/* Workspace Hero */}
      <div className="panel p-5 sm:p-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
            PlanOHub.in · Builder Workspace
          </div>
          <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] leading-[1.15] text-[#1e293b]">
            Company Profile
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm font-medium leading-relaxed text-[#64748b]">
            Complete your firm details so architects can discover and evaluate your work. Required fields must be filled to access the pipeline dashboard.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {profileComplete ? (
            <button
              type="button"
              className="posh-btn-ghost !min-h-[40px] !px-4 text-sm"
              onClick={() => navigate("/builder")}
            >
              <ArrowLeft size={15} />
              Back to Dashboard
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              logout();
              navigate("/login");
            }}
            className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 text-sm font-semibold text-red-700 transition-colors hover:bg-red-100 cursor-pointer"
          >
            <LogOut size={15} />
            Sign Out
          </button>
        </div>
      </div>

      {/* Section Jump Pills */}
      <div className="flex flex-wrap gap-2">
        {[
          { label: "1. Identity", href: "#profile-identity" },
          { label: "2. Operations", href: "#profile-operations" },
          { label: "3. Portfolio", href: "#profile-portfolio" },
          { label: "4. Preferences", href: "#profile-preferences" },
        ].map((item) => (
          <a
            key={item.href}
            href={item.href}
            className="inline-flex items-center rounded-full border border-[#1e293b]/10 bg-white px-3.5 py-1.5 text-xs font-bold uppercase tracking-[0.12em] text-[#1e293b] shadow-soft transition-colors hover:border-[#A8AE8A] hover:text-[#788054]"
            style={{ textDecoration: "none" }}
          >
            {item.label}
          </a>
        ))}
      </div>

      <form onSubmit={handleSave} className="space-y-4">
        {/* Section 1: Identity */}
        <section id="profile-identity" className="panel p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-3 border-b border-[#1e293b]/10 pb-3.5">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#f1f5f9] text-[#1e293b]">
              <User size={18} />
            </span>
            <div>
              <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
                1. Builder Identity
              </h2>
              <p className="mt-0.5 text-sm font-medium text-[#64748b]">
                Core details architects review first when shortlisting builders.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="builder-company-name" className="block text-[13px] font-semibold text-[#1e293b]">
                Company / Firm Name <Required />
              </label>
              <input
                id="builder-company-name"
                ref={companyNameRef}
                className="posh-input"
                type="text"
                placeholder="e.g. Sharma Constructions"
                value={form.companyName}
                onChange={(e) => set("companyName", e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="builder-contact-phone" className="block text-[13px] font-semibold text-[#1e293b]">
                Contact Phone <Required />
              </label>
              <input
                id="builder-contact-phone"
                ref={contactPhoneRef}
                className="posh-input tabular-mono"
                type="tel"
                placeholder="e.g. +91 8765434556"
                value={form.contactPhone}
                onChange={(e) => set("contactPhone", formatIndianPhone(e.target.value))}
                onBlur={(e) => set("contactPhone", formatIndianPhone(e.target.value))}
                onKeyDown={(e) => {
                  if (e.ctrlKey || e.metaKey || e.altKey) return;
                  if (e.key.length !== 1) return;
                  if (!/[0-9+\-\s]/.test(e.key)) {
                    e.preventDefault();
                  }
                }}
                inputMode="numeric"
                required
              />
            </div>
          </div>
        </section>

        {/* Section 2: Operations */}
        <section id="profile-operations" className="panel p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-3 border-b border-[#1e293b]/10 pb-3.5">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#f1f5f9] text-[#1e293b]">
              <Building2 size={18} />
            </span>
            <div>
              <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
                2. Work Scope &amp; Capacity
              </h2>
              <p className="mt-0.5 text-sm font-medium text-[#64748b]">
                Clarify where you operate and the project types and scale you deliver.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="builder-locations" className="block text-[13px] font-semibold text-[#1e293b]">
                Service Locations <Required />
              </label>
              <input
                id="builder-locations"
                ref={serviceLocationsRef}
                className="posh-input"
                type="text"
                placeholder="e.g. Chennai, Coimbatore, Madurai"
                value={form.serviceLocations}
                onChange={(e) => set("serviceLocations", e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="builder-specialties" className="block text-[13px] font-semibold text-[#1e293b]">
                Specialties <Required />
              </label>
              <input
                id="builder-specialties"
                ref={specialtiesRef}
                className="posh-input"
                type="text"
                placeholder="e.g. Residential, Interiors, Commercial"
                value={form.specialties}
                onChange={(e) => set("specialties", e.target.value)}
                required
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="builder-team-size" className="block text-[13px] font-semibold text-[#1e293b]">
                Team Size <span className="font-normal text-[#64748b]">(optional)</span>
              </label>
              <input
                id="builder-team-size"
                className="posh-input tabular-mono"
                type="number"
                min={1}
                placeholder="e.g. 25"
                value={form.teamSize}
                onChange={(e) => set("teamSize", e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="builder-min-budget" className="block text-[13px] font-semibold text-[#1e293b]">
                Minimum Project Budget (₹) <span className="font-normal text-[#64748b]">(optional)</span>
              </label>
              <input
                id="builder-min-budget"
                className="posh-input tabular-mono"
                type="number"
                min={0}
                placeholder="e.g. 500000"
                value={form.minProjectBudget}
                onChange={(e) => set("minProjectBudget", e.target.value)}
              />
            </div>
          </div>
        </section>

        {/* Section 3: Portfolio */}
        <section id="profile-portfolio" className="panel p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-3 border-b border-[#1e293b]/10 pb-3.5">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#f1f5f9] text-[#1e293b]">
              <Images size={18} />
            </span>
            <div>
              <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
                3. Portfolio &amp; Experience
              </h2>
              <p className="mt-0.5 text-sm font-medium text-[#64748b]">
                Showcase completed builds so architects can assess quality quickly.
              </p>
            </div>
          </div>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="builder-past-projects" className="block text-[13px] font-semibold text-[#1e293b]">
                Past Projects <span className="font-normal text-[#64748b]">(optional)</span>
              </label>
              <textarea
                id="builder-past-projects"
                className="posh-input min-h-[104px] py-2.5 resize-y"
                placeholder="Briefly describe notable completed projects, square footage, and delivery timelines"
                value={form.pastProjects}
                onChange={(e) => set("pastProjects", e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="builder-portfolio-links" className="block text-[13px] font-semibold text-[#1e293b]">
                Portfolio Links <span className="font-normal text-[#64748b]">(optional)</span>
              </label>
              <input
                id="builder-portfolio-links"
                className="posh-input"
                type="text"
                placeholder="e.g. https://portfolio.example.com, https://drive.google.com/..."
                value={form.portfolioLinks}
                onChange={(e) => set("portfolioLinks", e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="builder-portfolio-photos" className="block text-[13px] font-semibold text-[#1e293b]">
                Portfolio Photos <span className="font-normal text-[#64748b]">(max 10, up to 5MB each)</span>
              </label>
              <div className="rounded-xl border border-dashed border-[#1e293b]/20 bg-[#f8fafc] p-4 flex flex-col sm:flex-row sm:items-center gap-3">
                <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white border border-[#1e293b]/10 text-[#1e293b]">
                  <Upload size={18} />
                </span>
                <input
                  id="builder-portfolio-photos"
                  className="w-full text-sm text-[#1e293b] file:mr-3 file:rounded-lg file:border-0 file:bg-[#1e293b] file:px-3.5 file:py-2 file:text-xs file:font-semibold file:text-white hover:file:bg-[#A8AE8A] file:cursor-pointer"
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handlePhotoSelection}
                />
              </div>
            </div>

            {form.portfolioPhotos.length > 0 && (
              <div className="space-y-2.5">
                <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
                  Saved Photos ({form.portfolioPhotos.length})
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                  {form.portfolioPhotos.map((photoPath) => (
                    <div
                      key={photoPath}
                      className="rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] p-2 space-y-2"
                    >
                      <img
                        src={apiUrl(`/uploads/${photoPath}`)}
                        alt="Portfolio"
                        className="h-24 w-full rounded-lg object-cover border border-[#1e293b]/10 bg-white"
                      />
                      <button
                        type="button"
                        className="posh-btn-ghost w-full !min-h-[34px] !px-2.5 text-xs"
                        onClick={() => removePortfolioPhoto(photoPath)}
                      >
                        <Trash2 size={13} />
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {pendingPhotos.length > 0 && (
              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#64748b]">
                  Pending Upload ({pendingPhotos.length})
                </div>
                <div className="space-y-2">
                  {pendingPhotos.map((file, index) => (
                    <div
                      key={`${file.name}-${index}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] px-3.5 py-2.5"
                    >
                      <span className="text-sm font-medium text-[#1e293b] break-all">
                        {file.name}
                      </span>
                      <button
                        type="button"
                        className="posh-btn-ghost !min-h-[32px] !px-3 text-xs shrink-0"
                        onClick={() => removePendingPhoto(index)}
                      >
                        <Trash2 size={13} />
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Section 4: Preferences */}
        <section id="profile-preferences" className="panel p-5 sm:p-6 space-y-4">
          <div className="flex items-start gap-3 border-b border-[#1e293b]/10 pb-3.5">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#f1f5f9] text-[#1e293b]">
              <Settings2 size={18} />
            </span>
            <div>
              <h2 className="text-lg font-bold tracking-[-0.01em] text-[#1e293b]">
                4. Discovery Preference
              </h2>
              <p className="mt-0.5 text-sm font-medium text-[#64748b]">
                Control whether architects in your organization can browse your profile.
              </p>
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-[#1e293b]/10 bg-[#f8fafc] px-4 py-3 text-sm font-medium text-[#1e293b]">
            <input
              type="checkbox"
              className="h-4 w-4 shrink-0"
              checked={form.isVisibleToArchitects}
              onChange={(e) => set("isVisibleToArchitects", e.target.checked)}
            />
            <span>Make my profile visible to architects in my organization</span>
          </label>
        </section>

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700"
          >
            {error}
          </div>
        )}
        {success && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700"
          >
            <CheckCircle2 size={16} />
            {success}
          </div>
        )}

        <div className="panel p-4 sm:p-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm font-medium text-[#64748b]">
            Changes apply immediately across architect directories and tender invites.
          </p>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {profileComplete ? (
              <button
                type="button"
                className="posh-btn-charcoal !min-h-[42px] !px-5 text-sm"
                onClick={() => navigate("/builder")}
                disabled={loading}
              >
                Cancel
              </button>
            ) : null}
            <button
              type="submit"
              className="posh-btn-olive !min-h-[42px] !px-6 text-sm"
              disabled={loading}
            >
              {loading ? "Saving..." : "Save & Go to Dashboard"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
