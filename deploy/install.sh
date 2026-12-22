#!/usr/bin/env bash
# Installs ArrHub from this release folder as a systemd service. Run it as root:
#
#   sudo ./install.sh [--port 4848] [--media DIR]... [--group NAME] [--protect DIR]...
#
#   --port     the port to listen on (default 4848)
#   --media    a folder ArrHub may read and write media in. Repeat for more
#   --group    an extra group for the service user, such as the one that owns the media folders
#   --protect  another folder the service must never see, such as a Docker app's config folder
#
# It creates or updates, and changes nothing else:
#   user and group arrhub           runs the service, and can't log in
#   /opt/arrhub                     the program, replaced on each install or update
#   /var/lib/arrhub                 the database, logs and config.json, kept
#   /etc/arrhub/arrhub.env          the admin token and secrets, root only, kept
#   /etc/systemd/system/arrhub.service
#
# Running it again with other options changes the service. Give every option again each time.
# The service can't see Radarr's, Sonarr's, Prowlarr's or qBittorrent's usual folders.
set -euo pipefail

app_dir=/opt/arrhub
data_dir=/var/lib/arrhub
etc_dir=/etc/arrhub
env_file=$etc_dir/arrhub.env
unit_file=/etc/systemd/system/arrhub.service
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

port=4848
group=
media=()
# Where native and package installs of the production apps keep their data. Missing ones are skipped.
protect=(
  /var/lib/radarr /var/lib/sonarr /var/lib/prowlarr /var/lib/qbittorrent
  /var/lib/qbittorrent-nox /opt/Radarr /opt/Sonarr /opt/Prowlarr
)

die() {
  echo "install.sh: $*" >&2
  exit 1
}

while (($# > 0)); do
  case $1 in
    --port) port=${2:?--port needs a number}; shift 2 ;;
    --media) media+=("${2:?--media needs a folder}"); shift 2 ;;
    --group) group=${2:?--group needs a name}; shift 2 ;;
    --protect) protect+=("${2:?--protect needs a folder}"); shift 2 ;;
    -h | --help) sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "unknown option $1. See --help" ;;
  esac
done

[[ $EUID -eq 0 ]] || die "run it as root, with sudo"
command -v systemctl >/dev/null || die "this needs systemd"
[[ -f $here/node/bin/node && -f $here/server.js ]] || die "run it from an extracted linux-x64 release"
[[ $here != "$app_dir" ]] || die "run it from the extracted release, not from $app_dir"

if [[ ! $port =~ ^[0-9]+$ ]] || ((port < 1024 || port > 65535)); then
  die "--port must be 1024 to 65535"
fi
case $port in
  7878 | 8989 | 9696 | 8080) die "port $port belongs to Radarr, Sonarr, Prowlarr or qBittorrent" ;;
esac
if [[ -n $group ]]; then
  getent group "$group" >/dev/null || die "there is no group $group"
fi

