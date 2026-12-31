# Switching the login on

The site has a login and a limit of free songs, but both stay off until it knows a Firebase project
(`src/account/config.js` says `null`). Firebase is Google's login and database service; the free plan is enough
and asks for no bank card.

## The quick way

1. In the [Firebase console](https://console.firebase.google.com), create a project named `noctave`. (Google wants its
   terms accepted there once.)
2. Open [Google Cloud Shell](https://shell.cloud.google.com), a window with a command line that is logged in as you,
   paste this line and press Enter:

   ```bash
   curl -fsSL https://raw.githubusercontent.com/duckisnotreal/jazz-chord-lab/main/firebase/setup.sh | bash
   ```

3. It asks which address has no limit, does steps 2 to 6 below, and prints the settings for `src/account/config.js`.

To give the account without a limit to another address, or after a change of the rules, this is enough:

```bash
curl -fsSL https://raw.githubusercontent.com/duckisnotreal/jazz-chord-lab/main/firebase/setup.sh | ADMIN=you@example.com bash -s rules
```

The same line brings the **Admin panel** all its numbers: it adds the new rules, and writes down for every account the day
it was made.

## The admin panel

Log in with the admin's address, press the round button with your letter, then **Admin panel**. It shows how many people
there are, how many are new or active this week, how many sheets were made, what came in, and who came last. The rules of
the database answer these questions to the admin only. What people made (their songs, names of songs and sheets) stays
closed, for the admin too.

## By hand, in the [Firebase console](https://console.firebase.google.com)

1. **Create a project**, for example `noctave`. Google Analytics is not needed.
2. **Authentication > Sign-in method**: switch on **Google** and **Email/Password** (without "email link").
3. **Authentication > Settings > Authorized domains**: add the address of the site, `duckisnotreal.github.io`, and the
   one at Cloudflare if there is one.
4. **Firestore Database > Create database**: production mode, in a place near the visitors (Singapore for Vietnam).
5. **Firestore Database > Rules**: replace everything with `firebase/firestore.rules`, put the admin's address where
   it says `admin@example.com`, and press Publish. Keep that address out of this repository: it is public.
6. **Project settings > Your apps > `</>`**: register the site and copy the `firebaseConfig` that is shown.
7. Put it in `src/account/config.js`:

   ```js
   export const FIREBASE = { apiKey: '…', authDomain: '…', projectId: '…', appId: '…' };
   ```

   These values are not secret. Every visitor's browser gets them; the rules decide who may do what.

The mails ("open this link") come from `noreply@<project>.firebaseapp.com`. Their text and the name of the sender are
under **Authentication > Templates**.

## What counts

| | Free songs |
| --- | --- |
| an account | 4 |
| a device, whoever uses it | 4 |
| a network (a home, a school), in 30 days | 12 |
| the admin | no limit |

A song counts when its first sheet appears, or after 20 seconds of live chords. The same recording again is free, and
so is one with fewer than ten notes. Jazzier, Band and Ear training are free without an account.

The numbers are in two places that must agree, `src/account/limits.js` for the page and `firebase/firestore.rules` for
the server; a test compares them.

## Looking after it

Everything is in **Firestore Database > Data**: `people` (one document for each account), `accounts` (its address), `devices` and `networks`.
Networks are kept as a scrambled code, not as an address. Close an account under **Authentication > Users**.
The sheets of a person are below their document in `people`, in `cards` (the list) and `sheets` (the music). A song of
four minutes takes about 0.1 MB, so the free plan (1 GB) holds about 10,000 of them.

To give someone songs, log in with the account without a limit, press the round button and then **Give songs**: type the
email of the account and how many. Each account writes its address into `accounts` when its owner opens the site, so
that it can be found; only the account without a limit can read that. A database that was set up before there was
`accounts` needs the new rules first: see "after a change of the rules" above. The same line puts
everyone on the list who has an account already. Until then the User UID from **Authentication > Users** does the same as
the email. How to sell songs:
[selling.md](selling.md).

## What the limit can and cannot do

- A web page cannot read a device's hardware number. The site leaves a mark in the browser, in three places, and looks
  at the network. A private window or another browser is a new device until the network's limit is reached.
- The notes are found in the visitor's browser, not on a server. The limit stops ordinary use, not a programmer who
  changes the page. That is true for songs that are sold, too.

## Trying it without a project

With Google's simulators (Java 21 or newer):

```bash
cd firebase
npx firebase-tools@14 emulators:exec --config firebase.json --project demo-noctave "node ../test/firebase/rules.mjs && node ../test/firebase/login.mjs"
```
