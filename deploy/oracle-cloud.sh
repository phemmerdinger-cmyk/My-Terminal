#!/usr/bin/env bash
# Market Desk on Oracle Cloud's Always Free tier — run this in OCI Cloud Shell (Oracle console → >_ icon, top right).
#   bash <(curl -fsSL https://raw.githubusercontent.com/phemmerdinger-cmyk/My-Terminal/main/deploy/oracle-cloud.sh)
# Why Oracle: Always Free includes up to 10 TB/month of outbound data (Render's free plan: 5 GB, which Market Desk
# used up in ~3 weeks) and the server never sleeps. Everything here stays inside Always Free:
#   one network (VCN + public subnet + internet gateway), one VM — Ampere A1 Flex (1 OCPU, 6 GB, Arm) if Oracle has
#   capacity, otherwise the AMD VM.Standard.E2.1.Micro (1 GB) — with the default 47 GB boot disk.
# The VM installs Node 22 + Caddy (free HTTPS on <ip>.sslip.io), runs server.js as a service, and every 5 minutes pulls
# main and re-reads its secrets (like Render's auto-deploy). Secrets are typed here once and stored in the VM's
# metadata (visible only to this Oracle account); nothing is written to the repo.
# Custom free name: DOMAIN=marketdesk.duckdns.org bash <(curl …) — point the name's A record at the printed IP first.
# Re-running is safe: it reuses what exists; answer "y" to "update secrets" to change them (no SSH needed).
set -euo pipefail

NAME=market-desk
C="${OCI_TENANCY:?Run this in OCI Cloud Shell (OCI_TENANCY is not set)}"   # Always Free resources live in the root compartment
say() { printf '\n\033[1;33m== %s\033[0m\n' "$*"; }
q() { "$@" --raw-output 2>/dev/null || true; }   # oci call whose --query result we want as plain text ("" on error)
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT

say "Region ${OCI_REGION:-?} · tenancy root compartment"

# ---- network: VCN, internet gateway, default route + firewall, public subnet
VCN=$(q oci network vcn list -c "$C" --display-name "$NAME-vcn" --lifecycle-state AVAILABLE --query 'data[0].id')
if [ -z "$VCN" ] || [ "$VCN" = "null" ]; then
  say "Creating the network"
  VCN=$(oci network vcn create -c "$C" --display-name "$NAME-vcn" --cidr-blocks '["10.0.0.0/16"]' --dns-label mdvcn \
        --wait-for-state AVAILABLE --query 'data.id' --raw-output)
fi
IGW=$(q oci network internet-gateway list -c "$C" --vcn-id "$VCN" --query 'data[0].id')
if [ -z "$IGW" ] || [ "$IGW" = "null" ]; then
  IGW=$(oci network internet-gateway create -c "$C" --vcn-id "$VCN" --is-enabled true --display-name "$NAME-igw" \
        --wait-for-state AVAILABLE --query 'data.id' --raw-output)
fi
RT=$(oci network vcn get --vcn-id "$VCN" --query 'data."default-route-table-id"' --raw-output)
SL=$(oci network vcn get --vcn-id "$VCN" --query 'data."default-security-list-id"' --raw-output)
oci network route-table update --rt-id "$RT" --force >/dev/null \
  --route-rules "[{\"destination\":\"0.0.0.0/0\",\"destinationType\":\"CIDR_BLOCK\",\"networkEntityId\":\"$IGW\"}]"
port() { printf '{"source":"0.0.0.0/0","protocol":"6","tcpOptions":{"destinationPortRange":{"min":%s,"max":%s}}}' "$1" "$1"; }
oci network security-list update --security-list-id "$SL" --force >/dev/null \
  --ingress-security-rules "[$(port 22),$(port 80),$(port 443),{\"source\":\"0.0.0.0/0\",\"protocol\":\"1\",\"icmpOptions\":{\"type\":3,\"code\":4}}]" \
  --egress-security-rules '[{"destination":"0.0.0.0/0","protocol":"all"}]'
SUB=$(q oci network subnet list -c "$C" --vcn-id "$VCN" --display-name "$NAME-subnet" --query 'data[0].id')
if [ -z "$SUB" ] || [ "$SUB" = "null" ]; then
  SUB=$(oci network subnet create -c "$C" --vcn-id "$VCN" --cidr-block 10.0.0.0/24 --display-name "$NAME-subnet" \
        --dns-label mdsub --wait-for-state AVAILABLE --query 'data.id' --raw-output)
