import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { format, parse } from 'date-fns';
import { Building2, Briefcase, TrendingUp, Users } from 'lucide-react';
import { money } from '@/lib/format';
import { useApi } from '@/lib/hooks';
import { Card, CardBody, CardHeader, EmptyState, ErrorState, Loading, PageHeader, StatCard, StatusBadge } from '@/components/ui';

const SUB_LABEL: Record<string, string> = { TRIALING: 'Free trial', ACTIVE: 'Active', PAST_DUE: 'Payment due', GRACE: 'Grace period', CANCELLED: 'Cancelled', EXPIRED: 'Expired' };

/** Fill the last 12 months so gaps show as zero rather than disappearing. */
function last12(signups: { month: string; count: number }[]) {
  const out: { month: string; label: string; count: number }[] = [];
  const now = new Date();
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = format(d, 'yyyy-MM');
    out.push({ month: key, label: format(d, 'MMM'), count: signups.find((s) => s.month === key)?.count ?? 0 });
  }
  return out;
}

export function PlatformOverview() {
  const q = useApi<any>('/platform/overview');
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const d = q.data;
  const totalAgencies = d.agenciesByStatus.reduce((a: number, s: any) => a + s.count, 0);
  const subCount = (s: string) => d.subscriptionsByStatus.find((x: any) => x.status === s)?.count ?? 0;
  const chart = last12(d.signups ?? []);
  const maxPlan = Math.max(1, ...d.subscriptionsByPlan.map((p: any) => p.count));

  return (
    <div>
      <PageHeader title="Platform overview" description="Health of the Traview business: agencies, subscriptions and revenue." />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Agencies" value={totalAgencies} hint={d.agenciesByStatus.map((s: any) => `${s.count} ${s.status.toLowerCase()}`).join(' · ')} icon={<Building2 className="size-4" />} to="/platform/agencies" />
        <StatCard label="Monthly recurring revenue" value={money(d.mrr, d.currency)} hint={`${subCount('ACTIVE')} paying · annual plans ÷ 12`} icon={<TrendingUp className="size-4" />} tone="ok" />
        <StatCard label="Active users" value={d.activeUsers.toLocaleString()} hint="Active agency memberships" icon={<Users className="size-4" />} />
        <StatCard label="Bookings recorded" value={d.totalBookings.toLocaleString()} hint="Count only — contents are private" icon={<Briefcase className="size-4" />} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="New agency sign-ups" description="Last 12 months" />
          <CardBody>
            {chart.every((c) => c.count === 0) ? <EmptyState title="No sign-ups in the last 12 months" /> : (
              <div className="h-64" role="img" aria-label={`Agency sign-ups per month: ${chart.filter((c) => c.count).map((c) => `${c.label} ${c.count}`).join(', ')}`}>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chart} margin={{ top: 8, right: 8, bottom: 0, left: -20 }}>
                    <CartesianGrid vertical={false} stroke="var(--color-line)" />
                    <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'var(--color-muted)' }} />
                    <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'var(--color-muted)' }} />
                    <Tooltip cursor={{ fill: 'var(--color-subtle)' }} contentStyle={{ borderRadius: 8, border: '1px solid var(--color-line)', fontSize: 12 }}
                      labelFormatter={(_, p) => (p?.[0]?.payload?.month ? format(parse(p[0].payload.month, 'yyyy-MM', new Date()), 'MMMM yyyy') : '')}
                      formatter={(v) => [v as number, 'Sign-ups']} />
                    <Bar dataKey="count" fill="var(--color-brand-600)" radius={[4, 4, 0, 0]} maxBarSize={28} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Subscriptions by status" />
          <CardBody className="space-y-2">
            {d.subscriptionsByStatus.map((s: any) => (
              <div key={s.status} className="flex items-center justify-between gap-2 text-sm">
                <StatusBadge status={s.status} label={SUB_LABEL[s.status]} />
                <span className="tabular font-medium text-ink">{s.count}</span>
              </div>
            ))}
          </CardBody>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader title="Live subscriptions by plan" description="Active and trialling agencies" />
        <CardBody className="space-y-3">
          {d.subscriptionsByPlan.map((p: any) => (
            <div key={p.plan} className="grid grid-cols-[120px_1fr_40px] items-center gap-3 text-sm">
              <span className="truncate text-body">{p.plan}</span>
              <div className="h-2 overflow-hidden rounded-full bg-subtle"><div className="h-full rounded-full bg-brand-600" style={{ width: `${(p.count / maxPlan) * 100}%` }} /></div>
              <span className="text-right tabular font-medium text-ink">{p.count}</span>
            </div>
          ))}
        </CardBody>
      </Card>
    </div>
  );
}
