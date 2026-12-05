import { Module } from '@nestjs/common';
import { BookingsModule } from '../bookings/bookings.module';
import { CustomersController, CustomersService } from './customers';
import { EnquiriesController, QuotationsController, SalesService } from './sales';

@Module({
  imports: [BookingsModule],
  controllers: [CustomersController, EnquiriesController, QuotationsController],
  providers: [CustomersService, SalesService],
})
export class CrmModule {}
