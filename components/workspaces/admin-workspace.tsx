"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Check, KeyRound, Plus, UserCheck, UserX, X } from "lucide-react";

type Role = { code: string; name: string; description: string | null };
type Department = { id: string; code?: string; name: string; memberCount?: number };
type User = {
  id: string;
  name: string;
  email: string;
  active: boolean;
  createdAt: string;
  lastActiveAt: string | null;
  roles: { code: string; name: string }[];
  departments: { id: string; name: string }[];
};
type RoleDetail = Role & { userCount: number; permissions: { code: string; description: string | null }[] };

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((body as { error?: string }).error || "The request failed.");
  return body as T;
}

const send = (url: string, method: string, body: unknown) =>
  fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

function formatDate(value: string | null): string {
  return value ? new Date(value).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "Never";
}

const TABS = ["Users", "Departments", "Roles"] as const;

export default function AdminWorkspace({ currentUserEmail }: { currentUserEmail: string }) {
  const [page, setPage] = useState<(typeof TABS)[number]>("Users");
  return (
    <div className="module-page">
      <div className="filter-row admin-tabs" role="tablist">
        {TABS.map((tab) => (
          <button key={tab} role="tab" aria-selected={page === tab} className={page === tab ? "filter active" : "filter"} onClick={() => setPage(tab)}>{tab}</button>
        ))}
      </div>
      {page === "Departments" ? <DepartmentsPanel /> : page === "Roles" ? <RolesPanel /> : <UsersPanel currentUserEmail={currentUserEmail} />}
    </div>
  );
}

function UsersPanel({ currentUserEmail }: { currentUserEmail: string }) {
  const [users, setUsers] = useState<User[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [message, setMessage] = useState("");
  const [secret, setSecret] = useState<{ email: string; password: string } | null>(null);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const result = await readJson<{ users: User[]; roles: Role[]; departments: Department[] }>(await fetch("/api/admin/users", { cache: "no-store" }));
      setUsers(result.users);
      setRoles(result.roles);
      setDepartments(result.departments);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Users could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => void load(), [load]);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return users.filter((user) => !needle || `${user.name} ${user.email} ${user.roles.map((role) => role.name).join(" ")}`.toLowerCase().includes(needle));
  }, [users, query]);

  async function act(user: User, action: string, extra: Record<string, unknown> = {}) {
    setMessage("");
    try {
      const result = await readJson<{ temporaryPassword?: string | null }>(await send(`/api/admin/users/${user.id}`, "PATCH", { action, ...extra }));
      if (result.temporaryPassword) setSecret({ email: user.email, password: result.temporaryPassword });
      setMessage(
        action === "resetPassword" ? `Password reset for ${user.email}. Their open sessions were signed out.`
          : action === "deactivate" ? `${user.name} can no longer sign in.`
            : action === "reactivate" ? `${user.name} can sign in again.`
              : `${user.name} updated.`,
      );
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The account could not be updated.");
    }
  }

  return (
    <>
      <section className="module-hero">
        <div>
          <h1>Users</h1>
          <p className="subheading">Create accounts, assign roles and departments, reset passwords and deactivate leavers.</p>
        </div>
        {!creating && !editing && (
          <button className="primary-button" onClick={() => { setCreating(true); setSecret(null); setMessage(""); }}><Plus /> New user</button>
        )}
      </section>
      {message && <p className="upload-message" role="status">{message}</p>}
      {secret && (
        <div className="document-notice">
          <KeyRound />
          <span>
            Temporary password for {secret.email}: <strong>{secret.password}</strong>. It is shown once. Share it privately and ask them to change it after signing in.
          </span>
          <button className="icon-button" onClick={() => setSecret(null)} aria-label="Dismiss"><X /></button>
        </div>
      )}
      {creating && (
        <UserForm
          roles={roles}
          departments={departments}
          onCancel={() => setCreating(false)}
          onSaved={async (email, password) => {
            setCreating(false);
            if (password) setSecret({ email, password });
            setMessage(`Account created for ${email}.`);
            await load();
          }}
        />
      )}
      {editing && (
        <UserForm
          roles={roles}
          departments={departments}
          user={editing}
          isSelf={editing.email === currentUserEmail}
          onCancel={() => setEditing(null)}
          onSaved={async () => {
            setMessage(`${editing.name} updated.`);
            setEditing(null);
            await load();
          }}
        />
      )}
      <div className="module-toolbar">
        <div>
          <h2>{users.filter((user) => user.active).length} active, {users.filter((user) => !user.active).length} deactivated</h2>
          <p>Every change here is recorded in the audit trail.</p>
        </div>
        <label className="filter-select">
          Search
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Name, email or role" />
        </label>
      </div>
      {loading ? (
        <p className="upload-message">Loading users...</p>
      ) : (
        <div className="admin-table" role="table">
          <div className="admin-row admin-head" role="row">
            <span>Name</span><span>Roles</span><span>Departments</span><span>Last active</span><span>Actions</span>
          </div>
          {shown.map((user) => (
            <div className={`admin-row ${user.active ? "" : "admin-inactive"}`} role="row" key={user.id}>
              <span>
                <strong>{user.name}</strong>
                <small>{user.email}{user.active ? "" : ", deactivated"}</small>
              </span>
              <span>{user.roles.map((role) => role.name).join(", ") || "No role"}</span>
              <span>{user.departments.map((department) => department.name).join(", ") || "None"}</span>
              <span>{formatDate(user.lastActiveAt)}</span>
              <span className="admin-actions">
                <button className="secondary-button" onClick={() => { setEditing(user); setCreating(false); setSecret(null); }}>Edit</button>
                <button className="secondary-button" onClick={() => void act(user, "resetPassword")}><KeyRound /> Reset password</button>
                {user.email !== currentUserEmail && (
                  user.active
                    ? <button className="secondary-button" onClick={() => void act(user, "deactivate")}><UserX /> Deactivate</button>
                    : <button className="secondary-button" onClick={() => void act(user, "reactivate")}><UserCheck /> Reactivate</button>
                )}
              </span>
            </div>
          ))}
          {shown.length === 0 && <div className="empty-state"><h3>No users found</h3></div>}
        </div>
      )}
    </>
  );
}

