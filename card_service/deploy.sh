#!/usr/bin/env bash
# Run from the extracted, independently checksum-verified private bundle.
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")"
base=/opt/lingda/card-lab
data=/var/lib/lingda/card-lab
svc=lingda-card-lab.service
unit=/etc/systemd/system/$svc
action=check
if [[ $# -gt 0 ]]; then action=$1; fi

fail() { echo "$*" >&2; exit 1; }
verify() { (cd -- "$1" && sha256sum --strict -c SHA256SUMS); }
identity() { sha256sum "$1/SHA256SUMS" | cut -d' ' -f1; }
verify .
if [[ $action == check ]]; then
    python=python3
    case "$(uname -s)" in MINGW*|MSYS*) python=python ;; esac
    "$python" -BEs smoke.py
    "$python" -BEs smoke_private.py
    "$python" -BEs smoke_admin.py
    "$python" -BEs smoke_catalog.py
    echo "Verified $(identity .)"
    exit 0
fi
case "$action" in activate|rollback|stop) ;; *) fail 'Use check, activate, rollback or stop' ;; esac
[[ $(uname -s) == Linux && $EUID == 0 && -d /run/systemd/system ]] || fail 'Requires root on the prepared Linux host'
id -u lingda-svc >/dev/null
for dir in /opt/lingda /var/lib/lingda; do
    [[ -d "$dir" && ! -L "$dir" ]] || fail "Missing or redirected parent $dir"
done
for item in "$base" "$base/releases" "$data" "$data/cards.sqlite3" "$unit"; do
    [[ ! -L "$item" ]] || fail "Refusing symlink $item"
done
exec 9>/run/lingda-card-lab.lock
flock -n 9 || fail 'Another card-lab deployment is running'
if [[ -e "$unit" ]]; then
    cmp -s "$unit" "$svc" || fail 'Refusing to replace a different unit'
elif systemctl cat "$svc" >/dev/null 2>&1; then
    fail 'A unit with this name already exists outside the managed path'
fi
if [[ $action == stop ]]; then
    if [[ -f "$unit" ]]; then systemctl stop "$svc"; fi
    echo 'Stopped. Files and database retained.'
    exit 0
fi

check_release() {
    [[ $1 =~ ^releases/[a-f0-9]{64}$ && -d "$base/$1" && ! -L "$base/$1" ]] || fail 'Invalid release directory'
    [[ $1 == "releases/$(identity "$base/$1")" ]] || fail 'Wrong release identity'
    verify "$base/$1"
}
select_link() {
    local stage
    stage=$(mktemp -d "$base/.link.XXXXXXXX")
    ln -s -- "$1" "$stage/link"
    mv -Tf -- "$stage/link" "$base/$2"
    rmdir -- "$stage"
}
healthy() {
    local i
    for i in {1..12}; do
        if systemctl is-active --quiet "$svc" &&
            /usr/bin/python3 -BEs "$base/current/smoke.py" --health --port 38118 2>/dev/null; then
            return 0
        fi
        sleep 0.5
    done
    return 1
}

before=''
if [[ -L "$base/current" ]]; then
    before=$(readlink "$base/current")
    check_release "$before"
elif [[ -e "$base/current" || -e "$base/previous" ]]; then
    fail 'Unexpected existing installation'
fi
[[ ! -e "$base/previous" || -L "$base/previous" ]] || fail 'Invalid previous marker'
if [[ $action == rollback ]]; then
    [[ -n $before && -L "$base/previous" && -f "$unit" ]] || fail 'No previous release. Use stop on a first installation.'
    target=$(readlink "$base/previous")
else
    install -d -o root -g root -m 0755 "$base" "$base/releases"
    install -d -o lingda-svc -g "$(id -gn lingda-svc)" -m 0700 "$data"
    target="releases/$(identity .)"
    if [[ ! -d "$base/$target" ]]; then
        stage=$(mktemp -d "$base/releases/.package.XXXXXXXX")
        install -m 0644 archive.py storage.py features.py catalog.py server.py admin.py admin.html admin.js admin.css private_link.py smoke.py smoke_private.py smoke_admin.py smoke_catalog.py card-save-v1.json "$svc" deploy.sh README.md SHA256SUMS "$stage/"
        verify "$stage"
        chmod 0755 "$stage"
        mv -T -- "$stage" "$base/$target"
    fi
fi
check_release "$target"
runuser -u lingda-svc -- /usr/bin/python3 -BEs "$base/$target/smoke.py"
for test in smoke_private.py smoke_admin.py smoke_catalog.py; do
    if [[ -f "$base/$target/$test" ]]; then
        runuser -u lingda-svc -- /usr/bin/python3 -BEs "$base/$target/$test"
    fi
done
if [[ ! -e "$data/cards.sqlite3" ]]; then
    [[ -z $before && $action == activate ]] || fail 'Existing database is missing'
    runuser -u lingda-svc -- /usr/bin/python3 -BEs "$base/$target/server.py" --db "$data/cards.sqlite3" init
fi
if [[ ! -f "$unit" ]]; then
    install -o root -g root -m 0644 "$svc" "$unit"
    systemctl daemon-reload
fi
if [[ -n $before && $before != "$target" ]]; then select_link "$before" previous; fi
select_link "$target" current
if systemctl restart "$svc" && healthy; then
    echo "Active $target (previous $before). No boot enablement."
    exit 0
fi
systemctl stop "$svc"
if [[ -n $before && $before != "$target" ]]; then
    select_link "$before" current
    systemctl start "$svc" && healthy || fail 'Previous release needs a manual health check'
fi
fail 'Activation failed. Check journalctl -u lingda-card-lab.service'
