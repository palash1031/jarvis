#!/bin/bash
# Runs on the server. "npm run deploy" sends it there, together with the brain. It can run as often as you like.
set -euo pipefail
address=$1 # like nara.example.com
upload=$(cd "$(dirname "$0")/.." && pwd) # the new version, which just arrived
trap 'rm -rf "$upload"' EXIT # if this stops halfway, your settings don't stay behind
exec 9> /run/nara-deploy.lock
flock 9 # one update at a time

# ---------- 1. What the server needs ----------

get() { DEBIAN_FRONTEND=noninteractive apt-get -qq -o DPkg::Lock::Timeout=600 "$@" > /dev/null; }

if [[ ! -e /etc/nara-is-set-up ]]; then
  echo "Setting up the server. This takes a few minutes, but only the first time."
  # A new server is busy with itself first, and then maybe with its own updates.
  cloud-init status --wait > /dev/null 2>&1 || true
  systemd-run -q --wait -p "After=apt-daily.service apt-daily-upgrade.service" true
  get update
  get install -y curl gpg sqlite3 ufw unattended-upgrades

  # Node and Caddy come straight from their makers, because the ones that come with Ubuntu are old.
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource.gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/node.gpg
  echo "deb [signed-by=/usr/share/keyrings/node.gpg] https://deb.nodesource.com/node_24.x nodistro main" > /etc/apt/sources.list.d/node.list
  curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/caddy.gpg
  echo "deb [signed-by=/usr/share/keyrings/caddy.gpg] https://dl.cloudsmith.io/public/caddy/stable/deb/debian any-version main" > /etc/apt/sources.list.d/caddy.list
  get update
  get install -y nodejs caddy

  # The brain runs as a user of its own, who isn't allowed to do anything else here.
  id nara > /dev/null 2>&1 || useradd --system --shell /usr/sbin/nologin nara

  # Nobody can knock on any other door than SSH (for you) and the web (for Caddy).
  for door in 22/tcp 80/tcp 443; do ufw allow "$door" > /dev/null; done
  ufw --force enable > /dev/null

  # Security updates install themselves. If one needs a restart, that happens at 08:00 UTC, when it's night in America.
  cat > /etc/apt/apt.conf.d/60nara << 'END'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
Unattended-Upgrade::Origins-Pattern { "site=deb.nodesource.com"; "site=dl.cloudsmith.io"; };
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "08:00";
END

  # Room on the disk for when the memory is full.
  if [[ ! -e /swapfile ]]; then
    fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile > /dev/null
    swapon /swapfile 2> /dev/null && echo "/swapfile none swap sw 0 0" >> /etc/fstab
  fi
  touch /etc/nara-is-set-up
fi

# ---------- 2. Put the new version next to the old one ----------

# There are two places for a brain, 4141 and 4142. Caddy sends people to one of them. The new version goes in the other one.
if grep -q 127.0.0.1:4141 /etc/caddy/Caddyfile; then old=4141 new=4142; else old=4142 new=4141; fi
systemctl stop nara@$new 2> /dev/null || true # it may still be finishing its answers after the last update

echo "Installing the new version."
mkdir -p /srv/nara
rm -rf /srv/nara/$new
mv "$upload" /srv/nara/$new
cd /srv/nara/$new
chown -R root:nara .
chmod 750 .
chmod 640 deploy/.env
(cd brain && npm ci --omit=dev --ignore-scripts --no-audit --no-fund --no-update-notifier --loglevel=error > /dev/null)
install -m 644 deploy/nara*.service deploy/nara*.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable -q --now nara-backup.timer

# ---------- 3. Switch over, if the new version works ----------

give_up() {
  echo "$1"
  systemctl stop nara@$new
  systemctl is-active -q nara@$old && echo "So the old version just keeps running."
  exit 1
}

cd brain
runuser -u nara -- node --env-file=../deploy/.env --input-type=module -e '
  import Claude from "@anthropic-ai/sdk";
  await new Claude().models.list({ limit: 1 }).catch(({ message }) => { console.log(message); process.exit(1); }); // this is free
' || give_up "The new version can't talk to Claude. Is the ANTHROPIC_API_KEY in deploy/.env right?"

systemctl start nara@$new
for try in {1..40}; do
  [[ $(curl -s 127.0.0.1:$new) == "sign in" ]] && break
  [[ $try == 40 ]] && { journalctl -u nara@$new -n 15 -o cat --no-pager; give_up "The new version doesn't start."; }
  sleep 0.25
done

sed "s/ADDRESS/$address/; s/PLACE/$new/" ../deploy/Caddyfile > /etc/caddy/new
problem=$(caddy validate --adapter caddyfile --config /etc/caddy/new 2>&1) || give_up "Something is wrong in deploy/Caddyfile: $(tail -n 1 <<< "$problem")"

# From now on, questions go to the new version. After a restart of the server too.
mv /etc/caddy/new /etc/caddy/Caddyfile
systemctl reload-or-restart caddy
systemctl enable -q nara@$new
systemctl disable -q nara@$old
sleep 1 # for a question that was just on its way
systemctl stop --no-block nara@$old # it finishes its answers first
echo "Switched to the new version."
