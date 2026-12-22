#!/usr/bin/env bash
# Keeps a free DuckDNS name pointing at your home, as its internet address changes. Run it as root:
#
#   sudo ./duckdns.sh --name arrhub-example [--dry-run]
#   sudo ./duckdns.sh --remove
#
#   --name     your DuckDNS name, with or without .duckdns.org
#   --dry-run  print what would be written, but ask, write and start nothing
#   --remove   stop updating the name and remove everything this script made
#
# It asks for your DuckDNS token without showing it. The token works like a password: whoever has it
# can point your name somewhere else. It never goes in a command, a log or the shell's history.
#
# It creates, and changes nothing else:
#   /etc/arrhub-duckdns/token                    the token, root only
#   /usr/local/lib/arrhub-duckdns/update         tells DuckDNS the address
#   /etc/systemd/system/arrhub-duckdns.service   runs that, as a user that exists only meanwhile
#   /etc/systemd/system/arrhub-duckdns.timer     every 5 minutes
#
# It opens no port. It does publish your home's internet address, under that name.
set -euo pipefail

unit=arrhub-duckdns
etc_dir=/etc/$unit
lib_dir=/usr/local/lib/$unit
service_file=/etc/systemd/system/$unit.service
timer_file=/etc/systemd/system/$unit.timer

name=
dry_run=no
remove=no

die() {
  echo "duckdns.sh: $*" >&2
  exit 1
}

while (($# > 0)); do
  case $1 in
    --name) name=${2:?--name needs a name}; shift 2 ;;
    --dry-run) dry_run=yes; shift ;;
    --remove) remove=yes; shift ;;
    -h | --help) sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    # Not repeated, in case it is the token.
    *) die "unknown option. See --help" ;;
  esac
done

[[ $dry_run == yes || $EUID -eq 0 ]] || die "run it as root, with sudo"
[[ $dry_run == yes ]] || command -v systemctl >/dev/null || die "this needs systemd"

if [[ $remove == yes ]]; then
  [[ $dry_run == no ]] || die "--remove has no dry run"
  systemctl disable --now "$unit.timer" 2>/dev/null || true
  rm -f "$service_file" "$timer_file"
  rm -rf "$etc_dir" "$lib_dir"
  systemctl daemon-reload
  echo "The name is no longer updated. DuckDNS keeps the last address until you delete the name there."
  exit 0
fi

[[ -n $name ]] || die "--name is needed"
name=${name%.duckdns.org}
[[ $name =~ ^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$ ]] ||
  die "--name must be a plain DuckDNS name in lower case, such as arrhub-example"
command -v curl >/dev/null || die "curl isn't installed. Install it with: sudo apt install curl"

update=$(
  cat <<'EOF'
#!/usr/bin/env bash
# Written by duckdns.sh from ArrHub. Run it again to change this file.
set -euo pipefail
token=$(<"$CREDENTIALS_DIRECTORY/token")
# DuckDNS takes the address this comes from. By IPv4 only, as that is what the router forwards. What
# holds the token goes to curl on stdin, since anyone can read a program's arguments.
answer=$(
  printf 'url = "https://www.duckdns.org/update?domains=%s&token=%s&verbose=true"\n' \
    "$DUCKDNS_NAME" "$token" |
    curl --disable --config - --ipv4 --silent --show-error --fail --proto '=https' \
      --max-time 20 --retry 2
)
mapfile -t lines <<<"$answer"
if [[ ${lines[0]} != OK ]]; then
  echo "DuckDNS refused the update of $DUCKDNS_NAME. Check the name and the token." >&2
  exit 1
fi
echo "$DUCKDNS_NAME.duckdns.org is ${lines[1]:-set} (${lines[3]:-OK})"
EOF
)

service=$(
  cat <<EOF
# Written by duckdns.sh from ArrHub. Run it again to change this file.
[Unit]
Description=Point $name.duckdns.org at this home
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
Environment=DUCKDNS_NAME=$name
LoadCredential=token:$etc_dir/token
ExecStart=$lib_dir/update
TimeoutStartSec=90

# A user that exists only while it runs, and sees no media, no home folders and nothing of ArrHub's.
DynamicUser=true
CapabilityBoundingSet=
ProtectHome=true
InaccessiblePaths=-/var/lib/arrhub -/etc/arrhub -/mnt -/media -/srv
PrivateDevices=true
ProtectProc=invisible
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectKernelLogs=true
ProtectControlGroups=true
ProtectClock=true
ProtectHostname=true
RestrictRealtime=true
RestrictNamespaces=true
LockPersonality=true
MemoryDenyWriteExecute=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK
SystemCallArchitectures=native
SystemCallFilter=@system-service
SystemCallErrorNumber=EPERM
EOF
)

timer=$(
  cat <<EOF
# Written by duckdns.sh from ArrHub. Run it again to change this file.
[Unit]
Description=Keep $name.duckdns.org pointing at this home

[Timer]
OnBootSec=30s
OnCalendar=*:0/5
RandomizedDelaySec=60s

[Install]
WantedBy=timers.target
EOF
)

if [[ $dry_run == yes ]]; then
  echo "These would be written, and your token to $etc_dir/token:"
  printf '\n== %s\n%s\n' "$lib_dir/update" "$update" "$service_file" "$service" "$timer_file" "$timer"
  exit 0
fi

# From the terminal itself, and not shown.
read -rsp "Paste your DuckDNS token, then press Enter (it stays hidden): " token </dev/tty ||
  die "there is no terminal to ask for the token on"
echo
token=${token//[[:space:]]/}
[[ $token =~ ^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$ ]] ||
  die "that isn't a DuckDNS token, which is 36 letters, digits and dashes. Nothing was changed."

install -d -m 0700 -o root -g root "$etc_dir"
(umask 077 && printf '%s\n' "$token" >"$etc_dir/token.new")
mv "$etc_dir/token.new" "$etc_dir/token"
unset token
install -d -m 0755 -o root -g root "$lib_dir"
echo "$update" >"$lib_dir/update"
chmod 0755 "$lib_dir/update"
echo "$service" >"$service_file"
echo "$timer" >"$timer_file"
systemctl daemon-reload

if ! systemctl start "$unit.service"; then
  systemctl disable --now "$unit.timer" 2>/dev/null || true
  journalctl -u "$unit" -n 5 -o cat --no-pager >&2 || true
  die "the first update failed, so the name isn't being updated. Run this again with the right name and token."
fi
systemctl enable --now "$unit.timer"
journalctl -u "$unit" -n 5 -o cat --no-pager | grep 'duckdns\.org is' | tail -n 1 || true

cat <<EOF
That address must be the one on your router's status page. If it isn't, for example because this
computer uses a VPN, stop here and run: sudo $0 --remove
Status:  systemctl list-timers $unit.timer
Log:     journalctl -u $unit
Remove:  sudo $0 --remove
EOF
