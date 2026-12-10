'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createAuthClient } from 'better-auth/react'
import { ArrowLeft, ArrowUpRight, Box, BriefcaseBusiness, Check, ChevronDown, ChevronRight, CircleDollarSign, Download, FileText, FolderKanban, Grid2X2, LayoutDashboard, LogOut, Menu, Plus, Search, Settings2, Shield, ShieldCheck, Truck, Upload, Users, X, type LucideIcon } from 'lucide-react'
import ProjectsWorkspace from "@/components/workspaces/projects-workspace";
import ProjectWorkWorkspace from "@/components/workspaces/project-workspace";
import DashboardWorkspace from "@/components/workspaces/dashboard-workspace";
import WorkflowWorkspace from "@/components/workspaces/workflow-workspace";
import BusinessLeadsWorkspace from "@/components/workspaces/business-leads-workspace";
import SuppliersWorkspace from "@/components/workspaces/suppliers-workspace";
import PurchaseOrdersWorkspace from "@/components/workspaces/purchase-orders-workspace";
import RegisterWorkspace from "@/components/workspaces/register-workspace";
import AdminWorkspace from "@/components/workspaces/admin-workspace";
import AccountWorkspace from "@/components/workspaces/account-workspace";
import InventoryWorkspace from "@/components/workspaces/inventory-workspace";
import MyWorkWorkspace from "@/components/workspaces/my-work-workspace";
import QuickCreate from "@/components/quick-create";
import GlobalSearch from "@/components/global-search";
import DownloadLink from "@/components/download-link";
import { MeProvider, useCreatable, useMe } from "@/components/me-context";
import { registerForPage } from "@/lib/registers/definitions";
import type { WorkflowModule } from "@/lib/validation/workflows";
import type { ProjectWorkItemType } from "@/lib/validation/project-work";

type RecordItem = { id: string; title: string; subtitle: string; status: string; meta: string; tone: string }
type Module = { label: string; icon: LucideIcon; children: string[] }
const modules: Module[] = [
  { label: 'Operations', icon: LayoutDashboard, children: ['Dashboard', 'Action Tracker', 'Operational Records'] },
  { label: 'Business Development', icon: Grid2X2, children: ['Dashboard', 'Leads and Contacts', 'Opportunities', 'Tenders', 'Proposals'] },
  { label: 'Projects & Construction', icon: FolderKanban, children: ['Dashboard', 'Projects', 'Tasks and Assignments', 'Site Diary', 'Site Reports', 'Issues and Corrective Actions', 'Subcontractors', 'Subcontractor Claims', 'Subcontractor Ratings'] },
  { label: 'Procurement', icon: BriefcaseBusiness, children: ['Dashboard', 'Purchase Requests', 'Supplier Quotations', 'Quotation Comparisons', 'Purchase Orders', 'Goods Receipt', 'Vendor Register'] },
  { label: 'Finance & Approvals', icon: CircleDollarSign, children: ['Dashboard', 'Payment Requests', 'Approvals', 'Reconciliation'] },
  { label: 'Inventory & Stores', icon: Box, children: ['Dashboard', 'Stock Overview', 'Items and Materials', 'Material Requests', 'Stock Issues', 'Stock Transfers', 'Stock Counts'] },
  { label: 'HR', icon: Users, children: ['Dashboard', 'Employee Directory', 'Leave Requests', 'Onboarding', 'Offboarding', 'HR Documents', 'Facilities and Maintenance'] },
  { label: 'Logistics & Assets', icon: Truck, children: ['Dashboard', 'Trip Requests', 'Trip Assignments', 'Vehicles', 'Drivers', 'Trip Reports', 'Vehicle Maintenance'] },
  { label: 'Security', icon: Shield, children: ['Dashboard', 'Guard Register', 'Shift Roster', 'Gate Log'] },
  { label: 'HSE & Incidents', icon: ShieldCheck, children: ['Dashboard', 'Incidents and Hazards', 'Inspections', 'Toolbox Talks', 'Corrective Actions', 'Drugs and Infirmary', 'HSE Reports'] },
  { label: 'Documents & Forms', icon: FileText, children: ['Dashboard', 'Document Register', 'File Repository', 'Forms', 'Form Submissions', 'Document Requests'] },
]

