import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Injectable, Module, NotFoundException, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Throttle } from '@nestjs/throttler';
import { hash, verify } from '@node-rs/argon2';
import type { Request, Response } from 'express';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { AuditService } from '../../common/audit.service';
import { AllowLapsedSubscription, Ctx, CurrentCtx, Public } from '../../common/context';
import { randomToken, sha256 } from '../../common/crypto';
import { SYSTEM_ROLES } from '../../common/permissions';
import { PrismaService, Tx } from '../../common/prisma.service';
import { V } from '../../common/zod';
import { config, isProd } from '../../config';
import { emailProvider } from '../communications/providers';

const REFRESH_COOKIE = 'tv_rt';
const zPassword = z.string().min(10, 'Use at least 10 characters').max(200).regex(/[A-Za-z]/, 'Include a letter').regex(/[0-9]/, 'Include a number');

const registerSchema = z.object({
  agencyName: z.string().trim().min(2).max(120),
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  email: z.string().trim().toLowerCase().email(),
  phone: z.string().trim().max(30).optional(),
  password: zPassword,
});

export async function provisionAgency(tx: Tx, input: { name: string; ownerUserId: string; email?: string; phone?: string; planCode?: string }) {
  const base = input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'agency';
  const slug = `${base}-${randomToken(3).toLowerCase().replace(/[^a-z0-9]/g, 'x')}`;
  const agency = await tx.agency.create({
    data: {
      name: input.name, slug, email: input.email, phone: input.phone,
      settings: {
        numbering: { booking: 'BK', invoice: 'INV', receipt: 'RCT', quotation: 'QT', creditNote: 'CN', refund: 'RFD' },
        invoice: { dueDays: 7, paymentInstructions: 'Pay by bank transfer to the account details below and quote the invoice number as reference.' },
        quotation: { validityDays: 3 },
        reminders: { departureHours: 48, paymentReminderDays: 3 },
      },
    },
  });
  const roles = await Promise.all(SYSTEM_ROLES.map((r) => tx.role.create({ data: { agencyId: agency.id, key: r.key, name: r.name, description: r.description, permissions: r.permissions, isSystem: true } })));
  const branch = await tx.branch.create({ data: { agencyId: agency.id, name: 'Head Office', isDefault: true } });
  await tx.membership.create({ data: { agencyId: agency.id, userId: input.ownerUserId, roleId: roles[0].id, branchId: branch.id, status: 'ACTIVE', joinedAt: new Date(), jobTitle: 'Owner' } });
  const plan = (await tx.plan.findUnique({ where: { code: input.planCode ?? 'professional' } })) ?? (await tx.plan.findFirst({ where: { isActive: true }, orderBy: { sortOrder: 'asc' } }));
  if (plan) {
    await tx.subscription.create({ data: { agencyId: agency.id, planId: plan.id, status: 'TRIALING', trialEndsAt: new Date(Date.now() + 14 * 86_400_000), currentPeriodEnd: new Date(Date.now() + 14 * 86_400_000) } });
  }
  return agency;
}

@Injectable()
export class AuthService {
  constructor(private prisma: PrismaService, private jwt: JwtService, private audit: AuditService) {}

  hashPassword(p: string) {
    return hash(p, { memoryCost: 19456, timeCost: 2, parallelism: 1 });
  }

  async accessToken(userId: string, agencyId?: string | null, platformRole?: string | null) {
    return this.jwt.signAsync({ sub: userId, aid: agencyId ?? undefined, pr: platformRole ?? undefined }, { secret: config().JWT_ACCESS_SECRET, expiresIn: config().ACCESS_TOKEN_TTL_SECONDS });
  }

