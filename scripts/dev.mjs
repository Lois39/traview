// One command for local development: `npm run dev`
// 1. starts the embedded PostgreSQL (unless something already listens on :5433)
// 2. applies database migrations
// 3. runs the API (watch mode, :4000) and the web app (Vite, :5173 or the next free port)
import { spawn, spawnSync } from 'child_process';
import { existsSync, copyFileSync } from 'fs';
import net from 'net';
import { resolve } from 'path';

const root = resolve(import.meta.dirname, '..');
const children = [];
const colors = { db: 35, api: 36, web: 32 };

// Stop every child (and its process tree on Windows) when we exit.
function stop(code = 0) {
  for (const c of children) {
    try { process.platform === 'win32' ? spawnSync('taskkill', ['/pid', String(c.pid), '/T', '/F']) : c.kill('SIGINT'); } catch {}
  }
  process.exit(code);
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

function run(name, cmd, cwd) {
  const child = spawn(cmd, { cwd, shell: true, env: { ...process.env, FORCE_COLOR: '1' } });
  const prefix = `\x1b[${colors[name]}m[${name}]\x1b[0m `;
  const pipe = (stream, out) => stream.on('data', (d) => d.toString().split(/\r?\n/).filter(Boolean).forEach((l) => out.write(prefix + l + '\n')));
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  child.on('exit', (code) => { if (code && name !== 'db') console.log(`${prefix}exited with code ${code}`); });
  children.push(child);
  return child;
}

const portOpen = (port) => new Promise((ok) => {
  const s = net.connect(port, '127.0.0.1', () => { s.end(); ok(true); });
  s.on('error', () => ok(false));
});

async function waitFor(port, seconds) {
  for (let i = 0; i < seconds; i++) {
    if (await portOpen(port)) return true;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

const apiDir = resolve(root, 'apps/api');
if (!existsSync(resolve(apiDir, '.env'))) {
  copyFileSync(resolve(apiDir, '.env.example'), resolve(apiDir, '.env'));
  console.log('Created apps/api/.env from .env.example');
}

if (await portOpen(5433)) {
  console.log('PostgreSQL already running on :5433');
} else {
  console.log('Starting embedded PostgreSQL on :5433 …');
  run('db', 'node scripts/dev-db.mjs', root);
  if (!(await waitFor(5433, 90))) {
    console.error('PostgreSQL did not start. See the [db] output above.');
    process.exit(1);
  }
}

console.log('Applying database migrations …');
const mig = spawnSync('npx prisma migrate deploy', { cwd: apiDir, shell: true, stdio: 'inherit' });
if (mig.status !== 0) process.exit(mig.status ?? 1);

if (await portOpen(4000)) {
  console.error('Port 4000 is already in use — another Traview API (or another app) is running. Stop it first.');
  stop(1);
}
run('api', 'npx nest start --watch', apiDir);
console.log('Compiling the API — the first start can take a minute …');
// Start the web app only once the API answers, so the browser never hits a dead backend.
if (!(await waitFor(4000, 300))) {
  console.error('The API did not start within 5 minutes. See the [api] output above.');
  stop(1);
}
run('web', 'npx vite', resolve(root, 'apps/web'));
console.log('\nTraview is ready — open the URL printed by [web] (usually http://localhost:5173).');
console.log('Demo login: demo@traview.app / Demo@12345   (empty database? run: npm run db:seed)\n');

