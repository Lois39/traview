import { differenceInCalendarDays, parseISO } from 'date-fns';
import { ExternalLink, FileText, History, Lock, MoreHorizontal, RefreshCw, Search, Trash2, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { DOC_CATEGORIES, docCategoryLabel, UploadDocumentModal } from '@/components/documents';
import { del, openDocument } from '@/lib/api';
import { useCan } from '@/lib/auth';
import { fmtDate, fmtDateTime, personName } from '@/lib/format';
import { useAction, useApi, useMembers } from '@/lib/hooks';
import {
  Badge, Button, Card, ConfirmDialog, DataTable, Drawer, EmptyState, ErrorState, Field, IconButton, Input, Loading, Menu, MenuItem, PageHeader, Segmented, Select, type Column,
} from '@/components/ui';

function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

const open = (id: string) => openDocument(id).catch((e) => toast.error(e.message));

function ExpiryCell({ date }: { date?: string | null }) {
  if (!date) return <span className="text-faint">—</span>;
  const days = differenceInCalendarDays(parseISO(date), new Date());
  return (
    <div>
      <div className="text-body">{fmtDate(date)}</div>
      {days < 0 ? <Badge tone="bad">Expired</Badge>
        : days <= 30 ? <Badge tone="risk">{days === 0 ? 'Expires today' : `${days} day${days === 1 ? '' : 's'} left`}</Badge>
          : days <= 90 ? <Badge tone="warn">{days} days left</Badge> : null}
    </div>
  );
}

export default function DocumentsPage() {
  const can = useCan();
  const { nameOf } = useMembers();
  const [f, setF] = useState({ category: '', q: '', expiring: '' });
  const dq = useDebounced(f.q);
  const list = useApi<any[]>('/documents', { category: f.category || undefined, q: dq || undefined, expiringWithinDays: f.expiring || undefined }, { placeholderData: (p: any) => p });
  const [uploading, setUploading] = useState(false);
  const [replacing, setReplacing] = useState<any | null>(null);
  const [historyOf, setHistoryOf] = useState<any | null>(null);
  const [deleting, setDeleting] = useState<any | null>(null);
  const remove = useAction((id: string) => del(`/documents/${id}`), { success: 'Document deleted', invalidate: ['/documents', '/bookings', '/customers', '/issues'], onSuccess: () => setDeleting(null) });
  const manage = can('documents.manage');
  const filtered = !!(f.category || dq || f.expiring);

  const columns: Column<any>[] = [
    {
      key: 'name', header: 'Document', cell: (d) => (
        <div className="flex min-w-0 items-start gap-2.5">
          <FileText className="mt-0.5 size-4 shrink-0 text-faint" />
          <div className="min-w-0">
            <button type="button" onClick={() => open(d.id)} className="max-w-xs truncate text-left font-medium text-ink hover:text-brand-700 hover:underline">{d.name}</button>
            {d.description && <div className="max-w-xs truncate text-xs text-muted">{d.description}</div>}
            <div className="mt-0.5 flex flex-wrap gap-1">
              {d.version > 1 && <Badge tone="info">v{d.version}</Badge>}
              {d.isGenerated && <Badge tone="brand">Generated</Badge>}
            </div>
          </div>
        </div>
      ),
    },
    { key: 'category', header: 'Category', cell: (d) => docCategoryLabel(d.category) },
    { key: 'customer', header: 'Customer', cell: (d) => d.customer ? <Link to={`/customers/${d.customer.id}`} className="text-brand-700 hover:underline">{personName(d.customer)}</Link> : <span className="text-faint">—</span> },
    { key: 'booking', header: 'Booking', hideOnMobile: true, cell: (d) => d.booking ? <Link to={`/bookings/${d.booking.id}`} className="text-brand-700 hover:underline">{d.booking.reference}</Link> : <span className="text-faint">—</span> },
    { key: 'uploaded', header: 'Added', hideOnMobile: true, cell: (d) => <div><div className="text-body">{fmtDate(d.createdAt)}</div><div className="text-xs text-muted">{d.isGenerated ? 'by Traview' : nameOf(d.uploadedById)}</div></div> },
    { key: 'expiry', header: 'Expiry', cell: (d) => <ExpiryCell date={d.expiryDate} /> },
    {
      key: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', cell: (d) => (
        <div className="flex justify-end gap-1">
          <IconButton label={`Open ${d.name}`} onClick={() => open(d.id)}><ExternalLink className="size-4" /></IconButton>
          <Menu trigger={<IconButton label={`More actions for ${d.name}`}><MoreHorizontal className="size-4" /></IconButton>}>
            {manage && <MenuItem icon={<RefreshCw className="size-4" />} onClick={() => setReplacing(d)}>Upload new version</MenuItem>}
            <MenuItem icon={<History className="size-4" />} onClick={() => setHistoryOf(d)}>Version history</MenuItem>
            {manage && <MenuItem danger icon={<Trash2 className="size-4" />} onClick={() => setDeleting(d)}>Delete</MenuItem>}
          </Menu>
        </div>
      ),
    },
  ];

  return (
    <div>
      <PageHeader title="Documents" description="Every passport, visa, ticket, invoice and receipt across the agency."
        actions={manage && <Button variant="primary" icon={<Upload className="size-4" />} onClick={() => setUploading(true)}>Upload document</Button>} />

      <p className="mb-4 flex items-center gap-1.5 text-xs text-muted"><Lock className="size-3.5" />Files are stored privately. Opening one creates a secure link that expires after 5 minutes, and each access is logged.</p>

      <Card>
        <div className="flex flex-wrap items-end gap-3 border-b border-line px-4 py-3">
          <Field label="Search" className="min-w-52 flex-1">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
              <Input className="pl-9" placeholder="Search by file name" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
            </div>
          </Field>
          <Field label="Category"><Select className="w-52" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} placeholder="All categories" options={DOC_CATEGORIES} /></Field>
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-body">Expiring</span>
            <Segmented value={f.expiring} onChange={(v) => setF({ ...f, expiring: v })} options={[{ value: '', label: 'Any' }, { value: '30', label: '30 days' }, { value: '60', label: '60 days' }, { value: '90', label: '90 days' }]} />
          </div>
        </div>
        {f.expiring && <div className="border-b border-line bg-warn-bg/50 px-4 py-2 text-xs text-warn">Showing documents that expire within {f.expiring} days, including any already expired.</div>}
        {list.error ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : (
          <DataTable columns={columns} rows={list.data} rowKey={(d) => d.id} loading={list.isLoading}
            empty={filtered
              ? <EmptyState title="No documents match these filters" description="Try another category or clear the search." />
              : <EmptyState title="No documents yet" description="Upload passports, visas and tickets here or from a booking. Invoices and receipts you generate are saved automatically." action={manage && <Button variant="primary" onClick={() => setUploading(true)}>Upload document</Button>} />} />
        )}
        {!!list.data?.length && <div className="border-t border-line px-4 py-2.5 text-xs text-muted">{list.data.length} document{list.data.length === 1 ? '' : 's'}{list.data.length >= 500 ? ' (showing the latest 500 — refine your filters)' : ''}</div>}
      </Card>

      {uploading && <UploadDocumentModal open onClose={() => setUploading(false)} />}
      {replacing && (
        <UploadDocumentModal open onClose={() => setReplacing(null)} replacesId={replacing.id} customerId={replacing.customerId} bookingId={replacing.bookingId}
          defaultCategory={replacing.category} title={`New version of ${replacing.name}`} />
      )}
      <HistoryDrawer doc={historyOf} onClose={() => setHistoryOf(null)} nameOf={nameOf} />
      <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} onConfirm={() => remove.mutate(deleting.id)} loading={remove.isPending} tone="danger" confirmLabel="Delete document"
        title={`Delete ${deleting?.name ?? ''}?`}
        description="The document will be removed from the library and from any booking or checklist it supports. The deletion is recorded in the audit trail." />
    </div>
  );
}

