#!/usr/bin/env bash
# Run from the extracted, independently checksum-verified private bundle.
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")"
action=check
if [[ $# -gt 0 ]]; then action=$1; fi

fail() { echo "$*" >&2; exit 1; }
verify() { (cd -- "$1" && sha256sum --strict -c SHA256SUMS); }
identity() { sha256sum "$1/SHA256SUMS" | cut -d' ' -f1; }
verify .
if grep -q '  lingda-account\.service$' SHA256SUMS; then
    ! grep -q '  lingda-card-lab\.service$' SHA256SUMS || fail 'Mixed service bundle'
    name=account
    db=accounts.sqlite3
    program=account_server.py
    port=38119
    tests=(smoke_account.py smoke_account_rooms.py smoke_pool_delivery.py smoke_phone_binding.py)
    extra=(account_server.py phone_binding.py smoke_account.py smoke_pool_delivery.py smoke_phone_binding.py account-nginx.conf.example admin.py admin.html admin.js admin.css
           friend_rooms.py smoke_account_rooms.py room_rules.cjs brawl.json brawl-engine.js duel-data.js duel.js)
else
    grep -q '  lingda-card-lab\.service$' SHA256SUMS || fail 'Unknown bundle'
    name=card-lab
    db=cards.sqlite3
    program=server.py
    port=38118
    tests=(smoke.py smoke_private.py smoke_admin.py smoke_catalog.py)
    extra=(admin.py admin.html admin.js admin.css private_link.py smoke_private.py smoke_admin.py smoke_catalog.py)
fi
base=/opt/lingda/$name
data=/var/lib/lingda/$name
svc=lingda-$name.service
unit=/etc/systemd/system/$svc
if [[ $action == check ]]; then
    python=python3
    case "$(uname -s)" in MINGW*|MSYS*) python=python ;; esac
    for test in "${tests[@]}"; do "$python" -BEs "$test"; done
    echo "Verified $(identity .)"
    exit 0
fi
case "$action" in activate|rollback|stop) ;; *) fail 'Use check, activate, rollback or stop' ;; esac
[[ $(uname -s) == Linux && $EUID == 0 && -d /run/systemd/system ]] || fail 'Requires root on the prepared Linux host'
id -u lingda-svc >/dev/null
for dir in /opt/lingda /var/lib/lingda; do
    [[ -d "$dir" && ! -L "$dir" ]] || fail "Missing or redirected parent $dir"
done
for item in "$base" "$base/releases" "$data" "$data/$db" "$unit"; do
    [[ ! -L "$item" ]] || fail "Refusing symlink $item"
done
exec 9>"/run/lingda-$name.lock"
flock -n 9 || fail "Another $name deployment is running"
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
            /usr/bin/python3 -BEs "$base/current/${tests[0]}" --health --port "$port" 2>/dev/null; then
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
        install -m 0644 archive.py storage.py features.py catalog.py server.py smoke.py "${extra[@]}" card-save-v1.json "$svc" deploy.sh README.md SHA256SUMS "$stage/"
        verify "$stage"
        chmod 0755 "$stage"
        mv -T -- "$stage" "$base/$target"
    fi
fi
check_release "$target"
[[ -f "$base/$target/${tests[0]}" && -f "$base/$target/$program" ]] || fail "Missing $name files"
for test in "${tests[@]}"; do
    if [[ -f "$base/$target/$test" ]]; then
        runuser -u lingda-svc -- /usr/bin/python3 -BEs "$base/$target/$test"
    fi
done
if [[ ! -e "$data/$db" ]]; then
    [[ -z $before && $action == activate ]] || fail 'Existing database is missing'
    runuser -u lingda-svc -- /usr/bin/python3 -BEs "$base/$target/$program" --db "$data/$db" init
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
fail "Activation failed. Check journalctl -u $svc"
