import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { apiUrl } from "../../services/api";
import { safeReadJson } from "../../services/platformApi.js";
import { useAuth } from "../../auth/AuthContext";
import { PublicLayout } from "../../components/ui/PublicLayout";
import BrandLogo from "../../../components/BrandLogo.jsx";

export default function AcceptInvite() {
  const navigate = useNavigate();
  const { login } = useAuth();
  const [params] = useSearchParams();
  const token = params.get("token");

  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleAccept(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");

    try {
      const res = await fetch(apiUrl("/auth/accept-invite"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });

      const data = await safeReadJson(res);
      if (!res.ok) throw new Error(data.error || "Failed to accept invite");

      localStorage.setItem("token", data.token);
      localStorage.setItem("role", data.role);
      login("invited-user", data.role, data.orgRole || null);

      if (data.role === "architect") navigate("/architect");
      else if (data.role === "builder") navigate("/builder");
      else navigate("/client");
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <PublicLayout>
      <div className="mx-auto flex min-h-[calc(100vh-11rem)] max-w-md items-center justify-center px-4 py-12">
        <form className="panel w-full space-y-4 p-6" onSubmit={handleAccept}>
          <div className="border-b border-[#1e293b]/10 pb-3 text-center">
            <BrandLogo to="/" sizeClass="text-2xl" />
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.25em] text-[#64748b]">
              Team &amp; Tender Invitation
            </div>
            <h2 className="mt-1 text-xl font-bold text-[#1e293b]">Accept Invite</h2>
          </div>

          <input
            type="password"
            placeholder="Set your password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            className="posh-input"
          />

          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          <button disabled={loading} className="posh-btn-olive w-full">
            {loading ? "Creating account..." : "Accept & Continue"}
          </button>
        </form>
      </div>
    </PublicLayout>
  );
}