function HistoryDrawer({ doc, onClose, nameOf }: { doc: any | null; onClose: () => void; nameOf: (id?: string | null) => string }) {
  const h = useApi<any[]>(doc ? `/documents/${doc.id}/history` : null);
  return (
    <Drawer open={!!doc} onClose={onClose} title={doc ? `Version history · ${doc.name}` : 'Version history'} width="max-w-md">
      {h.isLoading ? <Loading /> : h.error ? <ErrorState error={h.error} onRetry={() => h.refetch()} /> : (
        <div className="space-y-4">
          <p className="text-sm text-muted">Older versions are kept for the record when a new one is uploaded. Only the current version can be opened.</p>
          <ol className="relative space-y-4 border-l border-line pl-5">
            {(h.data ?? []).map((v, i) => (
              <li key={v.id} className="relative">
                <span className={`absolute -left-[26px] top-1 size-3 rounded-full border-2 border-surface ${i === 0 ? 'bg-brand-600' : 'bg-line-strong'}`} />
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-ink">Version {v.version}</span>
                  {i === 0 && !v.deletedAt ? <Badge tone="ok">Current</Badge> : <Badge>{v.deletedAt && i === 0 ? 'Deleted' : 'Superseded'}</Badge>}
                </div>
                <div className="mt-0.5 truncate text-sm text-body">{v.name}</div>
                <div className="text-xs text-muted">{fmtDateTime(v.createdAt)} · {v.isGenerated ? 'generated by Traview' : nameOf(v.uploadedById)}{v.size ? ` · ${(v.size / 1024).toFixed(0)} KB` : ''}</div>
                {v.expiryDate && <div className="text-xs text-muted">Expiry {fmtDate(v.expiryDate)}</div>}
                {i === 0 && !v.deletedAt && <Button size="sm" className="mt-2" icon={<ExternalLink className="size-3.5" />} onClick={() => open(v.id)}>Open</Button>}
              </li>
            ))}
          </ol>
        </div>
      )}
    </Drawer>
  );
}
