// Zero-install local PostgreSQL 17 for development (no Docker needed).
// Data lives in ./.pgdata. Connection: postgresql://traview:traview@localhost:5433/traview
// Override with PG_PORT / PG_DATA_DIR to run a second, isolated instance.
import EmbeddedPostgres from 'embedded-postgres';
import { existsSync } from 'fs';
import { resolve } from 'path';

const port = Number(process.env.PG_PORT ?? 5433);
const dir = resolve(process.cwd(), process.env.PG_DATA_DIR ?? '.pgdata');
const fresh = !existsSync(dir);
const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'traview', password: 'traview', port, persistent: true, initdbFlags: ['--encoding=UTF8', '--locale=C'] });

if (fresh) await pg.initialise();
await pg.start();
if (fresh) {
  try { await pg.createDatabase('traview'); } catch { /* exists */ }
}
console.log(`PostgreSQL ready on postgresql://traview:traview@localhost:${port}/traview  (Ctrl+C to stop)`);

const stop = async () => { await pg.stop(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
setInterval(() => {}, 1 << 30);
