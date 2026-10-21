'use client'

import { useState } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  Bell,
  Box,
  BriefcaseBusiness,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Clock3,
  FileText,
  FolderKanban,
  Grid2X2,
  HardHat,
  LayoutDashboard,
  Menu,
  PackageCheck,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Truck,
  Users,
  X,
} from 'lucide-react'

const navItems = [
  { label: 'Home', icon: LayoutDashboard },
  { label: 'My tasks', icon: ClipboardCheck, count: '8' },
  { label: 'Projects & Sites', icon: FolderKanban },
  { label: 'Procurement', icon: BriefcaseBusiness, count: '3' },
  { label: 'Inventory & Stores', icon: Box },
  { label: 'Business Development', icon: Grid2X2 },
  { label: 'People & Administration', icon: Users },
  { label: 'Logistics & Assets', icon: Truck },
  { label: 'HSE & Incidents', icon: ShieldCheck, count: '2' },
  { label: 'Documents', icon: FileText },
]

const tasks = [
  { title: 'Review purchase request PR-0248', meta: 'Procurement · Office supplies', due: 'Due today', tone: 'urgent', icon: BriefcaseBusiness },
  { title: 'Accept site diary · Lekki Residence', meta: 'Projects & Sites · 18 Oct 2026', due: 'Due today', tone: 'amber', icon: HardHat },
  { title: 'Confirm vehicle maintenance', meta: 'Logistics · Toyota Hilux FV-04', due: 'Due tomorrow', tone: 'neutral', icon: Truck },
  { title: 'Close corrective action HSE-011', meta: 'HSE · Lekki Residence', due: '24 Oct 2026', tone: 'neutral', icon: ShieldCheck },
]

const activity = [
  { text: 'Site diary submitted for review', detail: 'Lekki Residence · By A. Okafor', time: '18 min ago', color: 'green' },
  { text: 'Delivery partially received', detail: 'PO-0109 · Dangote Cement', time: '1 hr ago', color: 'orange' },
  { text: 'New tender opportunity added', detail: 'Ikoyi Office Fit-out', time: '3 hrs ago', color: 'blue' },
]

