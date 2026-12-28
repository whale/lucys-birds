# Lucy's pages on Cloudflare

**How it runs.** One Worker, `lucys-birds` (`wrangler.jsonc`, `cloudflare/worker.ts`), answers for both addresses:
`birds.lesmith.me` is this Next.js app, built by `@opennextjs/cloudflare`; `lesmith.me` is the folder `lessmith-site/`, file for file;
`www.lesmith.me` leads on to it. The database, the songs and the drawn pictures stay at Supabase.

**What is live at Vercel** (looked up 2026-12-28): the birds are commit `d16aa6d` of `chore/move-db-to-belly`, published by hand on 2026-11-09. `lesmith.me` is `lessmith-site/` as it is here.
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

At Vercel the values are "sensitive": they can be replaced there, but nobody can read them. So look in `.env.local` in the project's folder on the Mac first, then in the vault. What isn't in either:

| Value | Without the old one |
|---|---|
| `GATE_SECRET` | Make a new long random one. It signs the 90-day sign-in, so every phone has to unlock once more: Lucy's by opening her link, others with the passcode |
| `GATE_LINK_KEY` | Make a new random one of at least 24 characters. Lucy's saved link and her Shortcut stop until both have it |
| `GATE_PASSCODE` | Choose a new one, six digits, and tell whoever adds birds |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Read them at Supabase, in the project's API settings. It has to be the shared Belly project, not the old one that only had the birds. Don't replace the key there: other sites use it too |
| `GEMINI_API_KEY` | Make another one in Google AI Studio |

New gate values cost Lucy nothing extra: her sign-in and her link belong to `lucys-birds.vercel.app`, so she needs a new link for `birds.lesmith.me` anyway (step 6).
New ones go on the Worker only. Vercel keeps its own until it is deleted, and her old link works there until then.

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

1. The Mac program of whale/roundhouse (`docs/cloudflare-mac-part.md` there) makes the empty Worker `lucys-birds` with the Durable Object `Drawing` (migration `v1`), its six
   values, and GitHub's key. Then it adds `lesmith.me` to Cloudflare (free plan) with exactly the records above, and the routes `lesmith.me/*`, `www.lesmith.me/*`
   and `birds.lesmith.me/*` to the Worker. A route does nothing while its record isn't proxied.
2. Merge into `feat/upload-first-rebuild`. The live site at Vercel stays as it is: from this branch Vercel only makes previews. The run has to end with "Live from …". Open the trial address on a phone: the birds, one bird, the map, and that "add" asks for the code.
3. Compare both sides, with the two name servers that Cloudflare gave the domain. **Only "THE SAME" is a go:**

       node cloudflare/dns.mjs <first>.ns.cloudflare.com <second>.ns.cloudflare.com

4. **Whale, at hover.com:** open `lesmith.me`, "Nameservers" on the left, "Edit", put the two from step 3 in place of `ns1.hover.com` and `ns2.hover.com`, "Save nameservers". Leave the DNS records there as they are.
   This has to happen within 28 days of step 1, or Cloudflare [deletes the domain again](https://developers.cloudflare.com/dns/zone-setups/reference/domain-status/).
5. When Cloudflare says the domain is active (minutes, or up to a day), one address after the other. Each has to end with "answers from Cloudflare":

       KEYS_FILE=$HOME/.claude/scripts/global.env.op ~/.claude/scripts/with-keys node cloudflare/switch.mjs cloudflare www.lesmith.me --go
       KEYS_FILE=$HOME/.claude/scripts/global.env.op ~/.claude/scripts/with-keys node cloudflare/switch.mjs cloudflare birds.lesmith.me --go
       KEYS_FILE=$HOME/.claude/scripts/global.env.op ~/.claude/scripts/with-keys node cloudflare/switch.mjs cloudflare lesmith.me --go

   Run them in the background and allow 25 minutes each. Without `--go` a line only looks. "Not moved" means it went back by itself. For `www` that is most likely the certificate, which can take
   [up to a day](https://developers.cloudflare.com/ssl/edge-certificates/universal-ssl/enable-universal-ssl/): try again later. The others refuse until `www` is right.
   "This key doesn't show lesmith.me": the shared key isn't allowed there. Then the Mac program has to run the same `move` with its sign-in.
6. Lucy's saved link and her Shortcut have to say `birds.lesmith.me`, not `lucys-birds.vercel.app`, with the `GATE_LINK_KEY` the Worker has. She opens the new link once and is signed in for 90 days. Is there mail (see above)? Send one.
7. After two quiet weeks, in this order: delete the record `*`, or anyone could take such a name at Vercel for themselves. Then the Vercel projects `lucys-birds` and `lessmith-home`.
   Remove no database connection there before it is clear who owns the database.

## Going back

- **A version:** a publish that isn't right goes back by itself. By hand, run the last good publish again. It builds and publishes what it did then, and works for 30 days (after that: revert the merge):

      gh run list -R whale/lucys-birds -w "Publish on Cloudflare" -e push
      gh run rerun <its number> -R whale/lucys-birds

- **An address, to Vercel,** until it says "answers from Vercel". The same for the others. It is one database, so nothing is lost:

      KEYS_FILE=$HOME/.claude/scripts/global.env.op ~/.claude/scripts/with-keys node cloudflare/switch.mjs vercel birds.lesmith.me --go

- **The name servers:** `ns1.hover.com` and `ns2.hover.com` again at Hover. That can take a day or two to reach everyone, so the addresses go back first.

**Cost:** nothing extra. One more domain on the free plan, and a few thousand calls a month on Workers Paid, which is there already.
