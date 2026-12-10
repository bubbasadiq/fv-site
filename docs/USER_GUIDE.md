# User guide

## Access

Only administrator-provisioned staff accounts can sign in. Self-service registration is disabled. Use your authorised work account at `/sign-in`; contact the system administrator if access is missing or needs to be removed.

## Navigation

The authenticated workspace has a sidebar of operational modules, a workspace home, and a search field. Dashboard summaries show live counts only for workflows available to your role and department scope. Many module pages still do not implement their named workflows; use only the live workflows described below for operational records.

## Projects register

Open **Projects & Construction → Projects** to view the projects in your authorised department scope. Staff with project management permission and membership in a department can create projects there. Project codes are unique within each department. Planned dates must be valid and the planned end cannot precede the planned start.

Project managers can update project details and move projects through Planning, Active, On hold, Completed, or Cancelled using the permitted lifecycle transitions. Project detail pages show the change and status audit history. Executives with project oversight can read across departments but cannot edit a project unless they are also a member of its department.

## Business Development leads and contacts

Open **Business Development → Leads and Contacts** to view up to the 200 most recently created leads in your authorised departments. A user with lead-management permission and department membership can create a lead with organisation, contact name, at least an email address or phone number, and an optional follow-up date and notes. Edit a lead to update its details or move it through the available New, Contacted, Qualified, and Disqualified transitions. The detail page shows before/after audit history. If another user has changed the lead, reload it before saving. Opportunities, tenders, and proposals remain unfinished; this register does not create them.

## Procurement

Open **Procurement** and choose a purchase request page to create a department-scoped request with quantity, unit, urgency, estimate, and required date. Requests move from Draft to Submitted; an authorized reviewer approves or rejects them and may include a decision note of up to 1,000 characters. Approved requests can be marked Ordered and Received. The requester cannot approve their own request. Each creation and transition, including any decision note, is recorded in the request's audit history. These status changes do not create or validate the separate purchase orders or goods receipts described below.

Open **Procurement → Vendor Register** to create and maintain supplier contacts for an assigned department. A supplier needs a name and at least an email or phone. Authorized procurement managers can edit or deactivate suppliers; the detail page shows before/after audit history. The register shows up to 200 suppliers.

Open **Procurement → Purchase Orders** to create an order linked to an approved requisition and an active supplier in the same department. Enter terms, the requisition currency, and one or more lines with whole-number quantities and prices. If this order and other active orders together exceed the requisition estimate, enter a justification. Submit the draft for a separate authorized approver to approve or reject; the order detail and creation audit show the estimate, justification and cumulative amount at creation. Rejected and cancelled orders do not count toward the active total. An older order without variance evidence may need to be cancelled and recreated before it can be submitted or approved. Invoice matching and finance handover are not yet supported. List and selection options are limited to 200 records; this is not yet a complete operational procurement workflow.

On an approved order, authorized procurement managers can add delivery references and expected dates. An expected delivery can be rescheduled, marked arrived with an actual date, or cancelled before arrival. Each change appears in the order audit. These arrival records do not record quantities, goods inspections, or receipts.

After a delivery is marked arrived, add a goods receipt on the order with its reference, date and accepted and rejected quantities for each applicable line. Rejected goods require a discrepancy reason and remain outstanding. Accepted quantities reduce the outstanding balance. A different authorized procurement approver in the department can correct, add or remove lines or reverse an entire receipt with a reason. The order audit retains the prior values. Reversed receipts remain visible and their accepted quantities return to the outstanding balance.

The approved-order invoice panel can register invoice numbers, dates, currency, totals and order-line quantities and prices. Differences in currency, price and cumulative accepted quantities are recalculated as holds when invoices or receipts change, and shown in order history. All invoices sharing an over-invoiced line are held. **Awaiting review is not a verified match or payment authorization.** Invoice correction, cancellation, documents, hold resolution, verification and Finance handover are not yet available; do not use this incomplete panel for operational payment processing.

## Finance and approvals