fi

# ---- secrets (copy them from Render → petersfinanceterminal → Environment)
ID=$(q oci compute instance list -c "$C" --display-name "$NAME" --lifecycle-state RUNNING --query 'data[0].id')
[ "$ID" = "null" ] && ID=""
KEYS="SITE_PASSWORD DESK_TOKEN FINNHUB_API_KEY FRED_API_KEY GEMINI_API_KEY UPSTASH_REDIS_REST_URL UPSTASH_REDIS_REST_TOKEN SEC_USER_AGENT GITHUB_TOKEN"
# Secrets can also come from a file, so nobody has to paste into the terminal: create ~/market-desk.env in the
# Oracle Code Editor (Developer tools → Code Editor) with lines like  SITE_PASSWORD=...  and run this again.
SECRETS_FILE="${SECRETS_FILE:-$HOME/market-desk.env}"
ENVB64=""; ENVFILE="$TMP/env"; : >"$ENVFILE"
if [ -s "$SECRETS_FILE" ]; then
  say "Reading secrets from $SECRETS_FILE"
  for K in $KEYS; do
    V=$(grep -m1 "^[[:space:]]*$K[[:space:]]*=" "$SECRETS_FILE" | sed -e 's/^[^=]*=//' -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/' | tr -d '\r' || true)
    if [ -n "$V" ]; then printf '%s=%s\n' "$K" "$V" >>"$ENVFILE"; echo " $K ✓ (${#V} characters)"; else echo " $K – not in the file, skipped"; fi
  done
  UPD=file
elif [ -n "$ID" ]; then read -rp "The server already exists. Update its secrets? [y/N] " UPD; else UPD=y; fi
if [ "${UPD,,}" = "y" ]; then
  say "Paste each value from Render, then press Enter (Enter alone skips one). The paste stays hidden; a ✓ confirms it. Paste: right-click → Paste, or Ctrl+Shift+V."
  for K in $KEYS; do
    read -rsp "$K: " V; V="${V//$'\r'/}"
    if [ -n "$V" ]; then printf '%s=%s\n' "$K" "$V" >>"$ENVFILE"; echo " ✓ got it (${#V} characters)"; else echo " – skipped"; fi
  done
fi
if [ "${UPD,,}" = "y" ] || [ "$UPD" = "file" ]; then
  # With a site password: public mode (the owner site behind it). Without one: the standard mode, whose sign-in page
  # uses the password built into server.js — public mode with no password would show nothing at all.
  { grep -q '^SITE_PASSWORD=' "$ENVFILE" && echo "MODE=public"; echo "PORT=3000"; cat "$ENVFILE"; } >"$TMP/env.full"
  ENVB64=$(base64 -w0 "$TMP/env.full")
fi

# ---- what the VM runs once on first boot (cloud-init)
cat >"$TMP/boot.sh" <<'BOOT'
#!/bin/bash
set -e
export DEBIAN_FRONTEND=noninteractive
APT="apt-get -o DPkg::Lock::Timeout=900 -y"
# Oracle's Ubuntu images reject everything but SSH in iptables; open the web ports and keep them open after reboots
iptables -C INPUT -p tcp -m multiport --dports 80,443 -m state --state NEW -j ACCEPT 2>/dev/null || \
  iptables -I INPUT -p tcp -m multiport --dports 80,443 -m state --state NEW -j ACCEPT
command -v netfilter-persistent >/dev/null && netfilter-persistent save || true
$APT update
$APT install curl git ca-certificates gpg apt-transport-https
curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && $APT install nodejs
curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
$APT update && $APT install caddy
MEM_MB=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
if [ "$MEM_MB" -lt 2000 ]; then   # the 1 GB AMD micro VM: 1 GB swap so a spike slows the server instead of crashing it
  [ -f /swapfile ] || { fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab; }
  swapon /swapfile 2>/dev/null || true; HEAP=640
else HEAP=2048; fi
id md >/dev/null 2>&1 || useradd -r -m -d /opt/md md
[ -d /opt/md/app/.git ] || sudo -u md git clone https://github.com/phemmerdinger-cmyk/My-Terminal.git /opt/md/app

# secrets + host come from the instance metadata (set by deploy/oracle-cloud.sh); re-read every 5 minutes
cat > /usr/local/bin/market-desk-env <<'ENV'
#!/bin/bash
# Writes /etc/market-desk.env from the instance metadata. Exit 0 = unchanged, 10 = changed.
doc=$(curl -fsS -H "Authorization: Bearer Oracle" http://169.254.169.254/opc/v2/instance/) || exit 0
get() { printf '%s' "$doc" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s),k=process.argv[1];process.stdout.write(String((j.extendedMetadata||{})[k]||(j.metadata||{})[k]||""))})' "$1"; }
b64=$(get md-env); hosts=$(get md-host)   # space-separated; the first is the main address
[ -n "$hosts" ] || hosts="$(curl -fsS https://checkip.amazonaws.com | tr -d '[:space:]' | tr . -).sslip.io"
host=${hosts%% *}
new=$(mktemp); { [ -n "$b64" ] && printf '%s' "$b64" | base64 -d; echo; echo "SELF_URL=https://$host"; } | grep -v '^$' > "$new"
printf '%s {\n  encode gzip\n  reverse_proxy 127.0.0.1:3000 {\n    header_up True-Client-IP {remote_host}\n  }\n}\n' "$(printf '%s' "$hosts" | sed 's/ \+/, /g')" > /etc/caddy/Caddyfile.new
changed=0
if ! cmp -s "$new" /etc/market-desk.env; then install -m 600 "$new" /etc/market-desk.env; changed=1; fi
if ! cmp -s /etc/caddy/Caddyfile.new /etc/caddy/Caddyfile; then mv /etc/caddy/Caddyfile.new /etc/caddy/Caddyfile; systemctl reload caddy 2>/dev/null || systemctl restart caddy; fi
rm -f "$new" /etc/caddy/Caddyfile.new
[ "$changed" = 1 ] && exit 10 || exit 0
ENV
chmod +x /usr/local/bin/market-desk-env
/usr/local/bin/market-desk-env || true

