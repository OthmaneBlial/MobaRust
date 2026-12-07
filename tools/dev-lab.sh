#!/bin/bash
# Persistent macOS loopback fixtures for the native desktop app.
set -euo pipefail
umask 077
export PATH=/usr/bin:/bin:/usr/sbin:/sbin LC_ALL=C
unset SSH_AUTH_SOCK SSH_AGENT_PID SSH_ASKPASS

fail() { printf '%s\n' "$*" >&2; exit 1; }

case "${1:-}" in
    start|status|stop|reset) [ "$#" -eq 1 ] || fail "Pass only the command name." ;;
    freeze|resume|kill|restart|rekey)
        case "${2:-}" in
            ordinary|jump|target|strict) [ "$#" -eq 2 ] || fail "Pass only one server name." ;;
            *) fail "Choose ordinary, jump, target or strict." ;;
        esac ;;
    *) fail "Usage: $0 start|status|stop|reset | {freeze|resume|kill|restart|rekey} SERVER" ;;
esac

[[ $(uname -s) == Darwin && $(id -u) != 0 ]] || fail "Run the lab as a non-root macOS user."
lab_user=$(id -un)
[[ $lab_user != *[!A-Za-z0-9_.-]* ]] || fail "Unsupported account name for the lab."
lab_root=$(cd -P -- "${TMPDIR:-/tmp}" && pwd -P)/mobarust-dev-lab-$(id -u)
[[ $lab_root != *[\"\\[:cntrl:]]* ]] || fail "Use a temporary directory without quotes, backslashes or control characters."
lab_home=$lab_root/home
servers=(ordinary jump target strict)
marker=mobarust-dev-lab-v1
fresh=

port() {
    case "$1" in
        ordinary) printf 22631 ;;
        jump) printf 22632 ;;
        target) printf 22633 ;;
        strict) printf 22634 ;;
        http) printf 22635 ;;
    esac
}

# Keep only processes that are still the same PID and start time.
identity() { ps -p "$1" -o uid= -o lstart=; }

record_pid() {
    local stamp
    stamp=$(identity "$2") || return 1
    printf '%s\n%s\n' "$2" "$stamp" >"$lab_root/$1/owner"
}

owned_pid() {
    local pid stamp
    [ -f "$lab_root/$1/owner" ] || return 1
    { IFS= read -r pid && IFS= read -r stamp; } <"$lab_root/$1/owner" || return 1
    [[ $pid =~ ^[0-9]+$ && $pid -gt 1 && -n $stamp ]] || return 1
    [ "$(identity "$pid")" = "$stamp" ] || return 1
    case "$(ps -p "$pid" -o state=)" in *Z*|'') return 1 ;; esac
    printf '%s\n' "$pid"
}

