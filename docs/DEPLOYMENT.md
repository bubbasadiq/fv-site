# Deployment on a Linux server

This guide covers one Linux virtual machine (for example a Nobus VM) running the app behind nginx, with PostgreSQL either managed (for example Nobus managed PostgreSQL) or on the same machine. For the earlier Windows host notes, see DEPLOYMENT_WINDOWS.md.

## 1. What you need

- Ubuntu 22.04 or 24.04, 2 vCPU and 4 GB RAM is enough for the company
- Node.js 22 or later, and Corepack (`corepack enable`)
- PostgreSQL 14 or later, reachable from the VM
- A domain name pointing at the VM, for example `ops.fronteraverde.ng`
- A persistent disk path for uploaded documents, for example `/var/lib/fv-site/documents`

## 2. Environment

Create `/etc/fv-site/env` (readable only by the service user) from `.env.example`:

```
DATABASE_URL=postgresql://fv_app:STRONG_PASSWORD@DB_HOST:5432/fv_operations?sslmode=require
BETTER_AUTH_URL=https://ops.fronteraverde.ng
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
ADMIN_EMAIL=you@fronteraverde.ng ADMIN_NAME="Your Name" corepack pnpm db:create-admin
ADMIN_EMAIL=you@fronteraverde.ng corepack pnpm db:seed-rbac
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

## 5. nginx and HTTPS

```
server {
    listen 443 ssl http2;
    server_name ops.fronteraverde.ng;

    ssl_certificate     /etc/letsencrypt/live/ops.fronteraverde.ng/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/ops.fronteraverde.ng/privkey.pem;

    # Uploads are capped at 10 MB by the app; leave a little room for the form.
    client_max_body_size 11m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        # Required: the app rate-limits sign-in by client address.
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}

server {
    listen 80;
    server_name ops.fronteraverde.ng;
    return 301 https://$host$request_uri;
}
```

Use certbot to issue the certificate. Set `X-Forwarded-For` to `$remote_addr` as shown, not `$proxy_add_x_forwarded_for`, so the app sees one trusted address.

## 6. Health check

`GET /api/health` returns 200 with `{"status":"ok"}` when the database is reachable, every migration is applied and the document folder is writable, and 503 otherwise. Point uptime monitoring at it.

## 7. Backups

Both the database and the document folder must be backed up together.

```
# /etc/cron.d/fv-site-backup, nightly at 01:30
30 1 * * * fvsite pg_dump --format=custom "$DATABASE_URL" > /var/backups/fv-site/db-$(date +\%F).dump && tar -czf /var/backups/fv-site/documents-$(date +\%F).tar.gz -C /var/lib/fv-site documents
```

Copy `/var/backups/fv-site` off the machine (for example to Nobus object storage) and keep at least 30 days. Rehearse a restore with `pg_restore` into a scratch database before go-live.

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