export default function Page() {
  const [activeNav, setActiveNav] = useState('Home')
  const [mobileNav, setMobileNav] = useState(false)
  const [showQuickCreate, setShowQuickCreate] = useState(false)
  const [showNotifications, setShowNotifications] = useState(false)
  const [showProfile, setShowProfile] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [search, setSearch] = useState('')

  const notify = (message: string) => {
    setFeedback(message)
    window.setTimeout(() => setFeedback(''), 2600)
  }

  const openModule = (label: string) => {
    setActiveNav(label)
    setMobileNav(false)
    notify(`${label} workspace opened`)
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`}>
        <div className="brand-row">
          <img className="brand-logo" src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/frontera%20logo-M14hZ0xwC4tq7uSd7xRaVHAN1caMEn.png" alt="Frontera Verde" />
          <button className="icon-button mobile-close" onClick={() => setMobileNav(false)} aria-label="Close navigation"><X /></button>
        </div>

        <div className="workspace-switcher">
          <div className="workspace-avatar">FV</div>
          <div><span>Workspace</span><strong>Company operations</strong></div>
          <ChevronDown />
        </div>

        <nav className="nav-list" aria-label="Main navigation">
          <p className="nav-label">Workspace</p>
          {navItems.slice(0, 2).map((item) => <NavItem key={item.label} item={item} active={activeNav === item.label} onClick={() => openModule(item.label)} />)}
          <p className="nav-label nav-label-spaced">Modules</p>
          {navItems.slice(2).map((item) => <NavItem key={item.label} item={item} active={activeNav === item.label} onClick={() => openModule(item.label)} />)}
        </nav>

        <div className="sidebar-bottom">
          <button className="nav-item"><Settings2 /> <span>System administration</span></button>
          <div className="storage-card"><div className="storage-head"><span>Document storage</span><span>18%</span></div><div className="storage-bar"><span /></div><p>1.8 GB of 10 GB used</p></div>
          <div className="profile-row"><div className="profile-avatar">AO</div><div><strong>Goksel Korkut</strong><span>COO / CFO</span></div><ChevronDown /></div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <button className="icon-button menu-trigger" onClick={() => setMobileNav(true)} aria-label="Open navigation"><Menu /></button>
          <div className="breadcrumbs"><span>Workspace</span><span>/</span><strong>{activeNav}</strong></div>
          <div className="topbar-actions">
            <label className="search-box"><Search /><input placeholder="Search records..." aria-label="Search records" value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && search.trim()) notify(`Searching records for “${search.trim()}”`) }} /><kbd>⌘ K</kbd></label>
            <button className="icon-button notification-button" aria-label="Notifications" onClick={() => setShowNotifications((value) => !value)}><Bell /><i /></button>
            <button className="top-avatar" onClick={() => setShowProfile((value) => !value)}>GK</button>
          </div>
        </header>

        <div className="page-content">
          <section className="welcome-row">
            <div><p className="eyebrow">Tuesday, 21 October 2026</p><h1>Good morning, Goksel <span>✦</span></h1><p className="subheading">Here&apos;s what needs your attention today.</p></div>
            <div className="welcome-actions"><button className="secondary-button" onClick={() => notify('Showing this week’s operational view')}><CalendarDays /> This week <ChevronDown /></button><button className="primary-button" onClick={() => setShowQuickCreate(true)}><Plus /> Quick create</button></div>
          </section>

          <section className="metric-grid" aria-label="Operational summary">
            <MetricCard label="My open tasks" value="8" detail="3 due today" icon={ClipboardCheck} tone="green" />
            <MetricCard label="Awaiting my action" value="5" detail="2 high priority" icon={Clock3} tone="orange" />
            <MetricCard label="Active projects" value="6" detail="1 at risk" icon={FolderKanban} tone="blue" />
            <MetricCard label="Open incidents" value="2" detail="No critical issues" icon={ShieldCheck} tone="purple" />
          </section>

          <div className="dashboard-grid">
            <section className="panel tasks-panel"><PanelHeader title="My tasks" link="View all tasks" onAction={() => openModule('My tasks')} /><div className="task-list">{tasks.map((task) => <TaskRow key={task.title} task={task} onOpen={() => notify(`${task.title} opened`)} />)}</div><button className="panel-footer-link" onClick={() => openModule('My tasks')}>Open task centre <ArrowUpRight /></button></section>
            <section className="panel action-panel"><PanelHeader title="Needs your attention" link="View queue" onAction={() => notify('Action queue opened')} /><div className="attention-card attention-orange"><div className="attention-icon"><AlertTriangle /></div><div><strong>2 requests awaiting approval</strong><p>Procurement requests are ready for your review.</p><button onClick={() => openModule('Procurement')}>Review requests <ArrowUpRight /></button></div></div><div className="attention-card attention-blue"><div className="attention-icon"><FileText /></div><div><strong>3 documents to review</strong><p>Policies and project records need an acknowledgement.</p><button onClick={() => openModule('Documents')}>Open documents <ArrowUpRight /></button></div></div></section>
          </div>

          <div className="dashboard-grid lower-grid">
            <section className="panel projects-panel"><PanelHeader title="Project pulse" link="All projects" onAction={() => openModule('Projects & Sites')} /><div className="project-table"><div className="table-head"><span>Project</span><span>Stage</span><span>Progress</span></div><ProjectRow name="Lekki Residence" code="PRJ-0024" stage="Execution" progress="72%" color="green" /><ProjectRow name="Ikoyi Office Fit-out" code="PRJ-0027" stage="Mobilisation" progress="28%" color="blue" /><ProjectRow name="Abuja Clinic Renovation" code="PRJ-0019" stage="Handover" progress="91%" color="purple" /></div></section>
            <section className="panel activity-panel"><PanelHeader title="Recent activity" link="Activity log" onAction={() => notify('Activity log opened')} /><div className="activity-list">{activity.map((item) => <div className="activity-row" key={item.text}><span className={`activity-dot ${item.color}`} /><div><strong>{item.text}</strong><p>{item.detail}</p></div><time>{item.time}</time></div>)}</div></section>
          </div>
        </div>
      </main>

      {showQuickCreate && <div className="modal-backdrop" onClick={() => setShowQuickCreate(false)}><div className="quick-modal" onClick={(event) => event.stopPropagation()}><div className="modal-header"><div><p className="eyebrow">Create a record</p><h2>What would you like to add?</h2></div><button className="icon-button" onClick={() => setShowQuickCreate(false)} aria-label="Close"><X /></button></div><div className="create-options"><CreateOption icon={BriefcaseBusiness} label="Purchase request" detail="Start a procurement workflow" onClick={() => { setShowQuickCreate(false); openModule('Procurement'); notify('Purchase request draft created') }} /><CreateOption icon={HardHat} label="Site report" detail="Record today&apos;s site activity" onClick={() => { setShowQuickCreate(false); openModule('Projects & Sites'); notify('Site report draft created') }} /><CreateOption icon={FileText} label="Document" detail="Upload and link a file" onClick={() => { setShowQuickCreate(false); openModule('Documents'); notify('Document upload started') }} /><CreateOption icon={ClipboardCheck} label="Task" detail="Assign a follow-up action" onClick={() => { setShowQuickCreate(false); openModule('My tasks'); notify('Task draft created') }} /></div></div></div>}
      {showNotifications && <div className="popover-card notifications-popover"><strong>Notifications</strong><p>3 updates need your attention.</p><button onClick={() => { setShowNotifications(false); openModule('My tasks') }}>View task updates <ArrowUpRight /></button></div>}
      {showProfile && <div className="popover-card profile-popover"><strong>Goksel Korkut</strong><span>COO / CFO</span><button onClick={() => { setShowProfile(false); notify('Profile settings opened') }}>Profile settings <ArrowUpRight /></button></div>}
      {feedback && <div className="feedback-toast" role="status">{feedback}</div>}
    </div>
  )
}

function NavItem({ item, active, onClick }: { item: typeof navItems[number]; active: boolean; onClick: () => void }) { const Icon = item.icon; return <button className={`nav-item ${active ? 'active' : ''}`} onClick={onClick}><Icon /><span>{item.label}</span>{item.count && <b>{item.count}</b>}</button> }
function MetricCard({ label, value, detail, icon: Icon, tone }: { label: string; value: string; detail: string; icon: typeof ClipboardCheck; tone: string }) { return <div className="metric-card"><div className={`metric-icon ${tone}`}><Icon /></div><div><span>{label}</span><strong>{value}</strong><small>{detail}</small></div></div> }
function PanelHeader({ title, link, onAction }: { title: string; link: string; onAction: () => void }) { return <div className="panel-header"><h2>{title}</h2><button onClick={onAction}>{link} <ArrowUpRight /></button></div> }
function TaskRow({ task, onOpen }: { task: typeof tasks[number]; onOpen: () => void }) { const Icon = task.icon; return <div className="task-row"><div className={`task-icon ${task.tone}`}><Icon /></div><div className="task-copy"><strong>{task.title}</strong><span>{task.meta}</span></div><div className={`task-due ${task.tone}`}>{task.due}</div><button className="row-arrow" aria-label={`Open ${task.title}`} onClick={onOpen}><ArrowUpRight /></button></div> }
function ProjectRow({ name, code, stage, progress, color }: { name: string; code: string; stage: string; progress: string; color: string }) { return <div className="project-row"><div><strong>{name}</strong><span>{code}</span></div><Badge tone={color}>{stage}</Badge><div className="progress-cell"><div className="progress-track"><span className={color} style={{ width: progress }} /></div><small>{progress}</small></div></div> }
function Badge({ children, tone }: { children: React.ReactNode; tone: string }) { return <span className={`badge ${tone}`}>{children}</span> }
function CreateOption({ icon: Icon, label, detail, onClick }: { icon: typeof ClipboardCheck; label: string; detail: string; onClick: () => void }) { return <button className="create-option" onClick={onClick}><span><Icon /></span><div><strong>{label}</strong><small>{detail}</small></div><ArrowUpRight /></button> }
