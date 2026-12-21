#!/usr/bin/env bash
# Runs an existing qBittorrent profile as its own systemd service, with qbittorrent-nox, so it keeps
# seeding and downloading with no desktop session and no other app to start it. Run it as root:
#
#   sudo ./qbittorrent.sh --user NAME --profile DIR [--port 8090] [--dry-run]
#
#   --user     the user qBittorrent runs as, who owns the profile and the downloads
#   --profile  the folder qBittorrent was started with --profile=, which holds qBittorrent/config
#   --port     the Web UI port (default: the one in the profile, else 8080)
#   --dry-run  run the checks and print the service file, but write and start nothing
#
# It creates /etc/systemd/system/qbittorrent-nox.service and starts it, and changes nothing else.
# The profile is used as it is, so torrents, categories, save paths and the Web UI settings carry over.
# It never stops another qBittorrent: close the one using the profile first, and it refuses until then.
set -euo pipefail

unit_name=qbittorrent-nox
unit_file=/etc/systemd/system/$unit_name.service

user=
profile=
port=
dry_run=no

die() {
  echo "qbittorrent.sh: $*" >&2
  exit 1
}

while (($# > 0)); do
  case $1 in
    --user) user=${2:?--user needs a name}; shift 2 ;;
    --profile) profile=${2:?--profile needs a folder}; shift 2 ;;
    --port) port=${2:?--port needs a number}; shift 2 ;;
    --dry-run) dry_run=yes; shift ;;
    -h | --help) sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown option $1. See --help" ;;
  esac
done

[[ -n $user ]] || die "--user is needed"
[[ -n $profile ]] || die "--profile is needed"
[[ $dry_run == yes || $EUID -eq 0 ]] || die "run it as root, with sudo"
[[ $dry_run == yes ]] || command -v systemctl >/dev/null || die "this needs systemd"

nox=$(command -v qbittorrent-nox) ||
  die "qbittorrent-nox isn't installed. Install it with: sudo apt install qbittorrent-nox
  Use the same version as the qBittorrent that made the profile, or a newer one."

id "$user" >/dev/null 2>&1 || die "there is no user $user"

[[ $profile == /* ]] || die "--profile needs an absolute path: $profile"
[[ $profile != *[\\\"]* ]] || die "--profile can't hold a backslash or a double quote: $profile"
profile=${profile%/}
config=$profile/qBittorrent/config/qBittorrent.conf
[[ -f $config ]] || die "$profile is not a qBittorrent profile: there is no $config"
owner=$(stat -c %U "$profile/qBittorrent")
[[ $owner == "$user" ]] || die "the profile belongs to $owner, not $user. Give --user $owner"

if [[ -z $port ]]; then
  port=$(sed -n 's/^WebUI\\Port=\([0-9]\+\)\s*$/\1/p' "$config" | head -n 1)
  port=${port:-8080}
fi
if [[ ! $port =~ ^[0-9]+$ ]] || ((port < 1024 || port > 65535)); then
  die "--port must be 1024 to 65535"
fi

# This script and the sudo that started it carry --profile too, so they and their parents are left
# out. So is the service's own qBittorrent on a second run, which only rewrites the file.
skip=" $$ "
pid=$$
while [[ $pid -gt 1 ]]; do
  pid=$(ps -o ppid= -p "$pid" | tr -d ' ') || break
  [[ -n $pid ]] || break
  skip+="$pid "
done
ours_pid=0
ours_port=
if [[ $dry_run == no ]] && systemctl is-active --quiet "$unit_name"; then
  ours_pid=$(systemctl show -p MainPID --value "$unit_name")
  ours_port=$(sed -n 's/^ExecStart=.*--webui-port=\([0-9]\+\).*/\1/p' "$unit_file" 2>/dev/null || true)
  skip+="$ours_pid "
fi

# Another qBittorrent with this profile would fight over its torrents, so the user closes it first.
profile_pattern=$(printf '%s' "$profile" | sed 's/[][\\.*^$+?(){}|]/\\&/g')
for pid in $(pgrep -f -- "--profile[= ]$profile_pattern/?( |\$)" || true); do
  [[ $skip == *" $pid "* ]] && continue
  # The subshell that ran pgrep was a copy of this script, with the same command line, and is gone.
  [[ -d /proc/$pid ]] || continue
  die "a qBittorrent is already running with $profile. Close it first (in ArrHub v1, quit the app),
  then run this again. Nothing was changed."
done
if [[ $port != "$ours_port" ]] && ss -Hltn "sport = :$port" | grep -q .; then
  die "something is already listening on port $port. Close the qBittorrent using it first,
  or give another --port. Nothing was changed."
fi

unit=$(
  cat <<EOF
# Written by qbittorrent.sh from ArrHub. Run it again to change this file.
[Unit]
Description=qBittorrent (headless)
Documentation=man:qbittorrent-nox(1)
After=network-online.target
Wants=network-online.target

[Service]
Type=exec
User=$user
# New downloads stay writable by the owner's group, so a service in that group, such as ArrHub,
# can hard-link them into the library.
UMask=0002
ExecStart=$nox "--profile=${profile//%/%%}" --webui-port=$port --confirm-legal-notice
Restart=on-failure
RestartSec=5
# Gives qBittorrent time to save resume data for every torrent.
TimeoutStopSec=60

[Install]
WantedBy=multi-user.target
EOF
)

if [[ $dry_run == yes ]]; then
  echo "Checks passed. This would be written to $unit_file:"
  echo
  echo "$unit"
  exit 0
fi

echo "$unit" >"$unit_file"
systemctl daemon-reload
systemctl enable "$unit_name"
systemctl restart "$unit_name"

cat <<EOF
qBittorrent runs as the service $unit_name, Web UI on port $port.
  Status:  systemctl status $unit_name
  Log:     journalctl -u $unit_name -f
To undo it, and let the desktop app start qBittorrent again:
  sudo systemctl disable --now $unit_name
  sudo rm $unit_file
  sudo systemctl daemon-reload
EOF
