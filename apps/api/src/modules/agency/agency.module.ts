import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, Module, NotFoundException, Param, Patch, Post, Put, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { randomUUID } from 'crypto';
import { memoryStorage } from 'multer';
import { z } from 'zod';
import { AuditService } from '../../common/audit.service';
import { Ctx, CurrentCtx, RequirePermissions } from '../../common/context';
import { encrypt, randomToken, sha256 } from '../../common/crypto';
import { ALL_PERMISSIONS, PERMISSION_GROUPS, PERMISSIONS } from '../../common/permissions';
import { PrismaService } from '../../common/prisma.service';
import { V, zOptId, zOptStr, zStr } from '../../common/zod';
import { config } from '../../config';
import { emailProvider } from '../communications/providers';
import { EVENTS } from '../communications/templates';
import { StorageService, sniffMime } from '../documents/storage.service';
import { WORKFLOWS } from '../bookings/workflows';

const profileSchema = z.object({
  name: zStr, email: z.string().email().nullish(), phone: zOptStr, website: zOptStr, address: zOptStr, city: zOptStr, state: zOptStr,
  country: z.string().length(2).optional(), registrationNumber: zOptStr, brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  reportingCurrency: z.string().length(3).optional(), supportedCurrencies: z.array(z.string().length(3)).min(1).optional(), timezone: z.string().optional(),
  onboardingCompleted: z.boolean().optional(),
});

/** Agency-owned settings JSON (numbering, invoice preferences, notifications, workflow labels). */
const settingsSchema = z.object({
  numbering: z.object({ booking: z.string().max(8), invoice: z.string().max(8), receipt: z.string().max(8), quotation: z.string().max(8), creditNote: z.string().max(8), refund: z.string().max(8) }).partial().optional(),
  invoice: z.object({ dueDays: z.coerce.number().int().min(0).max(120), terms: z.string().max(3000).nullish(), paymentInstructions: z.string().max(3000).nullish(), bankAccounts: z.array(z.object({ bank: z.string(), accountName: z.string(), accountNumber: z.string(), currency: z.string() })).optional() }).partial().optional(),
  quotation: z.object({ validityDays: z.coerce.number().int().min(1).max(60), terms: z.string().max(3000).nullish() }).partial().optional(),
  notifications: z.record(z.object({ EMAIL: z.boolean(), SMS: z.boolean(), auto: z.boolean() }).partial()).optional(),
  workflowLabels: z.record(z.record(z.string().max(60))).optional(),
  reminders: z.object({ departureHours: z.coerce.number().int().min(1).max(240), paymentReminderDays: z.coerce.number().int().min(1).max(30) }).partial().optional(),
});

@Controller('agency')
export class AgencyController {
  constructor(private prisma: PrismaService, private audit: AuditService, private storage: StorageService) {}

  @Get()
  async get(@CurrentCtx() ctx: Ctx) {
    const a = await this.prisma.agency.findUniqueOrThrow({ where: { id: ctx.agencyId }, include: { branches: true, subscription: { include: { plan: true } } } });
    const { paymentProviderConfig, ...rest } = a;
    return { ...rest, paymentProviderConnected: !!paymentProviderConfig, events: EVENTS, workflows: WORKFLOWS };
  }

  @Patch()
  @RequirePermissions('settings.manage')
  async update(@CurrentCtx() ctx: Ctx, @Body(V(profileSchema.partial())) b: any) {
    if (b.reportingCurrency) {
      const hasFinance = await this.prisma.journalEntry.count({ where: { agencyId: ctx.agencyId } });
      const current = await this.prisma.agency.findUniqueOrThrow({ where: { id: ctx.agencyId } });
      if (hasFinance && b.reportingCurrency !== current.reportingCurrency) throw new BadRequestException('The reporting currency cannot change once financial transactions exist');
    }
    const a = await this.prisma.agency.update({ where: { id: ctx.agencyId }, data: b });
    await this.audit.log(ctx, { action: 'settings.updated', entityType: 'Agency', entityId: ctx.agencyId, summary: 'Updated agency profile', changes: { fields: Object.keys(b) } });
    return a;
  }

