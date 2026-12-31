#!/usr/bin/env bash
# Switches on the login of Noctave in your own Firebase project: both ways to log in, the database, its rules and the
# address of the site. It talks to your own Google account only. Run it in Google Cloud Shell
# (https://shell.cloud.google.com), which is logged in as you, so that nobody needs your password:
#
#   curl -fsSL https://raw.githubusercontent.com/duckisnotreal/jazz-chord-lab/main/firebase/setup.sh | bash
#
# or shorter, to type it on a phone: npx github:duckisnotreal/jazz-chord-lab
# or, in a copy of the site: bash firebase/setup.sh
#
# It can be run again: what is there already stays. To give the account without a limit to another address, or after a
# change of the rules:
#
#   curl -fsSL https://raw.githubusercontent.com/duckisnotreal/jazz-chord-lab/main/firebase/setup.sh | ADMIN=you@example.com bash -s rules
#
# The same when the site gets another address, for the login there (docs/selling.md); it asks for the address:
#
#   curl -fsSL https://raw.githubusercontent.com/duckisnotreal/jazz-chord-lab/main/firebase/setup.sh | ADMIN=you@example.com bash -s move
set -euo pipefail

SITES=(duckisnotreal.github.io)
PLACE=asia-southeast1 # Singapore
IDENTITY=${IDENTITY:-https://identitytoolkit.googleapis.com}
DATABASE=${DATABASE:-https://firestore.googleapis.com}
RULES=https://raw.githubusercontent.com/duckisnotreal/jazz-chord-lab/${BRANCH:-main}/firebase/firestore.rules

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
stop() {
  printf '\n\033[1;31m%s\033[0m\n' "$*"
  exit 1
}
fire() { npx -y firebase-tools@15 "$@"; }
# Ask for a line and keep it in $answer. What was typed before the question is no answer: after pasting a line, one
# Enter too many is common.
ask() {
  { while read -r -t 0.5 answer < /dev/tty; do :; done; } 2> /dev/null || true
  say "$1"
  echo "$2"
  answer=
  { read -r answer < /dev/tty; } 2> /dev/null || true
}
# Google needs a moment after something was switched on.
again() {
  local try
  for try in 1 2 3 4; do
    "$@" && return
    [ "$try" = 4 ] || sleep "${PAUSE:-10}"
  done
  return 1
}

# The part of an answer from Google that is needed: pick '<what to print, from r>' < answer
pick() {
  node -e "const r = JSON.parse(require('fs').readFileSync(0, 'utf8')); if (r.status === 'error') { console.error(r.error); process.exit(1); } console.log($1 ?? '')"
}
google() {
  curl -fsS -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "X-Goog-User-Project: $project" -H 'Content-Type: application/json' "$@"
}
allow_site() {
  local config="https://identitytoolkit.googleapis.com/admin/v2/projects/$project/config" domains
  domains=$(google "$config" | pick "JSON.stringify({ authorizedDomains: [...new Set([...(r.authorizedDomains ?? []), ...'${SITES[*]}'.split(' ')])] })") || return 1
  google -X PATCH "$config?updateMask=authorizedDomains" -d "$domains" > /dev/null
}

# Each project with Firebase, a line each: its id, a tab, its name.
projects() {
  fire projects:list --json < /dev/null | pick "(r.result ?? []).map((p) => p.projectId + '\t' + (p.displayName ?? '')).join('\n')"
}
# Firebase also says that all went well when it could not make the database yet: look for it.
database() {
  fire deploy --only firestore --project "$project" --non-interactive < /dev/null &&
    google "https://firestore.googleapis.com/v1/projects/$project/databases/(default)" > /dev/null
}
# Everyone who has an account already goes on the list by which the admin finds people to give songs to. Whoever comes
# later writes down the own address. Addresses that are not confirmed stay out, as the rules want it.
list_accounts() {
  local next='' page listed=0 documents="projects/$project/databases/(default)/documents"
  while :; do
    page=$(google "$IDENTITY/v1/projects/$project/accounts:batchGet?maxResults=${PAGE:-400}${next:+&nextPageToken=$next}") || return 1
    pick "JSON.stringify({ writes: (r.users ?? []).filter((u) => u.email && u.emailVerified).map((u) => ({ update: { name: '$documents/accounts/' + u.localId,
      fields: { email: { stringValue: u.email.toLowerCase() }, at: { timestampValue: new Date(Number(u.lastLoginAt ?? u.createdAt ?? 0)).toISOString() },
        joined: { timestampValue: new Date(Number(u.createdAt ?? u.lastLoginAt ?? 0)).toISOString() } } } })) })" <<< "$page" > accounts.json || return 1
    listed=$((listed + $(pick 'r.writes.length' < accounts.json)))
    if ! grep -qF '"writes":[]' accounts.json; then google "$DATABASE/v1/$documents:commit" -d @accounts.json > /dev/null || return 1; fi
    rm -f accounts.json
    next=$(pick "(r.users ?? []).length ? encodeURIComponent(r.nextPageToken ?? '') : ''" <<< "$page") || return 1
    [ -n "$next" ] || break
  done
  echo "On your list for \"Give songs\": $listed accounts"
}
web_app() { app=$(fire apps:list WEB --project "$project" --json < /dev/null | pick 'r.result?.[0]?.appId') && [ -n "$app" ]; }

