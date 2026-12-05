import { createParamDecorator, ExecutionContext, ForbiddenException, SetMetadata } from '@nestjs/common';
import type { PlatformRole } from '@prisma/client';
import type { Permission } from './permissions';

/** Per-request tenant + identity context. Every agency-scoped service call receives one. */
export interface Ctx {
  userId: string;
  agencyId: string;
  membershipId: string;
  roleKey: string;
  permissions: Set<string>;
  branchId: string | null;
  reportingCurrency: string;
  ip?: string;
  userAgent?: string;
}

export interface PlatformCtx {
  userId: string;
  platformRole: PlatformRole;
  ip?: string;
}

export const can = (ctx: Ctx, p: Permission) => ctx.permissions.has(p);

export function assertCan(ctx: Ctx, p: Permission) {
  if (!ctx.permissions.has(p)) throw new ForbiddenException(`Missing permission: ${p}`);
}

export const IS_PUBLIC = 'isPublic';
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const PERMS_KEY = 'permissions';
/** Requires ALL listed permissions. */
export const RequirePermissions = (...p: Permission[]) => SetMetadata(PERMS_KEY, p);

export const PLATFORM_KEY = 'platformOnly';
export const PlatformOnly = () => SetMetadata(PLATFORM_KEY, true);

/** Routes that must stay usable when the subscription has lapsed (billing, auth, reads are always allowed). */
export const ALLOW_LAPSED = 'allowLapsed';
export const AllowLapsedSubscription = () => SetMetadata(ALLOW_LAPSED, true);

export const CurrentCtx = createParamDecorator((_: unknown, ec: ExecutionContext): Ctx => {
  const req = ec.switchToHttp().getRequest();
  if (!req.ctx) throw new ForbiddenException('Agency context required');
  return req.ctx;
});

export const CurrentPlatform = createParamDecorator((_: unknown, ec: ExecutionContext): PlatformCtx => {
  const req = ec.switchToHttp().getRequest();
  if (!req.platform) throw new ForbiddenException('Platform administrator required');
  return req.platform;
});