function workflowModuleForPage(
  moduleLabel: string,
  child: string,
): WorkflowModule | null {
  if (
    moduleLabel === "Procurement" &&
    ["Purchase Requests", "Goods Receipt"].includes(child)
  ) {
    return "PROCUREMENT";
  }
  if (moduleLabel === "Finance & Approvals") return "FINANCE";
  if (moduleLabel === "Logistics & Assets" && child === "Vehicle Maintenance") return "FLEET";
  if (moduleLabel === "HR" && child === "Leave Requests") return "HR";
  if (
    moduleLabel === "HSE & Incidents" &&
    (child === "Incidents and Hazards" || child === "Corrective Actions")
  ) {
    return "HSE";
  }
  return null;
}

function projectWorkTypeForPage(
  moduleLabel: string,
  child: string,
): ProjectWorkItemType | null {
  if (moduleLabel !== "Projects & Construction") return null;
  if (child === "Tasks and Assignments") return "TASK";
  if (child === "Site Diary") return "SITE_DIARY";
  if (child === "Site Reports") return "SITE_REPORT";
  if (child === "Issues and Corrective Actions") return "ISSUE";
  return null;
}

const authClient = createAuthClient()

type DepartmentOption = { id: string; name: string }

function useDepartments() {
  const [departments, setDepartments] = useState<DepartmentOption[]>([])
  const [canReadAllRecords, setCanReadAllRecords] = useState(false)
  const [canReadAllVehicleDocuments, setCanReadAllVehicleDocuments] =
    useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")

  useEffect(() => {
    let cancelled = false

    async function loadDepartments() {
      try {
        const response = await fetch("/api/departments", { cache: "no-store" })
        const result: unknown = await response.json()

        if (!response.ok) {
          const message =
            typeof result === "object" &&
            result !== null &&
            "error" in result &&
            typeof result.error === "string"
              ? result.error
              : "Your department assignments could not be loaded."
          throw new Error(message)
        }

        if (
          typeof result !== "object" ||
          result === null ||
          !("departments" in result) ||
          !Array.isArray(result.departments) ||
          !("canReadAllRecords" in result) ||
          typeof result.canReadAllRecords !== "boolean" ||
          !("canReadAllVehicleDocuments" in result) ||
          typeof result.canReadAllVehicleDocuments !== "boolean" ||
          result.departments.some(
            department =>
              typeof department !== "object" ||
              department === null ||
              !("id" in department) ||
              typeof department.id !== "string" ||
              !("name" in department) ||
              typeof department.name !== "string",
          )
        ) {
          throw new Error("The department response was invalid.")
        }

        if (!cancelled) {
          setDepartments(result.departments)
          setCanReadAllRecords(result.canReadAllRecords)
          setCanReadAllVehicleDocuments(result.canReadAllVehicleDocuments)
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Your department assignments could not be loaded.",
          )
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void loadDepartments()
    return () => {
      cancelled = true
    }
  }, [])

  return {
    departments,
    canReadAllRecords,
    canReadAllVehicleDocuments,
    loading,
    error,
  }
}

function SignOutButton() {
  const [signingOut, setSigningOut] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

  async function handleSignOut() {
    setSigningOut(true)
    setErrorMessage('')

    try {
      const result = await authClient.signOut()

      if (result.error) {
        setErrorMessage('Sign out failed. Please try again.')
        return
      }

      window.location.assign('/sign-in')
    } catch {
      setErrorMessage('Unable to sign out. Check your connection and try again.')
    } finally {
      setSigningOut(false)
    }
  }

  return (
    <button
      type="button"
      className="nav-item"
      onClick={handleSignOut}
      disabled={signingOut}
      aria-label="Sign out"
      title={errorMessage || undefined}
    >
      <LogOut aria-hidden="true" />
      <span>{errorMessage || (signingOut ? 'Signing out...' : 'Sign out')}</span>
    </button>
  )
}

type CurrentUser = { name: string; email: string; isAdmin: boolean }

export default function Page({ user }: { user: CurrentUser }) {
  return <MeProvider><Shell user={user} /></MeProvider>
}

function Shell({ user }: { user: CurrentUser }) {
  const { me } = useMe()
  const visibleModules = useMemo(() => {
    if (!me) return []
    const allowed = new Map(me.navigation.map((entry) => [entry.module, new Set(entry.pages)]))
    return modules
      .filter((entry) => allowed.has(entry.label))
      .map((entry) => ({ ...entry, children: entry.children.filter((page) => allowed.get(entry.label)!.has(page)) }))
  }, [me])
  const canOpen = (moduleLabel: string, page: string) => visibleModules.some((entry) => entry.label === moduleLabel && entry.children.includes(page))
  const [active, setActive] = useState('Home'); const [child, setChild] = useState('Company Overview'); const [expanded, setExpanded] = useState<string[]>(modules.map(m => m.label)); const [collapsed, setCollapsed] = useState(false); const [mobile, setMobile] = useState(false); const [query, setQuery] = useState(''); const [filter, setFilter] = useState('All'); const [form, setForm] = useState(false); const [selected, setSelected] = useState<RecordItem | null>(null); const [notice, setNotice] = useState(''); const [customRecords, setCustomRecords] = useState<RecordItem[]>([]); const [recordsLoading, setRecordsLoading] = useState(false); const [savingRecord, setSavingRecord] = useState(false); const [title, setTitle] = useState(''); const [description, setDescription] = useState('')
  const notify = (message: string) => setNotice(message)
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 4500)
    return () => window.clearTimeout(timer)
  }, [notice])
  const module = modules.find(m => m.label === active); const items = customRecords.filter(r => r.subtitle.startsWith(active)); const statuses = ['All', ...new Set(items.map(i => i.status))]; const shown = useMemo(() => items.filter(i => (filter === 'All' || i.status === filter) && (!query || `${i.title} ${i.subtitle} ${i.meta}`.toLowerCase().includes(query.toLowerCase()))), [items, filter, query])
  const usesDedicatedWorkflow =
    child === "Dashboard" ||
    active === "Administration" ||
    active === "Account" ||
    active === "Inventory & Stores" ||
    registerForPage(active, child) !== null ||
    (active === "Business Development" && child === "Leads and Contacts") ||
    (active === "Procurement" && child === "Vendor Register") ||
    (active === "Procurement" && child === "Purchase Orders") ||
    workflowModuleForPage(active, child) !== null ||
    (active === "Projects & Construction" &&
      (child === "Projects" ||
        projectWorkTypeForPage(active, child) !== null));
  const go = (label: string, page = 'Dashboard') => { setActive(label); setChild(page); setSelected(null); setFilter('All'); setQuery(''); setForm(false); setMobile(false); window.scrollTo({ top: 0, behavior: 'smooth' }) }
  useEffect(() => {
    let cancelled = false;

    if (active === "Home" || usesDedicatedWorkflow || child !== "Operational Records" || !me?.permissions.includes("records.read")) {
      setRecordsLoading(false);
      return () => {
        cancelled = true;
      };
    }

    async function loadRecords() {
      setRecordsLoading(true);
      try {
        const response = await fetch("/api/records", { cache: "no-store" });
        if (!response.ok) throw new Error("Could not load saved records.");

        const result = await response.json();
        if (cancelled) return;

        const savedRecords: RecordItem[] = result.records.map(
          (record: {
            id: string;
            moduleKey: string;
            title: string;
            description: string | null;
            status: string;
            ownerName: string | null;
            createdAt: string;
          }) => ({
            id: record.id,
            title: record.title,
            subtitle: `${record.moduleKey}, ${record.ownerName || "Unassigned"}`,
            status: record.status === "DRAFT" ? "Draft" : record.status.charAt(0) + record.status.slice(1).toLowerCase().replaceAll('_', ' '),
            meta: record.description || `Created ${new Date(record.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}`,
            tone: "blue",
          }),
        );

        setCustomRecords(savedRecords);
      } catch (error) {
        if (!cancelled) {
          notify(error instanceof Error ? error.message : "Could not load saved records.");
        }
      } finally {
        if (!cancelled) setRecordsLoading(false);
      }
    }

    void loadRecords();

    return () => {
      cancelled = true;
    };
  }, [active, child, usesDedicatedWorkflow, me]);

  const createRecord = async (departmentId: string) => {
    if (!module || !title.trim()) {
      notify("Add a title before saving");
      return;
    }

    if (!departmentId) {
      notify("Select a department before saving");
      return;
    }

    setSavingRecord(true);

    try {
      const response = await fetch("/api/records", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          moduleKey: module.label,
          title: title.trim(),
          description: description.trim(),
          departmentId,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(result.error || "Could not save the record.");
      }

      const record = result.record;

      const savedRecord: RecordItem = {
        id: record.id,
        title: record.title,
        subtitle: `${record.moduleKey}, ${record.ownerName || "Unassigned"}`,
        status: record.status === "DRAFT" ? "Draft" : record.status.charAt(0) + record.status.slice(1).toLowerCase().replaceAll('_', ' '),
        meta: record.description || `Created ${new Date(record.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}`,
        tone: "blue",
      };

      setCustomRecords(records => [
        savedRecord,
        ...records.filter(existing => existing.id !== savedRecord.id),
      ]);

      setTitle("");
      setDescription("");
      setForm(false);
      notify("Record saved to the database");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not save the record.");
    } finally {
      setSavingRecord(false);
    }
  };
  return <div className="app-shell"><aside className={`sidebar ${collapsed ? 'sidebar-collapsed' : ''} ${mobile ? 'sidebar-open' : ''}`}><div className="brand-row"><img className="brand-logo" src="/brand/logo.svg" alt="Frontera Verde Nigeria" /><button className="icon-button sidebar-toggle" onClick={() => setCollapsed(value => !value)} aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'} title={collapsed ? 'Expand navigation' : 'Collapse navigation'}><Menu /></button><button className="icon-button mobile-close" onClick={() => setMobile(false)} aria-label="Close navigation"><X /></button></div><nav className="nav-list" aria-label="Main navigation"><div className="nav-group workspace-group"><button type="button" className={`nav-group-head ${active === 'Home' || active === 'My Work' ? 'active' : ''}`} onClick={() => go('Home', 'Company Overview')} aria-label="Workspace"><LayoutDashboard /><span>Workspace</span></button><div className="nav-children"><button type="button" className={active === 'Home' ? 'current' : ''} onClick={() => go('Home', 'Company Overview')}>Company Overview</button><button type="button" className={active === 'My Work' ? 'current' : ''} onClick={() => go('My Work', 'My Work')}>My Work</button></div></div>{visibleModules.length > 0 && <p className="nav-label nav-label-spaced">Modules</p>}{visibleModules.map(m => <div className="nav-group" key={m.label}><button type="button" className={`nav-group-head ${active === m.label ? 'active' : ''}`} onClick={() => { setExpanded(x => x.includes(m.label) ? x.filter(label => label !== m.label) : [...x, m.label]); if (active !== m.label) go(m.label, 'Dashboard') }}><m.icon /><span>{m.label}</span>{expanded.includes(m.label) ? <ChevronDown /> : <ChevronRight />}</button>{expanded.includes(m.label) && <div className="nav-children">{m.children.map(c => <button type="button" key={c} className={active === m.label && child === c ? 'current' : ''} onClick={event => { event.stopPropagation(); go(m.label, c) }}>{c}</button>)}</div>}</div>)}</nav><div className="sidebar-bottom">{user.isAdmin && <NavButton icon={Settings2} label="Administration" active={active === 'Administration'} onClick={() => go('Administration', 'Users')} />}<SignOutButton /><button type="button" className="profile-row" onClick={() => go('Account', 'My account')} title="My account and password"><span className="profile-avatar">{user.name.split(/\s+/).map(part => part[0]).join("").slice(0, 2).toUpperCase()}</span><span><strong>{user.name}</strong><small>{user.email}</small></span></button></div></aside>{mobile && <button type="button" className="sidebar-backdrop" aria-label="Close navigation" onClick={() => setMobile(false)} />}<main className="main-content"><header className="topbar"><button className="icon-button menu-trigger" onClick={() => setMobile(true)} aria-label="Open navigation"><Menu /></button><div className="breadcrumbs">Frontera Verde <ChevronRight /> {active === 'Home' ? 'Company Overview' : active === 'My Work' ? 'My Work' : `${active} / ${child}`}</div><div className="topbar-actions"><QuickCreate go={go} /><GlobalSearch go={go} /></div></header>{active === 'Home' ? <Home userName={user.name} go={go} modules={visibleModules} /> : active === 'My Work' ? <MyWorkWorkspace go={go} /> : active === 'Administration' ? <AdminWorkspace currentUserEmail={user.email} /> : active === 'Account' ? <AccountWorkspace name={user.name} email={user.email} /> : me && module && !canOpen(module.label, child) ? <NoAccess go={go} /> : !me && module ? <p className="upload-message page-content">Loading...</p> : <Workspace module={module ?? modules[0]} child={child} navigate={go} items={shown} statuses={statuses} filter={filter} setFilter={setFilter} form={form} setForm={setForm} selected={selected} setSelected={setSelected} title={title} setTitle={setTitle} description={description} setDescription={setDescription} createRecord={createRecord} notify={notify} recordsLoading={recordsLoading} />}{notice && <div className="toast" role="status"><Check /> {notice}</div>}</main></div>
}