cat > /etc/systemd/system/market-desk.service <<UNIT
[Unit]
Description=Market Desk
After=network-online.target
[Service]
User=md
WorkingDirectory=/opt/md/app
EnvironmentFile=/etc/market-desk.env
ExecStart=/usr/bin/node --max-old-space-size=$HEAP server.js
Restart=always
RestartSec=5
[Install]
WantedBy=multi-user.target
UNIT
# auto-deploy: pull main and re-read secrets every 5 minutes; restart only when something changed
cat > /usr/local/bin/market-desk-update <<'UPD'
#!/bin/bash
cd /opt/md/app || exit 0
restart=0
/usr/local/bin/market-desk-env; [ $? = 10 ] && restart=1
before=$(sudo -u md git rev-parse HEAD)
sudo -u md git fetch -q origin main
next=$(sudo -u md git rev-parse FETCH_HEAD)
# go live only when GitHub's Tests run passed for exactly this version; otherwise keep the running one and look again in 5 minutes
if [ -n "$next" ] && [ "$before" != "$next" ] && curl -fsS --max-time 20 "https://api.github.com/repos/phemmerdinger-cmyk/My-Terminal/actions/workflows/tests.yml/runs?head_sha=$next&status=success&per_page=1" | grep -Eq '"total_count": *[1-9]'; then
  sudo -u md git merge -q --ff-only "$next" && restart=1
fi
[ "$restart" = 1 ] && systemctl restart market-desk || true
UPD
chmod +x /usr/local/bin/market-desk-update
cat > /etc/systemd/system/market-desk-update.service <<'UNIT'
[Service]
Type=oneshot
ExecStart=/usr/local/bin/market-desk-update
UNIT
cat > /etc/systemd/system/market-desk-update.timer <<'UNIT'
[Timer]
OnBootSec=2min
OnUnitActiveSec=5min
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now market-desk market-desk-update.timer
systemctl restart caddy
BOOT

