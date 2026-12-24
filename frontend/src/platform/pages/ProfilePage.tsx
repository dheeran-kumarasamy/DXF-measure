import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { LogOut } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { pageStyles } from "../layouts/pageStyles";
import { apiUrl } from "../services/api";
import { safeReadJson } from "../services/platformApi.js";

interface Profile {
  id: string;
  email: string;
  role: string;
  organizationId: string | null;
  organizationName: string | null;
  orgRole: string | null;
  phoneNumber: string | null;
}

function formatRole(role: string | null | undefined): string {
  const r = String(role || "").trim();
  if (!r) return "-";
  return r.charAt(0).toUpperCase() + r.slice(1).toLowerCase();
}

export default function ProfilePage() {
  const navigate = useNavigate();
  const { logout } = useAuth();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [phone, setPhone] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedMessage, setSavedMessage] = useState("");

  function handleSignOut() {
    logout();
    navigate("/login");
  }

  useEffect(() => {
    const token = localStorage.getItem("token");
    if (!token) {
      setError("You are not signed in.");
      setLoading(false);
      return;
    }
    (async () => {
      try {
        const res = await fetch(apiUrl("/auth/platform-me"), {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) {
          const data = await safeReadJson(res).catch(() => ({}));
          throw new Error(data.error || "Failed to load profile");
        }
        const data = (await safeReadJson(res)) as Profile;
        setProfile(data);
        setPhone(data.phoneNumber || "");
      } catch (err: any) {
        setError(err?.message || "Something went wrong");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  async function handleSavePhone() {
    if (!phone.trim()) {
      setSavedMessage("");
      setError("Phone number is required");
      return;
    }
    try {
      setSaving(true);
      setError("");
      setSavedMessage("");
      const token = localStorage.getItem("token");
      const res = await fetch(apiUrl("/auth/me/phone"), {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ phoneNumber: phone.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to update phone number");
      }
      setProfile((prev) => (prev ? { ...prev, phoneNumber: data.phoneNumber || phone.trim() } : prev));
      setSavedMessage("Phone number updated.");
    } catch (err: any) {
      setError(err?.message || "Failed to update phone number");
    } finally {
      setSaving(false);
    }
  }

  const palette = {
    heroBg: "linear-gradient(120deg, rgba(243, 232, 255, 0.95), rgba(248, 252, 255, 0.9))",
    bandBg: "#faf5ff",
    border: "#e5d7f7",
    ink: "#1a1626",
    inkStrong: "#3f2d5c",
    muted: "#6b5b7f",
  };

  const detailRows = profile
    ? [
        { label: "Email", value: profile.email },
        { label: "Role", value: formatRole(profile.role) },
        { label: "Organization Role", value: formatRole(profile.orgRole) },
        { label: "Organization", value: profile.organizationName || "—" },
      ]
    : [];

  return (
    <div className="architect-theme architect-page" style={pageStyles.page}>
      <div
        className="architect-surface"
        style={{
          ...pageStyles.card,
          padding: 0,
          borderRadius: 14,
          overflow: "hidden",
          border: `1px solid ${palette.border}`,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "1rem",
            padding: "1.1rem 1.35rem",
            background: palette.heroBg,
            borderBottom: `1px solid ${palette.border}`,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
            <button
              type="button"
              style={{ ...pageStyles.secondaryBtn, height: 34, padding: "0 12px", fontSize: 13 }}
              onClick={() => navigate(-1)}
            >
              ← Back
            </button>
            <h2
              style={{
                margin: 0,
                fontSize: "clamp(22px, 2.6vw, 28px)",
                fontWeight: 700,
                color: palette.inkStrong,
                letterSpacing: "-0.3px",
              }}
            >
              My Profile
            </h2>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              height: 36,
              padding: "0 14px",
              borderRadius: 10,
              border: "1px solid #fecaca",
              background: "#fef2f2",
              color: "#b91c1c",
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            <LogOut size={15} />
            Sign Out
          </button>
        </div>

        <div style={{ padding: "1.25rem 1.35rem 1.5rem", background: "#ffffff" }}>
          {loading && <div style={{ color: palette.muted }}>Loading profile...</div>}
          {error && (
            <div style={{ color: "#dc2626", marginBottom: "1rem" }} role="alert">
              {error}
            </div>
          )}

          {profile && !loading && (
            <>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                  gap: 16,
                  background: palette.bandBg,
                  border: `1px solid ${palette.border}`,
                  borderRadius: 12,
                  padding: "16px 18px",
                  marginBottom: "1.5rem",
                }}
              >
                {detailRows.map((row) => (
                  <div key={row.label}>
                    <div
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        color: palette.muted,
                        textTransform: "uppercase",
                        letterSpacing: 0.4,
                      }}
                    >
                      {row.label}
                    </div>
                    <div style={{ marginTop: 4, color: palette.ink, fontSize: 14, fontWeight: 600 }}>
                      {row.value}
                    </div>
                  </div>
                ))}
              </div>

              <h3 style={{ margin: "0 0 0.75rem", fontSize: "1.05rem", fontWeight: 700, color: palette.inkStrong }}>
                Contact Number
              </h3>
              <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
                <input
                  type="tel"
                  placeholder="+91XXXXXXXXXX"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  style={{ ...pageStyles.input, maxWidth: 260 }}
                  disabled={saving}
                />
                <button
                  type="button"
                  style={pageStyles.primaryBtn}
                  onClick={handleSavePhone}
                  disabled={saving}
                >
                  {saving ? "Saving..." : "Update Phone Number"}
                </button>
                {savedMessage && <span style={{ color: "#16a34a", fontWeight: 600 }}>{savedMessage}</span>}
              </div>

              {profile.role === "builder" && (
                <div style={{ marginTop: "1.5rem" }}>
                  <button
                    type="button"
                    style={pageStyles.secondaryBtn}
                    onClick={() => navigate("/builder/profile")}
                  >
                    Edit Builder Profile
                  </button>
                </div>
              )}

              {profile.role === "dealer" && (
                <div style={{ marginTop: "1.5rem" }}>
                  <button
                    type="button"
                    style={pageStyles.secondaryBtn}
                    onClick={() => navigate("/dealer/profile")}
                  >
                    Edit Dealer Profile
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
