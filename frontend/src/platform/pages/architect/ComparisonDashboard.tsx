import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { FileSpreadsheet, RefreshCw } from "lucide-react";
import { apiUrl } from "../../services/api";
import ComparisonScreen from "./ComparisonScreen";

interface Project {
  id: string;
  name: string;
  block_name?: string | null;
}

function projectLabel(project: Project): string {
  const name = String(project.name || "").trim();
  const blockName = String(project.block_name || "").trim();
  return blockName ? `${name} - ${blockName}` : name;
}

export default function ComparisonDashboard() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [error, setError] = useState("");
  const [refreshTick, setRefreshTick] = useState(0);
  const token = localStorage.getItem("token") || "";

  useEffect(() => {
    if (!token) return;
    void fetchProjects();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  async function fetchProjects() {
    setLoadingProjects(true);
    setError("");
    try {
      const res = await fetch(apiUrl("/projects"), {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error("Failed to load projects");
      const data = (await res.json()) as Project[];
      const list = Array.isArray(data) ? data : [];
      setProjects(list);
      const requestedProjectId = searchParams.get("projectId") || "";
      const matchedProject = list.find((project) => project.id === requestedProjectId);
      if (matchedProject) {
        setSelectedProjectId(matchedProject.id);
      } else if (list.length > 0) {
        setSelectedProjectId(list[0].id);
      } else {
        setSelectedProjectId("");
      }
    } catch (err: any) {
      setError(err?.message || "Failed to load projects");
    } finally {
      setLoadingProjects(false);
    }
  }

  function handleSelectProject(nextId: string) {
    setSelectedProjectId(nextId);
    const nextParams = new URLSearchParams(searchParams);
    if (nextId) nextParams.set("projectId", nextId);
    else nextParams.delete("projectId");
    setSearchParams(nextParams, { replace: true });
  }

  return (
    <div className="architect-theme space-y-4">
      <div className="panel p-5 sm:p-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <div className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#64748b]">
            PlanOHub.in · Architect Workspace
          </div>
          <h1 className="mt-1.5 text-2xl sm:text-3xl font-extrabold tracking-[-0.02em] leading-[1.15] text-[#1e293b]">
            Bid Comparison &amp; Award
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm font-medium leading-relaxed text-[#64748b]">
            Rank submitted builder bids side by side by grand total and margin, award the winning builder, and submit awarded-project ratings.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            className="posh-btn-ghost !min-h-[40px] !px-4 text-sm"
            onClick={() => setRefreshTick((n) => n + 1)}
            disabled={!selectedProjectId}
          >
            <RefreshCw size={15} />
            Refresh
          </button>
          <button
            type="button"
            className="posh-btn-charcoal !min-h-[40px] !px-4 text-sm"
            onClick={() =>
              navigate(
                selectedProjectId
                  ? `/architect/received?projectId=${encodeURIComponent(selectedProjectId)}`
                  : "/architect/received"
              )
            }
          >
            <FileSpreadsheet size={15} />
            Line-Item Review
          </button>
        </div>
      </div>

      <section className="panel p-5 sm:p-6 space-y-4">
        <div className="space-y-1.5 max-w-xl">
          <label
            htmlFor="comparison-project-select"
            className="block text-[11px] font-bold uppercase tracking-[0.14em] text-[#475569]"
          >
            Select Project
          </label>
          <select
            id="comparison-project-select"
            value={selectedProjectId}
            onChange={(e) => handleSelectProject(e.target.value)}
            className="posh-input"
            disabled={loadingProjects || projects.length === 0}
          >
            <option value="">
              {loadingProjects ? "Loading projects..." : projects.length === 0 ? "No projects yet" : "-- Select a Project --"}
            </option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {projectLabel(p)}
              </option>
            ))}
          </select>
        </div>

        {error ? (
          <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
            {error}
          </div>
        ) : !loadingProjects && !selectedProjectId ? (
          <div className="rounded-xl border border-dashed border-[#1e293b]/15 bg-[#f8fafc] px-4 py-8 text-center text-sm font-medium text-[#64748b]">
            Select a project above to compare submitted builder bids.
          </div>
        ) : null}
      </section>

      {selectedProjectId ? (
        <ComparisonScreen
          key={`${selectedProjectId}-${refreshTick}`}
          projectId={selectedProjectId}
          embedded
        />
      ) : null}
    </div>
  );
}
