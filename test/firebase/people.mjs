// The setup script puts everyone who has an account on the admin's list, against Google's own simulators:
//   cd firebase; npx firebase-tools@14 emulators:exec --config firebase.json --project demo-noctave "node ../test/firebase/people.mjs"
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
const P = 'demo-noctave', A = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com', D = 'http://127.0.0.1:8080', H = { authorization: 'Bearer owner', 'content-type': 'application/json' };
const post = async (u, b) => (await fetch(u, { method: 'POST', headers: H, body: JSON.stringify(b) })).json();
for (const [email, ok] of [['Old.Friend@Example.com', true], ['not.confirmed@example.com', false], ["o'hara@example.com", true]]) { const { localId } = await post(`${A}/v1/projects/${P}/accounts`, { email, password: 'a-long-password' });
if (ok) await post(`${A}/v1/projects/${P}/accounts:update`, { localId, emailVerified: true }); }
const sh = fileURLToPath(new URL("../../firebase/setup.sh", import.meta.url));
const run = () => execFileSync('bash', ['-c', `set -euo pipefail; gcloud() { echo owner; }; eval "$(sed '$d' ${sh})"; project=${P}; cd "$(mktemp -d)"; list_accounts`], { env: { ...process.env, IDENTITY: A, DATABASE: D }, encoding: 'utf8' });
console.log(run().trim());
process.env.PAGE = '1';
console.log('one at a time:', run().trim());
const { documents = [] } = await (await fetch(`${D}/v1/projects/${P}/databases/(default)/documents/accounts`, { headers: H })).json();
const mails = documents.map((d) => d.fields.email.stringValue).sort();
console.log(mails, documents[0].fields.at);
assert.deepEqual(mails, ["o'hara@example.com", 'old.friend@example.com']);
assert.ok(documents.every((d) => Math.abs(Date.parse(d.fields.joined.timestampValue) - Date.now()) < 600_000), 'with the day the account was made');
console.log('list: right');
