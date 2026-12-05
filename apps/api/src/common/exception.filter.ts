import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private log = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (exception instanceof HttpException) {
      const body = exception.getResponse();
      const status = exception.getStatus();
      res.status(status).json(typeof body === 'string' ? { statusCode: status, message: body } : { statusCode: status, ...(body as object) });
      return;
    }
    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        res.status(409).json({ statusCode: 409, message: `A record with this ${(exception.meta?.target as string[] | undefined)?.join(', ') ?? 'value'} already exists` });
        return;
      }
      if (exception.code === 'P2025') {
        res.status(404).json({ statusCode: 404, message: 'Record not found' });
        return;
      }
    }
    this.log.error(exception instanceof Error ? exception.stack : String(exception));
    res.status(500).json({ statusCode: 500, message: 'Something went wrong. The error has been logged.' });
  }
}
