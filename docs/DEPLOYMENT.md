# Deploying Traview

| Part | Host | Why |
|---|---|---|
| Web app (`apps/web`) | **Vercel** | Static React build on a global CDN |
| API (`apps/api`) + PostgreSQL | **Render** | The API is a long-running server (scheduled checks, job queue, DB connection) — Vercel's short-lived functions can't run it |
| Uploaded documents | **Cloudflare R2** (or AWS S3) | Render's disk is wiped on every deploy |

The browser only ever talks to the Vercel domain: `apps/web/vercel.json` forwards `/api/*` to Render. That keeps login cookies first-party and avoids CORS.

## 1. Push the code to GitHub

1. On github.com → **New repository** → name it `traview` → **Private** → do *not* add a README/.gitignore → Create.
2. In PowerShell, in `C:\Users\LAG-PC\Documents\Traview`:

```powershell
git config --global user.name "Your Name"          # first time only
git config --global user.email "you@example.com"   # first time only
git add -A
git commit -m "Initial commit: Traview MVP"
git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/traview.git
git push -u origin main
```

`apps/api/.env`, the local database (`.pgdata`) and uploads (`storage`) are git-ignored and will not be pushed. Later changes: `git add -A`, `git commit -m "what changed"`, `git push`.

## 2. File storage (Cloudflare R2)

1. Cloudflare dashboard → **R2** → Create bucket `traview-documents` (keep it private).
2. R2 → **Manage API tokens** → Create token with *Object Read & Write* on that bucket.
3. Note: Access Key ID, Secret Access Key, and the endpoint `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`.

## 3. API + database on Render

1. render.com → sign in with GitHub → **New → Blueprint** → choose the `traview` repo. Render reads `render.yaml` and proposes a PostgreSQL database and the `traview-api` web service.
2. Fill in the prompted values:
   - `APP_URL` — leave as `https://example.com` for now; you'll set it after step 4.
   - `S3_BUCKET`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` — from step 2.
   - `ADMIN_EMAIL`, `ADMIN_PASSWORD` — your platform-admin login (strong password).
3. **Apply**. The first build takes a few minutes. Check `https://traview-api.onrender.com/api/health` (your service name may differ) returns `{"status":"ok"}`.
4. Load subscription plans and the platform admin (once). In Render → **traview-db** → **Connect** → copy the *External Database URL*, then on your PC:

```powershell
cd C:\Users\LAG-PC\Documents\Traview
$env:DATABASE_URL = "PASTE-EXTERNAL-DATABASE-URL?sslmode=require"
$env:ADMIN_EMAIL = "you@yourcompany.com"
$env:ADMIN_PASSWORD = "the-same-strong-password"
$env:SEED_DEMO = "false"          # "true" adds the Skyline Travels demo agency (handy for sales demos)
npm run seed -w apps/api
Remove-Item Env:DATABASE_URL, Env:ADMIN_PASSWORD, Env:SEED_DEMO, Env:ADMIN_EMAIL
```

## 4. Web app on Vercel

1. Edit `apps/web/vercel.json`: replace `REPLACE-WITH-YOUR-API.onrender.com` with your Render API host. Commit and push.
2. vercel.com → **Add New → Project** → import the `traview` repo, then set:
   - **Root Directory:** `apps/web`
   - **Framework Preset:** Vite
   - **Install Command:** `cd ../.. && npm ci`
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
   - No environment variables are needed.
3. **Deploy** and copy the URL (e.g. `https://traview.vercel.app`, or your own domain).
4. Back in Render → `traview-api` → **Environment** → set `APP_URL` to that URL → Save (it redeploys). `APP_URL` is used for email links and allowed origins.
5. Open the Vercel URL → **Create an agency account**, or sign in with your platform admin at `/platform`.

## 5. Before real agencies use it

- **Free tiers are for testing only.** Render's free web service sleeps after ~15 minutes idle (first request then takes ~1 minute and scheduled checks pause) and its free PostgreSQL is deleted after 30 days. Upgrade both to paid plans before onboarding agencies.
- **Email/SMS:** set `EMAIL_DRIVER=resend` + `RESEND_API_KEY` + `EMAIL_FROM` (verified domain), and `SMS_DRIVER=termii` + `TERMII_API_KEY` + `TERMII_SENDER_ID`. Until then, messages are only written to the Render logs.
- **Subscriptions:** set `PAYSTACK_SECRET_KEY`, and in the Paystack dashboard set the webhook URL to `https://YOUR-VERCEL-DOMAIN/api/webhooks/paystack`. In production there is no simulated checkout.
- **Backups:** enable automated backups on the paid PostgreSQL plan.
- Complete the NDPA 2023 privacy/legal review noted in the README.
