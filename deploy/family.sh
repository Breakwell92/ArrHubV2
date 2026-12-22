#!/usr/bin/env bash
# Opens ArrHub to people outside your home, by https at your own domain, and nothing else. Run it as
# root, then forward one port on the router, as family.md says:
#
#   sudo ./family.sh --domain arrhub.example.com [--port 8443] [--dry-run]
#   sudo ./family.sh --remove
#
#   --domain   the name that points at your home connection
#   --port     the port the router forwards 443 to (default 8443)
#   --dry-run  run the checks and print what would be written, but write and start nothing
#   --remove   close the entrance and remove everything this script made
#
# It creates, and changes nothing else:
#   user arrhub-family                            runs Caddy, and can't log in
#   /etc/arrhub-family                            Caddy's settings and the firewall rules
#   /var/lib/arrhub-family                        the certificate
#   /etc/systemd/system/arrhub-family.service     Caddy, on the one port
#   /etc/systemd/system/arrhub.service.d/family.conf   opens ArrHub's family entrance
#
# What comes in on that port can only reach ArrHub's family entrance, 127.0.0.1:4849:
#   - Caddy has that one address in its settings, which only root can change, and no admin port.
#   - The kernel stops Caddy's user from connecting to anything else on this computer or at home.
#   - The entrance always asks who you are, takes no admin token and has no MCP. Settings
#     are there only for a person who signed in as an admin. Members can add and delete titles.
set -euo pipefail

entrance_port=4849
unit_name=arrhub-family
unit_file=/etc/systemd/system/$unit_name.service
drop_in=/etc/systemd/system/arrhub.service.d/family.conf
etc_dir=/etc/arrhub-family
data_dir=/var/lib/arrhub-family
app_unit=/etc/systemd/system/arrhub.service

domain=
port=8443
dry_run=no
remove=no

die() {
  echo "family.sh: $*" >&2
  exit 1
}

while (($# > 0)); do
  case $1 in
    --domain) domain=${2:?--domain needs a name}; shift 2 ;;
    --port) port=${2:?--port needs a number}; shift 2 ;;
    --dry-run) dry_run=yes; shift ;;
    --remove) remove=yes; shift ;;
    -h | --help) sed -n '2,23p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown option $1. See --help" ;;
  esac
done

[[ $dry_run == yes || $EUID -eq 0 ]] || die "run it as root, with sudo"
[[ $dry_run == yes ]] || command -v systemctl >/dev/null || die "this needs systemd"

if [[ $remove == yes ]]; then
  [[ $dry_run == no ]] || die "--remove has no dry run"
  systemctl disable --now "$unit_name" 2>/dev/null || true
  nft delete table inet arrhub_family 2>/dev/null || true
  rm -f "$unit_file" "$drop_in"
  rmdir /etc/systemd/system/arrhub.service.d 2>/dev/null || true
  rm -rf "$etc_dir" "$data_dir"
  if id -u arrhub-family >/dev/null 2>&1; then userdel arrhub-family; fi
  systemctl daemon-reload
  if systemctl is-active --quiet arrhub; then systemctl restart arrhub; fi
  echo "The family entrance is closed. Remove the port forward on the router too."
  exit 0
fi

[[ -n $domain ]] || die "--domain is needed"
label='[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?'
[[ $domain =~ ^($label\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])$ ]] ||
  die "--domain must be a plain name in lower case, such as arrhub.example.com: $domain"
if [[ ! $port =~ ^[0-9]{4,5}$ ]] || ((port < 1024 || port > 65535)); then
  die "--port must be 1024 to 65535"
fi
[[ $port != "$entrance_port" ]] || die "--port $port is where ArrHub itself listens. Choose another"

