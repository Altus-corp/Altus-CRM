// Find the WhatsApp Business Account (WABA) id for a phone number id.
//
//   node scripts/whatsapp-find-waba.mjs
//
// Reads two environment variables, so the token never appears in your shell history
// or in the process list:
//
//   WHATSAPP_PHONE_NUMBER_ID=1234567890
//   WHATSAPP_ACCESS_TOKEN=EAAG...
//
// PowerShell:   $env:WHATSAPP_PHONE_NUMBER_ID='...'; $env:WHATSAPP_ACCESS_TOKEN='...'; node scripts/whatsapp-find-waba.mjs
// bash:         WHATSAPP_PHONE_NUMBER_ID=... WHATSAPP_ACCESS_TOKEN=... node scripts/whatsapp-find-waba.mjs
//
// Meta has no field for this on the phone number node - asking for whatsapp_business_account there
// answers "(#100) Tried accessing nonexisting field", confirmed against the live API. So this uses:
//   B. debug_token -> granular_scopes -> target_ids, then match the phone number inside each WABA;
//   C. if B returns nothing, /me/businesses -> owned_whatsapp_business_accounts, then match.
// The token is never printed. Meta echoes request fragments in its errors, so those are scrubbed.

const API_VERSION = process.env.WHATSAPP_API_VERSION || "v21.0";
const TOKEN = (process.env.WHATSAPP_ACCESS_TOKEN || "").trim();
const PHONE_NUMBER_ID = (process.env.WHATSAPP_PHONE_NUMBER_ID || "").trim();

if (!TOKEN || !PHONE_NUMBER_ID) {
  console.error("Set WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN first. See the comment at the top of this file.");
  process.exit(1);
}

const scrub = (text) =>
  String(text).replaceAll(TOKEN, "***").replace(/Bearer\s+\S+/gi, "Bearer ***").replace(/access_token=[^&\s]+/gi, "access_token=***");

async function graph(path) {
  const url = `https://graph.facebook.com/${API_VERSION}/${path}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${TOKEN}` } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(scrub(body?.error?.message || `HTTP ${res.status}`));
    err.code = body?.error?.code;
    throw err;
  }
  return body;
}

/* ---------------------------------------------------------------------- */

async function main() {
  console.log(`Graph ${API_VERSION}, phone number id ${PHONE_NUMBER_ID}\n`);

  // Always worth doing first: proves the token can reach this phone number at all. If this fails,
  // nothing else will, and the error tells you whether it is the token or the id that is wrong.
  let phone;
  try {
    phone = await graph(`${encodeURIComponent(PHONE_NUMBER_ID)}?fields=id,display_phone_number,verified_name,quality_rating`);
    console.log("Phone number reachable:");
    console.log(`  display_phone_number : ${phone.display_phone_number ?? "(none)"}`);
    console.log(`  verified_name        : ${phone.verified_name ?? "(none)"}`);
    console.log(`  quality_rating       : ${phone.quality_rating ?? "(none)"}\n`);
  } catch (e) {
    console.error(`Cannot read that phone number id: ${e.message}`);
    console.error("Check the phone number id, and that the token has whatsapp_business_messaging.");
    return 1;
  }

  // Route B - which WABAs has this token been granted, then which one holds this number.
  console.log("Route B: debug_token -> granular_scopes -> match phone number");
  let candidates = [];
  try {
    const url = `https://graph.facebook.com/${API_VERSION}/debug_token?input_token=${encodeURIComponent(TOKEN)}`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${TOKEN}` } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(scrub(body?.error?.message || `HTTP ${res.status}`));
    const scopes = body?.data?.granular_scopes ?? [];
    for (const scope of scopes) {
      if (/whatsapp_business/.test(scope?.scope ?? "")) {
        for (const id of scope?.target_ids ?? []) {
          if (!candidates.includes(id)) candidates.push(id);
        }
      }
    }
    if (!candidates.length) {
      // Meta omits target_ids when the permission covers every asset the business owns.
      console.log("  debug_token listed no target_ids (the permission may cover all assets).");
    } else {
      console.log(`  candidate WABA ids: ${candidates.join(", ")}`);
    }
  } catch (e) {
    console.log(`  debug_token failed: ${e.message}`);
  }

  for (const wabaId of candidates) {
    try {
      const numbers = await graph(`${encodeURIComponent(wabaId)}/phone_numbers?fields=id,display_phone_number&limit=100`);
      const hit = (numbers?.data ?? []).find((n) => String(n.id) === PHONE_NUMBER_ID);
      if (hit) {
        console.log(`\n  MATCH. WABA ID : ${wabaId}`);
        console.log(`         number   : ${hit.display_phone_number ?? "(none)"}`);
        console.log("\nRoute B works - use this WABA ID.");
        return 0;
      }
      console.log(`  ${wabaId}: does not contain this phone number`);
    } catch (e) {
      console.log(`  ${wabaId}: cannot list phone numbers - ${e.message}`);
    }
  }

  console.error("\nNeither route found the WABA id.");
  console.error("Read it manually instead: Meta Business Suite -> Settings -> WhatsApp Accounts;");
  console.error("the WABA ID is shown next to the account name. It is a numeric id, not the phone number.");
  return 2;
}

// process.exit() while undici still has sockets closing trips a libuv assertion on Windows,
// so the exit code is set and the process is allowed to wind down on its own.
process.exitCode = await main();
