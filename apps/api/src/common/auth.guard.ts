import { CanActivate, ExecutionContext, ForbiddenException, HttpException, HttpStatus, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { config } from '../config';
import { ALLOW_LAPSED, Ctx, IS_PUBLIC, PERMS_KEY, PLATFORM_KEY } from './context';
import { PrismaService } from './prisma.service';

export interface AccessPayload {
  sub: string;
  aid?: string; // agency id
  pr?: string; // platform role
}

/**
 * Global guard: authenticates the bearer token, then builds the tenant context
 * from the *database* (membership + role), never from client-provided values.
 * A deactivated membership or suspended agency loses access immediately.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private reflector: Reflector, private jwt: JwtService, private prisma: PrismaService) {}

  async canActivate(ec: ExecutionContext): Promise<boolean> {
    const handlers = [ec.getHandler(), ec.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, handlers)) return true;

    const req = ec.switchToHttp().getRequest();
    const header: string | undefined = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException('Authentication required');

    let payload: AccessPayload;
    try {
      payload = await this.jwt.verifyAsync<AccessPayload>(header.slice(7), { secret: config().JWT_ACCESS_SECRET });
    } catch {
      throw new UnauthorizedException('Session expired');
    }

    const platformOnly = this.reflector.getAllAndOverride<boolean>(PLATFORM_KEY, handlers);
    if (platformOnly) {
      const user = await this.prisma.user.findUnique({ where: { id: payload.sub }, select: { platformRole: true } });
      if (!user?.platformRole) throw new ForbiddenException('Platform administrator required');
      req.platform = { userId: payload.sub, platformRole: user.platformRole, ip: req.ip };
      return true;
    }

    if (!payload.aid) throw new ForbiddenException('No agency selected');
    const membership = await this.prisma.membership.findUnique({
      where: { agencyId_userId: { agencyId: payload.aid, userId: payload.sub } },
      include: { role: true, agency: { select: { status: true, reportingCurrency: true, subscription: { select: { status: true, currentPeriodEnd: true, trialEndsAt: true, graceEndsAt: true } } } } },
    });
    if (!membership || membership.status !== 'ACTIVE') throw new ForbiddenException('Your access to this agency is not active');
    if (membership.agency.status === 'SUSPENDED' || membership.agency.status === 'DEACTIVATED') {
      throw new ForbiddenException(`This agency account is ${membership.agency.status.toLowerCase()}. Contact support.`);
    }

    const ctx: Ctx = {
      userId: payload.sub,
      agencyId: payload.aid,
      membershipId: membership.id,
      roleKey: membership.role.key,
      permissions: new Set(membership.role.permissions),
      branchId: membership.branchId,
      reportingCurrency: membership.agency.reportingCurrency,
      ip: req.ip,
      userAgent: req.headers['user-agent'],
    };
    req.ctx = ctx;

    // Subscription enforcement: a lapsed account becomes read-only (billing stays reachable).
    const isWrite = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    if (isWrite && !this.reflector.getAllAndOverride<boolean>(ALLOW_LAPSED, handlers)) {
      const s = membership.agency.subscription;
      if (s && (s.status === 'EXPIRED' || s.status === 'CANCELLED')) {
        throw new HttpException('Your subscription has lapsed. The account is read-only until billing is renewed.', HttpStatus.PAYMENT_REQUIRED);
      }
    }

    const required = this.reflector.getAllAndOverride<string[]>(PERMS_KEY, handlers) ?? [];
    const missing = required.filter((p) => !ctx.permissions.has(p));
    if (missing.length) throw new ForbiddenException(`Missing permission: ${missing.join(', ')}`);
    return true;
  }
}
