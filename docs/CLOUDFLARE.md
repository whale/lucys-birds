# Lucy's pages on Cloudflare

**How it runs.** One Worker, `lucys-birds` (`wrangler.jsonc`, `cloudflare/worker.ts`), answers for both addresses:
`birds.lesmith.me` is this Next.js app, built by `@opennextjs/cloudflare`; `lesmith.me` is the folder `lessmith-site/`, file for file;
`www.lesmith.me` leads on to it. The database, the songs and the drawn pictures stay at Supabase.

**What is live at Vercel** (looked up 2026-12-28): the birds are commit `d16aa6d` of `chore/move-db-to-belly`, published by hand on 2026-11-09, and pull request #8 on top once that is published (merged as `b98886c`; its description has the line, and how to see whether it is out). `lesmith.me` is `lessmith-site/` as it is here.
The move changes nothing visitors see. The motion system (`306ce69`) never went live, so it waits on `feat/motion-system` and isn't in here.

**Nobody merges anything into `avian-visitors`.** It is Vercel's production branch: whatever builds there replaces the live site by itself. The two builds there so far failed (2026-11-02 and 2026-11-17), and that is
the only reason the site is still up. It is also the repository's default branch, so pull requests aim at it unless they are told otherwise, Dependabot's too.

What is different from Vercel:
- **Cutting out a new drawing** is plain JavaScript (`lib/cutout.ts`), because sharp can't run there. The tests hold it against sharp.
- **Drawing a new bird** takes up to two minutes. It runs in a Durable Object, so it goes on when the phone is locked.
- **Wikipedia's texts** are remembered in Cloudflare's cache for a day, as before (`cloudflare/remembered.ts`).

**Publishing.** A merge into `feat/upload-first-rebuild` runs "Publish on Cloudflare": it builds, tests, publishes, looks like a stranger at the
trial address and at each real one that has moved, and puts the earlier version back if something is wrong. Without its key it only tests, and says so.
The trial address is `https://lucys-birds.label-guide.workers.dev`, and Lucy's front page is there under `/lesmith.me/index.html`. **It works with the real
collection:** what is added there is added for everybody.

**Keys.** The Worker holds the six in `cloudflare-keys.json`, GitHub one that opens this Worker only. Names only, never a value, in this public repository.

At Vercel the values are "sensitive": they can be replaced there, but nobody can read them. So they come from somewhere else:

| Value | Where from |
|---|---|
| `GATE_LINK_KEY` | The vault, "lucys-birds - GATE_LINK_KEY". **The one in use has to stay**, or Lucy's saved link and her Shortcut stop. The test below says whether it is the right one |
| `GATE_SECRET` | The vault, "lucys-birds - GATE_SECRET". With a new passcode, put a new long random one there first. It signs the 90-day sign-in: with the old one, whoever is signed in stays so for up to 90 days, new passcode or not |
| `GATE_PASSCODE` | The vault, "lucys-birds - GATE_PASSCODE". A new one, six digits |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | `.env.local`, or Supabase, in the project's API settings. It has to be the shared Belly project, not the old one that only had the birds. Don't replace the key there: other sites use it too |
| `GEMINI_API_KEY` | `.env.local`, or another one from Google AI Studio |

**Is it the right link key?** With `GATE_LINK_KEY` from the vault, this says yes or no for each address. It only asks for the list of species, so it adds and removes nothing, and it shows and logs no key:

    for host in birds.lesmith.me lucys-birds.vercel.app lucys-birds.label-guide.workers.dev; do
      case $(printf 'x-lb-key: %s' "$GATE_LINK_KEY" | curl -s -o /dev/null -w '%{http_code}' -H @- "https://$host/api/species?q=x") in
        200) echo "$host: yes";; 401) echo "$host: no";; *) echo "$host: can't tell";; esac; done

A "yes" at the first two means it is the key in Lucy's link. The third can only say so once the birds are published there (step 2 of the move), and it has to before any address moves.
If it is "no" at Vercel, the key in use is only in Lucy's link itself: take it from there.

