import { useNavigate } from "react-router-dom";
import { pageStyles } from "../layouts/pageStyles";
import BrandLogo from "../../components/BrandLogo.jsx";

export default function Landing() {
  const navigate = useNavigate();

  const roles = [
    { id: "architect", label: "Architect" },
    { id: "builder", label: "Builder" },
    { id: "client", label: "Client" },
  ];

  return (
    <div style={pageStyles.page}>
      <div style={{ ...pageStyles.card, width: "min(760px, 100%)" }}>
        <div style={{ borderBottom: "1px solid #e2e8f0", paddingBottom: 14, marginBottom: 16, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 16, flexWrap: "wrap" }}>
          <BrandLogo to="/" imgStyle={{ height: 36 }} />
        </div>
        <div style={pageStyles.header}>
          <div>
            <h2 style={pageStyles.title}>Choose a Role</h2>
            <p style={pageStyles.subtitle}>
              Continue as architect, builder, or client.
            </p>
          </div>
        </div>
        <div style={pageStyles.grid}>
          {roles.map((r) => (
            <button
              key={r.id}
              onClick={() => navigate(`/${r.id}`)}
              style={pageStyles.tileBtn}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}