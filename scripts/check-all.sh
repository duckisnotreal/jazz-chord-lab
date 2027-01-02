#!/usr/bin/env bash
# All browser tests, in groups that a computer with 4 cores can carry: about 12 minutes. With "login" also the login, the
# payments and the rules of the database on Google's simulators (needs Java): 8 more. What each part said is in $OUT.
#   scripts/check-all.sh [login]
set -uo pipefail
cd "$(dirname "$0")/.."
export SLOW="${SLOW:-3}"
OUT="${OUT:-$(mktemp -d "${TMPDIR:-/tmp}/noctave-check-XXXX")}"
mkdir -p "$OUT"
[ -f test/fixtures/ii-v-i.wav ] || node scripts/make-fixture.mjs
wanted=0
part() { node test/e2e/smoke.mjs $1 > "$OUT/${1%% *}.txt" 2>&1; }
together() {
  for group in "$@"; do
    wanted=$((wanted + $(wc -w <<< "$group")))
    part "$group" &
  done
  wait
}
if [ "${1:-}" = login ]; then
  tools="${FIREBASE_TOOLS:-${TMPDIR:-/tmp}/noctave-firebase-tools}"
  [ -x "$tools/node_modules/.bin/firebase" ] || npm install --silent --no-fund --no-audit --prefix "$tools" firebase-tools@14 > /dev/null
  for group in mail 'google blocked' 'window line' 'network admin' panel sheets pay; do
    wanted=$((wanted + $(wc -w <<< "$group")))
    (cd firebase && timeout 600 "$tools/node_modules/.bin/firebase" emulators:exec --config firebase.json --project demo-noctave "node ../test/firebase/login.mjs $group") > "$OUT/login-${group%% *}.txt" 2>&1
  done
fi
together singing
together clear
together piano 'transcribe bass' 'barlines example band names library'
together 'phone language ear layout lid' 'sound jazzier nolibrary keys' 'silentphone slowphone'
together 'tapping learning chords' 'phoneprocessor falling' noisy
together slowline
together 'byear listening voices'
passed=$(cat "$OUT"/*.txt | grep -c '^passed')
grep -hE '^FAILED|FAIL:|Timeout' "$OUT"/*.txt | cut -c1-250
echo "$passed of $wanted parts passed ($OUT)"
[ "$passed" = "$wanted" ]
