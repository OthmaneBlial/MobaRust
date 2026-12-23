# Adds one public key to the user's authorized_keys. Lines that are there stay as they are.
key='@KEY@'
data='@DATA@'
umask 077
cd || exit 1
[ -d .ssh ] || mkdir .ssh || exit 1
file=.ssh/authorized_keys
if [ -f "$file" ] && grep -v '^[[:space:]]*#' "$file" | grep -qF -- "$data"; then
  echo MOBARUST_KEY_PRESENT
  exit 0
fi
# A last line without a line end would swallow the new key.
if [ -s "$file" ] && [ -n "$(tail -c 1 "$file")" ]; then
  printf '\n' >> "$file" || exit 1
fi
printf '%s\n' "$key" >> "$file" || exit 1
echo MOBARUST_KEY_ADDED
