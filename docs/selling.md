# Selling songs

After the free songs a visitor can buy more, by bank transfer. The page shows a QR code (VietQR) for any bank app in
Vietnam; it fills in the account, the price and a code that belongs to this one person. SePay watches the bank account
and tells Noctave when money has come. A few seconds later the songs are there. Nobody has to do anything.

You decide the price. It starts with 2 songs for 10,000 ₫; buyers can also take 2, 5 or 10 times that.

Nothing is for sale until you switch it on (step 3).

## Setting it up

You need your own accounts for this. Never give anyone the passwords or the codes that your bank sends you.

### 1. The site gets a new address, at Cloudflare

GitHub hands out the site for free but does not allow selling there. Cloudflare does, also for free, and it can hear
from SePay.

1. Make an account at [dash.cloudflare.com](https://dash.cloudflare.com).
2. Open **Workers & Pages**, press **Create application** and choose **GitHub**. Allow it to see `jazz-chord-lab`.
3. Choose `jazz-chord-lab` and press **Save and Deploy**. Change nothing: the name must stay `noctave`.
4. After a minute or two it shows the new address, like `https://noctave.your-name.workers.dev`. Open it.

From now on Cloudflare publishes every change by itself. The old address, `github.io`, goes on working. Nothing is
sold there: once the shop is open (step 3), **Buy songs** leads from there to the new address.

### 2. The login learns the new address

Open [Google Cloud Shell](https://shell.cloud.google.com), paste this line and press Enter:

```bash
curl -fsSL https://raw.githubusercontent.com/duckisnotreal/jazz-chord-lab/main/firebase/setup.sh | bash -s move
```

On a phone, where pasting does not work there, type this instead:

```bash
npx github:duckisnotreal/jazz-chord-lab move
```

It asks for your admin address (the one that makes sheets without a limit) and for the new address from step 1. It also
brings the rules for payments and for "My sheets".

### 3. Say where the money goes

1. Open the new address and log in with your admin address.
2. Press the round button with your letter, then **Payments**.
3. Choose your bank, type your account number, and press **Save**. Everyone who wants to buy sees this number.
4. A QR code appears. Scan it with a bank app: your name must appear. Do not send the money.

### 4. Connect SePay

1. Make an account at [my.sepay.vn](https://my.sepay.vn) and link your bank account there. The bank sends you a code
   for that; type it only at SePay.
2. In Noctave: **Payments > Automatic payments with SePay > Connect SePay**. A URL and an API key appear.
3. In SePay: open **WebHooks** and add one.
   - Event: **Có tiền vào** (money comes in)
   - URL: the one from Noctave
   - Security: **API Key**, with the key from Noctave
   - If it asks for the content type: **application/json**
   - Leave the filter for payment codes off. Noctave finds its codes itself and ignores all other payments.

### 5. Try it

Log in with another address, press **Buy songs** and pay from another bank account: an account cannot send money to
itself. The window says "2 songs arrived" when it worked. In SePay, the list of the webhook's messages shows an answer
like `{"success":true,"message":"2 songs given."}`.

## Every day

- **Payments** in your account shows who has paid. A red dot on the round button means that someone waits for you.
- "Nobody has this code": money came with a code that does not exist, for example with a typing mistake. Look at the
  payment in your bank app, then give the songs by hand or send the money back. When the message has nothing that looks
  like a code (a sign is missing), Noctave shows nothing: then look for the amount and the time.
- "Too little for a song": less came than one pack costs.
- "says it is paid": the buyer pressed "I have paid, but no songs came". Look in your bank app for the code. If the
  money is there, press **The money is here**. The songs are given at once. If it is not, press **No money came**.
- "You gave songs by hand for this code. Is it the same payment?": you gave the songs, and SePay told of such a payment
  later. Nothing was given for it. Look in your bank app whether the money came once or twice.
- More money gives more songs: 50,000 ₫ are five packs, whatever was ordered.

Without SePay all of this works, too, but you press **The money is here** for every buyer.

## What it costs

Cloudflare and Firebase: nothing at this size. SePay has a free plan with a small number of transactions a month, and
every transaction of the linked bank account counts, not only those for Noctave. See its
[prices](https://sepay.vn/bang-gia.html).

## Why nobody can cheat it easily

- The rules of the database (`firebase/firestore.rules`) decide who may give songs: the admin, and one helper account
  that can only write down a payment and give the songs for it, once for each payment. No page can change that.
- The key for SePay is the password of that helper account. It is shown once and kept nowhere, only its fingerprint
  is. If it gets into wrong hands, press **Make a new key**: the old one is worth nothing from then on. Someone with the
  key could pretend payments, and look up the mail address behind a code that is known, but could not list your buyers.
- The small server (`server/sepay.js`) has no secrets. It keeps nothing about payments that are not for Noctave.
- The notes are found in the visitor's browser. A programmer can change the page there and get around the limit.

## Before many people come

- Put the new address into the README and tell people only that one. Accounts and songs are the same at both, but
  everyone has to log in again.
- Two of the programs that hear the piano (Transkun and Onsets and Frames) learned from the MAESTRO recordings, which
  may not be used to make money (CC BY-NC-SA). Their makers allow everyone to use the programs, also for money (MIT and
  Apache 2.0). What that means for selling is an open question of law; ask someone who knows before it becomes a
  business. What was trained for Noctave itself learned from free music and free sounds only.
- A shop on the internet has its own rules in Vietnam (taxes, a notice to the Ministry of Industry and Trade). Ask
  about them, too.