function UserForm({
  roles,
  departments,
  user,
  isSelf = false,
  onCancel,
  onSaved,
}: {
  roles: Role[];
  departments: Department[];
  user?: User;
  isSelf?: boolean;
  onCancel: () => void;
  onSaved: (email: string, temporaryPassword: string | null) => Promise<void>;
}) {
  const [name, setName] = useState(user?.name ?? "");
  const [email, setEmail] = useState(user?.email ?? "");
  const [roleCodes, setRoleCodes] = useState<string[]>(user?.roles.map((role) => role.code) ?? []);
  const [departmentIds, setDepartmentIds] = useState<string[]>(user?.departments.map((department) => department.id) ?? []);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const toggle = (list: string[], value: string) => (list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      if (user) {
        if (name.trim() !== user.name) await readJson(await send(`/api/admin/users/${user.id}`, "PATCH", { action: "update", name }));
        await readJson(await send(`/api/admin/users/${user.id}`, "PATCH", { action: "setRoles", roleCodes }));
        await readJson(await send(`/api/admin/users/${user.id}`, "PATCH", { action: "setDepartments", departmentIds }));
        await onSaved(user.email, null);
      } else {
        const result = await readJson<{ temporaryPassword: string | null }>(await send("/api/admin/users", "POST", { name, email, roleCodes, departmentIds }));
        await onSaved(email.trim().toLowerCase(), result.temporaryPassword);
      }
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "The account could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="workflow-panel" onSubmit={(event) => void submit(event)}>
      <div className="workflow-head">
        <h2>{user ? `Edit ${user.name}` : "New user"}</h2>
        <button className="icon-button" type="button" onClick={onCancel} aria-label="Close form"><X /></button>
      </div>
      {error && <p className="upload-message" role="alert">{error}</p>}
      <div className="form-grid">
        <label>Full name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={160} required /></label>
        <label>Email<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={254} required disabled={Boolean(user)} /></label>
        <fieldset className="wide check-grid">
          <legend>Roles</legend>
          {roles.map((role) => (
            <label key={role.code} className="check-option" title={role.description ?? undefined}>
              <input
                type="checkbox"
                checked={roleCodes.includes(role.code)}
                disabled={isSelf && role.code === "SYSTEM_ADMIN"}
                onChange={() => setRoleCodes((current) => toggle(current, role.code))}
              />
              {role.name}
            </label>
          ))}
        </fieldset>
        <fieldset className="wide check-grid">
          <legend>Departments</legend>
          {departments.map((department) => (
            <label key={department.id} className="check-option">
              <input type="checkbox" checked={departmentIds.includes(department.id)} onChange={() => setDepartmentIds((current) => toggle(current, department.id))} />
              {department.name}
            </label>
          ))}
        </fieldset>
      </div>
      {!user && <p className="subheading">A temporary password is generated and shown once after the account is created.</p>}
      <div className="form-actions">
        <button className="secondary-button" type="button" onClick={onCancel}>Cancel</button>
        <button className="primary-button" type="submit" disabled={saving || roleCodes.length === 0}>
          <Check /> {saving ? "Saving..." : user ? "Save changes" : "Create account"}
        </button>
      </div>
    </form>
  );
}