# ---- create the server (or update the secrets of the existing one)
if [ -z "$ID" ]; then
  [ -f ~/.ssh/id_rsa.pub ] || ssh-keygen -q -t rsa -b 4096 -N "" -f ~/.ssh/id_rsa   # lets you `ssh ubuntu@<ip>` from Cloud Shell
  printf '{"ssh_authorized_keys":"%s","user_data":"%s"}' "$(tr -d '\n' < ~/.ssh/id_rsa.pub)" "$(base64 -w0 "$TMP/boot.sh")" >"$TMP/meta.json"   # md-env lives only in extended metadata (a key may not be in both)
  printf '{"md-env":"%s"}' "$ENVB64" >"$TMP/ext.json"
  ADS=$(oci iam availability-domain list -c "$C" --query "join(' ', data[*].name)" --raw-output)
  img() { oci compute image list -c "$C" --operating-system "Canonical Ubuntu" --operating-system-version "24.04" --shape "$1" \
          --sort-by TIMECREATED --sort-order DESC --query "data[?!contains(\"display-name\", 'Minimal')].id | [0]" --raw-output; }
  launch() { # shape, availability domain, image, extra args…
    local shape=$1 ad=$2 image=$3; shift 3
    oci compute instance launch -c "$C" --availability-domain "$ad" --shape "$shape" "$@" --image-id "$image" \
      --subnet-id "$SUB" --assign-public-ip true --display-name "$NAME" \
      --metadata "file://$TMP/meta.json" --extended-metadata "file://$TMP/ext.json" \
      --wait-for-state RUNNING --query 'data.id' --raw-output 2>"$TMP/err" || { grep -m1 '"message"' "$TMP/err" | sed 's/^ *//' >&2; return 1; }
  }
  say "Creating the free server (tries Arm A1 first, then the AMD micro VM)"
  A1IMG=$(img VM.Standard.A1.Flex)
  for AD in $ADS; do
    echo "Arm A1 (1 OCPU, 6 GB) in $AD…"
    ID=$(launch VM.Standard.A1.Flex "$AD" "$A1IMG" --shape-config '{"ocpus":1,"memoryInGBs":6}') && break || ID=""
  done
  if [ -z "$ID" ]; then
    MIMG=$(img VM.Standard.E2.1.Micro)
    for AD in $ADS; do
      echo "AMD micro (1 GB) in $AD…"
      ID=$(launch VM.Standard.E2.1.Micro "$AD" "$MIMG") && break || ID=""
    done
  fi
  [ -n "$ID" ] || { echo "Oracle has no free capacity right now in ${OCI_REGION:-this region}. Wait an hour and run this again."; exit 1; }
fi
IP=$(oci compute instance list-vnics --instance-id "$ID" --query 'data[0]."public-ip"' --raw-output)
HOST="${IP//./-}.sslip.io"
DOMAIN="${DOMAIN:-$(oci compute instance get --instance-id "$ID" --query 'data."extended-metadata"."md-host"' --raw-output 2>/dev/null | awk '$1 !~ /sslip\.io$/ {print $1}' || true)}"
[ -n "$DOMAIN" ] && [ "$DOMAIN" != "null" ] && HOST="$DOMAIN $HOST"   # custom name first (point its DNS A record at $IP)
EXT="{\"md-host\":\"$HOST\""; [ -n "$ENVB64" ] && EXT+=",\"md-env\":\"$ENVB64\""; EXT+="}"
if [ -z "$ENVB64" ]; then   # keep the secrets already stored
  OLD=$(oci compute instance get --instance-id "$ID" --query 'data."extended-metadata"."md-env"' --raw-output 2>/dev/null || true)
  [ -n "$OLD" ] && [ "$OLD" != "null" ] && EXT="{\"md-host\":\"$HOST\",\"md-env\":\"$OLD\"}"
fi
printf '%s' "$EXT" >"$TMP/ext.json"
oci compute instance update --instance-id "$ID" --extended-metadata "file://$TMP/ext.json" --force >/dev/null

MAIN=${HOST%% *}
say "Done. In about 5 minutes Market Desk will be at:  https://$MAIN"
echo "Server IP: $IP   (also https://${IP//./-}.sslip.io)"
echo "Bot HQ:  https://$MAIN/hq"
echo "Secret changes reach the server within 5 minutes (it re-reads them with each auto-update)."
echo "Laptop:  set PUBLIC_URL=https://$MAIN (instead of the onrender.com address)."
echo "Then suspend the Render service so the bots don't run in two places."
