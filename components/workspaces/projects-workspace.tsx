"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import DownloadLink from "@/components/download-link";
import { usePageIntent } from "@/lib/ui/intents";
import { ArrowLeft, ArrowUpRight, Check, Clock3, Plus, X } from "lucide-react";
import {
  isProjectStatus,
  PROJECT_STATUSES,
  type ProjectStatus,
} from "@/lib/validation/projects";

type Department = { id: string; name: string };
type Project = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  clientName: string | null;
  siteLocation: string | null;
  plannedStart: string | null;
  plannedEnd: string | null;
  status: ProjectStatus;
  departmentId: string;
  department: { name: string };
  createdBy: { name: string } | null;
  createdAt: string;
  updatedAt: string;
};
type ProjectAuditEvent = {
  id: string;
  action: string;
  actorLabel: string | null;
  summary: string | null;
  changes: Record<string, unknown> | null;
  createdAt: string;
};

const STATUS_LABELS: Record<ProjectStatus, string> = {
  PLANNING: "Planning",
  ACTIVE: "Active",
  ON_HOLD: "On hold",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
};

const NEXT_STATUSES: Record<ProjectStatus, readonly ProjectStatus[]> = {
  PLANNING: ["ACTIVE", "CANCELLED"],
  ACTIVE: ["ON_HOLD", "COMPLETED", "CANCELLED"],
  ON_HOLD: ["ACTIVE", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isProject(value: unknown): value is Project {
  return (
    isObject(value) &&
    typeof value.id === "string" &&
    typeof value.code === "string" &&
    typeof value.name === "string" &&
    (typeof value.description === "string" || value.description === null) &&
    (typeof value.clientName === "string" || value.clientName === null) &&
    (typeof value.siteLocation === "string" || value.siteLocation === null) &&
    (typeof value.plannedStart === "string" || value.plannedStart === null) &&
    (typeof value.plannedEnd === "string" || value.plannedEnd === null) &&
    typeof value.status === "string" &&
    isProjectStatus(value.status) &&
    typeof value.departmentId === "string" &&
    isObject(value.department) &&
    typeof value.department.name === "string" &&
    ((isObject(value.createdBy) &&
      typeof value.createdBy.name === "string") ||
      value.createdBy === null) &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string"
  );
}

function isDepartment(value: unknown): value is Department {
  return (
    isObject(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string"
  );
}

function shortDate(value: string | null): string {
  if (!value) return "Not scheduled";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Invalid date"
    : date.toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      });
}

function statusTone(status: ProjectStatus): string {
  if (status === "ACTIVE" || status === "COMPLETED") return "green";
  if (status === "ON_HOLD" || status === "CANCELLED") return "orange";
  return "blue";
}

export default function ProjectsWorkspace() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [selected, setSelected] = useState<Project | null>(null);
  const [auditEvents, setAuditEvents] = useState<ProjectAuditEvent[]>([]);
  const [canUpdateSelected, setCanUpdateSelected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(false);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [message, setMessage] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [clientName, setClientName] = useState("");
  const [siteLocation, setSiteLocation] = useState("");
  const [plannedStart, setPlannedStart] = useState("");
  const [plannedEnd, setPlannedEnd] = useState("");
  const [description, setDescription] = useState("");
  const [nextStatus, setNextStatus] = useState<ProjectStatus>("PLANNING");

  const loadProjects = useCallback(async () => {
    const response = await fetch("/api/projects", { cache: "no-store" });
    const result: unknown = await response.json();
    if (!response.ok) {
      const error =
        isObject(result) && typeof result.error === "string"
          ? result.error
          : "Projects could not be loaded.";
      throw new Error(error);
    }

    if (
      !isObject(result) ||
      !Array.isArray(result.projects) ||
      typeof result.canManage !== "boolean" ||
      !result.projects.every(isProject)
    ) {
      throw new Error("The project response was invalid.");
    }

    setProjects(result.projects);
    setCanManage(result.canManage);
  }, []);

  const loadDepartments = useCallback(async () => {
    const response = await fetch("/api/departments", { cache: "no-store" });
    const result: unknown = await response.json();
    if (!response.ok) {
      const error =
        isObject(result) && typeof result.error === "string"
          ? result.error
          : "Department memberships could not be loaded.";
      throw new Error(error);
    }

    if (!isObject(result) || !Array.isArray(result.departments)) {
      throw new Error("The department response was invalid.");
    }

    const loadedDepartments: Department[] = [];
    for (const department of result.departments) {
      if (!isDepartment(department)) {
        throw new Error("The department response was invalid.");
      }
      loadedDepartments.push(department);
    }

    setDepartments(loadedDepartments);
    setDepartmentId((current) => current || loadedDepartments[0]?.id || "");
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    const response = await fetch(`/api/projects/${encodeURIComponent(id)}`, {
      cache: "no-store",
    });
    const result: unknown = await response.json();
    if (!response.ok) {
      const error =
        isObject(result) && typeof result.error === "string"
          ? result.error
          : "Project details could not be loaded.";
      throw new Error(error);
    }

    if (
      !isObject(result) ||
      !isProject(result.project) ||
      !Array.isArray(result.auditEvents) ||
      typeof result.canUpdate !== "boolean"
    ) {
      throw new Error("The project detail response was invalid.");
    }

    const events = result.auditEvents.filter(
      (event): event is ProjectAuditEvent =>
        isObject(event) &&
        typeof event.id === "string" &&
        typeof event.action === "string" &&
        (typeof event.actorLabel === "string" || event.actorLabel === null) &&
        (typeof event.summary === "string" || event.summary === null) &&
        (isObject(event.changes) || event.changes === null) &&
        typeof event.createdAt === "string",
    );
    setSelected(result.project);
    setAuditEvents(events);
    setCanUpdateSelected(result.canUpdate);
    setNextStatus(result.project.status);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setMessage("");
      try {
        await Promise.all([loadProjects(), loadDepartments()]);
      } catch (error) {
        if (!cancelled) {
          setMessage(
            error instanceof Error ? error.message : "Project data could not be loaded.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [loadDepartments, loadProjects]);

  const shownProjects = useMemo(
    () =>
      projects.filter(
        (project) => statusFilter === "ALL" || project.status === statusFilter,
      ),
    [projects, statusFilter],
  );

  const resetForm = () => {
    setShowForm(false);
    setCode("");
    setName("");
    setClientName("");
    setSiteLocation("");
    setPlannedStart("");
    setPlannedEnd("");
    setDescription("");
  };

  const createProject = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          departmentId,
          code,
          name,
          clientName: clientName || null,
          siteLocation: siteLocation || null,
          plannedStart: plannedStart || null,
          plannedEnd: plannedEnd || null,
          description: description || null,
        }),
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        const error =
          isObject(result) && typeof result.error === "string"
            ? result.error
            : "The project could not be saved.";
        throw new Error(error);
      }
      if (!isObject(result) || !isProject(result.project)) {
        throw new Error("The project response was invalid.");
      }

      await loadProjects();
      resetForm();
      setMessage("Project created.");
      await loadDetail(result.project.id);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "The project could not be saved.",
      );
    } finally {
      setSaving(false);
    }
  };

  const updateProject = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selected) return;
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch(
        `/api/projects/${encodeURIComponent(selected.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name,
            clientName: clientName || null,
            siteLocation: siteLocation || null,
            plannedStart: plannedStart || null,
            plannedEnd: plannedEnd || null,
            description: description || null,
            status: nextStatus,
          }),
        },
      );
      const result: unknown = await response.json();
      if (!response.ok) {
        const error =
          isObject(result) && typeof result.error === "string"
            ? result.error
            : "The project could not be updated.";
        throw new Error(error);
      }
      if (!isObject(result) || !isProject(result.project)) {
        throw new Error("The project response was invalid.");
      }

      setEditing(false);
      setMessage("Project updated.");
      await Promise.all([loadProjects(), loadDetail(result.project.id)]);
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "The project could not be updated.",
      );
    } finally {
      setSaving(false);
    }
  };

  const startEditing = () => {
    if (!selected) return;
    setName(selected.name);
    setClientName(selected.clientName ?? "");
    setSiteLocation(selected.siteLocation ?? "");
    setPlannedStart(selected.plannedStart?.slice(0, 10) ?? "");
    setPlannedEnd(selected.plannedEnd?.slice(0, 10) ?? "");
    setDescription(selected.description ?? "");
    setNextStatus(selected.status);
    setEditing(true);
  };

  usePageIntent("Projects", canManage && departments.length > 0, { create: () => { setSelected(null); setShowForm(true); } });

  return (
    <div className="module-page">
      <button
        className="back-link"
        onClick={() => {
          setSelected(null);
          setEditing(false);
        }}
      >
        <ArrowLeft /> Projects register
      </button>
      <section className="module-hero">
        <div>
          <h1>Projects</h1>
        </div>
        {canManage && departments.length > 0 && !selected && (
          <button
            className="primary-button"
            type="button"
            onClick={() => setShowForm((open) => !open)}
            disabled={loading}
          >
            <Plus /> New project
          </button>
        )}
      </section>

      {message && (
        <p className="upload-message" role="status" aria-live="polite">
          {message}
        </p>
      )}
      {!loading && departments.length === 0 && canManage && (
        <div className="document-notice">
          <Clock3 />
          <span>
            You have project management permission, but creating projects requires
            an explicit department membership.
          </span>
        </div>
      )}
      {!loading && departments.length === 0 && !canManage && projects.length === 0 && (
        <div className="empty-state">
          <h3>No department access</h3>
          <p>Ask an administrator to confirm your department assignment.</p>
        </div>
      )}

      {showForm && (
        <form className="workflow-panel" onSubmit={createProject}>
          <div className="workflow-head">
            <div>
              <h2>Register a project</h2>
            </div>
            <button
              className="icon-button"
              type="button"
              onClick={resetForm}
              aria-label="Close project form"
            >
              <X />
            </button>
          </div>
          <div className="form-grid">
            <label>
              Department
              <select
                value={departmentId}
                onChange={(event) => setDepartmentId(event.target.value)}
                required
              >
                {departments.map((department) => (
                  <option key={department.id} value={department.id}>
                    {department.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Project code
              <input
                value={code}
                onChange={(event) => setCode(event.target.value)}
                maxLength={40}
                pattern="[A-Za-z0-9][A-Za-z0-9_-]{1,39}"
                required
              />
            </label>
            <label className="wide">
              Project name
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={160}
                required
              />
            </label>
            <label>
              Client
              <input
                value={clientName}
                onChange={(event) => setClientName(event.target.value)}
                maxLength={160}
              />
            </label>
            <label>
              Site location
              <input
                value={siteLocation}
                onChange={(event) => setSiteLocation(event.target.value)}
                maxLength={200}
              />
            </label>
            <label>
              Planned start
              <input
                type="date"
                value={plannedStart}
                onChange={(event) => setPlannedStart(event.target.value)}
              />
            </label>
            <label>
              Planned end
              <input
                type="date"
                value={plannedEnd}
                onChange={(event) => setPlannedEnd(event.target.value)}
              />
            </label>
            <label className="wide">
              Description
              <textarea
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                maxLength={10000}
              />
            </label>
          </div>
          <div className="form-actions">
            <button className="secondary-button" type="button" onClick={resetForm}>
              Cancel
            </button>
            <button className="primary-button" type="submit" disabled={saving}>
              <Check /> {saving ? "Saving..." : "Create project"}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="upload-message" role="status">Loading projects...</p>
      ) : selected ? (
        <section className="detail-panel" aria-label="Project details">
          <div className="detail-head">
            <div>
              <h2>{selected.name} ({selected.code})</h2>
                          </div>
            <span className={`badge ${statusTone(selected.status)}`}>
              {STATUS_LABELS[selected.status]}
            </span>
          </div>
          <div className="detail-columns">
            <div>
              <span>Client</span>
              <strong>{selected.clientName || "Not recorded"}</strong>
            </div>
            <div>
              <span>Department</span>
              <strong>{selected.department.name}</strong>
            </div>
            <div>
              <span>Site location</span>
              <strong>{selected.siteLocation || "Not recorded"}</strong>
            </div>
            <div>
              <span>Planned dates</span>
              <strong>
                {shortDate(selected.plannedStart)} – {shortDate(selected.plannedEnd)}
              </strong>
            </div>
            <div>
              <span>Project lead</span>
              <strong>{selected.createdBy?.name || "Not assigned"}</strong>
            </div>
            <div>
              <span>Last updated</span>
              <strong>{shortDate(selected.updatedAt)}</strong>
            </div>
          </div>
          {selected.description && <p>{selected.description}</p>}

          {canUpdateSelected && !editing && (
            <div className="form-actions">
              <button
                className="primary-button"
                type="button"
                onClick={startEditing}
              >
                Update project
              </button>
            </div>
          )}

          {editing && (
            <form className="workflow-panel" onSubmit={updateProject}>
              <div className="form-grid">
                <label className="wide">
                  Project name
                  <input
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    maxLength={160}
                    required
                  />
                </label>
                <label>
                  Client
                  <input
                    value={clientName}
                    onChange={(event) => setClientName(event.target.value)}
                    maxLength={160}
                  />
                </label>
                <label>
                  Site location
                  <input
                    value={siteLocation}
                    onChange={(event) => setSiteLocation(event.target.value)}
                    maxLength={200}
                  />
                </label>
                <label>
                  Planned start
                  <input
                    type="date"
                    value={plannedStart}
                    onChange={(event) => setPlannedStart(event.target.value)}
                  />
                </label>
                <label>
                  Planned end
                  <input
                    type="date"
                    value={plannedEnd}
                    onChange={(event) => setPlannedEnd(event.target.value)}
                  />
                </label>
                <label>
                  Status
                  <select
                    value={nextStatus}
                    onChange={(event) => {
                      if (isProjectStatus(event.target.value)) {
                        setNextStatus(event.target.value);
                      }
                    }}
                  >
                    <option value={selected.status}>
                      {STATUS_LABELS[selected.status]}
                    </option>
                    {NEXT_STATUSES[selected.status].map((status) => (
                      <option key={status} value={status}>
                        {STATUS_LABELS[status]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="wide">
                  Description
                  <textarea
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    maxLength={10000}
                  />
                </label>
              </div>
              <div className="form-actions">
                <button
                  className="secondary-button"
                  type="button"
                  onClick={() => setEditing(false)}
                >
                  Cancel
                </button>
                <button className="primary-button" type="submit" disabled={saving}>
                  <Check /> {saving ? "Saving..." : "Save changes"}
                </button>
              </div>
            </form>
          )}

          <div className="module-toolbar">
            <div>
              <h2>Project history</h2>
              <p>Recorded changes and status actions.</p>
            </div>
          </div>
          {auditEvents.length > 0 ? (
            <ul className="detail-list">
              {auditEvents.map((event) => (
                <li key={event.id}>
                  <strong>{event.summary || event.action}</strong>
                  <p>
                    {event.actorLabel || "System"},{" "}
                    {new Date(event.createdAt).toLocaleString()}
                  </p>
                  {event.changes && (
                    <small>
                      {Object.entries(event.changes)
                        .map(
                          ([field, change]) =>
                            `${field}: ${JSON.stringify(change)}`,
                        )
                        .join(", ")}
                    </small>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="upload-message">No project history is available.</p>
          )}
        </section>
      ) : (
        <>
          <div className="module-toolbar">
            <div>
              <h2>Project register</h2>
            </div>
            <div className="filter-row">
              <DownloadLink format="xlsx" params={{ source: "projects" }} />
              {(["ALL", ...PROJECT_STATUSES] as const).map((status) => (
                <button
                  className={statusFilter === status ? "filter active" : "filter"}
                  key={status}
                  onClick={() => setStatusFilter(status)}
                  type="button"
                >
                  {status === "ALL" ? "All" : STATUS_LABELS[status]}
                </button>
              ))}
            </div>
          </div>
          <div className="record-grid">
            {shownProjects.map((project) => (
              <button
                className="record-card"
                key={project.id}
                onClick={() => {
                  setMessage("");
                  void loadDetail(project.id).catch((error: unknown) =>
                    setMessage(
                      error instanceof Error
                        ? error.message
                        : "Project details could not be loaded.",
                    ),
                  );
                }}
                type="button"
              >
                <span className="record-id">{project.code}, {project.department.name}</span>
                <span className={`badge ${statusTone(project.status)}`}>
                  {STATUS_LABELS[project.status]}
                </span>
                <h3>{project.name}</h3>
                <p>{project.clientName || project.siteLocation || "Project details not yet entered"}</p>
                <small>
                  {shortDate(project.plannedStart)} – {shortDate(project.plannedEnd)}
                </small>
                <ArrowUpRight />
              </button>
            ))}
            {shownProjects.length === 0 && (
              <div className="empty-state">
                <h3>No projects found</h3>
                <p>
                  {projects.length === 0
                    ? "Create a project in a department where you are a member."
                    : "No projects match this status filter."}
                </p>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
