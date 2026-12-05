import { Check, Copy, Lock, Mail, MoreHorizontal, Pencil, Plus, ShieldCheck, UserCheck, UserMinus, UserPlus, Users } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  Alert, Avatar, Badge, Button, Card, CardBody, CardHeader, Checkbox, ConfirmDialog, DataTable, EmptyState, ErrorState, Field, IconButton, Input,
  Loading, Menu, MenuItem, Modal, PageHeader, Select, StatusBadge, Tabs, Textarea,
} from '@/components/ui';
import { del, patch, post } from '@/lib/api';
import { useAuth, useCan } from '@/lib/auth';
import { fmtDate, relative } from '@/lib/format';
import { useAction, useApi } from '@/lib/hooks';
import { WorkloadTable, type DashboardData } from '../control-centre/panels';

interface Membership {
  id: string; userId: string; roleId: string; branchId: string | null; jobTitle: string | null; status: string; joinedAt: string | null; createdAt: string;
  user: { id: string; email: string; firstName: string; lastName: string; phone: string | null; lastLoginAt: string | null };
  role: { id: string; name: string; key: string };
  branch: { id: string; name: string } | null;
}
interface Invitation { id: string; email: string; firstName: string | null; lastName: string | null; roleId: string; branchId: string | null; expiresAt: string; createdAt: string; role: { name: string } }
interface Role { id: string; key: string; name: string; description: string | null; permissions: string[]; isSystem: boolean; _count: { memberships: number } }
interface RolesResponse { roles: Role[]; catalogue: Record<string, string>; groups: { label: string; permissions: string[] }[] }
interface Branch { id: string; name: string }

export default function TeamPage() {
  const can = useCan();
  const manage = can('team.manage');
  const [params, setParams] = useSearchParams();
  const tab = ['members', 'roles', 'workload'].includes(params.get('tab') ?? '') ? params.get('tab')! : 'members';
  const [inviting, setInviting] = useState(false);

  const members = useApi<{ members: Membership[]; invitations: Invitation[] }>('/team/members');
  const roles = useApi<RolesResponse>('/team/roles');
  const branches = useApi<Branch[]>('/agency/branches', undefined, { staleTime: 300_000 });

  const activeCount = members.data?.members.filter((m) => m.status === 'ACTIVE').length ?? 0;

  return (
    <div>
      <PageHeader
        title="Team"
        description="Who works in your agency, what they can access, and how much work each person is carrying."
        actions={manage && <Button variant="primary" icon={<UserPlus className="size-4" />} onClick={() => setInviting(true)}>Invite employee</Button>}
      />
      <Tabs className="mb-5" value={tab} onChange={(v) => setParams(v === 'members' ? {} : { tab: v }, { replace: true })}
        tabs={[
          { value: 'members', label: 'Members', count: activeCount },
          { value: 'roles', label: 'Roles & permissions', count: roles.data?.roles.length },
          { value: 'workload', label: 'Workload', hidden: !can('dashboard.view') },
        ]} />

      {tab === 'members' && <MembersTab q={members} roles={roles.data?.roles ?? []} branches={branches.data ?? []} manage={manage} onInvite={() => setInviting(true)} />}
      {tab === 'roles' && <RolesTab q={roles} manage={manage} />}
      {tab === 'workload' && <WorkloadTab />}

      <InviteModal open={inviting} onClose={() => setInviting(false)} roles={roles.data?.roles ?? []} branches={branches.data ?? []} />
    </div>
  );
}

// ───────────────────────── Members ─────────────────────────

