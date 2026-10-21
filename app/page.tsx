'use client'

import { useState } from 'react'
import {
  AlertTriangle, ArrowUpRight, Bell, Box, BriefcaseBusiness, CalendarDays, CheckCircle2,
  ChevronDown, ClipboardCheck, Clock3, FileText, FolderKanban, Grid2X2, HardHat, LayoutDashboard,
  Menu, PackageCheck, Plus, Search, Settings2, ShieldCheck, Truck, Users, X, Send, Filter,
  MoreHorizontal, Upload, UserPlus, MapPin, Wrench, CircleDot, Check, Download,
} from 'lucide-react'

const navItems = [
  { label: 'Home', icon: LayoutDashboard }, { label: 'My tasks', icon: ClipboardCheck, count: '8' },
  { label: 'Projects & Sites', icon: FolderKanban }, { label: 'Procurement', icon: BriefcaseBusiness, count: '3' },
  { label: 'Inventory & Stores', icon: Box }, { label: 'Business Development', icon: Grid2X2 },
  { label: 'People & Administration', icon: Users }, { label: 'Logistics & Assets', icon: Truck },
  { label: 'HSE & Incidents', icon: ShieldCheck, count: '2' }, { label: 'Documents', icon: FileText },
]

type RecordItem = { title: string; subtitle: string; status: string; meta: string; tone: string }
const records: Record<string, RecordItem[]> = {
  'Projects & Sites': [
    { title: 'Lekki Residence', subtitle: 'PRJ-0024 · Residential construction', status: 'Execution', meta: '72% complete · Site lead A. Okafor', tone: 'green' },
    { title: 'Ikoyi Office Fit-out', subtitle: 'PRJ-0027 · Commercial interiors', status: 'Mobilisation', meta: '28% complete · Due 14 Nov 2026', tone: 'blue' },
    { title: 'Abuja Clinic Renovation', subtitle: 'PRJ-0019 · Healthcare', status: 'Handover', meta: '91% complete · 3 open actions', tone: 'purple' },
  ],
  Procurement: [
    { title: 'PR-0248 · Office supplies', subtitle: 'Purchase request · Goksel Korkut', status: 'Awaiting approval', meta: '₦485,000 · Due today', tone: 'orange' },
    { title: 'PO-0109 · Dangote Cement', subtitle: 'Purchase order · Lekki Residence', status: 'Partially received', meta: '₦2,840,000 · 18 Oct 2026', tone: 'blue' },
    { title: 'RFQ-0081 · HVAC equipment', subtitle: 'Request for quotation · 4 suppliers', status: 'Open', meta: 'Closes 25 Oct 2026', tone: 'green' },
  ],
  'Inventory & Stores': [
    { title: 'Cement · 50kg bags', subtitle: 'SKU-0012 · Lekki Stores', status: 'In stock', meta: '842 units · Reorder at 200', tone: 'green' },
    { title: 'Safety helmets', subtitle: 'SKU-0048 · Central Stores', status: 'Low stock', meta: '18 units · Reorder now', tone: 'orange' },
    { title: 'Copper cable 4mm', subtitle: 'SKU-0087 · Ikoyi Stores', status: 'Reserved', meta: '124m · Project PRJ-0027', tone: 'blue' },
  ],
  'Business Development': [
    { title: 'Ikoyi Office Fit-out', subtitle: 'Tender opportunity · Commercial', status: 'Tendering', meta: '₦68,000,000 · Closes 02 Nov', tone: 'blue' },
    { title: 'Riverside Estate Phase 2', subtitle: 'Lead · Residential', status: 'Qualification', meta: '₦120,000,000 · Next meeting 24 Oct', tone: 'purple' },
    { title: 'Abuja Medical Centre', subtitle: 'Proposal · Healthcare', status: 'Submitted', meta: '₦42,500,000 · Awaiting response', tone: 'green' },
  ],
  'People & Administration': [
    { title: 'Amina Okafor', subtitle: 'Site Lead · Projects', status: 'Active', meta: 'Lekki Residence · Joined 12 Mar 2023', tone: 'green' },
    { title: 'Chinedu Eze', subtitle: 'Procurement Officer', status: 'On leave', meta: 'Returns 27 Oct 2026', tone: 'orange' },
    { title: 'Bola Yusuf', subtitle: 'Quantity Surveyor', status: 'Active', meta: 'Commercial · Joined 08 Jul 2024', tone: 'blue' },
  ],
  'Logistics & Assets': [
    { title: 'Toyota Hilux · FV-04', subtitle: 'Vehicle · Lekki fleet', status: 'Maintenance due', meta: 'Service due 23 Oct · 68,420 km', tone: 'orange' },
    { title: 'Tower crane · CR-02', subtitle: 'Plant equipment · Ikoyi', status: 'Operational', meta: 'Next inspection 01 Nov', tone: 'green' },
    { title: 'Delivery · PO-0109', subtitle: 'Inbound shipment · Lekki Residence', status: 'In transit', meta: 'ETA 22 Oct · 60% received', tone: 'blue' },
  ],
  'HSE & Incidents': [
    { title: 'HSE-011 · Unsafe access route', subtitle: 'Corrective action · Lekki Residence', status: 'Open', meta: 'High priority · Due 24 Oct 2026', tone: 'orange' },
    { title: 'HSE-010 · Minor hand injury', subtitle: 'Incident report · Ikoyi Office', status: 'Under review', meta: 'Reported 17 Oct · No lost time', tone: 'blue' },
    { title: 'Toolbox talk · Working at height', subtitle: 'Safety briefing · All sites', status: 'Scheduled', meta: '24 Oct 2026 · 08:00', tone: 'green' },
  ],
  Documents: [
    { title: 'HSE Policy 2026.pdf', subtitle: 'Policy · Company-wide', status: 'Acknowledgement pending', meta: 'Version 3.1 · Updated 18 Oct', tone: 'orange' },
    { title: 'Lekki Residence site diary', subtitle: 'Project record · PRJ-0024', status: 'For review', meta: 'Submitted by A. Okafor · 18 Oct', tone: 'blue' },
    { title: 'Vendor agreement · Dangote', subtitle: 'Contract · Procurement', status: 'Approved', meta: 'Expires 30 Jun 2027', tone: 'green' },
  ],
}