Open **Finance & Approvals** to submit a payment request with payee, invoice reference, amount, currency, and optional cost centre and due date. A different authorized finance approver must approve or reject it and can add an optional decision note, visible in the request's audit history; approved payments can then be marked Paid and Reconciled by users with the corresponding permissions. Finance-wide read access is explicitly permissioned and read-only; it does not permit changes without membership in the record's department.

## Fleet maintenance

Open **Logistics & Assets → Vehicle Maintenance** to create a work order with vehicle reference, maintenance type, odometer, optional estimate, and schedule. Work orders progress from Open to In progress and then Completed, or may be Cancelled. Vehicle compliance documents remain available on **Vehicles**.

## HR leave requests

Open **HR → Leave Requests** to submit a leave type and date range. Invalid date ranges are rejected. An authorized HR member other than the requester must approve or reject the request. Leave details are restricted to users with HR permission and department access.

## HSE incidents and corrective actions

Open **HSE & Incidents → Incidents and Hazards** to record incident date, severity, location, and immediate corrective action. Authorized HSE staff can move an incident through Open, Under review, Contained, and Closed; each step is audited.

## Generic records

The generic record workflow remains available for areas without a dedicated module workflow:

1. Open a module and choose **New record**.
2. Select one of your assigned departments, then enter a title and optional description.
3. Save the draft. The record is stored under the selected department.

Record access requires both the appropriate role permission and membership in the record's department. Users without a department assignment cannot view or create persisted operational records. Ask an administrator to assign a department; existing staff are not assigned automatically.

## Vehicle documents

The vehicle page supports viewing, uploading, replacing, and downloading vehicle documents within a selected assigned department. Uploads accept PDF, JPEG, PNG, or WEBP up to 10 MB. The server bounds multipart request size before parsing, and the API also checks department membership. The local database migration is applied; an account must still be explicitly assigned before these features can be used.

## Register pages

Most pages in Business Development, Procurement, Logistics, HR, HSE and Documents work the same way:

- **New** creates a record in one of your departments. Required fields are marked; optional ones say so.
- Open a record to see its details, files and history. **Edit** is available while the record is still in an editable status.
- Action buttons move a record through its statuses, for example Submit, Approve, Mark completed. You only see the actions your role allows.
- Approvals are never made by the person who created the record. Rejections, returns and cancellations need a note.
- Some fields link to other records, such as the vehicle on a driver or the employee on an onboarding checklist. Only records in the same department can be linked.
- Where files are allowed, **Attach file** accepts PDF, JPG, PNG or WEBP up to 10 MB.

## Inventory and stores

- **Stock overview** shows what is on hand in each store, what needs reordering and the stock value. Stores staff record deliveries with **Receive stock**.
- **Material requests** are raised by sites and approved by a project manager or operations lead. Stores then issue against the approved request, in full or in parts.
- **Stock issues** and **Stock transfers** record stock leaving a store or moving between stores. You cannot issue more than is in the store.
- **Stock counts** capture the system quantity when the count starts. Enter what you physically count, submit, and a second person posts the differences as adjustments.
- Stock records cannot be edited or deleted. Mistakes are corrected with a new movement or a count.

## Supplier invoices

On an approved purchase order, procurement registers the supplier's invoice. It is checked against the order price and the quantities actually received. An approver who did not register the invoice then verifies it, which sends a payment request to Finance automatically, or rejects it with a reason.

## Administration

Administrators see **Administration** in the sidebar.

- **Users**: create accounts with roles and departments. The temporary password is shown once; share it privately. Reset passwords, change roles and departments, and deactivate leavers. Deactivated people are signed out immediately.
- **Departments**: create and rename departments.
- **Roles**: see what each role can do.

Select your name at the bottom of the sidebar to change your own password.

## Sign out

Choose **Sign out** in the sidebar. The application ends the server session and returns to the sign-in page.

## Important

Other module pages do not yet implement their named workflows. Dashboard summaries are aggregate indicators, not authoritative business records; use the corresponding saved workflow for operational decisions. Dedicated workflows that rely on pending migrations must not be used against a database until those migrations have been deliberately deployed.
