# WhatsApp webhook relay - one file

`webhook.php` is self-contained. There is no separate config file: everything is
in the `CONFIGURATION` block at the top.

Copy it to cPanel as `public_html/webhook.php`, so it answers at
`https://cdn.productivityshastra.com/webhook.php`.

## Before uploading, fill in two values

```php
const WA_VERIFY_TOKEN = 'Unleashed';   // already set - matches Meta's "Verify token" box
const WA_APP_SECRET   = '';            // REQUIRED - Meta app -> Settings -> Basic -> App Secret
const WA_RELAY_KEY    = '';            // for ?replay=1 / ?status=1 / ?diag=1
```

`WA_APP_SECRET` is the only real credential. It authenticates every incoming
event and must be byte-identical to `WHATSAPP_APP_SECRET` in the CRM, or every
message is refused with 401. `WA_VERIFY_TOKEN` only guards the one-time
handshake, and must match `WHATSAPP_WEBHOOK_VERIFY_TOKEN` in the CRM.

Generate the relay key with `openssl rand -hex 32`.

**Do not commit a filled-in copy, and do not leave one in this folder.** Anything
under `public/` is downloadable by anyone who knows the URL. The copy kept here
has an empty `WA_APP_SECRET` on purpose. Fill it in on the cPanel copy only, or
set the values as PHP environment variables, which override the constants.

`WA_SPOOL_DIR` is optional. Left empty, undelivered events wait in a
`whatsapp-spool/` folder beside the file, protected by a deny-all `.htaccess`
the script writes itself. A path outside `public_html` is better if you have one.

## After uploading

1. **Check it, before touching Meta:**

   ```
   https://cdn.productivityshastra.com/webhook.php?diag=1&key=<WA_RELAY_KEY>
   ```

   Every value should read `set (N chars)`, and `spool_writable` should be
   `true`. No secret is ever printed, only its length.

2. **Meta app -> WhatsApp -> Configuration**
   - Callback URL: `https://cdn.productivityshastra.com/webhook.php`
     (two slashes after `https:`, and `shastra` with no `h` after the `s`)
   - Verify token: `Unleashed`
   - Click **Verify and save**, then subscribe to the `messages` field.

3. **cPanel -> Cron Jobs**, every 5 minutes, so events held during a CRM outage
   get pushed through:

   ```
   curl -s "https://cdn.productivityshastra.com/webhook.php?replay=1&key=<WA_RELAY_KEY>" >/dev/null
   ```

4. **Watch the queue:**

   ```
   https://cdn.productivityshastra.com/webhook.php?status=1&key=<WA_RELAY_KEY>
   ```

   `queued` should sit at `0`. A number that keeps climbing means the CRM is
   rejecting the forward - check `WA_CRM_URL`, and that the app secret matches
   on both sides.

## What it answers

| Situation | Meta sees | Why |
| --- | --- | --- |
| Handshake, right verify token | `200` + challenge | plain text, as Meta requires |
| Handshake, wrong token | `403` | |
| Valid event, CRM up | `200` | forwarded immediately |
| Valid event, CRM down | `200` | spooled; the cron retries it |
| Same event again (Meta retry) | `200 duplicate` | one spool file, attempt count preserved |
| Unsigned or wrongly signed | `401`, nothing stored | otherwise anyone with the URL could fill the disk |
| App secret not configured | `503` | a retry beats a false acknowledgement |
| Spool not writable | `500` | never acknowledge an event that was not stored |
| Still failing after 48 attempts | - | moved to `failed/` for a human to inspect |

## Do you need the relay at all?

No, not strictly. The CRM already serves a working webhook at
`/api/whatsapp/webhook` and you can point Meta straight at it. The relay buys a
callback URL that survives a CRM redeploy, and a no-loss buffer when the CRM is
down. It never becomes a trusted party: it forwards Meta's original bytes and
`X-Hub-Signature-256` header unchanged, so the CRM's own signature check still
decides.
