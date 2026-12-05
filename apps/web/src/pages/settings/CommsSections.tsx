import { Mail, MessageSquare, RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { put } from '@/lib/api';
import { useAction, useApi } from '@/lib/hooks';
import { Alert, Badge, Button, Card, CardBody, CardHeader, ConfirmDialog, cx, EmptyState, ErrorState, Field, Input, Loading, Textarea } from '@/components/ui';
import { SaveFooter, WithAgency } from './AgencySections';
import { templateVars } from './shared';

interface TemplateRow { event: string; label: string; channel: 'EMAIL' | 'SMS'; subject: string | null; body: string; customised: boolean; isActive: boolean }

const COMMON_VARS = ['agency_name', 'agency_phone', 'customer_name'];

// ───────────────────────── Communication templates ─────────────────────────

export function TemplatesSection() {
  const q = useApi<TemplateRow[]>('/communications/templates');
  const events = useApi<any>('/communications/events', undefined, { staleTime: Infinity });
  const [selected, setSelected] = useState<string | null>(null);

  const rows = q.data ?? [];
  const keyOf = (r: TemplateRow) => `${r.event}|${r.channel}`;
  useEffect(() => { if (!selected && rows.length) setSelected(keyOf(rows[0])); }, [rows, selected]);

  if (q.isLoading) return <Card><Loading /></Card>;
  if (q.error) return <Card><ErrorState error={q.error} onRetry={() => q.refetch()} /></Card>;
  if (!rows.length) return <Card><EmptyState title="No templates available" /></Card>;

  const current = rows.find((r) => keyOf(r) === selected) ?? rows[0];
  const def = events.data?.defaults?.[current.event]?.[current.channel];

  return (
    <Card>
      <CardHeader title="Communication templates" description="The emails and SMS messages Traview sends to customers. Use {{variables}} to insert booking and customer details automatically." />
      <div className="grid md:grid-cols-[260px_1fr]">
        <nav aria-label="Templates" className="max-h-[640px] overflow-y-auto border-b border-line p-2 scroll-thin md:border-b-0 md:border-r">
          {rows.map((r) => (
            <button key={keyOf(r)} type="button" onClick={() => setSelected(keyOf(r))} aria-current={keyOf(r) === keyOf(current) ? 'true' : undefined}
              className={cx('flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm', keyOf(r) === keyOf(current) ? 'bg-brand-50 text-brand-700' : 'text-body hover:bg-subtle')}>
              {r.channel === 'EMAIL' ? <Mail className="size-4 shrink-0 text-faint" /> : <MessageSquare className="size-4 shrink-0 text-faint" />}
              <span className="min-w-0 flex-1 truncate">{r.label}</span>
              <span className="text-[11px] text-muted">{r.channel === 'EMAIL' ? 'Email' : 'SMS'}</span>
              {r.customised && <span className="size-1.5 rounded-full bg-brand-600" title="Customised" />}
            </button>
          ))}
        </nav>
        <TemplateEditor key={`${keyOf(current)}|${current.body}|${current.subject}`} row={current} defaultVars={templateVars(def?.subject, def?.body, current.subject, current.body)} />
      </div>
    </Card>
  );
}

function TemplateEditor({ row, defaultVars }: { row: TemplateRow; defaultVars: string[] }) {
  const [subject, setSubject] = useState(row.subject ?? '');
  const [body, setBody] = useState(row.body);
  const [confirmReset, setConfirmReset] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const dirty = body !== row.body || (row.channel === 'EMAIL' && subject !== (row.subject ?? ''));
  const vars = useMemo(() => Array.from(new Set([...defaultVars, ...COMMON_VARS])), [defaultVars]);

  const save = useAction(() => put('/communications/templates', { event: row.event, channel: row.channel, subject: row.channel === 'EMAIL' ? subject.trim() || null : null, body }), {
    success: 'Template saved', invalidate: ['/communications/templates'],
  });
  const reset = useAction(() => put('/communications/templates', { event: row.event, channel: row.channel, body: row.body || 'reset', reset: true }), {
    success: 'Template reset to the Traview default', invalidate: ['/communications/templates'], onSuccess: () => setConfirmReset(false),
  });

  const insert = (v: string) => {
    const el = bodyRef.current;
    const token = `{{${v}}}`;
    if (!el) return setBody((b) => b + token);
    const start = el.selectionStart ?? body.length;
    const end = el.selectionEnd ?? body.length;
    const nextBody = body.slice(0, start) + token + body.slice(end);
    setBody(nextBody);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(start + token.length, start + token.length); });
  };

  return (
    <div className="flex min-w-0 flex-col">
      <div className="flex-1 space-y-4 px-5 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="text-sm font-semibold text-ink">{row.label}</h4>
          <Badge tone="info">{row.channel === 'EMAIL' ? 'Email' : 'SMS'}</Badge>
          {row.customised ? <Badge tone="brand">Customised</Badge> : <Badge>Default</Badge>}
        </div>
        {row.channel === 'EMAIL' && (
          <Field label="Subject" htmlFor="tpl-subject"><Input id="tpl-subject" value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} /></Field>
        )}
        <Field label="Message" htmlFor="tpl-body" hint={row.channel === 'SMS' ? `${body.length} characters · about ${Math.max(1, Math.ceil(body.length / 160))} SMS page(s) before variables are filled in` : undefined}>
          <Textarea id="tpl-body" ref={bodyRef} rows={row.channel === 'SMS' ? 4 : 12} value={body} maxLength={5000} onChange={(e) => setBody(e.target.value)} className="font-mono text-[13px]" />
        </Field>
        <div>
          <div className="mb-1.5 text-xs font-medium text-body">Available variables <span className="font-normal text-muted">— click to insert at the cursor</span></div>
          <div className="flex flex-wrap gap-1.5">
            {vars.map((v) => (
              <button key={v} type="button" onClick={() => insert(v)} className="rounded-md border border-line bg-subtle px-2 py-0.5 font-mono text-xs text-body hover:border-brand-300 hover:text-brand-700">{`{{${v}}}`}</button>
            ))}
          </div>
          <p className="mt-2 text-xs text-muted">Variables with no value for a particular booking are left blank.</p>
        </div>
        {!body.trim() && <Alert tone="warn">The message cannot be empty.</Alert>}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">
        {row.customised && <Button variant="ghost" icon={<RotateCcw className="size-4" />} className="mr-auto" onClick={() => setConfirmReset(true)}>Reset to default</Button>}
        <Button variant="ghost" disabled={!dirty} onClick={() => { setBody(row.body); setSubject(row.subject ?? ''); }}>Discard</Button>
        <Button variant="primary" loading={save.isPending} disabled={!dirty || !body.trim()} onClick={() => save.mutate(undefined)}>Save template</Button>
      </div>
      <ConfirmDialog open={confirmReset} onClose={() => setConfirmReset(false)} loading={reset.isPending} confirmLabel="Reset template"
        title="Reset to the default template?" description="Your customised wording for this message will be removed." onConfirm={() => reset.mutate(undefined)} />
    </div>
  );
}

