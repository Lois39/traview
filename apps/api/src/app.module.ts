import { Controller, Get, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuditModule } from './common/audit.service';
import { AuthGuard } from './common/auth.guard';
import { Public } from './common/context';
import { PrismaModule, PrismaService } from './common/prisma.service';
import { AgencyModule } from './modules/agency/agency.module';
import { AuthModule } from './modules/auth/auth.module';
import { BillingModule } from './modules/billing/billing.module';
import { BookingsModule } from './modules/bookings/bookings.module';
import { CommunicationsModule } from './modules/communications/communications.module';
import { CrmModule } from './modules/crm/crm.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { FinanceModule } from './modules/finance/finance.module';
import { ControlCentreModule } from './modules/intelligence/control-centre.module';
import { IntelligenceCoreModule } from './modules/intelligence/engine.service';
import { QueueModule } from './modules/jobs/queue.service';
import { SchedulerModule } from './modules/jobs/scheduler.module';
import { PlatformModule } from './modules/platform/platform.module';
import { ReportsModule } from './modules/reports/reports.module';
import { WorkModule } from './modules/work/work.module';

@Controller('health')
class HealthController {
  constructor(private prisma: PrismaService) {}
  @Public()
  @Get()
  async health() {
    await this.prisma.$queryRaw`SELECT 1`;
    return { status: 'ok', time: new Date().toISOString() };
  }
}

@Module({
  imports: [
    JwtModule.register({ global: true }),
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }]),
    ScheduleModule.forRoot(),
    PrismaModule, AuditModule, QueueModule, IntelligenceCoreModule, DocumentsModule, CommunicationsModule,
    AuthModule, AgencyModule, CrmModule, BookingsModule, FinanceModule, ControlCentreModule, WorkModule,
    ReportsModule, BillingModule, PlatformModule, SchedulerModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
})
export class AppModule {}
