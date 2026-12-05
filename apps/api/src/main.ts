import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/exception.filter';

// Minimal .env loader (no extra dependency).
for (const f of ['.env', '../../.env']) {
  const p = resolve(process.cwd(), f);
  if (!existsSync(p)) continue;
  for (const line of readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
  }
}

async function bootstrap() {
  const { config } = await import('./config');
  const cfg = config();
  // rawBody is required to verify payment-provider webhook signatures.
  const app = await NestFactory.create(AppModule, { rawBody: true });
  app.setGlobalPrefix('api');
  // Behind proxies, trust that many hops so client IPs (rate limiting, audit) are the real user's.
  // Browser → Vercel → Render → API is 2 hops (TRUST_PROXY=2); direct to Render is 1.
  app.getHttpAdapter().getInstance().set('trust proxy', Number(process.env.TRUST_PROXY ?? 1));
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(cookieParser());
  app.enableCors({ origin: cfg.APP_URL.split(','), credentials: true });
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableShutdownHooks();

  if (cfg.NODE_ENV !== 'production') {
    const doc = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('Traview API').setVersion('0.1').addBearerAuth().build());
    SwaggerModule.setup('api/docs', app, doc);
  }
  await app.listen(cfg.PORT);
  new Logger('Bootstrap').log(`Traview API listening on http://localhost:${cfg.PORT}/api (docs: /api/docs)`);
}
bootstrap();