function Home({
  userName,
  go,
  modules,
}: {
  userName: string
  go: (module: string, page?: string) => void
  modules: Module[]
}) {
  return (
    <div className="page-content">
      <section className="welcome-row">
        <div>
          <h1>Welcome, {userName.split(/\s+/)[0]}</h1>
        </div>
      </section>
      <DashboardWorkspace navigate={go} />
      {modules.length > 0 && <div className="module-toolbar"><div><h2>Modules</h2></div></div>}
      <section className="module-links" aria-label="Modules">
        {modules.map(({ label, icon: Icon }) => (
          <button
            className="module-link"
            type="button"
            key={label}
            onClick={() => go(label)}
          >
            <Icon aria-hidden="true" />
            <span>{label}</span>
            <ArrowUpRight aria-hidden="true" />
          </button>
        ))}
      </section>
    </div>
  )
}


type WorkspaceProps = {
  module: Module
  child: string
  navigate: (module: string, page?: string) => void
  items: RecordItem[]
  statuses: string[]
  filter: string
  setFilter: (status: string) => void
  form: boolean
  setForm: (open: boolean) => void
  selected: RecordItem | null
  setSelected: (record: RecordItem | null) => void
  title: string
  setTitle: (value: string) => void
  description: string
  setDescription: (value: string) => void
  createRecord: (departmentId: string) => void
  notify: (message: string) => void
  recordsLoading: boolean
}

