# Sent to `sh` on the server. It reads what monitoring software already knows
# and what the signed-in user may read. It takes no input from MobaRust.
# Braces make the shell read everything before a check can touch its input.
{
LC_ALL=C; export LC_ALL
TAB=$(printf '\t')
now=$(date +%s)
source_found() {
  changed=$(stat -L -c %Y "$2" 2>/dev/null || stat -L -f %m "$2" 2>/dev/null) || changed=
  printf 'source\t%s\t%s\n' "$1" "${changed:+$((now - changed))}"
}

# Nagios, and the tools that kept its status file.
for entry in \
  Nagios:/usr/local/nagios/var/status.dat Nagios:/var/lib/nagios4/status.dat \
  Nagios:/var/cache/nagios4/status.dat Nagios:/var/cache/nagios3/status.dat \
  Nagios:/var/log/nagios/status.dat Nagios:/var/spool/nagios/status.dat \
  Naemon:/var/cache/naemon/status.dat Icinga:/var/cache/icinga/status.dat \
  Checkmk:/omd/sites/*/tmp/nagios/status.dat
do
  file=${entry#*:}
  [ -f "$file" ] && [ -r "$file" ] || continue
  source_found "${entry%%:*}" "$file"
  awk '
    /^(host|service)status [{]/ { kind = $1; host = name = output = ""; state = checked = 0; next }
    kind == "" { next }
    /^[ \t]*[}]/ {
      if (checked) {
        if (kind == "hoststatus" && state > 0) state = 2
        count[state]++
        if (state > 0 && count[state] <= 50) printf "problem\t%d\t%s\t%s\t%s\n", state, host, name, output
      }
      kind = ""; next
    }
    {
      sub(/^[ \t]+/, ""); at = index($0, "="); key = substr($0, 1, at - 1); value = substr($0, at + 1)
      if (key == "host_name") host = value
      else if (key == "service_description") name = value
      else if (key == "plugin_output") output = substr(value, 1, 300)
      else if (key == "current_state") state = value + 0
      else if (key == "has_been_checked") checked = value + 0
    }
    END { printf "counts\t%d\t%d\t%d\t%d\n", count[0], count[1], count[2], count[3] }
  ' "$file"
done

# Icinga 2 keeps the last results in one long line, readable by root.
file=/var/lib/icinga2/icinga2.state
if [ -f "$file" ] && [ -r "$file" ]; then
  source_found 'Icinga 2' "$file"
  awk '{ gsub(/,[0-9]+:[{]"name":/, "\n&"); print }' "$file" | awk '
    function field(pattern, skip) { return match($0, pattern) ? substr($0, RSTART + skip, RLENGTH - skip) : "" }
    !/"last_check_result":[{]/ || !/^[,0-9:]*[{]"name":"[^"]*","type":"(Host|Service)"/ { next }
    {
      full = field("\"name\":\"[^\"]*", 8); state = field("\"last_state_raw\":[0-9]", 17) + 0
      at = index(full, "!"); host = at ? substr(full, 1, at - 1) : full; name = at ? substr(full, at + 1) : ""
      if (!at) state = state > 1 ? 2 : 0
      count[state]++
      if (state > 0 && count[state] <= 50) printf "problem-json\t%d\t%s\t%s\t%s\n", state, host, name, field("\"output\":\"([^\"\\\\]|\\\\.)*\"", 9)
    }
    END { printf "counts\t%d\t%d\t%d\t%d\n", count[0], count[1], count[2], count[3] }
  '
fi

# Netdata answers on the server itself.
url=http://127.0.0.1:19999/api/v1/alarms
alarms=$( (curl -fsS --max-time 3 "$url" || wget -q -T 3 -O - "$url") 2>/dev/null </dev/null | head -c 150000 | tr -d '\n\r')
case $alarms in
  *'"alarms"'*) printf 'source\tNetdata\t\nnetdata\t%s\n' "$alarms" ;;
esac

# A server watched by Nagios lists its own checks for the NRPE agent. Run those
# the way the agent does, but only plain "check_" plugins from files that only
# root or this user can change, so nobody else decides what runs here.
first=1
me=$(id -u)
for file in /etc/nagios/nrpe.cfg /etc/nagios/nrpe_local.cfg /etc/nagios/nrpe.d/*.cfg /etc/nrpe.d/*.cfg \
  /usr/local/nagios/etc/nrpe.cfg /usr/local/nagios/etc/nrpe/*.cfg
do
  [ -f "$file" ] && [ -r "$file" ] || continue
  [ -n "$(find -L "$file" -prune \( -user 0 -o -user "$me" \) ! -perm -020 ! -perm -002 2>/dev/null)" ] || continue
  sed -n 's/^[[:space:]]*command\[\([A-Za-z0-9_.-]*\)\][[:space:]]*=[[:space:]]*/\1'"$TAB"'/p' "$file"
done | while IFS=$TAB read -r name line; do
  case $line in *[!A-Za-z0-9\ _./:,%=@+-]*) continue ;; esac
  program=${line%% *}
  case $program in /*/check_*) ;; *) continue ;; esac
  [ -x "$program" ] || continue
  [ $(($(date +%s) - now)) -lt 12 ] || break
  [ $first ] && { printf 'source\tNagios checks (NRPE)\t\n'; first=; }
  # The characters allowed above leave nothing for the shell to expand.
  if command -v timeout >/dev/null 2>&1; then output=$(timeout 5 $line 2>/dev/null </dev/null); else output=$($line 2>/dev/null </dev/null); fi
  state=$?
  [ $state -le 3 ] || state=3
  printf 'result\t%d\t\t%s\t%s\n' "$state" "$name" "$(printf '%s\n' "$output" | head -n 1 | cut -c 1-300)"
done
exit 0
}