[[ $dry_run == yes || -f $app_unit ]] || die "ArrHub isn't installed. Run install.sh first"
caddy=$(command -v caddy) || die "Caddy isn't installed. See family.md"
nft=$(command -v nft) || die "nftables isn't installed. Install it with: sudo apt install nftables"
version=$("$caddy" version | sed -n 's/^v\{0,1\}\([0-9]*\.[0-9]*\).*/\1/p')
if [[ -z $version ]] || ((${version%.*} != 2 || ${version#*.} < 10)); then
  die "this needs Caddy 2.10 or newer, and this is ${version:-an unknown version}. See family.md"
fi
if ! { [[ $dry_run == no ]] && systemctl is-active --quiet "$unit_name"; }; then
  for used in "$port" "$entrance_port"; do
    # A second run finds ArrHub's own entrance open.
    [[ $used == "$entrance_port" && -f $drop_in ]] && continue
    if ss -Hltn "sport = :$used" | grep -q .; then
      die "something is already listening on port $used. Nothing was changed."
    fi
  done
fi

caddyfile=$(
  cat <<EOF
# Written by family.sh from ArrHub. Run it again to change this file.
{
	# Nothing can change these settings while it runs.
	admin off
	persist_config off
	skip_install_trust
	# The router sends 443 here. Port 80 stays closed, so there is nothing to redirect.
	https_port $port
	auto_https disable_redirects
	servers {
		protocols h1 h2
		strict_sni_host on
		max_header_size 16KB
		timeouts {
			read_header 10s
			idle 2m
		}
	}
}

https://$domain {
	tls {
		issuer acme {
			disable_http_challenge
		}
	}
	# As much as ArrHub itself takes.
	request_body {
		max_size 1MB
	}
	# The only place anything goes. Caddy itself says who is asking, whatever a visitor claims.
	reverse_proxy 127.0.0.1:$entrance_port
}
EOF
)

# In a table of its own, for this one user, so no other program or firewall rule is touched. It may
# answer visitors, reach the entrance, look up names and call the certificate authority.
rules=$(
  cat <<EOF
# Written by family.sh from ArrHub. Run it again to change this file.
table inet arrhub_family
delete table inet arrhub_family
table inet arrhub_family {
	chain output {
		type filter hook output priority filter; policy accept;
		meta skuid != "arrhub-family" accept
		ct state established,related accept
		ip daddr 127.0.0.1 tcp dport $entrance_port accept
		meta l4proto { tcp, udp } th dport 53 accept
		ip daddr { 0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.168.0.0/16, 224.0.0.0/3 } reject
		ip6 daddr { ::/127, ::ffff:0:0/96, fc00::/7, fe80::/10, ff00::/8 } reject
		fib daddr type local reject
		tcp dport 443 accept
		reject
	}
}
EOF
)

unit=$(
  cat <<EOF
# Written by family.sh from ArrHub. Run it again to change this file.
[Unit]
Description=ArrHub's family entrance
After=network-online.target nftables.service arrhub.service
Wants=network-online.target
# It stops, starts and restarts with ArrHub.
Requires=arrhub.service
PartOf=arrhub.service

[Service]
Type=notify
User=arrhub-family
Group=arrhub-family
Environment=XDG_DATA_HOME=$data_dir
Environment=XDG_CONFIG_HOME=$data_dir
# As root, before Caddy. If the rules don't load, Caddy doesn't start.
ExecStartPre=+$nft -f $etc_dir/rules.nft
ExecStart=$caddy run --config $etc_dir/Caddyfile --adapter caddyfile
Restart=on-failure
RestartSec=10
TimeoutStopSec=10

# It sees no media, no home folders and nothing of ArrHub's, and may listen on its one port only.
NoNewPrivileges=true
CapabilityBoundingSet=
SocketBindDeny=any
SocketBindAllow=tcp:$port
ProtectSystem=strict
ReadWritePaths=$data_dir
ProtectHome=true
InaccessiblePaths=-/var/lib/arrhub -/etc/arrhub -/mnt -/media -/srv
PrivateTmp=true
PrivateDevices=true
ProtectProc=invisible
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectKernelLogs=true
ProtectControlGroups=true
ProtectClock=true
ProtectHostname=true
RestrictSUIDSGID=true
RestrictRealtime=true
RestrictNamespaces=true
LockPersonality=true
MemoryDenyWriteExecute=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK
SystemCallArchitectures=native
SystemCallFilter=@system-service
SystemCallErrorNumber=EPERM
MemoryMax=512M
TasksMax=256

[Install]
WantedBy=multi-user.target arrhub.service
EOF
)

app_settings=$(
  cat <<EOF
# Written by family.sh from ArrHub. Only this computer can reach this port.
[Service]
Environment=ARRHUB_FAMILY_PORT=$entrance_port
Environment=ARRHUB_FAMILY_HOST=127.0.0.1
EOF
)

if [[ $dry_run == yes ]]; then
  echo "Checks passed. These would be written:"
  printf '\n== %s\n%s\n' "$etc_dir/Caddyfile" "$caddyfile" "$etc_dir/rules.nft" "$rules" \
    "$unit_file" "$unit" "$drop_in" "$app_settings"
  exit 0
fi

if ! id -u arrhub-family >/dev/null 2>&1; then
  useradd --system --user-group --home-dir "$data_dir" --no-create-home \
    --shell "$(command -v nologin || echo /usr/sbin/nologin)" arrhub-family
fi
install -d -m 0700 -o arrhub-family -g arrhub-family "$data_dir"
install -d -m 0750 -o root -g arrhub-family "$etc_dir"
install -d -m 0755 "$(dirname "$drop_in")"
echo "$caddyfile" >"$etc_dir/Caddyfile"
echo "$rules" >"$etc_dir/rules.nft"
chown root:arrhub-family "$etc_dir/Caddyfile" "$etc_dir/rules.nft"
chmod 0640 "$etc_dir/Caddyfile" "$etc_dir/rules.nft"
"$nft" -c -f "$etc_dir/rules.nft" || die "the firewall rules don't load. Nothing was started."
XDG_DATA_HOME=$data_dir XDG_CONFIG_HOME=$data_dir \
  setpriv --reuid=arrhub-family --regid=arrhub-family --clear-groups \
  "$caddy" validate --config "$etc_dir/Caddyfile" --adapter caddyfile >/dev/null ||
  die "Caddy doesn't take its settings. Nothing was started."
echo "$unit" >"$unit_file"
echo "$app_settings" >"$drop_in"
systemctl daemon-reload
systemctl restart arrhub

# The door opens only once what is behind it has answered as it should.
status_of() {
  curl -s -o /dev/null -m 5 -w '%{http_code}' "http://127.0.0.1:$entrance_port$1" || true
}
for _ in $(seq 30); do
  [[ $(status_of /api/health) == 200 ]] && break
  sleep 1
done
for check in "/api/health 200" "/api/library 401" "/api/settings 404" "/api/members 404" "/mcp 404"; do
  read -r path wanted <<<"$check"
  got=$(status_of "$path")
  if [[ $got != "$wanted" ]]; then
    systemctl disable --now "$unit_name" 2>/dev/null || true
    die "ArrHub answered $got for $path instead of $wanted, so the entrance stays closed.
  See: journalctl -u arrhub -n 50"
  fi
done
systemctl enable "$unit_name"
systemctl restart "$unit_name"

cat <<EOF
The family entrance is open on this computer's port $port, and nowhere else yet. Next:
  1. On the router, forward TCP port 443 to this computer's port $port. Forward nothing else.
  2. In ArrHub, set Settings > Remote access > Family address to https://$domain
Status:  systemctl status $unit_name
Log:     journalctl -u $unit_name -f
Close:   sudo $0 --remove
EOF