# Pause parents before enumerating children so they cannot fork during cleanup.
signal_tree() {
    local signal=$1 pid=$2 child parent state attempt
    if [ "$signal" != CONT ]; then
        kill -STOP "$pid" 2>/dev/null || return 0
        for ((attempt=0; attempt<40; attempt++)); do
            state=$(ps -p "$pid" -o state=)
            case "$state" in *Z*|'') return 0 ;; *T*) break ;; esac
            sleep .05
        done
        [[ $state == *T* ]] || return 1
    fi
    for child in $(pgrep -P "$pid" || true); do
        parent=$(ps -p "$child" -o ppid=)
        [[ ${parent// /} == "$pid" ]] || continue
        signal_tree "$signal" "$child" || return 1
    done
    if [ "$signal" != STOP ]; then
        kill -s "$signal" "$pid" 2>/dev/null || true
    fi
}

stop_endpoint() {
    local name=$1 pid attempt
    if pid=$(owned_pid "$name"); then
        signal_tree KILL "$pid" || return 1
        for ((attempt=0; attempt<40; attempt++)); do
            owned_pid "$name" >/dev/null || break
            sleep .05
        done
        if owned_pid "$name" >/dev/null; then return 1; fi
    fi
}

stop_lab() {
    local name failed=0
    for name in "${servers[@]}" http; do
        stop_endpoint "$name" || { printf 'Could not stop %s\n' "$name" >&2; failed=1; }
    done
    [ "$failed" -eq 0 ] || return 1
    local signing
    signing=$(find "$lab_root" \( -iname '*keystore*' -o -iname '*.jks' -o -iname '*signing*' \) -print -quit) || return 1
    [ -z "$signing" ] || { printf 'Kept %s because it contains signing material.\n' "$lab_root" >&2; return 1; }
    rm -rf -- "$lab_root"
}

await_listener() {
    local name=$1 pid attempt candidates endpoint
    endpoint="127.0.0.1:$(port "$name")"
    for ((attempt=0; attempt<40; attempt++)); do
        pid=$(owned_pid "$name") || break
        candidates=$pid
        if [ "$name" = http ]; then candidates=$(pgrep -P "$pid" || true); fi
        for pid in $candidates; do
            if [ "$(lsof -nP -a -p "$pid" -iTCP -sTCP:LISTEN -Fn 2>/dev/null | sed -n 's/^n//p')" = "$endpoint" ]; then
                return 0
            fi
        done
        sleep .05
    done
    printf '%s did not listen on %s.\n' "$name" "$endpoint" >&2
    cat "$lab_root/$name/server.log" >&2
    return 1
}

lab_env() {
    /usr/bin/env -i PATH="$PATH" HOME="$lab_home" USER="$lab_user" LOGNAME="$lab_user" "$@"
}

keygen() {
    lab_env ssh-keygen -q -t "$1" -N "${3:-}" -f "$2" </dev/null
}

start_ssh() {
    local name=$1 directory=$lab_root/$1 pid
    # Give long-lived listeners their own job group when the command exits.
    set -m
    (
        trap '' HUP
        exec /usr/bin/env -i PATH="$PATH" HOME="$lab_home" /usr/sbin/sshd -D -E "$directory/server.log" -f "$directory/config"
    ) </dev/null >>"$directory/server.log" 2>&1 9<&- &
    pid=$!
    set +m
    if ! record_pid "$name" "$pid"; then
        signal_tree KILL "$pid"
        cat "$directory/server.log" >&2
        return 1
    fi
    if await_listener "$name"; then return 0; fi
    stop_endpoint "$name"
    return 1
}

start_http() {
    local directory=$lab_root/http pid
    mkfifo "$directory/responses"
    set -m
    (
        trap '' HUP
        nc -4 -k -l 127.0.0.1 "$(port http)" <"$directory/responses" |
            while IFS= read -r -n 4096 line; do
                if [[ $line == $'\r' ]]; then
                    printf 'HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Type: text/plain\r\nContent-Length: 17\r\n\r\nMobaRust dev lab\n'
                fi
            done >"$directory/responses"
    ) </dev/null >"$directory/server.log" 2>&1 9<&- &
    pid=$!
    set +m
    if ! record_pid http "$pid"; then
        signal_tree KILL "$pid"
        return 1
    fi
    await_listener http
}

make_ssh_config() {
    local name=$1 directory=$lab_root/$1 destination
    destination=$(port http)
    if [ "$name" = jump ]; then destination=$(port target); fi
    cat >"$directory/config" <<EOF
Port $(port "$name")
ListenAddress 127.0.0.1
HostKey "$directory/host_key"
AuthorizedKeysFile "$lab_root/authorized_keys"
PidFile "$directory/sshd.pid"
Subsystem sftp internal-sftp -d "$lab_home"
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
PermitRootLogin no
PermitUserRC no
PermitUserEnvironment no
UsePAM no
StrictModes no
AllowAgentForwarding no
AllowTcpForwarding yes
GatewayPorts no
PermitOpen 127.0.0.1:$destination
PermitListen 127.0.0.1:*
X11Forwarding no
SetEnv "HOME=$lab_home" "ZDOTDIR=$lab_home" "XDG_CONFIG_HOME=$lab_home" "XAUTHORITY=$lab_home/.Xauthority" "BASH_ENV=$lab_home/.zshenv" ENV=/dev/null
AllowUsers $lab_user
PrintMotd no
UseDNS no
EOF
    if [ "$name" = strict ]; then
        printf 'ClientAliveInterval 5\nClientAliveCountMax 2\nLoginGraceTime 8\nMaxAuthTries 2\n' >>"$directory/config"
    fi
}

make_bookmarks() {
    local site group section=0 index endpoint key
    local IFS=%
    local -a fields
    printf '[Bookmarks]\nSubRep=\nImgNum=42\n'
    for site in North East South West; do
        for group in ordinary jump target strict Mixed; do
            ((section+=1))
            printf '\n[Bookmarks_%d]\nSubRep=Lab\\%s\\%s\nImgNum=41\n' "$section" "$site" "$group"
            for ((index=1; index<=10; index++)); do
                endpoint=$group
                key=mobarust-lab-ed25519
                if [ "$group" = Mixed ]; then
                    case "$index" in
                        8) endpoint=ordinary; key=mobarust-lab-ecdsa ;;
                        9) endpoint=strict ;;
                        10) endpoint=jump ;;
                        *) endpoint=ordinary ;;
                    esac
                fi
                fields=(0 127.0.0.1 "$(port "$endpoint")" "$lab_user" '' -1 -1 '' '' '' '' 0 0 0 'C:\Lab\.ssh\'"$key" '')
                if [ "$endpoint" = target ]; then
                    fields[8]=127.0.0.1
                    fields[9]=$(port jump)
                    fields[10]=$lab_user
                    fields[15]='C:\Lab\.ssh\mobarust-lab-ed25519'
                fi
                printf '%s %02d=#109#%s#\n' "$group" "$index" "${fields[*]}"
            done
        done
    done
}

