import { Download, FileText, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { api, openDocument } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import { useInvalidate } from '@/lib/hooks';
import { Alert, Badge, Button, Field, IconButton, Input, Modal, Select } from './ui';

export const DOC_CATEGORIES: { value: string; label: string }[] = [
  { value: 'PASSPORT', label: 'International passport' }, { value: 'VISA', label: 'Visa document' }, { value: 'TICKET', label: 'Flight ticket' },
  { value: 'ITINERARY', label: 'Travel itinerary' }, { value: 'INVOICE', label: 'Invoice' }, { value: 'RECEIPT', label: 'Receipt' },
  { value: 'QUOTATION', label: 'Quotation' }, { value: 'HOTEL', label: 'Hotel confirmation' }, { value: 'INSURANCE', label: 'Travel insurance' },
  { value: 'SUPPORTING', label: 'Supporting document' }, { value: 'PAYMENT_EVIDENCE', label: 'Payment evidence' }, { value: 'OTHER', label: 'Other' },
];
export const docCategoryLabel = (c: string) => DOC_CATEGORIES.find((d) => d.value === c)?.label ?? c;

/**
 * Upload to private storage. Optionally linked to a customer, booking, visa checklist item,
 * or replacing an older version (history is kept).
 */
export function UploadDocumentModal({ open, onClose, customerId, bookingId, checklistItemId, replacesId, defaultCategory = 'SUPPORTING', title = 'Upload document', onDone }: {
  open: boolean; onClose: () => void; customerId?: string | null; bookingId?: string | null; checklistItemId?: string | null; replacesId?: string | null; defaultCategory?: string; title?: string; onDone?: (doc: any) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [category, setCategory] = useState(defaultCategory);
  const [description, setDescription] = useState('');
  const [expiryDate, setExpiry] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const invalidate = useInvalidate();
  const submit = async () => {
    if (!file) return;
    setBusy(true); setErr(null);
    const fd = new FormData();
    fd.append('file', file);
    fd.append('category', category);
    if (description) fd.append('description', description);
    if (expiryDate) fd.append('expiryDate', expiryDate);
    if (customerId) fd.append('customerId', customerId);
    if (bookingId) fd.append('bookingId', bookingId);
    if (checklistItemId) fd.append('checklistItemId', checklistItemId);
    if (replacesId) fd.append('replacesId', replacesId);
    try {
      const doc = await api('/documents', { method: 'POST', body: fd });
      toast.success(`${doc.name} uploaded`);
      invalidate('/documents', '/bookings', '/customers', '/issues', '/dashboard');
      onDone?.(doc);
      setFile(null); setDescription(''); setExpiry('');
      onClose();
    } catch (e) {
      setErr((e as Error).message);
    } finally { setBusy(false); }
  };
  return (
    <Modal open={open} onClose={onClose} title={title} description="Stored privately. Only staff with document permissions can open it."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!file} onClick={submit}>Upload</Button></>}>
      <div className="space-y-4">
        <button type="button" onClick={() => input.current?.click()} className="flex w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-line-strong px-4 py-8 text-sm text-muted hover:border-brand-400 hover:bg-brand-50/40">
          <Upload className="size-6 text-brand-600" />
          {file ? <span className="font-medium text-ink">{file.name} ({(file.size / 1024 / 1024).toFixed(2)} MB)</span> : <span>Click to choose a file — PDF, JPG, PNG, WEBP or Word, up to 15 MB</span>}
        </button>
        <input ref={input} type="file" className="hidden" accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xlsx" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Category"><Select value={category} onChange={(e) => setCategory(e.target.value)} options={DOC_CATEGORIES} /></Field>
          <Field label="Expiry date" hint="For passports, visas, insurance"><Input type="date" value={expiryDate} onChange={(e) => setExpiry(e.target.value)} /></Field>
        </div>
        <Field label="Description"><Input value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        {err && <Alert tone="bad">{err}</Alert>}
      </div>
    </Modal>
  );
}

/** Compact document list with open action. */
export function DocumentList({ docs, emptyText = 'No documents yet' }: { docs: any[]; emptyText?: string }) {
  if (!docs?.length) return <p className="py-6 text-center text-sm text-muted">{emptyText}</p>;
  return (
    <ul className="divide-y divide-line">
      {docs.map((d) => (
        <li key={d.id} className="flex items-center justify-between gap-3 py-2.5">
          <div className="flex min-w-0 items-center gap-3">
            <FileText className="size-5 shrink-0 text-faint" />
            <div className="min-w-0">
              <div className="truncate text-sm font-medium text-ink">{d.name}</div>
              <div className="text-xs text-muted">{docCategoryLabel(d.category)} · {fmtDate(d.createdAt)}{d.version > 1 ? ` · v${d.version}` : ''}{d.expiryDate ? ` · expires ${fmtDate(d.expiryDate)}` : ''}</div>
            </div>
            {d.isGenerated && <Badge tone="brand">Generated</Badge>}
          </div>
          <IconButton label="Open document" onClick={() => openDocument(d.id).catch((e) => toast.error(e.message))}><Download className="size-4" /></IconButton>
        </li>
      ))}
    </ul>
  );
}
