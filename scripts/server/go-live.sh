#!/bin/bash
# Puts the app on a public HTTPS address and turns on nightly backups.
# Run once on the server, as a user with sudo:
#   sudo bash scripts/server/go-live.sh ops.fronteraverdeng.com you@fronteraverdeng.com
# Safe to run again: it rewrites the same files and renews nothing it does not need to.
set -euo pipefail

DOMAIN="${1:-}"
EMAIL="${2:-}"
ENV_FILE=/etc/fv-site/env
APP_PORT=3000

if [ -z "$DOMAIN" ] || [ -z "$EMAIL" ]; then
  echo "Usage: sudo bash scripts/server/go-live.sh <domain> <email for certificate notices>"
  exit 1
fi
if [ "$(id -u)" -ne 0 ]; then echo "Run with sudo."; exit 1; fi
if [ ! -f "$ENV_FILE" ]; then echo "$ENV_FILE not found. Is the app installed?"; exit 1; fi

echo "1/6 Checking that $DOMAIN points at this server"
PUBLIC_IP=$(curl -s --max-time 10 https://api.ipify.org || true)
RESOLVED=$(getent ahostsv4 "$DOMAIN" | awk 'NR==1{print $1}' || true)
if [ -z "$RESOLVED" ]; then
  echo "  $DOMAIN does not resolve yet. Add an A record for it pointing at ${PUBLIC_IP:-the public IP of this server}, wait a few minutes, and run this again."
  exit 1
fi
if [ -n "$PUBLIC_IP" ] && [ "$RESOLVED" != "$PUBLIC_IP" ]; then
  echo "  $DOMAIN points at $RESOLVED, but this server is $PUBLIC_IP. Fix the A record first."
  exit 1
fi
echo "  OK, $DOMAIN is $RESOLVED"

echo "2/6 Installing nginx and certbot"
apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq nginx certbot python3-certbot-nginx >/dev/null
command -v pg_dump >/dev/null || DEBIAN_FRONTEND=noninteractive apt-get install -y -qq postgresql-client >/dev/null
if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then
  ufw allow 'Nginx Full' >/dev/null
  echo "  Opened ports 80 and 443 in the server firewall"
fi

echo "3/6 Writing the nginx site"
cat > /etc/nginx/sites-available/fv-site <<NGINX
server {
    listen 80;
    server_name $DOMAIN;

    # Uploads are capped at 10 MB by the app; leave a little room for the form.
    client_max_body_size 11m;

    location / {
        proxy_pass http://127.0.0.1:$APP_PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        # Required: the app rate-limits sign-in by client address. One trusted address, not a list.
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$remote_addr;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 120s;
    }
}
NGINX
ln -sf /etc/nginx/sites-available/fv-site /etc/nginx/sites-enabled/fv-site
rm -f /etc/nginx/sites-enabled/default
nginx -t -q
systemctl reload nginx

echo "4/6 Getting the HTTPS certificate"
if ! certbot --nginx -d "$DOMAIN" --redirect --non-interactive --agree-tos -m "$EMAIL" --keep-until-expiring -q; then
  echo "  The certificate could not be issued. Most often port 80 is closed: open ports 80 and 443 to the internet"
  echo "  in the Nobus security group for this VM, then run this again. Nothing else has been changed yet."
  exit 1
fi
echo "  Certificate installed; it renews automatically"

echo "5/6 Pointing the app at https://$DOMAIN"
cp "$ENV_FILE" "$ENV_FILE.before-go-live"
if grep -q '^BETTER_AUTH_URL=' "$ENV_FILE"; then
  sed -i "s|^BETTER_AUTH_URL=.*|BETTER_AUTH_URL=https://$DOMAIN|" "$ENV_FILE"
else
  echo "BETTER_AUTH_URL=https://$DOMAIN" >> "$ENV_FILE"
fi
systemctl restart fv-site
for i in $(seq 1 20); do
  if curl -s --max-time 5 "https://$DOMAIN/api/health" | grep -q '"status":"ok"'; then break; fi
  sleep 3
done
curl -s --max-time 10 "https://$DOMAIN/api/health"; echo

echo "6/6 Nightly backups of the database and documents"
install -d -o fvsite -g fvsite -m 750 /var/backups/fv-site
cat > /usr/local/bin/fv-backup <<'BACKUP'
#!/bin/bash
# Nightly backup. Reads the database address from the app's own settings, keeps 30 days.
set -euo pipefail
set -a; . /etc/fv-site/env; set +a
DAY=$(date +%F)
DIR=/var/backups/fv-site
pg_dump --format=custom "$DATABASE_URL" > "$DIR/db-$DAY.dump"
tar -czf "$DIR/documents-$DAY.tar.gz" -C "$(dirname "$FV_DOCUMENT_STORAGE_PATH")" "$(basename "$FV_DOCUMENT_STORAGE_PATH")"
find "$DIR" -name 'db-*.dump' -mtime +30 -delete
find "$DIR" -name 'documents-*.tar.gz' -mtime +30 -delete
echo "$(date -Is) backup ok" >> "$DIR/backup.log"
BACKUP
chmod 755 /usr/local/bin/fv-backup
echo "30 1 * * * fvsite /usr/local/bin/fv-backup 2>> /var/backups/fv-site/backup.log" > /etc/cron.d/fv-site-backup
sudo -u fvsite /usr/local/bin/fv-backup
ls -lh /var/backups/fv-site | tail -3

echo
echo "Done. Staff can now open https://$DOMAIN"
echo "The SSH tunnel to localhost:3000 no longer signs in, because the app now expects https://$DOMAIN."