function DepartmentsPanel() {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [message, setMessage] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setDepartments((await readJson<{ departments: Department[] }>(await fetch("/api/admin/departments", { cache: "no-store" }))).departments);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Departments could not be loaded.");
    }
  }, []);
  useEffect(() => void load(), [load]);

  async function create(event: FormEvent) {
    event.preventDefault();
    try {
      await readJson(await send("/api/admin/departments", "POST", { code, name }));
      setMessage(`${name} created.`);
      setCode("");
      setName("");
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The department could not be created.");
    }
  }

  async function rename(event: FormEvent) {
    event.preventDefault();
    if (!renaming) return;
    try {
      await readJson(await send(`/api/admin/departments/${renaming.id}`, "PATCH", { name: renaming.name }));
      setMessage("Department renamed.");
      setRenaming(null);
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The department could not be renamed.");
    }
  }

  return (
    <>
      <section className="module-hero">
        <div>
          <h1>Departments</h1>
          <p className="subheading">Departments scope what each person can see and change. Assign people to departments from Users.</p>
        </div>
      </section>
      {message && <p className="upload-message" role="status">{message}</p>}
      <form className="workflow-panel" onSubmit={(event) => void create(event)}>
        <h2>New department</h2>
        <div className="form-grid">
          <label>Code<input value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="QUALITY" maxLength={40} required /></label>
          <label>Name<input value={name} onChange={(event) => setName(event.target.value)} placeholder="Quality Assurance" maxLength={120} required /></label>
        </div>
        <div className="form-actions"><button className="primary-button" type="submit"><Plus /> Create department</button></div>
      </form>
      <div className="admin-table" role="table">
        <div className="admin-row admin-head admin-row-3" role="row"><span>Department</span><span>Members</span><span>Actions</span></div>
        {departments.map((department) => (
          <div className="admin-row admin-row-3" role="row" key={department.id}>
            {renaming?.id === department.id ? (
              <form className="admin-inline" onSubmit={(event) => void rename(event)}>
                <input value={renaming.name} onChange={(event) => setRenaming({ ...renaming, name: event.target.value })} maxLength={120} required />
                <button className="primary-button" type="submit">Save</button>
                <button className="secondary-button" type="button" onClick={() => setRenaming(null)}>Cancel</button>
              </form>
            ) : (
              <span><strong>{department.name}</strong><small>{department.code}</small></span>
            )}
            <span>{department.memberCount ?? 0}</span>
            <span className="admin-actions">
              {renaming?.id !== department.id && <button className="secondary-button" onClick={() => setRenaming({ id: department.id, name: department.name })}>Rename</button>}
            </span>
          </div>
        ))}
      </div>
    </>
  );
}

function RolesPanel() {
  const [roles, setRoles] = useState<RoleDetail[]>([]);
  const [message, setMessage] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    void (async () => {
      try {
        setRoles((await readJson<{ roles: RoleDetail[] }>(await fetch("/api/admin/roles", { cache: "no-store" }))).roles);
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "Roles could not be loaded.");
      }
    })();
  }, []);
  return (
    <>
      <section className="module-hero">
        <div>
          <h1>Roles and permissions</h1>
          <p className="subheading">What each role can do. Permission grants are changed through a reviewed release, not from this screen.</p>
        </div>
      </section>
      {message && <p className="upload-message" role="status">{message}</p>}
      <div className="record-grid">
        {roles.map((role) => (
          <button className="record-card" key={role.code} onClick={() => setOpen(open === role.code ? null : role.code)}>
            <span className="record-id">{role.userCount} {role.userCount === 1 ? "user" : "users"}, {role.permissions.length} permissions</span>
            <h3>{role.name}</h3>
            <p>{role.description}</p>
            {open === role.code && (
              <ul className="permission-list">
                {role.permissions.map((permission) => <li key={permission.code}><strong>{permission.code}</strong> {permission.description}</li>)}
              </ul>
            )}
          </button>
        ))}
      </div>
    </>
  );
}
