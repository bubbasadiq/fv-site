"use client";

import RecordSide from "@/components/record-side";
import DataView from "@/components/data-view";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import HistoryList from "@/components/history-list";
import { displayValue, humanCode } from "@/lib/ui/format";
import DownloadLink from "@/components/download-link";
import { ArrowLeft, Check, Plus, X } from "lucide-react";
import {
  isProjectWorkItemStatus,
  type ProjectWorkItemStatus,
  type ProjectWorkItemType,
} from "@/lib/validation/project-work";

type Project = {
  id: string;
  code: string;
  name: string;
  departmentId: string;
  department: { name: string };
};
type Department = { id: string; name: string };
type ProjectWorkItem = {
  id: string;
  projectId: string;
  type: ProjectWorkItemType;
  status: ProjectWorkItemStatus;
  title: string;
  description: string | null;
  activityDate: string | null;
  dueDate: string | null;
  assigneeName: string | null;
  priority: string | null;
  progressPercent: number | null;
  weather: string | null;
  workCompleted: string | null;
  workforceCount: number | null;
  equipment: string | null;
  safetyNotes: string | null;
  risks: string | null;
  severity: string | null;
  location: string | null;
  correctiveAction: string | null;
  resolution: string | null;
  createdBy: { name: string } | null;
  createdAt: string;
  updatedAt: string;
};
type AuditEvent = {
  id: string;
  action: string;
  actorLabel: string | null;
  summary: string | null;
  changes: Record<string, unknown> | null;
  createdAt: string;
};

const LABELS: Record<ProjectWorkItemType, string> = {
  TASK: "Tasks and Assignments",
  SITE_DIARY: "Site Diary",
  SITE_REPORT: "Site Reports",
  ISSUE: "Issues and Corrective Actions",
};
const TRANSITIONS: Record<
  ProjectWorkItemType,
  Partial<Record<ProjectWorkItemStatus, ProjectWorkItemStatus[]>>
> = {
  TASK: {
    TODO: ["IN_PROGRESS", "BLOCKED", "CANCELLED"],
    IN_PROGRESS: ["TODO", "BLOCKED", "COMPLETED", "CANCELLED"],
    BLOCKED: ["TODO", "IN_PROGRESS", "CANCELLED"],
  },
  SITE_DIARY: { DRAFT: ["SUBMITTED"] },
  SITE_REPORT: { DRAFT: ["SUBMITTED"] },
  ISSUE: {
    OPEN: ["IN_PROGRESS", "RESOLVED"],
    IN_PROGRESS: ["OPEN", "RESOLVED"],
    RESOLVED: ["IN_PROGRESS", "CLOSED"],
  },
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
    typeof value.departmentId === "string" &&
    isObject(value.department) &&
    typeof value.department.name === "string"
  );
}

function isWorkItem(value: unknown): value is ProjectWorkItem {
  if (
    !isObject(value) ||
    typeof value.id !== "string" ||
    typeof value.projectId !== "string" ||
    !["TASK", "SITE_DIARY", "SITE_REPORT", "ISSUE"].includes(
      String(value.type),
    ) ||
    !isProjectWorkItemStatus(value.status) ||
    typeof value.title !== "string" ||
    typeof value.createdAt !== "string" ||
    typeof value.updatedAt !== "string"
  ) {
    return false;
  }
  for (const field of [
    "description",
    "activityDate",
    "dueDate",
    "assigneeName",
    "priority",
    "weather",
    "workCompleted",
    "equipment",
    "safetyNotes",
    "risks",
    "severity",
    "location",
    "correctiveAction",
    "resolution",
  ] as const) {
    if (value[field] !== null && typeof value[field] !== "string") return false;
  }
  for (const field of ["progressPercent", "workforceCount"] as const) {
    if (value[field] !== null && typeof value[field] !== "number") return false;
  }
  return (
    (isObject(value.createdBy) && typeof value.createdBy.name === "string") ||
    value.createdBy === null
  );
}