  @Put('settings')
  @RequirePermissions('settings.manage')
  async settings(@CurrentCtx() ctx: Ctx, @Body(V(settingsSchema)) b: any) {
    const a = await this.prisma.agency.findUniqueOrThrow({ where: { id: ctx.agencyId } });
    const cur = (a.settings ?? {}) as any;
    const merged = { ...cur };
    for (const [k, v] of Object.entries(b)) merged[k] = typeof v === 'object' && v && !Array.isArray(v) ? { ...(cur[k] ?? {}), ...v } : v;
    await this.prisma.agency.update({ where: { id: ctx.agencyId }, data: { settings: merged } });
    await this.audit.log(ctx, { action: 'settings.updated', entityType: 'Agency', entityId: ctx.agencyId, summary: `Updated settings: ${Object.keys(b).join(', ')}` });
    return merged;
  }

  @Post('logo')
  @RequirePermissions('settings.manage')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } }))
  async logo(@CurrentCtx() ctx: Ctx, @UploadedFile() file: Express.Multer.File) {
    if (!file) throw new BadRequestException('No file');
    const mime = sniffMime(file.buffer);
    if (mime !== 'image/png' && mime !== 'image/jpeg') throw new BadRequestException('Logo must be a PNG or JPG image (max 2 MB)');
    const key = `${ctx.agencyId}/branding/${randomUUID()}`;
    await this.storage.put(key, file.buffer, mime);
    await this.prisma.agency.update({ where: { id: ctx.agencyId }, data: { logoKey: key } });
    await this.audit.log(ctx, { action: 'settings.updated', entityType: 'Agency', entityId: ctx.agencyId, summary: 'Updated agency logo' });
    return { ok: true };
  }

  @Get('logo')
  async getLogo(@CurrentCtx() ctx: Ctx) {
    const a = await this.prisma.agency.findUniqueOrThrow({ where: { id: ctx.agencyId } });
    if (!a.logoKey) return { dataUrl: null };
    const buf = await this.storage.get(a.logoKey);
    return { dataUrl: `data:${sniffMime(buf)};base64,${buf.toString('base64')}` };
  }

  /** Agency connects its OWN Paystack account so customer funds settle directly to the agency. */
  @Put('payment-provider')
  @RequirePermissions('settings.manage')
  async paymentProvider(@CurrentCtx() ctx: Ctx, @Body(V(z.object({ provider: z.literal('paystack'), secretKey: z.string().regex(/^sk_(test|live)_/, 'Enter a Paystack secret key (sk_test_… or sk_live_…)').nullable() }))) b: any) {
    await this.prisma.agency.update({ where: { id: ctx.agencyId }, data: { paymentProviderConfig: b.secretKey ? encrypt(JSON.stringify({ provider: 'paystack', secretKey: b.secretKey })) : null } });
    await this.audit.log(ctx, { action: 'settings.payment_provider', entityType: 'Agency', entityId: ctx.agencyId, summary: b.secretKey ? 'Connected Paystack account' : 'Disconnected payment provider' });
    return { connected: !!b.secretKey, webhookUrl: `/api/webhooks/paystack/agency/${ctx.agencyId}` };
  }

  @Get('branches')
  branches(@CurrentCtx() ctx: Ctx) {
    return this.prisma.branch.findMany({ where: { agencyId: ctx.agencyId }, orderBy: { name: 'asc' } });
  }

  @Post('branches')
  @RequirePermissions('settings.manage')
  async addBranch(@CurrentCtx() ctx: Ctx, @Body(V(z.object({ name: zStr, city: zOptStr, address: zOptStr }))) b: any) {
    const sub = await this.prisma.subscription.findUnique({ where: { agencyId: ctx.agencyId }, include: { plan: true } });
    const max = (sub?.plan.limits as any)?.maxBranches;
    if (max && (await this.prisma.branch.count({ where: { agencyId: ctx.agencyId } })) >= max) throw new ForbiddenException(`Your plan allows ${max} branch(es). Upgrade to add more.`);
    return this.prisma.branch.create({ data: { ...b, agencyId: ctx.agencyId } });
  }

  @Get('support-access')
  @RequirePermissions('settings.manage')
  supportGrants(@CurrentCtx() ctx: Ctx) {
    return this.prisma.supportAccessGrant.findMany({ where: { agencyId: ctx.agencyId }, orderBy: { createdAt: 'desc' } });
  }

  /** Owner-authorised, time-boxed support access for platform staff (audited). */
  @Post('support-access')
  @RequirePermissions('settings.manage')
  async grantSupport(@CurrentCtx() ctx: Ctx, @Body(V(z.object({ reason: z.string().min(5), hours: z.coerce.number().int().min(1).max(72) }))) b: any) {
    const g = await this.prisma.supportAccessGrant.create({ data: { agencyId: ctx.agencyId, grantedById: ctx.userId, reason: b.reason, expiresAt: new Date(Date.now() + b.hours * 3600_000) } });
    await this.audit.log(ctx, { action: 'support_access.granted', entityType: 'Agency', entityId: ctx.agencyId, summary: `Granted platform support access for ${b.hours}h: ${b.reason}` });
    return g;
  }

  @Delete('support-access/:id')
  @RequirePermissions('settings.manage')
  async revokeSupport(@CurrentCtx() ctx: Ctx, @Param('id') id: string) {
    await this.prisma.supportAccessGrant.updateMany({ where: { id, agencyId: ctx.agencyId }, data: { revokedAt: new Date() } });
    await this.audit.log(ctx, { action: 'support_access.revoked', entityType: 'Agency', entityId: ctx.agencyId, summary: 'Revoked platform support access' });
  }
}

