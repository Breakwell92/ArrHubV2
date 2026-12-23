#!/usr/bin/env bash
# Lets an admin update ArrHub from the app, in Settings > Updates. Run it once, as root:
#
#   sudo /opt/arrhub/updates.sh [--dry-run]
#   sudo /opt/arrhub/updates.sh --remove
#
#   --dry-run  print what would be written, but write and start nothing
#   --remove   turn it off again and remove everything this script made
#
# It creates, and changes nothing else:
#   /etc/systemd/system/arrhub-update.path      watches /var/lib/arrhub/update-request
#   /etc/systemd/system/arrhub-update.service   runs /opt/arrhub/update-latest.js as root
#   /var/lib/arrhub-update                      how the last update went. Only root writes there
#
# ArrHub itself still runs without root. All it can do is touch that one file, which is never read:
# the updater then installs the latest release of github.com/Breakwell92/ArrHubV2 if it is newer,
# and nothing else.
set -euo pipefail

app_dir=/opt/arrhub
state_dir=/var/lib/arrhub-update
unit_dir=/etc/systemd/system

dry_run=no
remove=no

die() {
  echo "updates.sh: $*" >&2
  exit 1
}

while (($# > 0)); do
  case $1 in
    --dry-run) dry_run=yes; shift ;;
    --remove) remove=yes; shift ;;
    -h | --help) sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown option $1. See --help" ;;
  esac
done

path_unit=$(
  cat <<EOF
# Written by $app_dir/updates.sh. Run it again to change this file.
[Unit]
Description=Watch for an update asked for in ArrHub

[Path]
PathChanged=/var/lib/arrhub/update-request
Unit=arrhub-update.service

[Install]
WantedBy=multi-user.target
EOF
)

service_unit=$(
  cat <<EOF
# Written by $app_dir/updates.sh. Run it again to change this file.
[Unit]
Description=Update ArrHub to the latest release
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
ExecStart=$app_dir/node/bin/node $app_dir/update-latest.js
TimeoutStartSec=30min
# It writes to /opt/arrhub and /var/lib. The rest of the system is read-only or out of sight.
ProtectSystem=full
ProtectHome=true
PrivateTmp=true
NoNewPrivileges=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK
EOF
)

if [[ $dry_run == yes ]]; then
  [[ $remove == no ]] || die "--remove has no dry run"
  printf '== %s\n%s\n\n' "$unit_dir/arrhub-update.path" "$path_unit" \
    "$unit_dir/arrhub-update.service" "$service_unit"
  exit 0
fi

[[ $EUID -eq 0 ]] || die "run it as root, with sudo"
command -v systemctl >/dev/null || die "this needs systemd"

if [[ $remove == yes ]]; then
  systemctl disable --now arrhub-update.path 2>/dev/null || true
  rm -f "$unit_dir/arrhub-update.path" "$unit_dir/arrhub-update.service"
  rm -rf "$state_dir"
  systemctl daemon-reload
  echo "ArrHub can't be updated from the app any more. update.sh still works."
  exit 0
fi

[[ -f $unit_dir/arrhub.service ]] || die "ArrHub isn't installed. Run install.sh first"
[[ -f $app_dir/update-latest.js ]] || die "$app_dir is too old for this. Run update.sh first"

echo "$path_unit" >"$unit_dir/arrhub-update.path"
echo "$service_unit" >"$unit_dir/arrhub-update.service"
systemctl daemon-reload
systemctl enable arrhub-update.path
systemctl restart arrhub-update.path
# Last: ArrHub offers the button once this is there.
install -d -m 0755 -o root -g root "$state_dir"
echo "Done. An admin can now update ArrHub in Settings > Updates."
echo "Log:       journalctl -u arrhub-update"
echo "Turn off:  sudo $app_dir/updates.sh --remove"