main() {
  command -v gcloud > /dev/null || stop 'Run this in Google Cloud Shell: https://shell.cloud.google.com'
  gcloud auth print-access-token > /dev/null 2>&1 || stop 'Press "Authorize" in the window of Google, then run this again.'
  local answer me admin site list number beside app settings mode=${1:-all}
  local failed=()
  [[ $mode =~ ^(all|rules|move)$ ]] || stop "\"$mode\" is nothing this can do. Leave it out, or use rules or move."
  me=$(gcloud config get-value account 2> /dev/null)

  admin=${ADMIN:-}
  if [ -z "$admin" ]; then
    ask 'Which address may make as many sheets as it likes? Type it and press Enter.' "(Only Enter: $me)"
    admin=${answer:-$me}
  fi
  admin=$(printf %s "$admin" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')
  [[ $admin =~ ^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]+$ ]] || stop "\"$admin\" is not an email address. Run this again."
  [ "$admin" != you@example.com ] || stop 'you@example.com is only an example. Run this again with your own address.'
  say "No limit for: $admin"

  site=${SITE:-}
  if [ -z "$site" ] && [ "$mode" = move ]; then
    ask 'What is the new address of the site? Type it and press Enter.' '(It looks like noctave.your-name.workers.dev)'
    site=$answer
  fi
  if [ -n "$site" ] || [ "$mode" = move ]; then
    site=$(printf %s "$site" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]' | sed -E 's#^https?://##; s#/.*$##')
    [[ $site =~ ^([a-z0-9-]+\.)+[a-z]+$ ]] || stop "\"$site\" is not the address of a site. Run this again."
    SITES+=("$site")
    say "The site is also at: $site"
  fi

  say '1 of 5: looking for your project. This can take two minutes.'
  if ! list=$(projects); then
    say 'Firebase wants you to log in here, too. Follow its steps:'
    { fire login --no-localhost < /dev/tty && list=$(projects); } || stop 'Your projects could not be read. Send a picture of this page to Claude.'
  fi
  project=$(grep -i noctave <<< "$list" | head -n 1 | cut -f 1) || true
  if [ -z "$project" ] && [ -n "$list" ]; then
    say 'Which of these is for Noctave? Not one that something else uses: the rules of its database are replaced.'
    nl -w 3 -s '  ' <<< "$list"
    while [ -z "$project" ]; do
      say 'Type its number, or press Enter to make a new one:'
      number=
      { read -r number < /dev/tty; } 2> /dev/null || true
      [ -n "$number" ] || break
      project=$(awk -F '\t' -v n="$number" 'NR == n { print $1 }' <<< "$list")
    done
  fi
  if [ -z "$project" ]; then
    [ "$mode" = all ] || stop "There is no project for Noctave yet: run this without \"$mode\" first."
    project="noctave-$(node -p 'Math.random().toString(36).slice(2, 8)')"
    fire projects:create "$project" --display-name Noctave --non-interactive < /dev/null ||
      stop 'Google wants to ask you something first. Open https://console.firebase.google.com, create a project named noctave there, and run this again.'
  fi
  echo "Your project: $project"

  beside=${BASH_SOURCE[0]:+$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/firestore.rules}
  cd "$(mktemp -d)"
  if [ -f "$beside" ]; then cat "$beside"; else curl -fsSL "$RULES"; fi | sed "s/admin@example\.com/$admin/" > firestore.rules || true
  grep -qF "'$admin'" firestore.rules || stop 'The rules did not arrive. Run this again.'
  cat > firebase.json <<JSON
{
  "firestore": { "database": "(default)", "location": "$PLACE", "rules": "firestore.rules" },
  "auth": {
    "providers": {
      "emailPassword": true,
      "googleSignIn": {
        "oAuthBrandDisplayName": "Noctave",
        "supportEmail": "$me",
        "authorizedRedirectUris": ["https://$project.firebaseapp.com/__/auth/handler"]
      }
    }
  }
}
JSON

  # What does not work is told at the end, so that the rest is done all the same.
  if [ "$mode" = all ]; then
    say '2 of 5: the login with email and with Google'
    again fire deploy --only auth --project "$project" --non-interactive < /dev/null || failed+=('2 (login with Google)')
  fi
  say '3 of 5: the database and its rules'
  again database || failed+=('3 (database)')
  again list_accounts || failed+=('3 (list of accounts)')
  if [ "$mode" != rules ] || [ -n "$site" ]; then
    say '4 of 5: the address of the site'
    { again allow_site && echo "The login works at: ${SITES[*]}"; } || failed+=("4 (${SITES[*]})")
  fi
  if [ "$mode" != all ]; then
    [ ${#failed[@]} = 0 ] || stop "This did not work: ${failed[*]}. Send a picture of this page to Claude."
    say "ALL DONE. No limit for: $admin"
    return
  fi
  say '5 of 5: the settings for the site'
  web_app || # none in a project that was made for a phone app
    { google -X POST "https://firebase.googleapis.com/v1beta1/projects/$project/webApps" -d '{"displayName":"Noctave"}' > /dev/null && again web_app; } || true
  settings=$(fire apps:sdkconfig WEB "$app" --project "$project" --json < /dev/null |
    pick "JSON.stringify((({ apiKey, authDomain, projectId, appId }) => ({ apiKey, authDomain, projectId, appId }))(r.result.sdkConfig))") || true
  if [[ $settings == *apiKey* ]]; then echo "$settings"; else failed+=('5 (settings)'); fi

  [ ${#failed[@]} = 0 ] || stop "This did not work: ${failed[*]}. Send a picture of this page to Claude."
  say "ALL DONE. No limit for: $admin"
  echo 'Tell Claude: it is done.'
}

main "$@"