@Controller('team')
export class TeamController {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  @Get('members')
  async members(@CurrentCtx() ctx: Ctx) {
    const ms = await this.prisma.membership.findMany({
      where: { agencyId: ctx.agencyId },
      include: { user: { select: { id: true, email: true, firstName: true, lastName: true, phone: true, lastLoginAt: true } }, role: { select: { id: true, name: true, key: true } }, branch: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'asc' },
    });
    const invites = await this.prisma.invitation.findMany({ where: { agencyId: ctx.agencyId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } }, include: { role: { select: { name: true } } } });
    return { members: ms, invitations: invites.map(({ tokenHash, ...i }) => i) };
  }

  @Post('invitations')
  @RequirePermissions('team.manage')
  async invite(@CurrentCtx() ctx: Ctx, @Body(V(z.object({ email: z.string().email().toLowerCase(), firstName: zOptStr, lastName: zOptStr, roleId: z.string().uuid(), branchId: zOptId }))) b: any) {
    const role = await this.prisma.role.findFirst({ where: { id: b.roleId, agencyId: ctx.agencyId } });
    if (!role) throw new NotFoundException('Role not found');
    if (role.key === 'owner') throw new BadRequestException('Ownership cannot be granted by invitation');
    const sub = await this.prisma.subscription.findUnique({ where: { agencyId: ctx.agencyId }, include: { plan: true } });
    const maxUsers = (sub?.plan.limits as any)?.maxUsers;
    const used = (await this.prisma.membership.count({ where: { agencyId: ctx.agencyId, status: { not: 'DEACTIVATED' } } })) + (await this.prisma.invitation.count({ where: { agencyId: ctx.agencyId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } } }));
    if (maxUsers && used >= maxUsers) throw new ForbiddenException(`Your plan allows ${maxUsers} users. Upgrade to invite more employees.`);
    const existing = await this.prisma.user.findUnique({ where: { email: b.email }, include: { memberships: { where: { agencyId: ctx.agencyId } } } });
    if (existing?.memberships.length) throw new BadRequestException('This person is already a member of the agency');
    const token = randomToken();
    const inv = await this.prisma.invitation.create({ data: { agencyId: ctx.agencyId, email: b.email, firstName: b.firstName, lastName: b.lastName, roleId: b.roleId, branchId: b.branchId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 7 * 86_400_000), invitedById: ctx.userId } });
    const agency = await this.prisma.agency.findUniqueOrThrow({ where: { id: ctx.agencyId } });
    const link = `${config().APP_URL}/accept-invite?token=${token}`;
    await emailProvider().send({ to: b.email, subject: `You've been invited to join ${agency.name} on Traview`, text: `Hello${b.firstName ? ' ' + b.firstName : ''},\n\nYou have been invited to join ${agency.name} as ${role.name}.\n\nAccept the invitation: ${link}\n\nThis link expires in 7 days.` }).catch(() => null);
    await this.audit.log(ctx, { action: 'employee.invited', entityType: 'Invitation', entityId: inv.id, summary: `Invited ${b.email} as ${role.name}` });
    return { id: inv.id, email: inv.email, expiresAt: inv.expiresAt, ...(config().NODE_ENV !== 'production' ? { devInviteLink: link } : {}) };
  }

  @Delete('invitations/:id')
  @RequirePermissions('team.manage')
  async revokeInvite(@CurrentCtx() ctx: Ctx, @Param('id') id: string) {
    await this.prisma.invitation.updateMany({ where: { id, agencyId: ctx.agencyId }, data: { revokedAt: new Date() } });
    await this.audit.log(ctx, { action: 'employee.invite_revoked', entityType: 'Invitation', entityId: id, summary: 'Revoked invitation' });
  }

  @Patch('members/:id')
  @RequirePermissions('team.manage')
  async updateMember(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(z.object({ roleId: z.string().uuid().optional(), branchId: zOptId, jobTitle: zOptStr, status: z.enum(['ACTIVE', 'DEACTIVATED']).optional() }))) b: any) {
    const m = await this.prisma.membership.findFirst({ where: { id, agencyId: ctx.agencyId }, include: { role: true, user: true } });
    if (!m) throw new NotFoundException('Member not found');
    if (m.userId === ctx.userId && (b.status === 'DEACTIVATED' || b.roleId)) throw new BadRequestException('You cannot change your own role or deactivate yourself');
    if (m.role.key === 'owner') {
      const owners = await this.prisma.membership.count({ where: { agencyId: ctx.agencyId, status: 'ACTIVE', role: { key: 'owner' } } });
      if (owners <= 1 && (b.status === 'DEACTIVATED' || b.roleId)) throw new BadRequestException('The agency must keep at least one active owner');
    }
    if (b.roleId) {
      const role = await this.prisma.role.findFirst({ where: { id: b.roleId, agencyId: ctx.agencyId } });
      if (!role) throw new NotFoundException('Role not found');
      if (role.key === 'owner' && ctx.roleKey !== 'owner') throw new ForbiddenException('Only an owner can grant ownership');
    }
    const u = await this.prisma.membership.update({ where: { id }, data: b });
    if (b.status === 'DEACTIVATED') await this.prisma.refreshToken.updateMany({ where: { userId: m.userId, agencyId: ctx.agencyId, revokedAt: null }, data: { revokedAt: new Date() } });
    await this.audit.log(ctx, { action: b.roleId ? 'permissions.changed' : 'employee.updated', entityType: 'Membership', entityId: id, summary: `${m.user.firstName} ${m.user.lastName}: ${[b.roleId && 'role changed', b.status && `status ${b.status.toLowerCase()}`, b.branchId !== undefined && 'branch changed', b.jobTitle && 'job title'].filter(Boolean).join(', ')}` });
    return u;
  }

  @Get('roles')
  async roles(@CurrentCtx() ctx: Ctx) {
    const roles = await this.prisma.role.findMany({ where: { agencyId: ctx.agencyId }, include: { _count: { select: { memberships: true } } }, orderBy: { createdAt: 'asc' } });
    return { roles, catalogue: PERMISSIONS, groups: PERMISSION_GROUPS };
  }

  @Post('roles')
  @RequirePermissions('team.manage')
  async createRole(@CurrentCtx() ctx: Ctx, @Body(V(z.object({ name: zStr, description: zOptStr, permissions: z.array(z.enum(ALL_PERMISSIONS as [string, ...string[]])) }))) b: any) {
    const key = b.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 40) + '_' + randomToken(3).toLowerCase();
    const r = await this.prisma.role.create({ data: { agencyId: ctx.agencyId, key, name: b.name, description: b.description, permissions: b.permissions } });
    await this.audit.log(ctx, { action: 'permissions.changed', entityType: 'Role', entityId: r.id, summary: `Created role ${r.name} with ${b.permissions.length} permissions` });
    return r;
  }

  @Patch('roles/:id')
  @RequirePermissions('team.manage')
  async updateRole(@CurrentCtx() ctx: Ctx, @Param('id') id: string, @Body(V(z.object({ name: zStr.optional(), description: zOptStr, permissions: z.array(z.enum(ALL_PERMISSIONS as [string, ...string[]])).optional() }))) b: any) {
    const r = await this.prisma.role.findFirst({ where: { id, agencyId: ctx.agencyId } });
    if (!r) throw new NotFoundException('Role not found');
    if (r.key === 'owner') throw new BadRequestException('The owner role always has every permission');
    const u = await this.prisma.role.update({ where: { id }, data: b });
    const added = (b.permissions ?? []).filter((p: string) => !r.permissions.includes(p));
    const removed = b.permissions ? r.permissions.filter((p) => !b.permissions.includes(p)) : [];
    await this.audit.log(ctx, { action: 'permissions.changed', entityType: 'Role', entityId: id, summary: `Updated role ${u.name}`, changes: { added, removed } });
    return u;
  }
}

@Module({ controllers: [AgencyController, TeamController] })
export class AgencyModule {}
