#!/usr/bin/env bash
# Where is it, what does it call, who calls it? A map of the code by Graphify (https://github.com/Graphify-Labs/graphify),
# made outside the project and only from the code: no account, nothing is sent anywhere.
#   scripts/code-map.sh settleTwice             one function, class or file; exact names
#   scripts/code-map.sh path hearClosely noteOf  how two of them are connected
set -euo pipefail
[ $# -gt 0 ] || { sed -n '2,5p' "$0"; exit 1; }
cd "$(dirname "$0")/.."
home="${CODE_MAP:-${TMPDIR:-/tmp}/noctave-code-map}"
tool="$home/tool/bin/graphify"
if [ ! -x "$tool" ]; then
  python3 -m venv "$home/tool"
  "$home/tool/bin/pip" install -q --disable-pip-version-check graphifyy==0.9.138
fi
# As it is now, also what is not committed yet.
rm -rf "$home/code.new" && mkdir -p "$home/code.new" "$home/code"
git ls-files -z --cached --others --exclude-standard src server scripts firebase | xargs -0 tar -cf - --ignore-failed-read 2>/dev/null | tar -xf - -C "$home/code.new"
if ! diff -rq -x graphify-out "$home/code.new" "$home/code" > /dev/null 2>&1; then
  rm -rf "$home/code" && mv "$home/code.new" "$home/code"
  (cd "$home/code" && "$tool" update . --force > "$home/log.txt" 2>&1) || { tail -5 "$home/log.txt"; exit 1; }
fi
cd "$home/code"
if [ "$1" = path ]; then exec "$tool" path "$2" "$3"; fi
exec "$tool" explain "$1"
