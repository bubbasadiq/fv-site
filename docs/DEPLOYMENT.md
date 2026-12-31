# Deployment on a Linux server

This guide covers one Linux virtual machine (for example a Nobus VM) running the app behind nginx, with PostgreSQL either managed (for example Nobus managed PostgreSQL) or on the same machine. For the earlier Windows host notes, see DEPLOYMENT_WINDOWS.md.

## 1. What you need

- Ubuntu 22.04 or 24.04, 2 vCPU and 4 GB RAM is enough for the company
- Node.js 22 or later, and Corepack (`corepack enable`)
- PostgreSQL 14 or later, reachable from the VM
- A domain name pointing at the VM, for example `ops.fronteraverdeng.com`
- A persistent disk path for uploaded documents, for example `/var/lib/fv-site/documents`

## 2. Environment

Create `/etc/fv-site/env` (readable only by the service user) from `.env.example`:

```
DATABASE_URL=postgresql://fv_app:STRONG_PASSWORD@DB_HOST:5432/fv_operations?sslmode=require
BETTER_AUTH_URL=https://ops.fronteraverdeng.com
BETTER_AUTH_SECRET=<output of: openssl rand -base64 32>
FV_DOCUMENT_STORAGE_PATH=/var/lib/fv-site/documents
NODE_ENV=production
```

- `BETTER_AUTH_URL` must be exactly the address staff type in the browser, including `https`. If it differs, sign-in and uploads are refused.
- Add `?sslmode=require` when the database is on another machine.
- The app checks these values when it starts and refuses to start, naming the variable, if one is missing or wrong.

## 3. Database, first time only

```
corepack pnpm install --frozen-lockfile
corepack pnpm db:migrate
ADMIN_EMAIL=you@fronteraverdeng.com ADMIN_NAME="Your Name" corepack pnpm db:create-admin
ADMIN_EMAIL=you@fronteraverdeng.com corepack pnpm db:seed-rbac
```

`db:create-admin` prints a temporary password once. Sign in and change it from your name at the bottom of the sidebar. Then create departments and staff accounts from Administration.

Never run `pnpm test:seed` against this database.

## 4. Build and run

```
corepack pnpm build
```

Run it as a service with systemd, `/etc/systemd/system/fv-site.service`:

```
[Unit]
Description=Frontera Verde Operations
After=network.target

[Service]
User=fvsite
WorkingDirectory=/opt/fv-site/app
EnvironmentFile=/etc/fv-site/env
ExecStart=/usr/bin/env corepack pnpm start --hostname 127.0.0.1 --port 3000
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```
sudo systemctl enable --now fv-site
```

Run one instance only. Sign-in throttling is kept in the app's memory.

## 5. Public address, HTTPS and backups

Two things are done outside the server first:

1. In the DNS for fronteraverdeng.com, add an A record for `ops` pointing at the VM's public IP.
2. In the Nobus console, allow inbound ports 80 and 443 from anywhere in the VM's security group. Keep port 22 limited to your own address.

Then, on the server:

```
cd /opt/fv-site/app
sudo bash scripts/server/go-live.sh ops.fronteraverdeng.com you@fronteraverdeng.com
```

The script checks the DNS record, installs nginx and certbot, gets the certificate (it renews itself), sets `BETTER_AUTH_URL` to the https address, restarts the app, and turns on nightly backups at 01:30 that keep 30 days. It stops with a plain message if the DNS record or the ports are not ready yet, and it is safe to run again.

After it finishes, the old SSH tunnel to localhost:3000 no longer signs in, because the app now expects the https address.

## 6. Health check

`GET /api/health` returns 200 with `{"status":"ok"}` when the database is reachable, every migration is applied and the document folder is writable, and 503 otherwise. Point uptime monitoring at it.

## 7. Backups

`go-live.sh` installs `/usr/local/bin/fv-backup`, which reads the app's own settings, dumps the database and archives the document folder into `/var/backups/fv-site`, and keeps 30 days. It runs nightly from `/etc/cron.d/fv-site-backup` and writes one line per run to `/var/backups/fv-site/backup.log`. Run it by hand at any time with `sudo -u fvsite /usr/local/bin/fv-backup`.

Copy `/var/backups/fv-site` off the machine (for example to Nobus object storage). To restore a day into a scratch database:

```
createdb fv_restore
pg_restore --no-owner -d fv_restore /var/backups/fv-site/db-2027-01-05.dump
```

## 7a. Before staff start

Run the read-only check. It changes nothing and lists anything that needs attention: test accounts, test departments, records left from testing, accounts without a role or department, and the app address.

```
sudo -u fvsite -H bash -c 'cd /opt/fv-site/app; set -a; . /etc/fv-site/env; set +a; node scripts/db/go-live-check.cjs'
```

Staff who request materials from the stores must be members of the department that holds the stock, usually Logistics and Stores.

## 8. Releasing an update

The app is checked out in `/opt/fv-site/app` and runs as the `fvsite` user. Migrations and builds need the settings in `/etc/fv-site/env`, so load them first. Save this once as `/usr/local/bin/fv-update`:

```bash
sudo tee /usr/local/bin/fv-update >/dev/null <<'SCRIPT'
#!/bin/bash
set -e
sudo -u fvsite -H bash -c 'set -e; cd /opt/fv-site/app; set -a; . /etc/fv-site/env; set +a; git checkout main; git pull --ff-only; corepack pnpm install --frozen-lockfile; corepack pnpm db:migrate; corepack pnpm build'
sudo systemctl restart fv-site
sleep 5
curl -s localhost:3000/api/health; echo
SCRIPT
sudo chmod +x /usr/local/bin/fv-update
```

After merging a pull request into `main`, log in to the server and run `fv-update`. It stops at the first failing step and leaves the running app untouched until the restart. Success ends with `{"status":"ok",...}`.

Before merging a release that changes `prisma/schema.prisma`, run `pnpm db:check` against a scratch PostgreSQL server to prove the migrations and the schema agree.

## Sign-in limits

Sign-in is limited to 30 attempts per minute per client address (`AUTH_SIGNIN_LIMIT_PER_MINUTE`). Staff in one office share an address, so raise this if a large team signs in at the same moment. Sessions last 7 days, so most people sign in once a week.