function MembersTab({ q, roles, branches, manage, onInvite }: {
  q: ReturnType<typeof useApi<{ members: Membership[]; invitations: Invitation[] }>>; roles: Role[]; branches: Branch[]; manage: boolean; onInvite: () => void;
}) {
  const myId = useAuth((s) => s.me?.user.id);
  const myRoleKey = useAuth((s) => s.me?.membership?.role.key);
  const [editing, setEditing] = useState<Membership | null>(null);
  const [toggling, setToggling] = useState<Membership | null>(null);
  const [revoking, setRevoking] = useState<Invitation | null>(null);
  const [showInactive, setShowInactive] = useState(false);

  const setStatus = useAction((m: Membership) => patch(`/team/members/${m.id}`, { status: m.status === 'ACTIVE' ? 'DEACTIVATED' : 'ACTIVE' }), {
    success: (r: any) => (r.status === 'ACTIVE' ? 'Employee reactivated' : 'Employee deactivated and signed out'), invalidate: ['/team', '/dashboard'], onSuccess: () => setToggling(null),
  });
  const revoke = useAction((id: string) => del(`/team/invitations/${id}`), { success: 'Invitation revoked', invalidate: ['/team'], onSuccess: () => setRevoking(null) });

  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const all = q.data?.members ?? [];
  const inactive = all.filter((m) => m.status !== 'ACTIVE').length;
  const rows = showInactive ? all : all.filter((m) => m.status === 'ACTIVE');
  const invitations = q.data?.invitations ?? [];

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader title="Members" description={`${all.length - inactive} active${inactive ? ` · ${inactive} deactivated` : ''}`}
          actions={inactive > 0 && <Checkbox label={<span className="text-xs">Show deactivated</span>} checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />} />
        <DataTable
          rows={rows} rowKey={(m) => m.id}
          empty={<EmptyState title="No team members yet" description="Invite your staff so you can assign bookings and tasks to them." action={manage && <Button variant="primary" onClick={onInvite}>Invite employee</Button>} />}
          columns={[
            {
              key: 'name', header: 'Employee', cell: (m) => (
                <div className="flex items-center gap-2.5">
                  <Avatar name={`${m.user.firstName} ${m.user.lastName}`} />
                  <div className="min-w-0">
                    <div className="truncate font-medium text-ink">{m.user.firstName} {m.user.lastName}{m.userId === myId && <span className="ml-1.5 text-xs font-normal text-muted">(you)</span>}</div>
                    <div className="truncate text-xs text-muted">{m.user.email}</div>
                  </div>
                </div>
              ),
            },
            { key: 'role', header: 'Role', cell: (m) => <Badge tone={m.role.key === 'owner' ? 'brand' : 'neutral'}>{m.role.name}</Badge> },
            { key: 'job', header: 'Job title', hideOnMobile: true, cell: (m) => m.jobTitle || <span className="text-faint">—</span> },
            { key: 'branch', header: 'Branch', hideOnMobile: true, cell: (m) => m.branch?.name ?? <span className="text-faint">All / none</span> },
            { key: 'status', header: 'Status', cell: (m) => <StatusBadge status={m.status} label={m.status === 'DEACTIVATED' ? 'Deactivated' : undefined} /> },
            { key: 'login', header: 'Last sign-in', hideOnMobile: true, cell: (m) => m.user.lastLoginAt ? <span title={fmtDate(m.user.lastLoginAt)}>{relative(m.user.lastLoginAt)}</span> : <span className="text-faint">Never</span> },
            {
              key: 'actions', header: <span className="sr-only">Actions</span>, align: 'right', cell: (m) => manage && (
                <Menu trigger={<IconButton label={`Actions for ${m.user.firstName}`}><MoreHorizontal className="size-4" /></IconButton>}>
                  <MenuItem icon={<Pencil className="size-4" />} onClick={() => setEditing(m)}>Edit role, branch & title</MenuItem>
                  {m.userId !== myId && (m.role.key !== 'owner' || myRoleKey === 'owner') && (
                    m.status === 'ACTIVE'
                      ? <MenuItem danger icon={<UserMinus className="size-4" />} onClick={() => setToggling(m)}>Deactivate</MenuItem>
                      : <MenuItem icon={<UserCheck className="size-4" />} onClick={() => setToggling(m)}>Reactivate</MenuItem>
                  )}
                </Menu>
              ),
            },
          ]}
        />
      </Card>

      <Card>
        <CardHeader title="Pending invitations" description="Invitations expire after 7 days." />
        {!invitations.length ? (
          <EmptyState icon={<Mail className="size-5" />} title="No pending invitations" description={manage ? 'Invite an employee by email — they choose their own password.' : undefined} />
        ) : (
          <ul className="divide-y divide-line">
            {invitations.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium text-ink">{[i.firstName, i.lastName].filter(Boolean).join(' ') || i.email}</div>
                  <div className="truncate text-xs text-muted">{i.email} · {i.role.name} · expires {relative(i.expiresAt)}</div>
                </div>
                {manage && <Button size="sm" variant="ghost" onClick={() => setRevoking(i)}>Revoke</Button>}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <EditMemberModal member={editing} onClose={() => setEditing(null)} roles={roles} branches={branches} self={editing?.userId === myId} canGrantOwner={myRoleKey === 'owner'} />
      <ConfirmDialog open={!!toggling} onClose={() => setToggling(null)} loading={setStatus.isPending}
        tone={toggling?.status === 'ACTIVE' ? 'danger' : 'primary'}
        title={toggling?.status === 'ACTIVE' ? `Deactivate ${toggling?.user.firstName}?` : `Reactivate ${toggling?.user.firstName}?`}
        confirmLabel={toggling?.status === 'ACTIVE' ? 'Deactivate' : 'Reactivate'}
        description={toggling?.status === 'ACTIVE'
          ? 'They will be signed out immediately and can no longer access the agency. Their bookings, tasks and history are kept — reassign their open work.'
          : 'They will be able to sign in again with their existing account.'}
        onConfirm={() => toggling && setStatus.mutate(toggling)} />
      <ConfirmDialog open={!!revoking} onClose={() => setRevoking(null)} loading={revoke.isPending} tone="danger" title="Revoke invitation?" confirmLabel="Revoke"
        description={`The invitation link sent to ${revoking?.email} will stop working.`} onConfirm={() => revoking && revoke.mutate(revoking.id)} />
    </div>
  );
}

function EditMemberModal({ member, onClose, roles, branches, self, canGrantOwner }: { member: Membership | null; onClose: () => void; roles: Role[]; branches: Branch[]; self: boolean; canGrantOwner: boolean }) {
  const [roleId, setRoleId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  useEffect(() => {
    if (member) { setRoleId(member.roleId); setBranchId(member.branchId ?? ''); setJobTitle(member.jobTitle ?? ''); }
  }, [member]);
  const save = useAction((body: Record<string, unknown>) => patch(`/team/members/${member!.id}`, body), { success: 'Member updated', invalidate: ['/team', '/dashboard'], onSuccess: onClose });
  const submit = () => {
    if (!member) return;
    const body: Record<string, unknown> = { branchId: branchId || null, jobTitle: jobTitle.trim() || null };
    if (roleId !== member.roleId) body.roleId = roleId;
    save.mutate(body);
  };
  const roleOptions = roles.filter((r) => r.key !== 'owner' || canGrantOwner || r.id === member?.roleId).map((r) => ({ value: r.id, label: r.name }));
  return (
    <Modal open={!!member} onClose={onClose} title={member ? `${member.user.firstName} ${member.user.lastName}` : ''} description={member?.user.email} size="sm"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={submit}>Save</Button></>}>
      <div className="space-y-4">
        <Field label="Role" htmlFor="m-role" hint={self ? 'You cannot change your own role.' : 'Role controls what this person can see and do.'}>
          <Select id="m-role" disabled={self} value={roleId} onChange={(e) => setRoleId(e.target.value)} options={roleOptions} />
        </Field>
        <Field label="Branch" htmlFor="m-branch">
          <Select id="m-branch" value={branchId} onChange={(e) => setBranchId(e.target.value)} placeholder="No specific branch" options={branches.map((b) => ({ value: b.id, label: b.name }))} />
        </Field>
        <Field label="Job title" htmlFor="m-title">
          <Input id="m-title" value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} placeholder="e.g. Visa Officer" />
        </Field>
      </div>
    </Modal>
  );
}

function InviteModal({ open, onClose, roles, branches }: { open: boolean; onClose: () => void; roles: Role[]; branches: Branch[] }) {
  const empty = { email: '', firstName: '', lastName: '', roleId: '', branchId: '' };
  const [f, setF] = useState(empty);
  const [touched, setTouched] = useState(false);
  const [result, setResult] = useState<{ email: string; devInviteLink?: string } | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => { if (open) { setF(empty); setTouched(false); setResult(null); setCopied(false); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const invitable = roles.filter((r) => r.key !== 'owner');
  const invite = useAction((body: typeof f) => post('/team/invitations', { ...body, firstName: body.firstName || null, lastName: body.lastName || null, branchId: body.branchId || null }), {
    invalidate: ['/team'], onSuccess: (r: any) => { setResult(r); toast.success(`Invitation sent to ${r.email}`); },
  });
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim());
  const submit = () => { setTouched(true); if (emailOk && f.roleId) invite.mutate({ ...f, email: f.email.trim() }); };
  const copy = async () => {
    if (!result?.devInviteLink) return;
    try { await navigator.clipboard.writeText(result.devInviteLink); setCopied(true); } catch { toast.error('Could not copy — select the link and copy it manually'); }
  };

  return (
    <Modal open={open} onClose={onClose} title="Invite an employee" description="They will receive an email with a link to join your agency."
      footer={result
        ? <><Button onClick={() => { setResult(null); setF(empty); setTouched(false); }}>Invite another</Button><Button variant="primary" onClick={onClose}>Done</Button></>
        : <><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={invite.isPending} onClick={submit}>Send invitation</Button></>}>
      {result ? (
        <div className="space-y-3">
          <Alert tone="ok" title="Invitation sent">An invitation email was sent to {result.email}. The link expires in 7 days.</Alert>
          {result.devInviteLink && (
            <Field label="Invitation link (development only)" hint="Email delivery may not be configured in development — share this link directly.">
              <div className="flex gap-2">
                <Input readOnly value={result.devInviteLink} onFocus={(e) => e.currentTarget.select()} />
                <Button icon={copied ? <Check className="size-4" /> : <Copy className="size-4" />} onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button>
              </div>
            </Field>
          )}
        </div>
      ) : (
        <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <Field label="Email address" required htmlFor="inv-email" className="sm:col-span-2" error={touched && !emailOk ? 'Enter a valid email address' : undefined}>
            <Input id="inv-email" type="email" autoFocus value={f.email} invalid={touched && !emailOk} onChange={(e) => setF({ ...f, email: e.target.value })} placeholder="name@agency.com" />
          </Field>
          <Field label="First name" htmlFor="inv-first"><Input id="inv-first" value={f.firstName} onChange={(e) => setF({ ...f, firstName: e.target.value })} /></Field>
          <Field label="Last name" htmlFor="inv-last"><Input id="inv-last" value={f.lastName} onChange={(e) => setF({ ...f, lastName: e.target.value })} /></Field>
          <Field label="Role" required htmlFor="inv-role" error={touched && !f.roleId ? 'Choose a role' : undefined}
            hint={f.roleId ? invitable.find((r) => r.id === f.roleId)?.description ?? undefined : undefined}>
            <Select id="inv-role" value={f.roleId} invalid={touched && !f.roleId} onChange={(e) => setF({ ...f, roleId: e.target.value })} placeholder="Select a role" options={invitable.map((r) => ({ value: r.id, label: r.name }))} />
          </Field>
          <Field label="Branch" htmlFor="inv-branch">
            <Select id="inv-branch" value={f.branchId} onChange={(e) => setF({ ...f, branchId: e.target.value })} placeholder="No specific branch" options={branches.map((b) => ({ value: b.id, label: b.name }))} />
          </Field>
          <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
        </form>
      )}
    </Modal>
  );
}

// ───────────────────────── Roles ─────────────────────────

function RolesTab({ q, manage }: { q: ReturnType<typeof useApi<RolesResponse>>; manage: boolean }) {
  const [editing, setEditing] = useState<Role | 'new' | null>(null);
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { roles, catalogue, groups } = q.data;
  const total = Object.keys(catalogue).length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">Each employee has one role. A role is a set of permissions — change it here and it applies to everyone with that role.</p>
        {manage && <Button icon={<Plus className="size-4" />} onClick={() => setEditing('new')}>Create custom role</Button>}
      </div>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {roles.map((r) => {
          const owner = r.key === 'owner';
          return (
            <Card key={r.id} className="flex flex-col">
              <CardBody className="flex-1">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      {owner ? <Lock className="size-4 text-muted" /> : <ShieldCheck className="size-4 text-muted" />}
                      <h3 className="truncate text-sm font-semibold text-ink">{r.name}</h3>
                    </div>
                    <p className="mt-1 text-xs text-muted">{r.description || 'No description'}</p>
                  </div>
                  <Badge tone={r.isSystem ? 'neutral' : 'brand'}>{r.isSystem ? 'Standard' : 'Custom'}</Badge>
                </div>
                <div className="mt-3 flex items-center gap-4 text-xs text-muted">
                  <span className="inline-flex items-center gap-1"><Users className="size-3.5" />{r._count.memberships} member{r._count.memberships === 1 ? '' : 's'}</span>
                  <span>{owner ? 'All' : r.permissions.length} of {total} permissions</span>
                </div>
              </CardBody>
              <div className="border-t border-line px-5 py-2.5">
                <Button size="sm" variant="ghost" icon={owner || !manage ? <ShieldCheck className="size-4" /> : <Pencil className="size-4" />} onClick={() => setEditing(r)}>
                  {owner || !manage ? 'View permissions' : 'Edit permissions'}
                </Button>
              </div>
            </Card>
          );
        })}
      </div>
      <RoleEditor role={editing} onClose={() => setEditing(null)} catalogue={catalogue} groups={groups} readOnly={!manage || (editing !== 'new' && editing?.key === 'owner')} />
    </div>
  );
}

function RoleEditor({ role, onClose, catalogue, groups, readOnly }: { role: Role | 'new' | null; onClose: () => void; catalogue: Record<string, string>; groups: RolesResponse['groups']; readOnly: boolean }) {
  const isNew = role === 'new';
  const existing = role && role !== 'new' ? role : null;
  const owner = existing?.key === 'owner';
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [perms, setPerms] = useState<Set<string>>(new Set());
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (!role) return;
    setName(existing?.name ?? ''); setDescription(existing?.description ?? '');
    setPerms(new Set(owner ? Object.keys(catalogue) : existing?.permissions ?? ['dashboard.view']));
    setTouched(false);
  }, [role]); // eslint-disable-line react-hooks/exhaustive-deps

  // Permissions not covered by any group still need to be editable.
  const allGroups = useMemo(() => {
    const grouped = new Set(groups.flatMap((g) => g.permissions));
    const rest = Object.keys(catalogue).filter((p) => !grouped.has(p));
    return rest.length ? [...groups, { label: 'Other', permissions: rest }] : groups;
  }, [groups, catalogue]);

  const save = useAction(
    (body: Record<string, unknown>) => (existing ? patch(`/team/roles/${existing.id}`, body) : post('/team/roles', body)),
    { success: existing ? 'Role updated — changes apply at each member\'s next action' : 'Role created', invalidate: ['/team'], onSuccess: onClose },
  );
  const toggle = (p: string, on: boolean) => setPerms((s) => { const n = new Set(s); if (on) n.add(p); else n.delete(p); return n; });
  const toggleGroup = (ps: string[], on: boolean) => setPerms((s) => { const n = new Set(s); ps.forEach((p) => (on ? n.add(p) : n.delete(p))); return n; });
  const submit = () => {
    setTouched(true);
    if (!name.trim()) return;
    save.mutate({ name: name.trim(), description: description.trim() || null, permissions: [...perms] });
  };

  return (
    <Modal open={!!role} onClose={onClose} size="lg"
      title={isNew ? 'Create custom role' : readOnly ? existing?.name : `Edit ${existing?.name}`}
      description={owner ? 'The owner role always has every permission and cannot be changed.' : `${perms.size} permission${perms.size === 1 ? '' : 's'} selected`}
      footer={readOnly ? <Button onClick={onClose}>Close</Button> : <><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} onClick={submit}>{isNew ? 'Create role' : 'Save role'}</Button></>}>
      <div className="space-y-5">
        {!readOnly && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Role name" required htmlFor="role-name" error={touched && !name.trim() ? 'Give the role a name' : undefined}>
              <Input id="role-name" autoFocus value={name} invalid={touched && !name.trim()} onChange={(e) => setName(e.target.value)} placeholder="e.g. Front desk" />
            </Field>
            <Field label="Description" htmlFor="role-desc">
              <Textarea id="role-desc" rows={1} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What this role is for" />
            </Field>
          </div>
        )}
        {existing?._count.memberships ? !readOnly && (
          <Alert tone="warn">Changes affect {existing._count.memberships} member{existing._count.memberships === 1 ? '' : 's'} with this role.</Alert>
        ) : null}
        <div className="grid gap-4 md:grid-cols-2">
          {allGroups.map((g) => {
            const on = g.permissions.filter((p) => perms.has(p)).length;
            return (
              <fieldset key={g.label} className="rounded-xl border border-line p-4">
                <legend className="sr-only">{g.label}</legend>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted">{g.label}</span>
                  {!readOnly && (
                    <button type="button" className="text-xs font-medium text-brand-700 hover:underline" onClick={() => toggleGroup(g.permissions, on < g.permissions.length)}>
                      {on < g.permissions.length ? 'Select all' : 'Clear'}
                    </button>
                  )}
                </div>
                <div className="space-y-2">
                  {g.permissions.map((p) => (
                    <Checkbox key={p} label={catalogue[p] ?? p} description={<code className="text-[11px] text-faint">{p}</code>}
                      checked={perms.has(p)} disabled={readOnly} onChange={(e) => toggle(p, e.target.checked)} />
                  ))}
                </div>
              </fieldset>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}

// ───────────────────────── Workload ─────────────────────────

function WorkloadTab() {
  const q = useApi<DashboardData>('/dashboard');
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const w = q.data.workload;
  const totals = w.reduce((s, r) => ({ open: s.open + r.openTasks, overdue: s.overdue + r.overdueTasks, bookings: s.bookings + r.activeBookings, issues: s.issues + r.openIssues }), { open: 0, overdue: 0, bookings: 0, issues: 0 });
  return (
    <Card>
      <CardHeader title="Workload by employee"
        description={`${totals.open} open tasks (${totals.overdue} overdue) · ${totals.bookings} active bookings · ${totals.issues} open issues assigned. Use this to rebalance work before things slip.`} />
      <WorkloadTable rows={w} />
    </Card>
  );
}