  /** Issue a refresh token (opaque, stored hashed). Rotation keeps the same family for reuse detection. */
  async issueRefresh(res: Response, userId: string, agencyId: string | null, req: Request, familyId: string = randomUUID()) {
    const token = randomToken(48);
    const row = await this.prisma.refreshToken.create({
      data: { userId, agencyId, familyId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + config().REFRESH_TOKEN_TTL_DAYS * 86_400_000), userAgent: req.headers['user-agent']?.slice(0, 250), ip: req.ip },
    });
    res.cookie(REFRESH_COOKIE, token, { httpOnly: true, secure: isProd(), sameSite: 'lax', path: '/api/auth', maxAge: config().REFRESH_TOKEN_TTL_DAYS * 86_400_000 });
    return row;
  }

  async session(userId: string, agencyId?: string | null) {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: { memberships: { where: { status: 'ACTIVE' }, include: { agency: { select: { id: true, name: true, status: true, onboardingCompleted: true } }, role: true } } },
    });
    const membership = user.memberships.find((m) => m.agencyId === agencyId) ?? user.memberships.find((m) => m.agency.status === 'ACTIVE') ?? null;
    return { user, membership };
  }

  async sendVerification(userId: string, email: string) {
    const token = randomToken();
    await this.prisma.authToken.create({ data: { userId, type: 'EMAIL_VERIFICATION', tokenHash: sha256(token), expiresAt: new Date(Date.now() + 2 * 86_400_000) } });
    const link = `${config().APP_URL}/verify-email?token=${token}`;
    await emailProvider().send({ to: email, subject: 'Verify your email for Traview', text: `Welcome to Traview!\n\nConfirm your email address: ${link}\n\nThis link expires in 48 hours.` }).catch(() => null);
    return link;
  }

  async me(userId: string, agencyId?: string) {
    const { user, membership } = await this.session(userId, agencyId);
    const agency = membership
      ? await this.prisma.agency.findUnique({ where: { id: membership.agencyId }, select: { id: true, name: true, slug: true, logoKey: true, brandColor: true, reportingCurrency: true, supportedCurrencies: true, timezone: true, onboardingCompleted: true, status: true, country: true, subscription: { include: { plan: true } } } })
      : null;
    return {
      user: { id: user.id, email: user.email, firstName: user.firstName, lastName: user.lastName, phone: user.phone, emailVerified: !!user.emailVerifiedAt, platformRole: user.platformRole },
      agency,
      membership: membership ? { id: membership.id, role: { id: membership.role.id, key: membership.role.key, name: membership.role.name }, branchId: membership.branchId } : null,
      permissions: membership?.role.permissions ?? [],
      agencies: user.memberships.map((m) => ({ id: m.agency.id, name: m.agency.name })),
    };
  }
}

