import { ImagePlus, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { api, get } from '@/lib/api';
import { useAuth, type Me } from '@/lib/auth';
import { useApi, useInvalidate } from '@/lib/hooks';
import { Button, Spinner } from '@/components/ui';

export const COUNTRIES = [
  { value: 'NG', label: 'Nigeria' }, { value: 'GH', label: 'Ghana' }, { value: 'KE', label: 'Kenya' }, { value: 'ZA', label: 'South Africa' },
  { value: 'CM', label: 'Cameroon' }, { value: 'SN', label: 'Senegal' }, { value: 'CI', label: "Côte d'Ivoire" }, { value: 'RW', label: 'Rwanda' },
  { value: 'EG', label: 'Egypt' }, { value: 'AE', label: 'United Arab Emirates' }, { value: 'GB', label: 'United Kingdom' }, { value: 'US', label: 'United States' }, { value: 'CA', label: 'Canada' },
];

export const NG_STATES = [
  'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno', 'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'FCT – Abuja', 'Gombe', 'Imo', 'Jigawa',
  'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara',
];

export const TIMEZONES = [
  { value: 'Africa/Lagos', label: 'West Africa Time — Lagos (GMT+1)' },
  { value: 'Africa/Accra', label: 'Accra (GMT+0)' },
  { value: 'Africa/Nairobi', label: 'East Africa Time — Nairobi (GMT+3)' },
  { value: 'Africa/Johannesburg', label: 'Johannesburg (GMT+2)' },
  { value: 'Africa/Cairo', label: 'Cairo (GMT+2)' },
  { value: 'Asia/Dubai', label: 'Dubai (GMT+4)' },
  { value: 'Europe/London', label: 'London (GMT+0 / BST)' },
  { value: 'America/New_York', label: 'New York (EST/EDT)' },
  { value: 'UTC', label: 'UTC' },
];

export const CURRENCY_LABEL: Record<string, string> = { NGN: 'Nigerian naira (₦)', USD: 'US dollar ($)', GBP: 'British pound (£)', EUR: 'Euro (€)' };

export const NUMBERING_FIELDS: { key: string; label: string; example: string }[] = [
  { key: 'booking', label: 'Bookings', example: 'BK' },
  { key: 'quotation', label: 'Quotations', example: 'QT' },
  { key: 'invoice', label: 'Invoices', example: 'INV' },
  { key: 'receipt', label: 'Receipts', example: 'RCT' },
  { key: 'creditNote', label: 'Credit notes', example: 'CN' },
  { key: 'refund', label: 'Refunds', example: 'RFD' },
];

/** The full agency record (GET /agency): profile, settings JSON, branches, subscription, events, workflows. */
export function useAgency() {
  return useApi<any>('/agency');
}

/** Re-read /auth/me after changes that affect the session (name, currency, onboarding). */
export async function refreshMe() {
  const me = await get<Me>('/auth/me');
  useAuth.getState().setMe(me);
  return me;
}

export function LogoUploader({ canEdit = true, onUploaded }: { canEdit?: boolean; onUploaded?: () => void }) {
  const logo = useApi<{ dataUrl: string | null }>('/agency/logo');
  const invalidate = useInvalidate();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const upload = async (file: File) => {
    if (!['image/png', 'image/jpeg'].includes(file.type)) return toast.error('Logo must be a PNG or JPG image');
    if (file.size > 2 * 1024 * 1024) return toast.error('Logo must be 2 MB or smaller');
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      await api('/agency/logo', { method: 'POST', body: fd });
      toast.success('Logo updated');
      await invalidate('/agency');
      await refreshMe().catch(() => null);
      onUploaded?.();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-4">
      <div className="flex size-20 items-center justify-center overflow-hidden rounded-xl border border-line bg-subtle">
        {logo.isLoading || busy ? <Spinner /> : logo.data?.dataUrl ? <img src={logo.data.dataUrl} alt="Agency logo" className="max-h-full max-w-full object-contain" /> : <ImagePlus className="size-6 text-faint" />}
      </div>
      <div>
        {canEdit && (
          <>
            <input ref={input} type="file" accept="image/png,image/jpeg" className="sr-only" id="logo-file" aria-label="Upload logo" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
            <Button size="sm" icon={<Upload className="size-4" />} loading={busy} onClick={() => input.current?.click()}>{logo.data?.dataUrl ? 'Replace logo' : 'Upload logo'}</Button>
          </>
        )}
        <p className="mt-1.5 text-xs text-muted">PNG or JPG, up to 2 MB. Shown on invoices, receipts and quotations.</p>
      </div>
    </div>
  );
}

/** Extract {{variables}} from template text. */
export function templateVars(...texts: (string | null | undefined)[]) {
  const set = new Set<string>();
  for (const t of texts) for (const m of (t ?? '').matchAll(/\{\{\s*(\w+)\s*\}\}/g)) set.add(m[1]);
  return [...set];
}
