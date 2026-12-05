import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { money, SERVICE_LABEL, SOURCE_LABEL } from '@/lib/format';

/** Categorical slots in fixed order (validated light palette). Colour follows the series, never rank. */
const C = { s1: '#257de0', s2: '#f47230', s3: '#00b894', s4: '#f2a600' };
const AXIS = { fontSize: 12, fill: '#667085' };
const SURFACE = '#ffffff';

const CHARTS = new Set(['revenue-by-period', 'bookings-by-service', 'enquiry-conversion']);
export const hasChart = (key: string) => CHARTS.has(key);

interface Series { key: string; name: string; color: string }

export function ReportChart({ reportKey, rows, currency }: { reportKey: string; rows: Record<string, any>[]; currency: string }) {
  if (reportKey === 'revenue-by-period') {
    const data = rows.map((r) => {
      const [y, m] = String(r.month).split('-').map(Number);
      return { label: new Date(y, m - 1, 1).toLocaleString('en-GB', { month: 'short', year: '2-digit' }), invoiced: Number(r.invoiced), collected: Number(r.collected) };
    });
    return (
      <Chart data={data} stacked={false} fmt={(v) => money(v, currency, { compact: true })} tooltipFmt={(v) => money(v, currency)}
        series={[{ key: 'invoiced', name: 'Revenue (invoiced)', color: C.s1 }, { key: 'collected', name: 'Cash collected', color: C.s2 }]} />
    );
  }
  if (reportKey === 'bookings-by-service') {
    const data = rows.map((r) => ({ label: SERVICE_LABEL[r.k] ?? r.k, active: r.active, completed: r.completed, cancelled: r.cancelled }));
    return (
      <Chart data={data} stacked fmt={(v) => String(v)}
        series={[{ key: 'active', name: 'Active', color: C.s1 }, { key: 'completed', name: 'Completed', color: C.s3 }, { key: 'cancelled', name: 'Cancelled', color: C.s2 }]} />
    );
  }
  if (reportKey === 'enquiry-conversion') {
    const data = rows.map((r) => ({ label: SOURCE_LABEL[r.source] ?? r.source ?? 'Unknown', converted: r.converted, open: r.open, lost: r.lost }));
    return (
      <Chart data={data} stacked fmt={(v) => String(v)}
        series={[{ key: 'converted', name: 'Converted', color: C.s3 }, { key: 'open', name: 'Still open', color: C.s1 }, { key: 'lost', name: 'Lost', color: C.s2 }]} />
    );
  }
  return null;
}

function Chart({ data, series, stacked, fmt, tooltipFmt }: { data: Record<string, any>[]; series: Series[]; stacked: boolean; fmt: (v: number) => string; tooltipFmt?: (v: number) => string }) {
  const summary = data.map((d) => `${d.label}: ${series.map((s) => `${s.name} ${(tooltipFmt ?? fmt)(Number(d[s.key] ?? 0))}`).join(', ')}`).join('; ');
  return (
    <div className="h-72" role="img" aria-label={summary}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} barGap={2} barCategoryGap="28%" margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="#e4e7ec" />
          <XAxis dataKey="label" tickLine={false} axisLine={false} tick={AXIS} interval="preserveStartEnd" />
          <YAxis tickLine={false} axisLine={false} width={60} tick={{ ...AXIS, fontSize: 11 }} tickFormatter={(v: number) => fmt(v)} allowDecimals={false} />
          <Tooltip cursor={{ fill: '#f1f3f6' }} formatter={(v) => (tooltipFmt ?? fmt)(Number(v))} contentStyle={{ borderRadius: 8, border: '1px solid #e4e7ec', fontSize: 12 }} />
          <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: '#344054' }} />
          {series.map((s, i) => (
            <Bar key={s.key} dataKey={s.key} name={s.name} fill={s.color} maxBarSize={stacked ? 44 : 28}
              stackId={stacked ? 'a' : undefined} stroke={stacked ? SURFACE : undefined} strokeWidth={stacked ? 2 : 0}
              radius={!stacked || i === series.length - 1 ? [4, 4, 0, 0] : 0} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