@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService, private prisma: PrismaService, private audit: AuditService) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('register')
  async register(@Body(V(registerSchema)) b: z.infer<typeof registerSchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    if (await this.prisma.user.findUnique({ where: { email: b.email } })) throw new BadRequestException('An account with this email already exists. Sign in instead.');
    const passwordHash = await this.auth.hashPassword(b.password);
    const { user, agency } = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({ data: { email: b.email, passwordHash, firstName: b.firstName, lastName: b.lastName, phone: b.phone } });
      const agency = await provisionAgency(tx, { name: b.agencyName, ownerUserId: user.id, email: b.email, phone: b.phone });
      return { user, agency };
    });
    const link = await this.auth.sendVerification(user.id, user.email);
    await this.audit.system(agency.id, { action: 'agency.registered', entityType: 'Agency', entityId: agency.id, summary: `Agency ${agency.name} registered by ${user.email}` });
    await this.auth.issueRefresh(res, user.id, agency.id, req);
    return { accessToken: await this.auth.accessToken(user.id, agency.id), ...(await this.auth.me(user.id, agency.id)), ...(isProd() ? {} : { devVerificationLink: link }) };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  async login(@Body(V(z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1) }))) b: any, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const user = await this.prisma.user.findUnique({ where: { email: b.email } });
    // Always run a hash verification to avoid user-enumeration timing differences.
    const ok = user ? await verify(user.passwordHash, b.password).catch(() => false) : await verify('$argon2id$v=19$m=19456,t=2,p=1$c29tZXNhbHRzb21lc2FsdA$0bF4oWZ1mTQnF1+2a0uBdHcEw6YQz3m2eQq4lS0b1sQ', b.password).catch(() => false);
    if (!user || !ok) throw new UnauthorizedException('Incorrect email or password');
    const { membership } = await this.auth.session(user.id);
    if (!membership && !user.platformRole) throw new ForbiddenException('Your account is not active in any agency');
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await this.auth.issueRefresh(res, user.id, membership?.agencyId ?? null, req);
    if (membership) await this.audit.log({ agencyId: membership.agencyId, userId: user.id, ip: req.ip, userAgent: req.headers['user-agent'] } as Ctx, { action: 'auth.login', entityType: 'User', entityId: user.id, summary: `${user.email} signed in` });
    return { accessToken: await this.auth.accessToken(user.id, membership?.agencyId, user.platformRole), ...(await this.auth.me(user.id, membership?.agencyId)) };
  }

  /** Rotate the refresh token. Reuse of an already-rotated token revokes the whole family. */
  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() b: { agencyId?: string }) {
    const token = req.cookies?.[REFRESH_COOKIE];
    if (!token) throw new UnauthorizedException('No session');
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
    if (!row || row.expiresAt < new Date()) throw new UnauthorizedException('Session expired');
    // Two tabs refreshing at the same moment both present the same cookie. A token rotated
    // within the last 30s is treated as that benign race; older reuse means theft → revoke family.
    const benignRace = row.revokedAt && row.replacedById && Date.now() - row.revokedAt.getTime() < 30_000;
    if (row.revokedAt && !benignRace) {
      await this.prisma.refreshToken.updateMany({ where: { familyId: row.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
      res.clearCookie(REFRESH_COOKIE, { path: '/api/auth' });
      throw new UnauthorizedException('Session was invalidated. Please sign in again.');
    }
    const { membership } = await this.auth.session(row.userId, b?.agencyId ?? row.agencyId);
    if (!membership && !row.user.platformRole) throw new UnauthorizedException('No active agency membership');
    const next = await this.auth.issueRefresh(res, row.userId, membership?.agencyId ?? null, req, row.familyId);
    if (!row.revokedAt) await this.prisma.refreshToken.update({ where: { id: row.id }, data: { revokedAt: new Date(), replacedById: next.id } });
    return { accessToken: await this.auth.accessToken(row.userId, membership?.agencyId, row.user.platformRole), ...(await this.auth.me(row.userId, membership?.agencyId)) };
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = req.cookies?.[REFRESH_COOKIE];
    if (token) {
      const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: sha256(token) } });
      if (row) await this.prisma.refreshToken.updateMany({ where: { familyId: row.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
    }
    res.clearCookie(REFRESH_COOKIE, { path: '/api/auth' });
    return { ok: true };
  }

  @Get('me')
  @AllowLapsedSubscription()
  me(@CurrentCtx() ctx: Ctx) {
    return this.auth.me(ctx.userId, ctx.agencyId);
  }

  @Post('profile')
  @AllowLapsedSubscription()
  @HttpCode(200)
  async updateProfile(@CurrentCtx() ctx: Ctx, @Body(V(z.object({ firstName: z.string().trim().min(1).max(80), lastName: z.string().trim().min(1).max(80), phone: z.string().trim().max(30).nullish() }))) b: any) {
    await this.prisma.user.update({ where: { id: ctx.userId }, data: { firstName: b.firstName, lastName: b.lastName, phone: b.phone ?? null } });
    await this.audit.log(ctx, { action: 'user.profile_updated', entityType: 'User', entityId: ctx.userId, summary: 'Updated own profile' });
    return this.auth.me(ctx.userId, ctx.agencyId);
  }

  @Public()
  @Post('verify-email')
  @HttpCode(200)
  async verifyEmail(@Body(V(z.object({ token: z.string().min(10) }))) b: any) {
    const t = await this.prisma.authToken.findUnique({ where: { tokenHash: sha256(b.token) } });
    if (!t || t.type !== 'EMAIL_VERIFICATION' || t.usedAt || t.expiresAt < new Date()) throw new BadRequestException('This verification link is invalid or has expired');
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: t.userId }, data: { emailVerifiedAt: new Date() } }),
      this.prisma.authToken.update({ where: { id: t.id }, data: { usedAt: new Date() } }),
    ]);
    return { ok: true };
  }

  @Post('resend-verification')
  @AllowLapsedSubscription()
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  async resend(@CurrentCtx() ctx: Ctx) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: ctx.userId } });
    if (u.emailVerifiedAt) return { ok: true, alreadyVerified: true };
    const link = await this.auth.sendVerification(u.id, u.email);
    return { ok: true, ...(isProd() ? {} : { devVerificationLink: link }) };
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('forgot-password')
  @HttpCode(200)
  async forgot(@Body(V(z.object({ email: z.string().trim().toLowerCase().email() }))) b: any) {
    const u = await this.prisma.user.findUnique({ where: { email: b.email } });
    let link: string | undefined;
    if (u) {
      const token = randomToken();
      await this.prisma.authToken.create({ data: { userId: u.id, type: 'PASSWORD_RESET', tokenHash: sha256(token), expiresAt: new Date(Date.now() + 3600_000) } });
      link = `${config().APP_URL}/reset-password?token=${token}`;
      await emailProvider().send({ to: u.email, subject: 'Reset your Traview password', text: `Reset your password: ${link}\n\nThis link expires in 1 hour. If you did not request this, ignore this email.` }).catch(() => null);
    }
    // Same response whether or not the account exists.
    return { ok: true, ...(isProd() || !link ? {} : { devResetLink: link }) };
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('reset-password')
  @HttpCode(200)
  async reset(@Body(V(z.object({ token: z.string().min(10), password: zPassword }))) b: any) {
    const t = await this.prisma.authToken.findUnique({ where: { tokenHash: sha256(b.token) } });
    if (!t || t.type !== 'PASSWORD_RESET' || t.usedAt || t.expiresAt < new Date()) throw new BadRequestException('This reset link is invalid or has expired');
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: t.userId }, data: { passwordHash: await this.auth.hashPassword(b.password), emailVerifiedAt: new Date() } }),
      this.prisma.authToken.update({ where: { id: t.id }, data: { usedAt: new Date() } }),
      this.prisma.refreshToken.updateMany({ where: { userId: t.userId, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    return { ok: true };
  }

  @Post('change-password')
  @AllowLapsedSubscription()
  @HttpCode(200)
  async change(@CurrentCtx() ctx: Ctx, @Body(V(z.object({ currentPassword: z.string(), newPassword: zPassword }))) b: any) {
    const u = await this.prisma.user.findUniqueOrThrow({ where: { id: ctx.userId } });
    if (!(await verify(u.passwordHash, b.currentPassword).catch(() => false))) throw new BadRequestException('Current password is incorrect');
    await this.prisma.user.update({ where: { id: u.id }, data: { passwordHash: await this.auth.hashPassword(b.newPassword) } });
    await this.audit.log(ctx, { action: 'auth.password_changed', entityType: 'User', entityId: u.id, summary: 'Changed password' });
    return { ok: true };
  }

  @Public()
  @Get('invitations/lookup')
  async lookupInvite(@Req() req: Request) {
    const token = String(req.query.token ?? '');
    const inv = await this.prisma.invitation.findUnique({ where: { tokenHash: sha256(token) }, include: { agency: { select: { name: true } }, role: { select: { name: true } } } });
    if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt < new Date()) throw new NotFoundException('This invitation is invalid or has expired');
    const existing = await this.prisma.user.findUnique({ where: { email: inv.email } });
    return { email: inv.email, firstName: inv.firstName, lastName: inv.lastName, agencyName: inv.agency.name, roleName: inv.role.name, existingAccount: !!existing };
  }

  @Public()
  @Post('invitations/accept')
  async acceptInvite(@Body(V(z.object({ token: z.string(), firstName: z.string().optional(), lastName: z.string().optional(), password: z.string() }))) b: any, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const inv = await this.prisma.invitation.findUnique({ where: { tokenHash: sha256(b.token) } });
    if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt < new Date()) throw new BadRequestException('This invitation is invalid or has expired');
    let user = await this.prisma.user.findUnique({ where: { email: inv.email } });
    if (user) {
      if (!(await verify(user.passwordHash, b.password).catch(() => false))) throw new UnauthorizedException('Enter the password for your existing account');
    } else {
      const parsed = zPassword.safeParse(b.password);
      if (!parsed.success) throw new BadRequestException(parsed.error.issues[0].message);
      user = await this.prisma.user.create({ data: { email: inv.email, firstName: b.firstName || inv.firstName || 'New', lastName: b.lastName || inv.lastName || 'Member', passwordHash: await this.auth.hashPassword(b.password), emailVerifiedAt: new Date() } });
    }
    await this.prisma.$transaction([
      this.prisma.membership.upsert({
        where: { agencyId_userId: { agencyId: inv.agencyId, userId: user.id } },
        create: { agencyId: inv.agencyId, userId: user.id, roleId: inv.roleId, branchId: inv.branchId, status: 'ACTIVE', joinedAt: new Date() },
        update: { roleId: inv.roleId, status: 'ACTIVE', joinedAt: new Date() },
      }),
      this.prisma.invitation.update({ where: { id: inv.id }, data: { acceptedAt: new Date() } }),
    ]);
    await this.audit.system(inv.agencyId, { action: 'employee.joined', entityType: 'User', entityId: user.id, summary: `${user.email} accepted the invitation` });
    await this.auth.issueRefresh(res, user.id, inv.agencyId, req);
    return { accessToken: await this.auth.accessToken(user.id, inv.agencyId), ...(await this.auth.me(user.id, inv.agencyId)) };
  }
}

@Module({ controllers: [AuthController], providers: [AuthService], exports: [AuthService] })
export class AuthModule {}
