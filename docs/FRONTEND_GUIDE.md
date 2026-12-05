# Traview frontend guide (for contributors)

Stack: React 19 + TypeScript + Vite + Tailwind v4 + React Router 7 + TanStack Query 5 + sonner toasts + lucide-react icons + recharts + date-fns. Path alias `@/` = `apps/web/src`.

## Golden rules
1. **Use the shared kit** — `@/components/ui` (Button, Input, Select, Textarea, Field, Checkbox, Card/CardHeader/CardBody, PageHeader, DetailList, StatCard, Badge, HealthBadge, SeverityBadge, StatusBadge, Money, Metric, DataTable, Pagination, Tabs, Segmented, Modal, Drawer, ConfirmDialog, Menu/MenuItem, Avatar, Alert, EmptyState, Loading, ErrorState, SectionTitle, Divider, IconButton, cx). Don't create new generic primitives; put page-specific components next to your page.
2. **Data**: `useApi(path, query)` for GETs (react-query; key = `[path, query]`), `useAction(fn, { success, invalidate: ['/bookings', ...], onSuccess })` for writes (toasts server errors automatically). Raw helpers: `get/post/patch/put/del/download/openDocument/idempotencyKey` from `@/lib/api`. `useMembers()` gives assignee names. `useCan()('finance.view')` for permission checks; hide actions the user can't perform.
3. **Money**: API returns decimal **strings**. Display with `<Money value currency />` or `money(v, ccy)` from `@/lib/format`. Never do float arithmetic for anything you send back other than simple form inputs. Reporting currency: `useAuth(s => s.me?.agency?.reportingCurrency)`.
4. **Dates**: `fmtDate`, `fmtDateTime`, `relative`, `toDateInput`, `toDateTimeInput` from `@/lib/format`. Send ISO strings (`new Date(x).toISOString()`) or `yyyy-mm-dd`.
5. **Honesty**: never claim success before the server confirms; show "Not calculable" when the API says profit can't be calculated (`expectedGrossProfit === null`); communications show QUEUED/SENT/DELIVERED/FAILED exactly as returned — never "read" unless status is READ.
6. **Layout**: pages render inside `AppShell` (sidebar + top bar already present). Start every page with `<PageHeader title description actions />`. Content in `Card`s. Responsive: grids collapse on mobile (`grid gap-4 lg:grid-cols-3`), tables scroll horizontally (DataTable does this). Desktop is the primary experience.
7. **Tone**: professional business app for Nigerian travel agencies. Plain language, no jargon (no "debit/credit" in UI). Empty states should guide the user to the next action.
8. Every page file must `export default` its component. Run `npx tsc --noEmit` in `apps/web` and fix all errors in your files before finishing.

## Shared domain components (already built — reuse them)
- `@/components/pickers`: `CustomerPicker({value,onChange})` (search + quick create w/ duplicate detection), `QuickCustomerModal`, `MemberSelect({value,onChange})`, `MoneyInput({amount,currency,fxRate,onChange})` (asks for FX rate when currency ≠ reporting), `SupplierSelect`.
- `@/components/finance-dialogs`: `RecordPaymentModal({open,onClose,customer?,bookingId?,invoiceId?,defaultCurrency?})`, `CreateInvoiceModal({open,onClose,customer?,booking?:{id,currency,fxRate,reference,title,uninvoiced?}})`, `SupplierCostModal({open,onClose,bookingId?,defaultCurrency?,bill?})` (bill → confirm/adjust), `PaySupplierModal({open,onClose,bill})`, `ExpenseModal({open,onClose,bookingId?})`, `RefundRequestModal({open,onClose,customerId,bookingId?,paymentId?})`, `EXPENSE_CATEGORIES`.
- `@/components/documents`: `UploadDocumentModal({open,onClose,customerId?,bookingId?,checklistItemId?,replacesId?,defaultCategory?})`, `DocumentList({docs})`, `DOC_CATEGORIES`, `docCategoryLabel`.
- `@/components/IssueDrawer`: `IssueDrawer({issueId,onClose})` — full issue resolution UI; `issueActionLink(issue)`.

