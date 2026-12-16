import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { pageStyles } from "../../layouts/pageStyles";
import { apiUrl } from "../../services/api";
import { ConstructionIllustration } from "../../components/ConstructionIllustration";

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

export default function BuilderProfileSetupPage() {
  const navigate = useNavigate();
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

  const shellStyle = {
    ...pageStyles.card,
    padding: 0,
    borderRadius: 14,
    overflow: "hidden" as const,
  };
  const heroStyle = {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "1rem",
    padding: "1.1rem 1.35rem",
    background: "linear-gradient(120deg, rgba(229, 246, 245, 0.95), rgba(248, 252, 255, 0.9))",
    borderBottom: "1px solid #d9e2ec",
  };
  const infoBandStyle = {
    padding: "0.8rem 1.35rem",
    borderBottom: "1px solid #d9e2ec",
    background: "#f8fafc",
    display: "grid",
    gap: 6,
  };
  const formShellStyle = {
    margin: "1rem 1.35rem 1.25rem",
    border: "1px solid #d9e2ec",
    borderRadius: 12,
    background: "#ffffff",
    padding: "0.9rem",
  };
  const sectionCardStyle = {
    border: "1px solid #d9e2ec",
    borderRadius: 12,
    background: "#f8fafc",
    padding: "0.9rem",
    display: "grid",
    gap: 10,
  };
  const sectionTitleStyle = {
    margin: 0,
    color: "#102a43",
    fontSize: 15,
    fontWeight: 700,
    letterSpacing: "0.01em",
  };
  const sectionHintStyle = {
    margin: 0,
    color: "#486581",
    fontSize: 12,
    lineHeight: 1.45,
  };
  const fieldGridStyle = {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
    gap: 10,
  };
  const fieldWrapStyle = {
    display: "grid",
    gap: 6,
  };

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

  if (initialLoading) {
    return (
      <div className="builder-theme builder-page" style={pageStyles.page}>
        <div className="builder-surface" style={shellStyle}>
          <div style={heroStyle}>
            <h2 style={{ margin: 0, fontSize: "clamp(27px, 3.3vw, 34px)", fontWeight: 700, color: "#102a43", letterSpacing: "-0.3px" }}>
              Builder Profile
            </h2>
            <div style={{ width: "260px", maxWidth: "100%", opacity: 0.3, filter: "grayscale(100%)", marginRight: "0.2rem" }}>
              <ConstructionIllustration type="tools" />
            </div>
          </div>
          <div style={{ padding: "1rem 1.35rem" }}>
            <p style={pageStyles.subtitle}>Loading profile...</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="builder-theme builder-page" style={pageStyles.page}>
      <div className="builder-surface" style={shellStyle}>
        <div style={heroStyle}>
          <h2 style={{ margin: 0, fontSize: "clamp(27px, 3.3vw, 34px)", fontWeight: 700, color: "#102a43", letterSpacing: "-0.3px" }}>
            Builder Profile
          </h2>
          <div style={{ width: "320px", maxWidth: "100%", opacity: 0.3, filter: "grayscale(100%)", marginRight: "0.2rem" }}>
            <ConstructionIllustration type="building" />
          </div>
        </div>

        <div style={infoBandStyle}>
          <p style={{ margin: 0, color: "#334e68", fontSize: 12, fontWeight: 800, letterSpacing: "0.08em" }}>PROFILE SETUP</p>
          <p style={{ margin: 0, color: "#486581", fontSize: 14 }}>
            Complete your profile so architects can discover and evaluate your work. Required fields must be filled to access the dashboard.
          </p>
        </div>

        <form className="lively-form" style={formShellStyle} onSubmit={handleSave}>
          <div
            style={{
              marginBottom: 10,
              display: "flex",
              flexWrap: "wrap",
              gap: 8,
            }}
          >
            <span style={{ fontSize: 11, fontWeight: 700, color: "#0f766e", background: "#ccfbf1", border: "1px solid #99f6e4", borderRadius: 999, padding: "4px 9px" }}>Identity</span>
            <span style={{ fontSize: 11, fontWeight: 700, color: "#0369a1", background: "#e0f2fe", border: "1px solid #bae6fd", borderRadius: 999, padding: "4px 9px" }}>Operations</span>
            <span style={{ fontSize: 11, fontWeight: 700, color: "#7c3aed", background: "#f3e8ff", border: "1px solid #e9d5ff", borderRadius: 999, padding: "4px 9px" }}>Portfolio</span>
            <span style={{ fontSize: 11, fontWeight: 700, color: "#334155", background: "#f1f5f9", border: "1px solid #d9e2ec", borderRadius: 999, padding: "4px 9px" }}>Preferences</span>
          </div>

          <section style={sectionCardStyle}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <SectionIcon kind="identity" />
              <h3 style={sectionTitleStyle}>1. Builder Identity</h3>
            </div>
            <p style={sectionHintStyle}>Add the core details architects use first when shortlisting builders.</p>
            <div style={fieldGridStyle}>
              <div style={fieldWrapStyle}>
                <label style={labelStyle}>
                  Company / Firm Name <Required />
                </label>
                <input
                  ref={companyNameRef}
                  style={pageStyles.input}
                  type="text"
                  placeholder="e.g. Sharma Constructions"
                  value={form.companyName}
                  onChange={(e) => set("companyName", e.target.value)}
                  required
                />
              </div>

              <div style={fieldWrapStyle}>
                <label style={labelStyle}>
                  Contact Phone <Required />
                </label>
                <input
                  ref={contactPhoneRef}
                  style={pageStyles.input}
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

          <section style={{ ...sectionCardStyle, marginTop: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <SectionIcon kind="operations" />
              <h3 style={sectionTitleStyle}>2. Work Scope & Capacity</h3>
            </div>
            <p style={sectionHintStyle}>Clarify where you operate and the type/size of projects you can handle.</p>
            <div style={fieldGridStyle}>
              <div style={fieldWrapStyle}>
                <label style={labelStyle}>
                  Service Locations <Required />
                </label>
                <input
                  ref={serviceLocationsRef}
                  style={pageStyles.input}
                  type="text"
                  placeholder="e.g. Mumbai, Pune, Thane"
                  value={form.serviceLocations}
                  onChange={(e) => set("serviceLocations", e.target.value)}
                  required
                />
              </div>

              <div style={fieldWrapStyle}>
                <label style={labelStyle}>
                  Specialties <Required />
                </label>
                <input
                  ref={specialtiesRef}
                  style={pageStyles.input}
                  type="text"
                  placeholder="e.g. Residential, Interiors, Commercial"
                  value={form.specialties}
                  onChange={(e) => set("specialties", e.target.value)}
                  required
                />
              </div>

              <div style={fieldWrapStyle}>
                <label style={labelStyle}>Team Size (optional)</label>
                <input
                  style={pageStyles.input}
                  type="number"
                  min={1}
                  placeholder="e.g. 25"
                  value={form.teamSize}
                  onChange={(e) => set("teamSize", e.target.value)}
                />
              </div>

              <div style={fieldWrapStyle}>
                <label style={labelStyle}>Minimum Project Budget (₹, optional)</label>
                <input
                  style={pageStyles.input}
                  type="number"
                  min={0}
                  placeholder="e.g. 500000"
                  value={form.minProjectBudget}
                  onChange={(e) => set("minProjectBudget", e.target.value)}
                />
              </div>
            </div>
          </section>

          <section style={{ ...sectionCardStyle, marginTop: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <SectionIcon kind="portfolio" />
              <h3 style={sectionTitleStyle}>3. Portfolio & Experience</h3>
            </div>
            <p style={sectionHintStyle}>Show your strongest work so architects can evaluate quality quickly.</p>

            <div style={fieldWrapStyle}>
              <label style={labelStyle}>Past Projects (optional)</label>
              <textarea
                style={{ ...pageStyles.input, minHeight: 92, resize: "vertical" } as React.CSSProperties}
                placeholder="Briefly describe notable completed projects"
                value={form.pastProjects}
                onChange={(e) => set("pastProjects", e.target.value)}
              />
            </div>

            <div style={fieldWrapStyle}>
              <label style={labelStyle}>Portfolio Links (optional)</label>
              <input
                style={pageStyles.input}
                type="text"
                placeholder="e.g. https://portfolio.example.com, https://drive.google.com/..."
                value={form.portfolioLinks}
                onChange={(e) => set("portfolioLinks", e.target.value)}
              />
            </div>

            <div style={fieldWrapStyle}>
              <label style={labelStyle}>Portfolio Photos (max 10, up to 5MB each)</label>
              <input
                style={pageStyles.input}
                type="file"
                accept="image/*"
                multiple
                onChange={handlePhotoSelection}
              />
            </div>

            {form.portfolioPhotos.length > 0 && (
              <div style={{ display: "grid", gap: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: "#374151" }}>Saved Photos</span>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(110px, 1fr))", gap: 10 }}>
                  {form.portfolioPhotos.map((photoPath) => (
                    <div key={photoPath} style={{ display: "grid", gap: 6 }}>
                      <img
                        src={apiUrl(`/uploads/${photoPath}`)}
                        alt="Portfolio"
                        style={{ width: "100%", height: 88, objectFit: "cover", borderRadius: 8, border: "1px solid #d1d5db" }}
                      />
                      <button
                        type="button"
                        style={{ ...pageStyles.secondaryBtn, fontSize: 12, minHeight: 30 }}
                        onClick={() => removePortfolioPhoto(photoPath)}
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {pendingPhotos.length > 0 && (
              <div style={{ display: "grid", gap: 8 }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: "#374151" }}>Pending Upload</span>
                <div style={{ display: "grid", gap: 6 }}>
                  {pendingPhotos.map((file, index) => (
                    <div
                      key={`${file.name}-${index}`}
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 10,
                        border: "1px solid #e5e7eb",
                        borderRadius: 8,
                        padding: "8px 10px",
                        background: "#f9fafb",
                      }}
                    >
                      <span style={{ fontSize: 12, color: "#374151", overflowWrap: "anywhere" }}>{file.name}</span>
                      <button
                        type="button"
                        style={{ ...pageStyles.secondaryBtn, fontSize: 12, minHeight: 28, padding: "0 10px" }}
                        onClick={() => removePendingPhoto(index)}
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section style={{ ...sectionCardStyle, marginTop: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <SectionIcon kind="preferences" />
              <h3 style={sectionTitleStyle}>4. Discovery Preference</h3>
            </div>
            <label style={{ ...labelStyle, display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={form.isVisibleToArchitects}
                onChange={(e) => set("isVisibleToArchitects", e.target.checked)}
              />
              Make my profile visible to architects in my organization
            </label>
          </section>

          {error && <div style={{ ...pageStyles.error, marginTop: 10 }}>{error}</div>}
          {success && <div style={{ marginTop: 10, color: "#0f766e", fontWeight: 600 }}>{success}</div>}

          <button style={{ ...pageStyles.primaryBtn, width: "100%", marginTop: 10 }} type="submit" disabled={loading}>
            {loading ? "Saving…" : "Save & Go to Dashboard"}
          </button>
        </form>
      </div>
    </div>
  );
}

const labelStyle: React.CSSProperties = {
  fontSize: 13,
  fontWeight: 600,
  color: "#374151",
};

function focusAndScroll(target: HTMLInputElement | HTMLTextAreaElement | null) {
  if (!target) return;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ behavior: "smooth", block: "center" });
}

function SectionIcon({ kind }: { kind: "identity" | "operations" | "portfolio" | "preferences" }) {
  const colors =
    kind === "identity"
      ? { bg: "#ccfbf1", stroke: "#0f766e" }
      : kind === "operations"
      ? { bg: "#e0f2fe", stroke: "#0369a1" }
      : kind === "portfolio"
      ? { bg: "#f3e8ff", stroke: "#7c3aed" }
      : { bg: "#f1f5f9", stroke: "#334155" };

  return (
    <span
      style={{
        width: 24,
        height: 24,
        borderRadius: 999,
        background: colors.bg,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        border: `1px solid ${colors.stroke}33`,
      }}
      aria-hidden="true"
    >
      {kind === "identity" ? (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={colors.stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8" />
        </svg>
      ) : kind === "operations" ? (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={colors.stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 21h18" />
          <path d="M5 21V7l7-4 7 4v14" />
          <path d="M9 12h6" />
        </svg>
      ) : kind === "portfolio" ? (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={colors.stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="M3 15l5-5 4 4 3-3 6 6" />
        </svg>
      ) : (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={colors.stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.6 1.6 0 0 0 .3 1.7l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.7-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.2a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.7.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.7 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.2a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.7l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.7.3h.1a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.2a1.6 1.6 0 0 0 1 1.5h.1a1.6 1.6 0 0 0 1.7-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.7v.1a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.2a1.6 1.6 0 0 0-1.5 1z" />
        </svg>
      )}
    </span>
  );
}

function Required() {
  return <span style={{ color: "#e11d48", marginLeft: 2 }}>*</span>;
}
