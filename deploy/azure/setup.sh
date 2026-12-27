#!/bin/bash
# Turns a new Ubuntu 24.04 server into the Ride2Geda test server. main.bicep runs it once; running it again is safe and
# keeps the secrets and the data. Needs SITE_HOST, ADMIN_NAME, ADMIN_EMAIL, ADMIN_PASSWORD and TEST_SIGN_IN_CODE.
set -euo pipefail
home=/opt/ride2geda
export DEBIAN_FRONTEND=noninteractive

if [ ! -f /swapfile ]; then
  # Building needs more memory than running.
  fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile > /dev/null && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

apt-get -o DPkg::Lock::Timeout=600 update -q
apt-get -o DPkg::Lock::Timeout=600 install -qy docker.io docker-compose-v2 docker-buildx unattended-upgrades
systemctl enable --now docker
# Ubuntu installs security updates every day. Some need a restart: at 03:00 in Nigeria.
echo 'Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "02:00";' > /etc/apt/apt.conf.d/52ride2geda

if [ ! -f "$home/settings.env" ]; then
  # Only this server ever knows these. Without DATA_ENCRYPTION_KEY the stored photos and papers cannot be read.
  install -m 600 /dev/null "$home/settings.env.new"
  cat > "$home/settings.env.new" << SETTINGS
SITE_HOST=$SITE_HOST
ACME_EMAIL=$ADMIN_EMAIL
TEST_SIGN_IN_CODE=$TEST_SIGN_IN_CODE
POSTGRES_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$(openssl rand -hex 32)
WEB_SERVER_KEY=$(openssl rand -hex 32)
DATA_ENCRYPTION_KEY=$(openssl rand -base64 32)
SETTINGS
  mv "$home/settings.env.new" "$home/settings.env"
fi

bash "$home/code/deploy/azure/update.sh"

cd "$home/code"
compose=(docker compose --env-file "$home/settings.env" -f deploy/compose.yml)
if [ "$("${compose[@]}" exec -T db psql -U interride -tAc 'select count(*) from admins')" = 0 ]; then
  "${compose[@]}" exec -T -e ADMIN_PASSWORD api node dist/src/db/create-admin.js "$ADMIN_NAME" "$ADMIN_EMAIL"
fi

cat > /etc/systemd/system/ride2geda-update.service << 'UNIT'
[Unit]
Description=Put the newest Ride2Geda version online
After=docker.service network-online.target
[Service]
Type=oneshot
ExecStart=/bin/bash /opt/ride2geda/code/deploy/azure/update.sh
UNIT
cat > /etc/systemd/system/ride2geda-update.timer << 'UNIT'
[Unit]
Description=Look for a new Ride2Geda version
[Timer]
OnBootSec=5min
OnUnitInactiveSec=10min
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now ride2geda-update.timer
echo "Ride2Geda is at https://$SITE_HOST"