function Workspace({
  module,
  child,
  navigate,
  items: sourceItems,
  statuses,
  filter,
  setFilter,
  form,
  setForm,
  selected,
  setSelected,
  title,
  setTitle,
  description,
  setDescription,
  createRecord,
  notify,
  recordsLoading,
}: WorkspaceProps) {
  const {
    departments,
    canReadAllRecords,
    loading: departmentsLoading,
    error: departmentsError,
  } = useDepartments()
  const [selectedDepartmentId, setSelectedDepartmentId] = useState("")
  const items = sourceItems

  useEffect(() => {
    if (!selectedDepartmentId && departments.length > 0) {
      setSelectedDepartmentId(departments[0].id)
    }
  }, [departments, selectedDepartmentId])

  if (module.label === "Projects & Construction" && child === "Projects") {
    return <WithAccessNote page={child}><ProjectsWorkspace /></WithAccessNote>;
  }
  if (module.label === "Business Development" && child === "Leads and Contacts") {
    return <WithAccessNote page={child}><BusinessLeadsWorkspace /></WithAccessNote>;
  }
  if (module.label === "Procurement" && child === "Vendor Register") {
    return <WithAccessNote page={child}><SuppliersWorkspace /></WithAccessNote>;
  }
  if (module.label === "Procurement" && child === "Purchase Orders") {
    return <WithAccessNote page={child}><PurchaseOrdersWorkspace /></WithAccessNote>;
  }
  if (child === "Dashboard") {
    return (
      <div className="module-page">
        <section className="module-hero"><div><h1>{module.label}</h1></div></section>
        <DashboardWorkspace moduleLabel={module.label} navigate={navigate} />
      </div>
    );
  }
  const projectWorkType = projectWorkTypeForPage(module.label, child);
  if (projectWorkType) {
    return <ProjectWorkWorkspace type={projectWorkType} />;
  }
  const workflowModule = workflowModuleForPage(module.label, child);
  if (workflowModule) {
    return <WithAccessNote page={child}><WorkflowWorkspace module={workflowModule} page={child} /></WithAccessNote>;
  }
  if (module.label === "Inventory & Stores") {
    return <InventoryWorkspace key={child} page={child} />;
  }
  const register = registerForPage(module.label, child);
  if (register) {
    return (
      <>
        <RegisterWorkspace key={register.key} registerKey={register.key} />
      </>
    );
  }

  return (
    <div className="module-page">
      {selected && (
        <button className="back-link" onClick={() => setSelected(null)}>
          <ArrowLeft /> Back to {child === "Dashboard" ? module.label : child.toLowerCase()}
        </button>
      )}
      <section className="module-hero">
        <div>
          <h1>{child === "Dashboard" ? module.label : child}</h1>
        </div>
        <button
          className="primary-button"
          onClick={() => setForm(true)}
          disabled={departmentsLoading || departments.length === 0}
          hidden={departments.length === 0}
        >
          <Plus /> New record
        </button>
      </section>
      {canReadAllRecords && departments.length === 0 && (
        <div className="document-notice">
          <ShieldCheck />
          <span>
            Executive read-only oversight is enabled across departments. Creating
            records still requires an explicit department membership.
          </span>
        </div>
      )}
      {departmentsError ? (
        <p className="upload-message" role="alert">{departmentsError}</p>
      ) : !departmentsLoading &&
        departments.length === 0 &&
        !canReadAllRecords ? (
        <p className="upload-message" role="status">
          Your account is not assigned to a department. Ask an administrator to
          assign your department before viewing or creating operational records.
        </p>
      ) : null}
      {form && (
        <div className="workflow-panel">
          <div className="workflow-head">
            <div>
              <h2>Create {module.label} record</h2>
            </div>
            <button
              className="icon-button"
              onClick={() => setForm(false)}
              aria-label="Close form"
            >
              <X />
            </button>
          </div>
          <div className="form-grid">
            <label>
              Department
              <select
                value={selectedDepartmentId}
                onChange={event => setSelectedDepartmentId(event.target.value)}
                disabled={departmentsLoading || departments.length === 0}
              >
                {departments.map(department => (
                  <option key={department.id} value={department.id}>
                    {department.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Title
              <input
                value={title}
                onChange={event => setTitle(event.target.value)}
                placeholder="Enter a title"
                autoFocus
              />
            </label>
            <label className="wide">
              Description
              <textarea
                value={description}
                onChange={event => setDescription(event.target.value)}
                placeholder="Add context, notes or instructions"
              />
            </label>
          </div>
          <div className="form-actions">
            <button className="secondary-button" onClick={() => setForm(false)}>
              Cancel
            </button>
            <button
              className="primary-button"
              onClick={() => createRecord(selectedDepartmentId)}
              disabled={!selectedDepartmentId}
            >
              <Check /> Save record
            </button>
          </div>
        </div>
      )}
      {departmentsLoading ? (
        <p className="upload-message" role="status">
          Loading your department access...
        </p>
      ) : departments.length === 0 && !canReadAllRecords ? (
        <div className="empty-state">
          <ShieldCheck />
          <h3>No department access</h3>
          <p>Ask an administrator to assign your department before viewing operational records.</p>
        </div>
      ) : recordsLoading ? (
        <p className="upload-message" role="status">Loading operational records...</p>
      ) : selected ? (
        <section className="detail-view">
          <div className="detail-head">
            <div>
              <h2>{selected.title}</h2>
              <p>{selected.subtitle}</p>
            </div>
          </div>
          <div className="detail-columns">
            <div>
              <span>Status</span>
              <strong><Badge tone={selected.tone}>{selected.status}</Badge></strong>
            </div>
            <div>
              <span>Reference</span>
              <strong>{selected.id}</strong>
            </div>
            <div>
              <span>Next action</span>
              <strong>{selected.meta}</strong>
            </div>
          </div>
        </section>
      ) : (
        <>
          <div className="module-toolbar">
            <div>
              <h2>Operational records</h2>
            </div>
            <div className="filter-row">
              <DownloadLink format="xlsx" params={{ source: "records", module: module.label === "Operations" ? undefined : module.label }} />
              {statuses.map(status => (
                <button
                  key={status}
                  className={filter === status ? "filter active" : "filter"}
                  onClick={() => setFilter(status)}
                >
                  {status}
                </button>
              ))}
            </div>
          </div>
          <div className="record-grid">
            {items.map(item => (
              <button
                className="record-card"
                key={item.id}
                onClick={() => setSelected(item)}
              >
                <Badge tone={item.tone}>{item.status}</Badge>
                <h3>{item.title}</h3>
                <p>{item.subtitle}</p>
                <small>{item.meta}</small>
                <ArrowUpRight />
              </button>
            ))}
            {items.length === 0 && (
              <div className="empty-state">
                <FileText />
                <h3>No records found</h3>
                <p>No department-scoped records are available in this area.</p>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
function NoAccess({ go }: { go: (module: string, page?: string) => void }) {
  return (
    <div className="page-content">
      <div className="empty-state">
        <h3>You do not have access to this page</h3>
        <p>Your role or departments do not include it. Ask an administrator if you need it.</p>
        <button type="button" className="secondary-button no-access-back" onClick={() => go('Home', 'Company Overview')}>Back to overview</button>
      </div>
    </div>
  )
}

/** On pages with dedicated code, explains why the user cannot add records there. */
function WithAccessNote({ page, children }: { page: string; children: React.ReactNode }) {
  const kind = useCreatable(page)
  return (
    <>
      {kind && !kind.allowed && kind.reason && (
        <div className="access-note-bar"><p className="access-note">{kind.reason}</p></div>
      )}
      {children}
    </>
  )
}

function NavButton({ icon: Icon, label, active, onClick }: { icon: LucideIcon; label: string; active: boolean; onClick: () => void }) { return <button className={`nav-item ${active ? 'active' : ''}`} onClick={onClick}><Icon /><span>{label}</span></button> }
function PanelHeader({ title, action, onClick }: { title: string; action: string; onClick: () => void }) { return <div className="panel-header"><h2>{title}</h2><button onClick={onClick}>{action} <ArrowUpRight /></button></div> }
function Badge({ children, tone }: { children: React.ReactNode; tone: string }) { return <span className={`badge ${tone}`}>{children}</span> }
