#!/usr/bin/env bash
# Switches on the login of Noctave in your own Firebase project: both ways to log in, the database, its rules and the
# address of the site. It talks to your own Google account only. Run it in Google Cloud Shell
# (https://shell.cloud.google.com), which is logged in as you, so that nobody needs your password:
#
#   curl -fsSL https://raw.githubusercontent.com/duckisnotreal/jazz-chord-lab/main/firebase/setup.sh | bash
#
# It can be run again: what is there already stays.
set -euo pipefail

SITE=duckisnotreal.github.io
PLACE=asia-southeast1 # Singapore
RULES=https://raw.githubusercontent.com/duckisnotreal/jazz-chord-lab/${BRANCH:-main}/firebase/firestore.rules

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
stop() {
  printf '\n\033[1;31m%s\033[0m\n' "$*"
  exit 1
}
fire() { npx -y firebase-tools@15 "$@"; }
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
pick() { node -e "const r = JSON.parse(require('fs').readFileSync(0, 'utf8')); console.log($1 ?? '')"; }
google() {
  curl -fsS -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "X-Goog-User-Project: $project" -H 'Content-Type: application/json' "$@"
}
allow_site() {
  local config="https://identitytoolkit.googleapis.com/admin/v2/projects/$project/config" domains
  domains=$(google "$config" | pick "JSON.stringify({ authorizedDomains: [...new Set([...(r.authorizedDomains ?? []), '$SITE'])] })") || return 1
  google -X PATCH "$config?updateMask=authorizedDomains" -d "$domains" > /dev/null
}

main() {
  command -v gcloud > /dev/null || stop 'Run this in Google Cloud Shell: https://shell.cloud.google.com'
  gcloud auth print-access-token > /dev/null 2>&1 || stop 'Press "Authorize" in the window of Google, then run this again.'
  local me admin other list number app settings
  me=$(gcloud config get-value account 2> /dev/null)

  say "Which address may make as many sheets as it likes? Press Enter for $me, or type another one:"
  other=
  { read -r other < /dev/tty; } 2> /dev/null || true
  admin=$(printf %s "${other:-$me}" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')
  [[ $admin =~ ^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]+$ ]] || stop "\"$admin\" is not an email address. Run this again."

  say '1 of 5: looking for your project'
  # Each project with Firebase, a line each: its id, a tab, its name.
  list=$(fire projects:list --json < /dev/null | pick "(r.result ?? []).map((p) => p.projectId + '\t' + (p.displayName ?? '')).join('\n')")
  project=$(grep -i noctave <<< "$list" | head -n 1 | cut -f 1) || true
  if [ -z "$project" ] && [ -n "$list" ]; then
    say 'Which of these is for Noctave? Type its number, or press Enter to make a new one:'
    nl -w 3 -s '  ' <<< "$list"
    number=
    { read -r number < /dev/tty; } 2> /dev/null || true
    if [[ $number =~ ^[0-9]+$ ]]; then project=$(sed -n "${number}p" <<< "$list" | cut -f 1); fi
  fi
  if [ -z "$project" ]; then
    project="noctave-$(node -p 'Math.random().toString(36).slice(2, 8)')"
    fire projects:create "$project" --display-name Noctave --non-interactive < /dev/null ||
      stop 'Google wants to ask you something first. Open https://console.firebase.google.com, create a project named noctave there, and run this again.'
  fi
  echo "Your project: $project"

  cd "$(mktemp -d)"
  curl -fsSL "$RULES" | sed "s/admin@example\.com/$admin/" > firestore.rules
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

  say '2 of 5: the login with email and with Google'
  again fire deploy --only auth --project "$project" --non-interactive < /dev/null || stop 'The login could not be switched on. Send a picture of this page to Claude.'
  say '3 of 5: the database and its rules'
  again fire deploy --only firestore --project "$project" --non-interactive < /dev/null || stop 'The database could not be made. Send a picture of this page to Claude.'
  say '4 of 5: the address of the site'
  again allow_site || stop "$SITE could not be added. Send a picture of this page to Claude."
  say '5 of 5: the settings for the site'
  app=$(fire apps:list WEB --project "$project" --json < /dev/null | pick 'r.result?.[0]?.appId')
  settings=$(fire apps:sdkconfig WEB "$app" --project "$project" --json < /dev/null |
    pick "JSON.stringify((({ apiKey, authDomain, projectId, appId }) => ({ apiKey, authDomain, projectId, appId }))(r.result.sdkConfig))")
  [[ $settings == *apiKey* ]] || stop 'The settings did not come. Send a picture of this page to Claude.'

  say 'Done. Copy the next line and send it to Claude. It is not secret.'
  printf '\n%s\n\n' "$settings"
}

main "$@"