for dir in "${protect[@]}"; do
  [[ $dir == /* && $dir != *[[:space:]]* ]] || die "--protect needs an absolute path without spaces: $dir"
done
home_media=no
for dir in "${media[@]}"; do
  [[ $dir == /* && $dir != *[:\\\"]* && $dir != *[[:cntrl:]]* ]] ||
    die "--media needs an absolute path without colons, backslashes or double quotes: $dir"
  [[ -d $dir ]] || die "--media $dir is not a folder"
  for file in config.xml radarr.db sonarr.db prowlarr.db; do
    [[ ! -e $dir/$file ]] || die "--media $dir looks like an app's config folder ($file)"
  done
  for kept in "${protect[@]}"; do
    [[ $dir/ != "$kept"/* ]] || die "--media $dir is inside $kept, which the service can't see"
  done
  if [[ $dir == /home/* || $dir == /root/* ]]; then home_media=yes; fi
done

for tool in ffmpeg ffprobe; do
  command -v "$tool" >/dev/null || echo "Warning: $tool is not on the PATH. Install it, for example: apt install ffmpeg" >&2
done

# The service user. It owns the data folder and nothing else.
if ! id -u arrhub >/dev/null 2>&1; then
  useradd --system --user-group --home-dir "$data_dir" --no-create-home \
    --shell "$(command -v nologin || echo /usr/sbin/nologin)" arrhub
  echo "Created user arrhub"
fi
install -d -m 0700 -o arrhub -g arrhub "$data_dir"

# The service user must be able to write in each media folder, with the groups the service gets.
# bash's own test asks the kernel. /usr/bin/test can be uutils, which ignores supplementary groups.
can_write() {
  local groups
  groups=$(id -g arrhub)${group:+,$(getent group "$group" | cut -d: -f3)}
  if command -v setpriv >/dev/null; then
    setpriv --reuid=arrhub --regid="$(id -g arrhub)" --groups="$groups" bash -c '[[ -w $1 ]]' _ "$1"
  else
    sudo -u arrhub ${group:+-g "$group"} bash -c '[[ -w $1 ]]' _ "$1"
  fi
}
# An empty folder is given to the service user, that folder only. One that holds anything is never
# changed: it may be another app's library.
for dir in "${media[@]}"; do
  can_write "$dir" && continue
  if [[ -z $(find "$dir" -mindepth 1 -maxdepth 1 ! -name lost+found -print -quit) ]]; then
    chown arrhub:arrhub "$dir"
    echo "Gave the empty folder $dir to the user arrhub"
  else
    owner_group=$(stat -c %G "$dir")
    die "the user arrhub can't write to --media $dir, which already holds files, so it is left as it is.
  Add --group $owner_group and give that group write access (sudo chmod g+w \"$dir\"),
  or change the folder's permissions yourself, then run install.sh again."
  fi
done

# Read by systemd as root before it starts the service. Never replaced, so a token stays the same.
install -d -m 0700 -o root -g root "$etc_dir"
if [[ ! -e $env_file ]]; then
  (
    umask 077
    cat >"$env_file" <<'EOF'
# Settings for arrhub.service that must stay secret. Only root can read this file.
# After a change: sudo systemctl restart arrhub
#
# Turns sign-in on. At least 16 characters. Without it, anyone who can reach the port can use ArrHub.
# ARRHUB_ADMIN_TOKEN=
#
# Keys for outside services, such as:
# ARRHUB_SECRET_TMDB=
EOF
  )
  echo "Created $env_file"
fi

# The program. Stopped first, so it never runs half old and half new.
if systemctl is-active --quiet arrhub; then systemctl stop arrhub; fi
rm -rf "$app_dir.new" "$app_dir.old"
cp -R "$here" "$app_dir.new"
chown -R root:root "$app_dir.new"
chmod -R u=rwX,go=rX "$app_dir.new"
chmod 0755 "$app_dir.new/node/bin/node" "$app_dir.new"/*.sh
if [[ -e $app_dir ]]; then mv "$app_dir" "$app_dir.old"; fi
mv "$app_dir.new" "$app_dir"
rm -rf "$app_dir.old"

media_roots=$(IFS=:; echo "${media[*]}")
# systemd splits these settings on spaces, unless a word is in double quotes, and reads % as a specifier.
unit_quote() { local path=${1//%/%%}; printf '"%s"' "$path"; }
read_write=$(unit_quote "$data_dir")
for dir in "${media[@]}"; do read_write+=" $(unit_quote "$dir")"; done
inaccessible=$(printf -- '-%s ' "${protect[@]}")
cat >"$unit_file" <<EOF
# Written by $app_dir/install.sh. Run it again to change this file.
[Unit]
Description=ArrHub
Documentation=file://$app_dir/README.md
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=arrhub
Group=arrhub
${group:+SupplementaryGroups=$group}
WorkingDirectory=$data_dir
Environment=ARRHUB_DATA_DIR=$data_dir
Environment=ARRHUB_PORT=$port
Environment=$(unit_quote "ARRHUB_MEDIA_ROOTS=$media_roots")
EnvironmentFile=$env_file
ExecStart=$app_dir/node/bin/node $app_dir/server.js
Restart=on-failure
RestartSec=5
TimeoutStopSec=15

# Hardening. Everything is read-only but the data and media folders, and the production apps' folders
# can't be seen at all. Node's JIT needs writable code memory, so MemoryDenyWriteExecute stays off.
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=$([[ $home_media == yes ]] && echo read-only || echo true)
ReadWritePaths=$read_write
InaccessiblePaths=${inaccessible% }
PrivateTmp=true
PrivateDevices=true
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
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK
SystemCallArchitectures=native
CapabilityBoundingSet=

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now arrhub
echo "Installed $(head -n 1 "$app_dir/VERSION"). Checking it:"
"$app_dir/node/bin/node" "$app_dir/check.js" "http://127.0.0.1:$port" ||
  echo "Something failed. See: journalctl -u arrhub -n 50" >&2
echo "Open http://$(hostname):$port"