**What Lucy notices of a new passcode:** she is signed out once. She opens her saved link and is signed in again, without typing anything. Her Shortcut goes on as before. Only for removing a bird does she need the new passcode.
Everybody else types the new one once.

**Guessing the passcode.** A visitor has ten wrong ones an hour, one home counting as one visitor. After 100 wrong ones on the whole site in a day it is three a day, and a whole block of addresses (a /48) counts as one visitor. After 300 it is a wider block still (a /32).
So nobody can lock out others, except in their own block, and Lucy's link always opens. What is left: somebody with addresses in many separate blocks has three guesses a day from each. With a thousand such blocks that is 3,000 of a million codes a day.
The Worker counts in the Durable Object named "tries", before a code is looked at. The app counts too, in the database, as it does at Vercel, but without the wider blocks.

## What Hover has today

`lesmith.me` is registered at Hover, and its DNS is there too. Looked up 2026-12-28; `cloudflare/dns.mjs` has the same list for the check:

| Name | Type | Value | What for |
|---|---|---|---|
| `lesmith.me` | A | `76.76.21.21` | the front page, at Vercel |
| `birds` | CNAME | `cname.vercel-dns.com` | the birds, at Vercel |
| `*` | A | `76.76.21.21` | any other name. Nothing works there today, `www` neither: Vercel has no certificate for it |
| `lesmith.me` | MX | `10 mx.hover.com.cust.hostedemail.com` | **mail, at Hover** |
| `mail` | CNAME | `mail.hover.com.cust.hostedemail.com` | the way to Hover's mailbox |

No TXT record at all, so no SPF, DKIM or DMARC. No DNSSEC. No other name with a record of its own among the 50 usual ones, and none in the public list of certificates.

**Mail.** The domain is set up for Hover's mail, but [Hover does that by itself](https://support.hover.com/support/solutions/articles/201000064756-buying-and-managing-your-email-accounts) for each new domain.
Whether there really is a mailbox or a forwarding address only shows in the Hover account, under "Email".
- With other name servers, Hover's MX record [has to be there instead](https://support.hover.com/support/solutions/articles/201000064726-troubleshoot-receiving-emails).
  Without it mail is lost from the first minute. So both mail records are in the list, and the check stops without them.
- A mailbox goes on working then. About a **mail forward** Hover doesn't say it outright. If there is one, send a mail to it before the change and right after it.
  If the second doesn't arrive, put Hover's name servers back.
- Hover's tools "Connect" and "Forwarding" for web addresses [stop with other name servers](https://support.hover.com/support/solutions/articles/201000064742-change-nameservers-for-hover-domains). No address uses them today.

At Cloudflare all of these are **not proxied** at first, so nothing changes with the name servers. `www` gets a record of its own, `A 76.76.21.21`, because it moves first.

## The move

A chat on Whale's Mac does all of it, except step 4. Nothing before step 5 changes what anybody sees.

1. Test the link key in the vault, see above: the two addresses at Vercel have to say yes.

   **The new passcode and its new `GATE_SECRET` go into the vault, and to Vercel too,** before the move or together with it. `lucys-birds.vercel.app` stays until step 7, and until then the old passcode would go on opening it.
   Pull request #8 has the line for it under "When the passcode changes". It only counts once its publishing line has run after that, because a version at Vercel keeps the values it was published with. For the same reason a rollback there brings the old passcode back.

   Maybe #8 was published with the new ones already. Then this is done. The vault shows when `GATE_SECRET` was last changed. If that was for the new passcode, this says whether Vercel runs with it. Nobody types a code, and nothing is added, removed or shown.
   With `GATE_SECRET` from the vault, it makes a pass that is good for one minute:

       pass=$(node -e 'const t = `${Date.now() + 60000}`; console.log(`${t}.${require("crypto").createHmac("sha256", process.env.GATE_SECRET).update(t).digest("hex")}`)') &&
       case $(printf 'cookie: lb_pass=%s' "$pass" | curl -s -o /dev/null -w '%{http_code}' -H @- "https://lucys-birds.vercel.app/api/species?q=x") in
         200) echo "yes";; 401) echo "no, not yet";; *) echo "can't tell";; esac

   The line in #8 sets the passcode first and the secret only after it, so a yes stands for both.

   Then the Mac program of whale/roundhouse (`docs/cloudflare-mac-part.md` there) makes the empty Worker with `make lucys-birds`: the Durable Object `Drawing` (migration `v1`) and the six
   values, then GitHub's key. It doesn't replace a value the Worker has already, so the new passcode and secret have to be in the vault before.
   After that it adds `lesmith.me` to Cloudflare (free plan) with exactly the records above. The routes come later, in step 5.