make_files() {
    local directory=$lab_home/files index entry
    mkdir -p "$directory/entries"
    printf 'cd "$HOME"\n' >"$lab_home/.zshenv"
    cp "$lab_home/.zshenv" "$lab_home/.bash_profile"
    for ((index=1; index<=2000; index++)); do
        printf -v entry 'entry-%04d.txt' "$index"
        printf 'Entry %d\n' "$index" >"$directory/entries/$entry"
    done
    printf 'spaces\n' >"$directory/space name.txt"
    touch "$directory/café.txt" "$directory/العربية.txt" "$directory/emoji-😀.txt" "$directory/quote-'\".txt" "$directory/empty.txt"
    ln -s 'space name.txt' "$directory/link"
    ln -s missing "$directory/broken-link"
    ln -s loop "$directory/loop"
    printf 'unreadable\n' >"$directory/unreadable.txt"
    chmod 000 "$directory/unreadable.txt"
    truncate -s 500000000 "$directory/sparse.bin"
    printf 'café\nsecond line\n' >"$directory/utf8-lf.txt"
    printf 'café\r\nsecond line\r\n' >"$directory/utf8-crlf.txt"
    printf 'caf\351\nsecond line\n' >"$directory/latin1-lf.txt"
    printf 'caf\351\r\nsecond line\r\n' >"$directory/latin1-crlf.txt"
}

show_status() {
    local name pid state
    printf 'Lab: %s\nUser: %s\n' "$lab_root" "$lab_user"
    for name in "${servers[@]}" http; do
        state=stopped
        if pid=$(owned_pid "$name"); then
            case "$(ps -p "$pid" -o state=)" in
                *T*) state="frozen, PID $pid" ;;
                *) state="running, PID $pid" ;;
            esac
        fi
        printf '%-8s 127.0.0.1:%s (%s)\n' "$name" "$(port "$name")" "$state"
    done
    printf 'Import: %s/sessions.mxtsessions\nKnown hosts: %s/known_hosts\nFiles: %s/files\n' "$lab_root" "$lab_root" "$lab_home"
    printf 'Client keys: %s/keys/mobarust-lab-{ed25519,ecdsa,rsa,encrypted}\nPassphrase file: %s/keys/passphrase\n' "$lab_root" "$lab_root"
}