## API
Base `/api` (Vite proxies to http://localhost:4000). The NestJS controllers in `apps/api/src/modules/**` are the source of truth for routes, request schemas (zod) and response shapes — read them. Swagger: http://localhost:4000/api/docs.
To inspect real data: `curl -s -X POST localhost:4000/api/auth/login -H 'Content-Type: application/json' -d '{"email":"demo@traview.app","password":"Demo@12345"}'` → use `accessToken` as `Authorization: Bearer …`.

Key endpoints:
- Control Centre: `GET /dashboard?assignedToId&serviceType&from&to&branchId`, `GET /issues?status&severity&category&assignedToId&serviceType&branchId` (sorted by `priority`; each has `assignee`, `overdue`, `booking`), `PATCH /issues/:id`, `POST /issues/:id/task`, `POST /issues/refresh`, `GET /issues/rules`.
- Customers: `GET /customers?q&page`, `GET /customers/:id` (360° profile: bookings, invoices, payments, documents, communications, interactions, tasks, issues, summary), `POST /customers` (409 `{code:'POSSIBLE_DUPLICATE', duplicates}` unless `force`), `PATCH`, `POST /customers/:id/interactions`, `POST /customers/check-duplicates`.
- Enquiries: `GET /enquiries?stage&source&open&q`, `POST`, `PATCH /enquiries/:id` (stage, lostReason…), `GET /enquiries/:id`.
- Quotations: `GET/POST /quotations`, `GET/PATCH /quotations/:id`, `POST /quotations/:id/send|accept|reject|convert`.
- Bookings: `GET /bookings?serviceType&healthState&paymentStatus&serviceStatus&assignedToId&q&sort=departure|health&departureFrom&departureTo&page`, `GET /bookings/workflows`, `POST /bookings`, `GET /bookings/:id` (includes `finance` summary, `financeRecords`, `workflow`, `closure`, `issues`, `events`, `tasks`, `documents`, `communications`, `users`), `PATCH /bookings/:id`, `PUT /bookings/:id/travellers`, `PATCH /bookings/:id/flight|visa|tour`, `POST /bookings/:id/stage {stage,note,force}`, `POST /bookings/:id/visa/decision`, `POST|PATCH /bookings/:id/checklist[/:itemId]`, `POST /bookings/:id/checklist/apply-template`, `POST /bookings/:id/cancel|close|reopen|activate|notes|evaluate`, `GET /bookings/:id/closure-check`.
- Trips `/trips`, tour packages `/tour-packages`, visa templates `/visa-templates`.
- Finance: `/invoices`, `/invoices/:id/issue|void|credit-notes|payment-link`, `/invoices/from-booking/:bookingId`, `/payments` (+ `/:id/allocate`, `/allocations/:id` DELETE, `/:id/reverse`), `/refunds` (+ approve/reject/pay), `/suppliers`, `/supplier-bills` (+ confirm/void/payments), `/supplier-bills/payments/:id/reverse`, `/expenses` (+ reverse), `GET /finance/overview`, `GET /finance/journal`.
- Documents: `GET /documents`, `POST /documents` (multipart), `GET /documents/:id/url`, `DELETE`, `POST /documents/generate/:kind/:id` (kind = invoice|receipt|quotation|confirmation → returns `{document,url}`).
- Communications: `GET /communications?customerId&bookingId`, `POST /communications` (compose), `POST /communications/trigger/:event`, `POST /communications/:id/retry`, `GET/PUT /communications/templates`, `GET /communications/events`.
- Tasks `/tasks?scope=mine|all&status&overdue`, team `/team/members|invitations|roles`, reports `/reports`, `/reports/:key?from&to&format=csv`, audit `/audit`, agency `/agency`, `/agency/settings`, `/agency/logo`, `/agency/payment-provider`, `/agency/branches`, `/agency/support-access`, billing `/billing`, `/billing/checkout|verify|cancel`, platform `/platform/*`, auth `/auth/*`.

## Business vocabulary
- Booking status dimensions (separate!): `lifecycleStatus`, `serviceStatus` (workflow stage key; labels from `workflow.stages`), `paymentStatus`, `supplierStatus`, `documentationStatus`, `communicationStatus`, plus derived `healthState` (HEALTHY / ATTENTION / AT_RISK / BLOCKED).
- Issue: severity CRITICAL/HIGH/MEDIUM/LOW, category OPERATIONAL/REVENUE, status OPEN/IN_PROGRESS/SNOOZED/RESOLVED/AUTO_RESOLVED.
- Finance summary fields: see `apps/api/src/modules/finance/summary.ts` (`FinancialSummary`). `profitStatus`: NOT_CALCULABLE | ESTIMATED | EXPECTED | REALISED.
