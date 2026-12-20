#!/usr/bin/env bash
# Updates an installed ArrHub to this release folder. Run it as root:
#
#   sudo ./update.sh
#
# It stops the service, copies the database to /var/lib/arrhub/backups/<time>, replaces /opt/arrhub
# and starts the service again. The data folder, /etc/arrhub and the service's settings are kept.
# The new version may change the database when it starts, so the copy is the way back.
set -euo pipefail

app_dir=/opt/arrhub
data_dir=/var/lib/arrhub
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

die() {
  echo "update.sh: $*" >&2
  exit 1
}

[[ $EUID -eq 0 ]] || die "run it as root, with sudo"
[[ -f /etc/systemd/system/arrhub.service && -d $app_dir ]] || die "ArrHub isn't installed. Run install.sh"
[[ -f $here/node/bin/node && -f $here/server.js ]] || die "run it from an extracted linux-x64 release"
[[ $here != "$app_dir" ]] || die "run it from the extracted release, not from $app_dir"

echo "Updating $(head -n 1 "$app_dir/VERSION" 2>/dev/null || echo ArrHub) to $(head -n 1 "$here/VERSION")"
systemctl stop arrhub

if [[ -e $data_dir/arrhub.db ]]; then
  backup=$data_dir/backups/$(date +%Y%m%d-%H%M%S)
  install -d -m 0700 -o arrhub -g arrhub "$data_dir/backups" "$backup"
  cp -p "$data_dir"/arrhub.db* "$backup/"
  echo "Copied the database to $backup"
fi

rm -rf "$app_dir.new" "$app_dir.old"
cp -R "$here" "$app_dir.new"
chown -R root:root "$app_dir.new"
chmod -R u=rwX,go=rX "$app_dir.new"
chmod 0755 "$app_dir.new/node/bin/node" "$app_dir.new"/*.sh
mv "$app_dir" "$app_dir.old"
mv "$app_dir.new" "$app_dir"
rm -rf "$app_dir.old"

systemctl start arrhub
port=$(systemctl show arrhub --property=Environment --value | tr ' ' '\n' | sed -n 's/^ARRHUB_PORT=//p')
"$app_dir/node/bin/node" "$app_dir/check.js" "http://127.0.0.1:${port:-4848}" ||
  echo "Something failed. See: journalctl -u arrhub -n 50" >&2