function isDepartment(value: unknown): value is Department {
  return (
    isObject(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string"
  );
}

function formatDate(value: string | null): string {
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

function inputDate(value: string | null): string {
  return value?.slice(0, 10) ?? "";
}

function statusLabel(status: ProjectWorkItemStatus): string {
  return displayLabel(status);
}

function displayLabel(value: string): string {
  return value
    .toLowerCase()
    .split("_")
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(" ");
}

export default function ProjectWorkWorkspace({
  type,
}: {
  type: ProjectWorkItemType;
}) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [workItems, setWorkItems] = useState<ProjectWorkItem[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [selectedItem, setSelectedItem] = useState<ProjectWorkItem | null>(null);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [message, setMessage] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [activityDate, setActivityDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [assigneeName, setAssigneeName] = useState("");
  const [priority, setPriority] = useState("NORMAL");
  const [progressPercent, setProgressPercent] = useState("0");
  const [weather, setWeather] = useState("");
  const [workCompleted, setWorkCompleted] = useState("");
  const [workforceCount, setWorkforceCount] = useState("");
  const [equipment, setEquipment] = useState("");
  const [safetyNotes, setSafetyNotes] = useState("");
  const [risks, setRisks] = useState("");
  const [severity, setSeverity] = useState("MEDIUM");
  const [location, setLocation] = useState("");
  const [correctiveAction, setCorrectiveAction] = useState("");
  const [resolution, setResolution] = useState("");

  const selectedProject = useMemo(
    () => projects.find((project) => project.id === selectedProjectId) ?? null,
    [projects, selectedProjectId],
  );
  const canManageForProject =
    canManage &&
    selectedProject !== null &&
    departments.some(
      (department) => department.id === selectedProject.departmentId,
    );

  const loadProjects = useCallback(async () => {
    const [projectsResponse, departmentsResponse] = await Promise.all([
      fetch("/api/projects", { cache: "no-store" }),
      fetch("/api/departments", { cache: "no-store" }),
    ]);
    const [projectsResult, departmentsResult]: unknown[] = await Promise.all([
      projectsResponse.json(),
      departmentsResponse.json(),
    ]);
    if (!projectsResponse.ok) {
      throw new Error(
        isObject(projectsResult) && typeof projectsResult.error === "string"
          ? projectsResult.error
          : "Projects could not be loaded.",
      );
    }
    if (!departmentsResponse.ok) {
      throw new Error(
        isObject(departmentsResult) &&
          typeof departmentsResult.error === "string"
          ? departmentsResult.error
          : "Department memberships could not be loaded.",
      );
    }
    if (
      !isObject(projectsResult) ||
      !Array.isArray(projectsResult.projects) ||
      typeof projectsResult.canManage !== "boolean" ||
      !isObject(departmentsResult) ||
      !Array.isArray(departmentsResult.departments)
    ) {
      throw new Error("The project or department response was invalid.");
    }
    const loadedProjects: Project[] = [];
    for (const project of projectsResult.projects) {
      if (!isProject(project)) {
        throw new Error("The project response was invalid.");
      }
      loadedProjects.push(project);
    }
    const loadedDepartments: Department[] = [];
    for (const department of departmentsResult.departments) {
      if (!isDepartment(department)) {
        throw new Error("The department response was invalid.");
      }
      loadedDepartments.push(department);
    }
    setProjects(loadedProjects);
    setDepartments(loadedDepartments);
    setCanManage(projectsResult.canManage);
    setSelectedProjectId((current) =>
      loadedProjects.some((project) => project.id === current)
        ? current
        : loadedProjects[0]?.id ?? "",
    );
  }, []);

  const loadWorkItems = useCallback(async () => {
    if (!selectedProjectId) {
      setWorkItems([]);
      return;
    }
    const response = await fetch(
      `/api/projects/${encodeURIComponent(selectedProjectId)}/work-items?type=${type}`,
      { cache: "no-store" },
    );
    const result: unknown = await response.json();
    if (!response.ok) {
      throw new Error(
        isObject(result) && typeof result.error === "string"
          ? result.error
          : "Project work items could not be loaded.",
      );
    }
    if (
      !isObject(result) ||
      !Array.isArray(result.workItems) ||
      !result.workItems.every(isWorkItem) ||
      typeof result.canManage !== "boolean"
    ) {
      throw new Error("The project work item response was invalid.");
    }
    setWorkItems(result.workItems);
    setCanManage(result.canManage);
  }, [selectedProjectId, type]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setMessage("");
      try {
        await loadProjects();
      } catch (error) {
        if (!cancelled) {
          setMessage(
            error instanceof Error
              ? error.message
              : "Project data could not be loaded.",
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
  }, [loadProjects]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        await loadWorkItems();
      } catch (error) {
        if (!cancelled) {
          setMessage(
            error instanceof Error
              ? error.message
              : "Project work items could not be loaded.",
          );
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [loadWorkItems]);

  const resetForm = () => {
    setShowForm(false);
    setTitle("");
    setDescription("");
    setActivityDate("");
    setDueDate("");
    setAssigneeName("");
    setPriority("NORMAL");
    setProgressPercent("0");
    setWeather("");
    setWorkCompleted("");
    setWorkforceCount("");
    setEquipment("");
    setSafetyNotes("");
    setRisks("");
    setSeverity("MEDIUM");
    setLocation("");
    setCorrectiveAction("");
  };

  const createWorkItem = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedProject) return;
    setSaving(true);
    setMessage("");
    const body: Record<string, unknown> = { type, title };
    if (type === "TASK") {
      body.description = description;
      body.dueDate = dueDate || null;
      body.assigneeName = assigneeName || null;
      body.priority = priority;
    } else if (type === "SITE_DIARY") {
      body.activityDate = activityDate;
      body.weather = weather || null;
      body.workCompleted = workCompleted;
      body.workforceCount =
        workforceCount === "" ? null : Number(workforceCount);
      body.equipment = equipment || null;
      body.safetyNotes = safetyNotes || null;
    } else if (type === "SITE_REPORT") {
      body.description = description;
      body.activityDate = activityDate;
      body.progressPercent = Number(progressPercent);
      body.risks = risks || null;
    } else {
      body.description = description;
      body.dueDate = dueDate || null;
      body.assigneeName = assigneeName || null;
      body.severity = severity;
      body.location = location;
      body.correctiveAction = correctiveAction || null;
    }
    try {
      const response = await fetch(
        `/api/projects/${encodeURIComponent(selectedProject.id)}/work-items`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const result: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          isObject(result) && typeof result.error === "string"
            ? result.error
            : "The project work item could not be saved.",
        );
      }
      if (!isObject(result) || !isWorkItem(result.workItem)) {
        throw new Error("The project work item response was invalid.");
      }
      resetForm();
      setMessage(`${LABELS[type]} entry created.`);
      await loadWorkItems();
      await openDetail(result.workItem);
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "The project work item could not be saved.",
      );
    } finally {
      setSaving(false);
    }
  };

  const openDetail = async (item: ProjectWorkItem) => {
    setSelectedItem(item);
    setAuditEvents([]);
    setCorrectiveAction(item.correctiveAction ?? "");
    setResolution(item.resolution ?? "");
    if (!selectedProject) return;
    try {
      const response = await fetch(
        `/api/projects/${encodeURIComponent(selectedProject.id)}/work-items/${encodeURIComponent(item.id)}`,
        { cache: "no-store" },
      );
      const result: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          isObject(result) && typeof result.error === "string"
            ? result.error
            : "Work item details could not be loaded.",
        );
      }
      if (
        !isObject(result) ||
        !isWorkItem(result.workItem) ||
        !Array.isArray(result.auditEvents)
      ) {
        throw new Error("The work item detail response was invalid.");
      }
      setSelectedItem(result.workItem);
      setAuditEvents(
        result.auditEvents.filter(
          (event): event is AuditEvent =>
            isObject(event) &&
            typeof event.id === "string" &&
            typeof event.action === "string" &&
            (typeof event.actorLabel === "string" ||
              event.actorLabel === null) &&
            (typeof event.summary === "string" || event.summary === null) &&
            (isObject(event.changes) || event.changes === null) &&
            typeof event.createdAt === "string",
        ),
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Work item details could not be loaded.",
      );
    }
  };

  const updateWorkItem = async (
    item: ProjectWorkItem,
    body: Record<string, unknown>,
  ) => {
    if (!selectedProject) return;
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch(
        `/api/projects/${encodeURIComponent(selectedProject.id)}/work-items/${encodeURIComponent(item.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const result: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          isObject(result) && typeof result.error === "string"
            ? result.error
            : "The project work item could not be updated.",
        );
      }
      if (!isObject(result) || !isWorkItem(result.workItem)) {
        throw new Error("The work item response was invalid.");
      }
      setMessage("Project work item updated.");
      await loadWorkItems();
      await openDetail(result.workItem);
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "The project work item could not be updated.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="module-page">
      {selectedItem && (
        <button
          className="back-link"
          type="button"
          onClick={() => setSelectedItem(null)}
        >
          <ArrowLeft /> Back to {LABELS[type].toLowerCase()}
        </button>
      )}
      {!selectedItem && <section className="module-hero">
        <div>
          <h1>{LABELS[type]}</h1>
        </div>
        {canManageForProject && !selectedItem && (
          <button
            className="primary-button"
            type="button"
            onClick={() => setShowForm((open) => !open)}
            disabled={loading}
          >
            <Plus /> New {type === "TASK" ? "task" : type.replace("_", " ").toLowerCase()}
          </button>
        )}
      </section>}

      {message && (
        <p className="upload-message" role="status" aria-live="polite">
          {message}
        </p>
      )}
      {projects.length > 0 && !selectedItem && (
        <div className="module-toolbar">
          <label>
            Project
            <select
              value={selectedProjectId}
              onChange={(event) => {
                setSelectedProjectId(event.target.value);
                setShowForm(false);
              }}
            >
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.code}, {project.name} ({project.department.name})
                </option>
              ))}
            </select>
          </label>
          <p>{workItems.length} entries in this project.</p>
          {selectedProjectId && <DownloadLink format="xlsx" params={{ source: "project-work", projectId: selectedProjectId, type }} />}
        </div>
      )}

      {!loading && projects.length === 0 && (
        <div className="empty-state">
          <h3>No projects available</h3>
          <p>
            Create a project or ask an administrator to confirm your department
            access before adding project work.
          </p>
        </div>
      )}

      {showForm && selectedProject && (
        <form className="workflow-panel" onSubmit={createWorkItem}>
          <div className="workflow-head">
            <div>
              <h2>New {LABELS[type].toLowerCase()} entry for {selectedProject.code}</h2>
            </div>
            <button
              className="icon-button"
              type="button"
              onClick={resetForm}
              aria-label="Close form"
            >
              <X />
            </button>
          </div>
          <div className="form-grid">
            <label className="wide">
              Title
              <input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={160}
                required
              />
            </label>
            {type === "TASK" && (
              <>
                <label>
                  Assignee
                  <input
                    value={assigneeName}
                    onChange={(event) => setAssigneeName(event.target.value)}
                    maxLength={160}
                  />
                </label>
                <label>
                  Priority
                  <select
                    value={priority}
                    onChange={(event) => setPriority(event.target.value)}
                  >
                    {["LOW", "NORMAL", "HIGH", "URGENT"].map((item) => (
                      <option key={item} value={item}>
                        {displayLabel(item)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Due date
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(event) => setDueDate(event.target.value)}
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
              </>
            )}
            {type === "SITE_DIARY" && (
              <>
                <label>
                  Site date
                  <input
                    type="date"
                    value={activityDate}
                    onChange={(event) => setActivityDate(event.target.value)}
                    required
                  />
                </label>
                <label>
                  Weather
                  <input
                    value={weather}
                    onChange={(event) => setWeather(event.target.value)}
                    maxLength={80}
                  />
                </label>
                <label className="wide">
                  Work completed
                  <textarea
                    value={workCompleted}
                    onChange={(event) => setWorkCompleted(event.target.value)}
                    maxLength={10000}
                    required
                  />
                </label>
                <label>
                  Workforce count
                  <input
                    type="number"
                    min="0"
                    max="10000"
                    step="1"
                    value={workforceCount}
                    onChange={(event) => setWorkforceCount(event.target.value)}
                  />
                </label>
                <label>
                  Equipment
                  <input
                    value={equipment}
                    onChange={(event) => setEquipment(event.target.value)}
                    maxLength={10000}
                  />
                </label>
                <label className="wide">
                  Safety notes
                  <textarea
                    value={safetyNotes}
                    onChange={(event) => setSafetyNotes(event.target.value)}
                    maxLength={10000}
                  />
                </label>
              </>
            )}
            {type === "SITE_REPORT" && (
              <>
                <label>
                  Report date
                  <input
                    type="date"
                    value={activityDate}
                    onChange={(event) => setActivityDate(event.target.value)}
                    required
                  />
                </label>
                <label>
                  Progress percentage
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    value={progressPercent}
                    onChange={(event) => setProgressPercent(event.target.value)}
                    required
                  />
                </label>
                <label className="wide">
                  Summary
                  <textarea
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    maxLength={10000}
                    required
                  />
                </label>
                <label className="wide">
                  Risks and constraints
                  <textarea
                    value={risks}
                    onChange={(event) => setRisks(event.target.value)}
                    maxLength={10000}
                  />
                </label>
              </>
            )}
            {type === "ISSUE" && (
              <>
                <label>
                  Severity
                  <select
                    value={severity}
                    onChange={(event) => setSeverity(event.target.value)}
                  >
                    {["LOW", "MEDIUM", "HIGH", "CRITICAL"].map((item) => (
                      <option key={item} value={item}>
                        {humanCode(item)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Location
                  <input
                    value={location}
                    onChange={(event) => setLocation(event.target.value)}
                    maxLength={200}
                    required
                  />
                </label>
                <label>
                  Assignee
                  <input
                    value={assigneeName}
                    onChange={(event) => setAssigneeName(event.target.value)}
                    maxLength={160}
                  />
                </label>
                <label>
                  Due date
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(event) => setDueDate(event.target.value)}
                  />
                </label>
                <label className="wide">
                  Description
                  <textarea
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    maxLength={10000}
                    required
                  />
                </label>
                <label className="wide">
                  Corrective action
                  <textarea
                    value={correctiveAction}
                    onChange={(event) => setCorrectiveAction(event.target.value)}
                    maxLength={10000}
                  />
                </label>
              </>
            )}
          </div>
          <div className="form-actions">
            <button
              className="secondary-button"
              type="button"
              onClick={resetForm}
            >
              Cancel
            </button>
            <button className="primary-button" type="submit" disabled={saving}>
              <Check /> {saving ? "Saving..." : "Save entry"}
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="upload-message" role="status">Loading project work...</p>
      ) : selectedItem ? (
        <section className="detail-view with-side">
          <div className="detail-head">
            <div>
              <h1>{selectedItem.title}</h1>
              {selectedProject && <p className="detail-summary">{selectedProject.code}, {selectedProject.name}</p>}
            </div>
            <span className="badge blue">{statusLabel(selectedItem.status)}</span>
          </div>
          <div className="detail-columns">
            <div>
              <span>Project</span>
              <strong>{selectedProject?.code ?? "Not available"}</strong>
            </div>
            <div>
              <span>Recorded</span>
              <strong>{formatDate(selectedItem.createdAt)}</strong>
            </div>
            <div>
              <span>Assignee</span>
              <strong>{selectedItem.assigneeName || "Not assigned"}</strong>
            </div>
            <div>
              <span>{selectedItem.dueDate ? "Due date" : "Activity date"}</span>
              <strong>
                {formatDate(selectedItem.dueDate ?? selectedItem.activityDate)}
              </strong>
            </div>
            {selectedItem.priority && <div><span>Priority</span><strong>{displayValue(selectedItem.priority)}</strong></div>}
            {selectedItem.severity && <div><span>Severity</span><strong>{displayValue(selectedItem.severity)}</strong></div>}
            {selectedItem.location && <div><span>Location</span><strong>{selectedItem.location}</strong></div>}
            {selectedItem.weather && <div><span>Weather</span><strong>{selectedItem.weather}</strong></div>}
            {selectedItem.progressPercent !== null && <div><span>Progress</span><strong>{selectedItem.progressPercent}%</strong></div>}
            {selectedItem.workforceCount !== null && <div><span>Workforce</span><strong>{selectedItem.workforceCount}</strong></div>}
            {selectedItem.equipment && <div><span>Equipment</span><strong>{selectedItem.equipment}</strong></div>}
            {selectedItem.description && <div className="wide"><span>Description</span><strong>{selectedItem.description}</strong></div>}
            {selectedItem.workCompleted && <div className="wide"><span>Work completed</span><strong>{selectedItem.workCompleted}</strong></div>}
            {selectedItem.risks && <div className="wide"><span>Risks</span><strong>{selectedItem.risks}</strong></div>}
            {selectedItem.safetyNotes && <div className="wide"><span>Safety notes</span><strong>{selectedItem.safetyNotes}</strong></div>}
            {selectedItem.correctiveAction && <div className="wide"><span>Corrective action</span><strong>{selectedItem.correctiveAction}</strong></div>}
            {selectedItem.resolution && <div className="wide"><span>Resolution</span><strong>{selectedItem.resolution}</strong></div>}
          </div>
          {selectedItem.type === "ISSUE" && canManageForProject && (
            <div className="workflow-panel">
              <div className="form-grid">
                <label className="wide">
                  Corrective action
                  <textarea
                    value={correctiveAction}
                    onChange={(event) => setCorrectiveAction(event.target.value)}
                    maxLength={10000}
                    disabled={selectedItem.status === "CLOSED"}
                  />
                </label>
                <label className="wide">
                  Resolution
                  <textarea
                    value={resolution}
                    onChange={(event) => setResolution(event.target.value)}
                    maxLength={10000}
                    disabled={selectedItem.status === "CLOSED"}
                  />
                </label>
              </div>
              {selectedItem.status !== "CLOSED" && (
                <button
                  className="secondary-button"
                  type="button"
                  disabled={saving}
                  onClick={() =>
                    void updateWorkItem(selectedItem, {
                      correctiveAction: correctiveAction || null,
                      resolution: resolution || null,
                    })
                  }
                >
                  Save corrective action
                </button>
              )}
            </div>
          )}
          {canManageForProject &&
            (TRANSITIONS[selectedItem.type][selectedItem.status] ?? []).length >
              0 && (
              <div className="form-actions">
                {(TRANSITIONS[selectedItem.type][selectedItem.status] ?? []).map(
                  (status) => (
                    <button
                      className="secondary-button"
                      type="button"
                      key={status}
                      disabled={saving}
                      onClick={() =>
                        void updateWorkItem(selectedItem, { status })
                      }
                    >
                      {status === "SUBMITTED"
                        ? "Submit entry"
                        : status === "RESOLVED"
                          ? "Resolve issue"
                          : status === "CLOSED"
                            ? "Close issue"
                            : `Set ${statusLabel(status)}`}
                    </button>
                  ),
                )}
              </div>
            )}
          <RecordSide history={<HistoryList events={auditEvents} />} discussion={null} />
        </section>
      ) : (
        <DataView<ProjectWorkItem>
          id={`work:${type}`}
          rows={workItems}
          rowKey={(item) => item.id}
          title={(item) => item.title}
          subtitle={(item) => item.createdBy?.name ?? ""}
          status={(item) => item.status}
          statusLabel={(status) => statusLabel(status as ProjectWorkItemStatus)}
          statusOrder={["TODO", "DRAFT", "OPEN", "IN_PROGRESS", "SUBMITTED", "BLOCKED", "RESOLVED", "COMPLETED", "CLOSED", "CANCELLED"]}
          columns={[
            { key: "who", label: type === "TASK" ? "Assigned to" : type === "ISSUE" ? "Severity" : "Raised by", render: (item) => (type === "TASK" ? item.assigneeName : type === "ISSUE" ? (item.severity ? humanCode(item.severity) : null) : item.createdBy?.name) || <span className="muted">None</span> },
            { key: "date", label: type === "TASK" ? "Due" : "Date", render: (item) => formatDate(item.activityDate ?? item.dueDate ?? item.createdAt) },
          ]}
          onOpen={(item) => void openDetail(item)}
          searchText={(item) => `${item.title} ${item.assigneeName ?? ""} ${item.description ?? ""}`}
          noun={LABELS[type].toLowerCase()}
          itemLabel={type === "TASK" ? "Task" : type === "ISSUE" ? "Issue" : "Entry"}
          cardMeta={(item) => [item.assigneeName, formatDate(item.activityDate ?? item.dueDate ?? item.createdAt)]}
          emptyText={selectedProject ? `Create the first entry for ${selectedProject.name}.` : "Choose a project first."}
        />
      )}
    </div>
  );
}
