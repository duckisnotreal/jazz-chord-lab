---
tags: [noctave, process]
---

# Testing and publishing

1. A branch, in its own worktree. A test that fails without the change, then the change.
2. Commit, then `npm test` (seconds). While working, single browser parts: `SLOW=2 node test/e2e/smoke.mjs layout learning`.
3. Look at pictures of what changed: phone, 320 px, tablet, PC, light and dark, English and Vietnamese.
4. Push, draft pull request.
5. `scripts/check-all.sh login`: 31 browser parts (`clear` is the page Clear sound, `noisy` a recording with background noise in Transcribe) and 10 login parts, about 20 minutes on 4 cores. Never two such runs side by side: at a load of 9 `phone` and `admin` failed (time ran out, and the small ear could not correct the sheet), alone they pass every time. Without `login` when neither the login, the header nor the database rules changed.
6. All passed and the checks on GitHub (`test`, `Workers Builds: noctave`) green on the same commit: ready, merge. That publishes at both addresses in 2 to 3 minutes.
7. Compare the changed files at the GitHub address with the tested ones. Only then say that it is live.

- `test/fixtures` is made by `node scripts/make-fixture.mjs`.
- The login parts need Java and use Google's simulators. All at once they overload the computer: the script takes them in groups.
- A part that fails is looked into, not simply run again. One that failed "seldom" had a real mistake behind it.
- The rules of the database are also tested on GitHub (`login.yml`) when they or the admin panel change. They are not published with the site: the owner runs the line in `docs/login-setup.md`. So a page must work with the rules from before, too.
- When a button moves, look for every test that presses it: `grep -n "the-id" test/e2e/smoke.mjs test/firebase/*.mjs`.
- If GitHub's publishing fails, start `pages.yml` once more by hand.
- Do not restrict the Firebase web key by address: the payment server uses it too. It is public by design; the rules protect the data.
