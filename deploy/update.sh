#!/usr/bin/env bash
# Updates an installed ArrHub to this release folder. Run it as root:
#
#   sudo ./update.sh
#
# It stops the service, copies the database to /var/lib/arrhub/backups/<time>, replaces /opt/arrhub
# and starts the service again. The data folder, /etc/arrhub and the service's settings are kept.
# The new version may change the database when it starts, so the copy is the way back: if the new
# version doesn't answer within two minutes, the old program and that copy are put back by themselves.
set -euo pipefail

app_dir=/opt/arrhub
data_dir=/var/lib/arrhub
unit_file=/etc/systemd/system/arrhub.service
answer_within=120
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# The service user may not see the folder this was started from.
cd /

die() {
  echo "update.sh: $*" >&2
  exit 1
}

[[ $EUID -eq 0 ]] || die "run it as root, with sudo"
[[ -f $unit_file && -d $app_dir ]] || die "ArrHub isn't installed. Run install.sh"
[[ -f $here/node/bin/node && -f $here/server.js ]] || die "run it from an extracted linux-x64 release"
[[ $here != "$app_dir" ]] || die "run it from the extracted release, not from $app_dir"

old_version=$(head -n 1 "$app_dir/VERSION" 2>/dev/null || echo "the old version")
new_version=$(head -n 1 "$here/VERSION")
port=$(systemctl show arrhub --property=Environment --value | tr ' ' '\n' | sed -n 's/^ARRHUB_PORT=//p')
url=http://127.0.0.1:${port:-4848}

# The data folder belongs to the service, so root never writes or follows a link in it.
as_arrhub() { setpriv --reuid=arrhub --regid=arrhub --clear-groups --no-new-privs "$@"; }

answers() {
  "$app_dir/node/bin/node" -e '
    fetch(process.argv[1], { signal: AbortSignal.timeout(5000) }).then(
      (answer) => process.exit(answer.ok ? 0 : 1),
      () => process.exit(1),
    )' "$url/api/health"
}

echo "Updating $old_version to $new_version"
# Before the service stops, so it is away for as short as possible.
rm -rf "$app_dir.new" "$app_dir.old"
cp -R "$here" "$app_dir.new"
chown -R root:root "$app_dir.new"
chmod -R u=rwX,go=rX "$app_dir.new"
chmod 0755 "$app_dir.new/node/bin/node" "$app_dir.new"/*.sh

backup=
failure="$new_version could not be installed"
finished=no
# Whatever goes wrong from here on, ArrHub ends up running as it was.
go_back() {
  [[ $finished == no ]] || return 0
  set +e
  systemctl stop arrhub
  if [[ -d $app_dir.old ]]; then
    rm -rf "$app_dir"
    mv "$app_dir.old" "$app_dir"
    if [[ -n $backup ]]; then
      # shellcheck disable=SC2016
      as_arrhub bash -c 'rm -f "$2"/arrhub.db* && cp -p "$1"/arrhub.db* "$2/"' _ "$backup" "$data_dir" ||
        die "$new_version failed, and the database could not be put back. ArrHub is stopped. The copy is in $backup"
    fi
  fi
  rm -rf "$app_dir.new"
  systemctl start arrhub
  die "$failure, so ArrHub went back to $old_version. See: journalctl -u arrhub -n 100"
}
trap go_back EXIT

systemctl stop arrhub

if [[ -e $data_dir/arrhub.db ]]; then
  copy=$data_dir/backups/$(date +%Y%m%d-%H%M%S)
  # shellcheck disable=SC2016
  as_arrhub bash -c 'umask 077 && mkdir -p "$1" && cp -p "$2"/arrhub.db* "$1/"' _ "$copy" "$data_dir"
  backup=$copy
  echo "Copied the database to $backup"
fi

mv "$app_dir" "$app_dir.old"
mv "$app_dir.new" "$app_dir"

failure="$new_version didn't start"
systemctl start arrhub
SECONDS=0
until answers; do
  ((SECONDS < answer_within)) || exit 1
  sleep 1
done
finished=yes
rm -rf "$app_dir.old"

"$app_dir/node/bin/node" "$app_dir/check.js" "$url" ||
  echo "Something failed. See: journalctl -u arrhub -n 50" >&2
