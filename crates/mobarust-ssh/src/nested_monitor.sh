# Sent to `sh` on the server, followed by nothing from the user. When the
# terminal of this same connection is showing another `ssh`, it reads that
# second server with the same command line. Needs Linux's /proc.
{
command=$(cat <<'MOBARUST_COMMAND'
@SNAPSHOT_COMMAND@
MOBARUST_COMMAND
)
field() { sed -n "s/^$2:[[:space:]]*//p" "/proc/$1/status" 2>/dev/null; }
# Prints the sshd process a process descends from.
connection_of() {
  pid=$1
  while [ "${pid:-0}" -gt 1 ]; do
    case $(field "$pid" Name) in sshd*) echo "$pid"; return ;; esac
    pid=$(field "$pid" PPid)
  done
}
mine=$(connection_of $$)
[ -n "$mine" ] || exit 0
for folder in /proc/[0-9]*; do
  pid=${folder#/proc/}
  [ "$(field "$pid" Name)" = ssh ] || continue
  # Only the program in front of its terminal: process group equals foreground group.
  set -- $(cat "$folder/stat" 2>/dev/null)
  [ $# -gt 8 ] && [ "$5" = "$8" ] || continue
  [ "$(connection_of "$pid")" = "$mine" ] || continue

  # Keep what says where and how to sign in. Drop forwards, terminals and the
  # remote command. An argument with a line break is not understood.
  [ "$(tr -cd '\n' < "$folder/cmdline" | wc -c)" -eq 0 ] || exit 0
  arguments=$(tr '\0' '\n' < "$folder/cmdline")
  set --
  target= wants= first=1
  while IFS= read -r argument; do
    if [ $first ]; then first=; continue; fi
    if [ "$wants" ]; then
      [ "$wants" = drop ] || set -- "$@" "$wants" "$argument"
      wants=; continue
    fi
    case $argument in
      --) ;;
      -*)
        rest=${argument#-}
        while [ -n "$rest" ]; do
          letter=${rest%"${rest#?}"}; rest=${rest#?}
          case $letter in
            4 | 6) set -- "$@" "-$letter" ;;
            F | i | J | l | o | p | c | m) if [ -n "$rest" ]; then set -- "$@" "-$letter" "$rest"; rest=; else wants=-$letter; fi ;;
            B | b | D | E | e | I | L | O | P | Q | R | S | W | w) [ -n "$rest" ] || wants=drop; rest= ;;
          esac
        done ;;
      *) target=$argument; break ;;
    esac
  done <<MOBARUST_ARGUMENTS
$arguments
MOBARUST_ARGUMENTS
  [ -n "$target" ] || exit 0
  printf '__MOBARUST__nested=%s\n' "$target"
  # The first value of an option wins. Nothing here may ask a question, trust a
  # new key, or open a forward a second time.
  cd "$folder/cwd" 2>/dev/null
  ssh -T -o BatchMode=yes -o ConnectTimeout=5 -o StrictHostKeyChecking=yes -o ClearAllForwardings=yes \
    -o ForwardAgent=no -o ForwardX11=no -o PermitLocalCommand=no -o RemoteCommand=none -o RequestTTY=no \
    "$@" -- "$target" "$command" 2>/dev/null </dev/null
  exit 0
done
exit 0
}