// ───────────────────────── Notification preferences ─────────────────────────

type Pref = { EMAIL: boolean; SMS: boolean; auto: boolean };

export function NotificationsSection() {
  return <WithAgency>{(a) => <NotificationsForm key={a.updatedAt} agency={a} />}</WithAgency>;
}

function NotificationsForm({ agency }: { agency: any }) {
  const events: any[] = (agency.events ?? []).filter((e: any) => e.event !== 'custom');
  const saved = agency.settings?.notifications ?? {};
  const initial: Record<string, Pref> = Object.fromEntries(events.map((e) => [e.event, {
    EMAIL: saved[e.event]?.EMAIL ?? e.defaults.EMAIL, SMS: saved[e.event]?.SMS ?? e.defaults.SMS, auto: saved[e.event]?.auto ?? e.auto,
  }]));
  const [prefs, setPrefs] = useState(initial);
  const dirty = JSON.stringify(prefs) !== JSON.stringify(initial);
  const save = useAction(() => put('/agency/settings', { notifications: prefs }), { success: 'Notification preferences saved', invalidate: ['/agency'] });
  const toggle = (ev: string, k: keyof Pref) => setPrefs({ ...prefs, [ev]: { ...prefs[ev], [k]: !prefs[ev][k] } });

  return (
    <Card>
      <CardHeader title="Notification preferences" description="Choose which customer messages are sent, on which channels, and whether they go out automatically when the event happens." />
      <div className="overflow-x-auto scroll-thin">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="border-b border-line bg-subtle/60 text-left text-xs font-medium text-muted">
              <th className="px-5 py-2.5 font-medium">Event</th>
              <th className="px-3 py-2.5 text-center font-medium">Email</th>
              <th className="px-3 py-2.5 text-center font-medium">SMS</th>
              <th className="px-3 py-2.5 text-center font-medium">Send automatically</th>
            </tr>
          </thead>
          <tbody>
            {events.map((e) => (
              <tr key={e.event} className="border-b border-line last:border-0">
                <td className="px-5 py-3">
                  <div className="font-medium text-ink">{e.label}</div>
                  <div className="text-xs text-muted">{e.description}</div>
                </td>
                {(['EMAIL', 'SMS', 'auto'] as const).map((k) => (
                  <td key={k} className="px-3 py-3 text-center">
                    <input type="checkbox" className="size-4 accent-brand-600" checked={prefs[e.event]?.[k] ?? false} onChange={() => toggle(e.event, k)}
                      aria-label={`${e.label}: ${k === 'auto' ? 'send automatically' : k === 'EMAIL' ? 'email' : 'SMS'}`} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <CardBody className="border-t border-line text-xs text-muted">
        When “Send automatically” is off, the message isn’t sent by itself — staff can still send it from the booking. SMS requires an SMS provider and the customer’s phone number.
      </CardBody>
      <SaveFooter dirty={dirty} loading={save.isPending} onSave={() => save.mutate(undefined)} onReset={() => setPrefs(initial)} />
    </Card>
  );
}