if [[ $1 == start || $1 == reset ]]; then
    if mkdir -m 700 "$lab_root" 2>/dev/null; then fresh=1; fi
fi
if [ ! -e "$lab_root" ] && [ ! -L "$lab_root" ]; then
    case "$1" in status|stop) printf 'Lab is stopped.\n'; exit 0 ;; esac
    fail "Lab is stopped. Run $0 start."
fi
[[ -d $lab_root && ! -L $lab_root && $(stat -f '%u:%OLp' "$lab_root") == "$(id -u):700" ]] ||
    fail "Refusing an unsafe lab directory at $lab_root."
exec 9<"$lab_root"
lockf -t 3 9 || fail "Another lab command is active."
[[ $(stat -Lf '%i' /dev/fd/9) == "$(stat -f '%i' "$lab_root")" ]] || fail "Lab changed while waiting. Run the command again."
if [ -n "$fresh" ]; then
    printf '%s\n' "$marker" >"$lab_root/.owner"
fi
[[ -f $lab_root/.owner && ! -L $lab_root/.owner && $(cat "$lab_root/.owner") == "$marker" ]] ||
    fail "Refusing a directory without a lab ownership marker at $lab_root."

case "$1" in
    start|reset)
        if [ -z "$fresh" ]; then
            if [ "$1" = start ]; then show_status; exit 0; fi
            stop_lab
            exec 9<&-
            exec "$0" start
        fi
        trap 'result=$?; if [ "$result" -ne 0 ]; then stop_lab || true; fi' EXIT
        trap 'exit 1' HUP INT TERM
        mkdir "$lab_home" "$lab_root/keys" "$lab_root/http"
        make_files
        for key in ed25519 ecdsa rsa; do keygen "$key" "$lab_root/keys/mobarust-lab-$key"; done
        od -An -N16 -tx1 /dev/urandom | tr -d ' \n' >"$lab_root/keys/passphrase"
        keygen ed25519 "$lab_root/keys/mobarust-lab-encrypted" "$(cat "$lab_root/keys/passphrase")"
        cat "$lab_root"/keys/*.pub >"$lab_root/authorized_keys"
        make_bookmarks >"$lab_root/sessions.mxtsessions"
        for name in "${servers[@]}"; do
            mkdir "$lab_root/$name"
            keygen ed25519 "$lab_root/$name/host_key"
            printf '[127.0.0.1]:%s %s\n' "$(port "$name")" "$(cut -d ' ' -f 1,2 "$lab_root/$name/host_key.pub")" >>"$lab_root/known_hosts"
            make_ssh_config "$name"
            start_ssh "$name"
        done
        start_http
        show_status
        ;;
    status) show_status ;;
    stop) stop_lab ;;
    freeze|resume)
        pid=$(owned_pid "$2") || fail "$2 is stopped. Run $0 restart $2."
        if [ "$1" = freeze ]; then signal_tree STOP "$pid"; else signal_tree CONT "$pid"; fi
        ;;
    kill) stop_endpoint "$2" ;;
    restart|rekey)
        stop_endpoint "$2"
        if [ "$1" = rekey ]; then
            # Keep known_hosts unchanged so clients can verify rejection of the new key.
            directory=$lab_root/$2
            keygen ed25519 "$directory/replacement"
            mv "$directory/replacement" "$directory/host_key"
            mv "$directory/replacement.pub" "$directory/host_key.pub"
        fi
        start_ssh "$2"
        ;;
esac