export default function Page() {
  const [activeNav, setActiveNav] = useState('Home')
  const [mobileNav, setMobileNav] = useState(false)
  const [showQuickCreate, setShowQuickCreate] = useState(false)
  const [showNotifications, setShowNotifications] = useState(false)
  const [showProfile, setShowProfile] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [search, setSearch] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [filter, setFilter] = useState('All')
  const [selectedRecord, setSelectedRecord] = useState<RecordItem | null>(null)

  const notify = (message: string) => { setFeedback(message); window.setTimeout(() => setFeedback(''), 2600) }
  const openModule = (label: string) => { setActiveNav(label); setMobileNav(false); setShowForm(false); setSelectedRecord(null); setFilter('All'); notify(`${label} workspace opened`) }
  const moduleRecords = records[activeNav] ?? []

  return <div className="app-shell">
    <aside className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`}>
      <div className="brand-row"><img className="brand-logo" src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/frontera%20logo-M14hZ0xwC4tq7uSd7xRaVHAN1caMEn.png" alt="Frontera Verde" /><button className="icon-button mobile-close" onClick={() => setMobileNav(false)} aria-label="Close navigation"><X /></button></div>
      <div className="workspace-switcher"><div className="workspace-avatar">FV</div><div><span>Workspace</span><strong>Company operations</strong></div><ChevronDown /></div>
      <nav className="nav-list" aria-label="Main navigation"><p className="nav-label">Workspace</p>{navItems.slice(0, 2).map(item => <NavItem key={item.label} item={item} active={activeNav === item.label} onClick={() => openModule(item.label)} />)}<p className="nav-label nav-label-spaced">Modules</p>{navItems.slice(2).map(item => <NavItem key={item.label} item={item} active={activeNav === item.label} onClick={() => openModule(item.label)} />)}</nav>
      <div className="sidebar-bottom"><button className="nav-item" onClick={() => notify('System administration opened')}><Settings2 /><span>System administration</span></button><div className="storage-card"><div className="storage-head"><span>Document storage</span><span>18%</span></div><div className="storage-bar"><span /></div><p>1.8 GB of 10 GB used</p></div><div className="profile-row"><div className="profile-avatar">GK</div><div><strong>Goksel Korkut</strong><span>COO / CFO</span></div><ChevronDown /></div></div>
    </aside>
    <main className="main-content">
      <header className="topbar"><button className="icon-button menu-trigger" onClick={() => setMobileNav(true)} aria-label="Open navigation"><Menu /></button><div className="breadcrumbs"><span>Workspace</span><span>/</span><strong>{activeNav}</strong></div><div className="topbar-actions"><label className="search-box"><Search /><input placeholder="Search records..." aria-label="Search records" value={search} onChange={e => setSearch(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && search.trim()) notify(`Search complete: ${search.trim()}`) }} /><kbd>⌘ K</kbd></label><button className="icon-button notification-button" aria-label="Notifications" onClick={() => setShowNotifications(v => !v)}><Bell /><i /></button><button className="top-avatar" onClick={() => setShowProfile(v => !v)}>GK</button></div></header>
      {activeNav === 'Home' ? <Home onOpen={openModule} onCreate={() => setShowQuickCreate(true)} notify={notify} /> : <ModuleWorkspace label={activeNav} items={moduleRecords} filter={filter} setFilter={setFilter} showForm={showForm} setShowForm={setShowForm} selectedRecord={selectedRecord} setSelectedRecord={setSelectedRecord} notify={notify} />}
    </main>
    {showQuickCreate && <div className="modal-backdrop" onClick={() => setShowQuickCreate(false)}><div className="quick-modal" onClick={e => e.stopPropagation()}><div className="modal-header"><div><p className="eyebrow">Create a record</p><h2>What would you like to add?</h2></div><button className="icon-button" onClick={() => setShowQuickCreate(false)} aria-label="Close"><X /></button></div><div className="create-options"><CreateOption icon={BriefcaseBusiness} label="Purchase request" detail="Start a procurement workflow" onClick={() => { setShowQuickCreate(false); openModule('Procurement'); setShowForm(true) }} /><CreateOption icon={HardHat} label="Site report" detail="Record today&apos;s site activity" onClick={() => { setShowQuickCreate(false); openModule('Projects & Sites'); setShowForm(true) }} /><CreateOption icon={FileText} label="Document" detail="Upload and link a file" onClick={() => { setShowQuickCreate(false); openModule('Documents'); setShowForm(true) }} /><CreateOption icon={ClipboardCheck} label="Task" detail="Assign a follow-up action" onClick={() => { setShowQuickCreate(false); openModule('My tasks'); setShowForm(true) }} /></div></div></div>}
    {showNotifications && <div className="popover-card notifications-popover"><strong>Notifications</strong><p>3 updates need your attention.</p><button onClick={() => { setShowNotifications(false); openModule('My tasks') }}>View task updates <ArrowUpRight /></button></div>}
    {showProfile && <div className="popover-card profile-popover"><strong>Goksel Korkut</strong><span>COO / CFO</span><button onClick={() => { setShowProfile(false); notify('Profile settings opened') }}>Profile settings <ArrowUpRight /></button></div>}
    {feedback && <div className="feedback-toast" role="status">{feedback}</div>}
  </div>
}

function Home({ onOpen, onCreate, notify }: { onOpen: (s: string) => void; onCreate: () => void; notify: (s: string) => void }) { return <div className="page-content"><section className="welcome-row"><div><p className="eyebrow">Tuesday, 21 October 2026</p><h1>Good morning, Goksel <span>✦</span></h1><p className="subheading">Here&apos;s what needs your attention today.</p></div><div className="welcome-actions"><button className="secondary-button" onClick={() => notify('Showing this week’s operational view')}><CalendarDays /> This week <ChevronDown /></button><button className="primary-button" onClick={onCreate}><Plus /> Quick create</button></div></section><section className="metric-grid"><MetricCard label="My open tasks" value="8" detail="3 due today" icon={ClipboardCheck} tone="green" /><MetricCard label="Awaiting my action" value="5" detail="2 high priority" icon={Clock3} tone="orange" /><MetricCard label="Active projects" value="6" detail="1 at risk" icon={FolderKanban} tone="blue" /><MetricCard label="Open incidents" value="2" detail="No critical issues" icon={ShieldCheck} tone="purple" /></section><div className="dashboard-grid"><section className="panel tasks-panel"><PanelHeader title="My tasks" link="View all tasks" onAction={() => onOpen('My tasks')} />{['Review purchase request PR-0248','Accept site diary · Lekki Residence','Confirm vehicle maintenance','Close corrective action HSE-011'].map((t, i) => <div className="task-row" key={t}><div className={`task-icon ${i === 0 ? 'urgent' : 'neutral'}`}><ClipboardCheck /></div><div className="task-copy"><strong>{t}</strong><span>{i === 0 ? 'Procurement · Office supplies' : 'Operations · 21 Oct 2026'}</span></div><div className="task-due neutral">Due today</div><button className="row-arrow" onClick={() => notify(`${t} opened`)} aria-label={`Open ${t}`}><ArrowUpRight /></button></div>)}<button className="panel-footer-link" onClick={() => onOpen('My tasks')}>Open task centre <ArrowUpRight /></button></section><section className="panel action-panel"><PanelHeader title="Needs your attention" link="View queue" onAction={() => onOpen('Procurement')} /><div className="attention-card attention-orange"><div className="attention-icon"><AlertTriangle /></div><div><strong>2 requests awaiting approval</strong><p>Procurement requests are ready for your review.</p><button onClick={() => onOpen('Procurement')}>Review requests <ArrowUpRight /></button></div></div><div className="attention-card attention-blue"><div className="attention-icon"><FileText /></div><div><strong>3 documents to review</strong><p>Policies and project records need acknowledgement.</p><button onClick={() => onOpen('Documents')}>Open documents <ArrowUpRight /></button></div></div></section></div><div className="dashboard-grid lower-grid"><section className="panel projects-panel"><PanelHeader title="Project pulse" link="All projects" onAction={() => onOpen('Projects & Sites')} />{records['Projects & Sites'].map(x => <div className="project-row" key={x.title}><div><strong>{x.title}</strong><span>{x.subtitle.split(' · ')[0]}</span></div><Badge tone={x.tone}>{x.status}</Badge><div className="progress-cell"><div className="progress-track"><span className={x.tone} style={{ width: x.title === 'Lekki Residence' ? '72%' : x.title.startsWith('Ikoyi') ? '28%' : '91%' }} /></div><small>{x.title === 'Lekki Residence' ? '72%' : x.title.startsWith('Ikoyi') ? '28%' : '91%'}</small></div></div>)}</section><section className="panel activity-panel"><PanelHeader title="Recent activity" link="Activity log" onAction={() => notify('Activity log opened')} />{['Site diary submitted for review','Delivery partially received','New tender opportunity added'].map((x, i) => <div className="activity-row" key={x}><span className={`activity-dot ${i === 1 ? 'orange' : i === 2 ? 'blue' : 'green'}`} /><div><strong>{x}</strong><p>Operations · Goksel Korkut</p></div><time>{i + 1} hr ago</time></div>)}</section></div></div> }

function ModuleWorkspace({ label, items, filter, setFilter, showForm, setShowForm, selectedRecord, setSelectedRecord, notify }: { label: string; items: RecordItem[]; filter: string; setFilter: (s: string) => void; showForm: boolean; setShowForm: (b: boolean) => void; selectedRecord: RecordItem | null; setSelectedRecord: (r: RecordItem | null) => void; notify: (s: string) => void }) { const shown = filter === 'All' ? items : items.filter(x => x.status === filter); const filters = ['All', ...Array.from(new Set(items.map(x => x.status)))]; return <div className="module-page"><div className="module-hero"><div><p className="eyebrow">Workspace / Modules</p><h1>{label}</h1><p className="subheading">Manage {label.toLowerCase()} workflows, approvals, records and actions.</p></div><button className="primary-button" onClick={() => setShowForm(true)}><Plus /> New {label === 'HSE & Incidents' ? 'incident' : label === 'Documents' ? 'document' : 'record'}</button></div><div className="module-summary"><div><span>Total records</span><strong>{items.length + 8}</strong></div><div><span>Needs attention</span><strong>{items.filter(x => x.tone === 'orange').length + 1}</strong></div><div><span>Updated today</span><strong>{items.length}</strong></div><div><span>Owner</span><strong>Goksel Korkut</strong></div></div>{showForm && <WorkflowForm label={label} onCancel={() => setShowForm(false)} onSubmit={() => { setShowForm(false); notify(`${label} draft saved and workflow started`) }} />}{selectedRecord ? <RecordDetail record={selectedRecord} label={label} onBack={() => setSelectedRecord(null)} notify={notify} /> : <><div className="module-toolbar"><div className="filter-tabs">{filters.map(x => <button key={x} className={filter === x ? 'selected' : ''} onClick={() => setFilter(x)}>{x}</button>)}</div><button className="secondary-button" onClick={() => notify('Export prepared for download')}><Download /> Export</button></div><div className="record-grid">{shown.map(item => <article className="record-card" key={item.title} onClick={() => setSelectedRecord(item)}><div className="record-card-head"><div className={`record-icon ${item.tone}`}><CircleDot /></div><Badge tone={item.tone}>{item.status}</Badge><button className="icon-button" onClick={e => { e.stopPropagation(); notify('More actions opened') }} aria-label="More actions"><MoreHorizontal /></button></div><h3>{item.title}</h3><p>{item.subtitle}</p><div className="record-meta"><span>{item.meta}</span><ArrowUpRight /></div></article>)}</div>{shown.length === 0 && <div className="empty-state"><CheckCircle2 /><strong>No records in this view</strong><p>Try another filter or create a new record.</p></div>}</>}</div> }

function WorkflowForm({ label, onCancel, onSubmit }: { label: string; onCancel: () => void; onSubmit: () => void }) { return <div className="workflow-panel"><div className="workflow-head"><div><p className="eyebrow">New workflow</p><h2>Create {label === 'Documents' ? 'document' : 'record'}</h2></div><button className="icon-button" onClick={onCancel} aria-label="Close form"><X /></button></div><div className="form-grid"><label>Title<input placeholder={`Enter ${label.toLowerCase()} title`} /></label><label>Owner<select defaultValue="Goksel Korkut"><option>Goksel Korkut</option><option>Amina Okafor</option><option>Bola Yusuf</option></select></label><label className="wide">Description<textarea placeholder="Add context, notes or instructions" /></label><label className="wide">Attachment<div className="upload-field"><Upload /> Click to attach a file <span>Optional</span></div></label></div><div className="form-actions"><button className="secondary-button" onClick={onCancel}>Cancel</button><button className="primary-button" onClick={onSubmit}><Send /> Submit workflow</button></div></div> }
function RecordDetail({ record, label, onBack, notify }: { record: RecordItem; label: string; onBack: () => void; notify: (s: string) => void }) { return <div className="detail-panel"><button className="back-link" onClick={onBack}>← Back to {label}</button><div className="detail-head"><div><p className="eyebrow">{label} / Record</p><h2>{record.title}</h2><p>{record.subtitle}</p></div><Badge tone={record.tone}>{record.status}</Badge></div><div className="detail-columns"><div><h3>Workflow timeline</h3>{['Record created', 'Assigned to Goksel Korkut', 'Review pending', 'Completion'].map((x, i) => <div className="timeline-row" key={x}><span className={i < 2 ? 'done' : ''}>{i < 2 ? <Check /> : i + 1}</span><div><strong>{x}</strong><small>{i < 2 ? 'Completed · 21 Oct 2026' : 'Pending next action'}</small></div></div>)}</div><div className="detail-card"><h3>Record information</h3><p><strong>Owner</strong> Goksel Korkut</p><p><strong>Last updated</strong> Today, 09:42</p><p><strong>Next action</strong> Review and approve</p><div className="detail-actions"><button className="secondary-button" onClick={() => notify('Record assigned to a teammate')}><UserPlus /> Assign</button><button className="primary-button" onClick={() => notify('Record approved and workflow advanced')}><CheckCircle2 /> Approve</button></div></div></div></div> }

function NavItem({ item, active, onClick }: { item: typeof navItems[number]; active: boolean; onClick: () => void }) { const Icon = item.icon; return <button className={`nav-item ${active ? 'active' : ''}`} onClick={onClick}><Icon /><span>{item.label}</span>{item.count && <b>{item.count}</b>}</button> }
function MetricCard({ label, value, detail, icon: Icon, tone }: { label: string; value: string; detail: string; icon: typeof ClipboardCheck; tone: string }) { return <div className="metric-card"><div className={`metric-icon ${tone}`}><Icon /></div><div><span>{label}</span><strong>{value}</strong><small>{detail}</small></div></div> }
function PanelHeader({ title, link, onAction }: { title: string; link: string; onAction: () => void }) { return <div className="panel-header"><h2>{title}</h2><button onClick={onAction}>{link} <ArrowUpRight /></button></div> }
function Badge({ children, tone }: { children: React.ReactNode; tone: string }) { return <span className={`badge ${tone}`}>{children}</span> }
function CreateOption({ icon: Icon, label, detail, onClick }: { icon: typeof ClipboardCheck; label: string; detail: string; onClick: () => void }) { return <button className="create-option" onClick={onClick}><span><Icon /></span><div><strong>{label}</strong><small>{detail}</small></div><ArrowUpRight /></button> }