2. Merge into `feat/upload-first-rebuild`. The live site at Vercel stays as it is: from this branch Vercel only makes previews. The run has to end with "Live from …", and the link key's test has to say yes for the trial address too. Open the trial address on a phone: the birds, one bird, the map, and that "add" asks for the code.
   Is GitHub's key not there yet? Then the run only tests, and ends green with the notice "Nothing was published". Once the key is there, run it again, with the lines under "Going back".
3. Compare both sides, with the two name servers that Cloudflare gave the domain. **Only "THE SAME" is a go.** "CAN'T TELL" means that this network answers in the servers' place: use another one, such as a phone's.

       node cloudflare/dns.mjs <first>.ns.cloudflare.com <second>.ns.cloudflare.com

4. **Whale, at hover.com:** open `lesmith.me`, "Nameservers" on the left, "Edit", put the two from step 3 in place of `ns1.hover.com` and `ns2.hover.com`, "Save nameservers". Leave the DNS records there as they are.
   This has to happen within 28 days of step 1, or Cloudflare [deletes the domain again](https://developers.cloudflare.com/dns/zone-setups/reference/domain-status/).
5. When Cloudflare says the domain is active (minutes, or up to a day), one address after the other, with the Mac program's `lucy-address`. In whale/roundhouse, `scripts/mac-part`:

       ~/.claude/scripts/with-keys node mac-part.mjs lucy-address <full path of this folder> www.lesmith.me

   Without another word it only says what it would do, and which word after Whale's yes makes it do it. Then the same for `birds.lesmith.me`, and last for `lesmith.me`.
   It makes the route `<address>/*` to the Worker and runs `cloudflare/switch.mjs` from here, with a key for `lesmith.me` only that ends after an hour. This folder has to be exactly `feat/upload-first-rebuild`.
   Run it in the background and allow an hour. It has to say "answers from Cloudflare". "Not moved" means it went back by itself. For `www` that is most likely the certificate, which can take
   [up to a day](https://developers.cloudflare.com/ssl/edge-certificates/universal-ssl/enable-universal-ssl/): try again later. The others refuse until `www` is right.
6. Lucy's saved link and her Shortcut have to say `birds.lesmith.me`, not `lucys-birds.vercel.app`, with the same key. She opens the new link once and is signed in for 90 days. Is there mail (see above)? Send one.
7. After two quiet weeks, in this order: delete the record `*`, or anyone could take such a name at Vercel for themselves. Then the Vercel projects `lucys-birds` and `lessmith-home`.
   Remove no database connection there before it is clear who owns the database.

## Going back

- **A version:** a publish that isn't right goes back by itself. By hand, run the last good publish again. It builds and publishes what it did then, and works for 30 days (after that: revert the merge):

      gh run list -R whale/lucys-birds -w "Publish on Cloudflare" -e push
      gh run rerun <its number> -R whale/lucys-birds

- **An address, to Vercel:** the line from step 5 with `back` after the address, until it says "answers from Vercel". The same for the others. It is one database, so nothing is lost:

      ~/.claude/scripts/with-keys node mac-part.mjs lucy-address <full path of this folder> birds.lesmith.me back

  If it asks for `sign-in` first, Whale has to approve once more. Quicker by hand, at Cloudflare: `lesmith.me`, "DNS", "Records", "Edit" at that address, turn "Proxy status" off, so that it says "DNS only", "Save".

- **The name servers:** `ns1.hover.com` and `ns2.hover.com` again at Hover. That can take a day or two to reach everyone, so the addresses go back first.

**Cost:** nothing extra. One more domain on the free plan, and a few thousand calls a month on Workers Paid, which is there already.
