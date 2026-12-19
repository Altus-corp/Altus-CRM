// Give & Ask for the mobile app: the same data and the same server actions the web module
// (components/give-ask, app/lib/give-ask/server-actions.ts) uses, behind the mobile Bearer token.
// Marketing module roles only — the same roles that see "Give and Ask" on the web.
import { createHmac, randomUUID } from "node:crypto";
import { revalidateTag } from "next/cache";
import type { NextRequest } from "next/server";
import { requireMobileUser, type MobileUser } from "@/app/lib/auth-token";
import { markVerifiedMobileUser } from "@/app/lib/verified-mobile-user";
import { validateBulk } from "@/app/lib/give-ask/bulk";
import { readRowsFromFile } from "@/app/lib/give-ask/csv";
import { EMPTY_DB, fetchDbFromSupabase } from "@/app/lib/give-ask/db-server";
import {
  addAskAction, addGiveAction, deleteAskAction, deleteGiveAction, deleteIntroducerAction, importBulkAction,
  saveIntroducerAction, setGiveLeadAction, type ServerResult,
} from "@/app/lib/give-ask/server-actions";
import { BNI_CONTACTS_TABLE, getSupabaseServerClient, isSupabaseConfigured } from "@/app/lib/give-ask/supabase";
import type { BulkKind, DocumentRecord } from "@/app/lib/give-ask/types";
import { text } from "@/app/api/mobile/_lib/run";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

const ROLES = ["admin", "marketing_manager", "marketing_executive"];
const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KINDS: BulkKind[] = ["introducers", "gives", "asks"];

async function signIn(request: NextRequest): Promise<MobileUser | Response> {
  const user = await requireMobileUser(request);
  if (!user) return mobileError("Session is invalid or expired.", 401);
  if (!user.roles.some((r) => ROLES.includes(r))) return mobileError("You do not have access to Give & Ask.", 403);
  return markVerifiedMobileUser(user);
}

// The data is read fresh after every change (an action may answer with an empty "unchanged" set).
const answer = async (r: ServerResult) =>
  r.error ? mobileError(r.error, r.configured ? 500 : 503) : mobileJson({ db: await fetchDbFromSupabase(), configured: r.configured, id: r.id ?? null, sent: r.sent ?? false, n: r.n ?? 0, leads: r.leads ?? 0 });

/** The whole Give & Ask data set: introducers (with gives, asks, documents) and the leads sent to sales. */
export async function GET(request: NextRequest) {
  const user = await signIn(request);
  if (user instanceof Response) return user;
  try {
    if (!isSupabaseConfigured()) return mobileJson({ db: EMPTY_DB, configured: false, id: null, n: 0, leads: 0 });
    return mobileJson({ db: await fetchDbFromSupabase(), configured: true, id: null, n: 0, leads: 0 });
  } catch (e) {
    return mobileError(e instanceof Error ? e.message : "Give & Ask could not be loaded.", 500);
  }
}

// Same as app/api/give-and-ask/documents: only the links are kept here, the files live on the CDN.
async function contactDocs(owner: string): Promise<DocumentRecord[]> {
  const { data, error } = await getSupabaseServerClient().from(BNI_CONTACTS_TABLE).select("documents").eq("id", owner).maybeSingle();
  if (error) throw new Error(error.message);
  return Array.isArray(data?.documents) ? (data.documents as DocumentRecord[]) : [];
}
async function saveDocs(owner: string, documents: DocumentRecord[]) {
  const { error } = await getSupabaseServerClient().from(BNI_CONTACTS_TABLE).update({ documents }).eq("id", owner);
  if (error) throw new Error(error.message);
  revalidateTag("give-ask-db", { expire: 0 });
}

const draft = (v: unknown) => {
  const d = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return { fn: text(d.fn), ln: text(d.ln), co: text(d.co) };
};

/** One change: { action, ... } — the same server actions the web's Give & Ask store calls. */
export async function POST(request: NextRequest) {
  const user = await signIn(request);
  if (user instanceof Response) return user;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) return mobileError("Invalid request body.");
  const action = text(body.action);
  const contactId = text(body.contactId);
  try {
    switch (action) {
      case "save-introducer": {
        const input = (body.input && typeof body.input === "object" ? body.input : {}) as Record<string, unknown>;
        return await answer(await saveIntroducerAction(text(body.id) || null, { fn: text(input.fn), ln: text(input.ln), cell: text(input.cell), email: text(input.email) }, user));
      }
      case "delete-introducer": return await answer(await deleteIntroducerAction(text(body.id), user));
      case "add-give": return await answer(await addGiveAction(contactId, draft(body.draft), body.lead === true, user));
      case "set-give-lead": return await answer(await setGiveLeadAction(contactId, text(body.giveId), body.on === true, user));
      case "delete-give": return await answer(await deleteGiveAction(contactId, text(body.giveId), user));
      case "add-ask": return await answer(await addAskAction(contactId, draft(body.draft), user));
      case "delete-ask": return await answer(await deleteAskAction(contactId, text(body.askId), user));
      case "bulk-check":
      case "bulk-import": {
        // Rows are checked here against the live data (same validateBulk the web runs in the browser).
        const kind = text(body.kind) as BulkKind;
        if (!KINDS.includes(kind)) return mobileError("Choose introducers, gives or asks.");
        // The phone sends the .csv / .xlsx itself (base64); it is read with the web's own reader.
        const name = text(body.name);
        const data = typeof body.data === "string" ? body.data : "";
        if (!name || !data) return mobileError("Choose a .csv or .xlsx file.");
        if (data.length > 7_000_000) return mobileError("Choose a file of 5 MB or smaller.");
        const rows = await readRowsFromFile(new File([Buffer.from(data, "base64")], name));
        if (rows.length < 2) return mobileError("No data rows found under the header row.");
        const records = validateBulk(kind, rows.slice(1, 5001).map((r) => r.map((c) => String(c ?? "").trim())), await fetchDbFromSupabase());
        if (action === "bulk-check") return mobileJson({ records, rows: rows.length - 1 });
        return await answer(await importBulkAction(kind, records, user));
      }
      case "ticket": {
        // Same CDN ticket as app/api/give-and-ask/documents/ticket.
        if (!ID_PATTERN.test(contactId)) return mobileError("Invalid document upload request.");
        const url = process.env.CDN_UPLOAD_URL;
        const secret = process.env.CDN_UPLOAD_SIGNING_SECRET;
        if (!url || !secret || new URL(url).protocol !== "https:") return mobileError("File uploads are not configured yet.", 503);
        const assignmentId = randomUUID();
        const expires = Math.floor(Date.now() / 1000) + 5 * 60;
        const nonce = randomUUID();
        const signature = createHmac("sha256", secret).update(`${contactId}|${assignmentId}|${nonce}|${expires}`).digest("hex");
        return mobileJson({ url: new URL(url).toString(), fields: { lead_id: contactId, assignment_id: assignmentId, nonce, expires: String(expires), signature } });
      }
      case "add-documents": {
        if (!isSupabaseConfigured()) return mobileError("Supabase is not configured", 503);
        if (!contactId) return mobileError("Missing owner");
        const files = (Array.isArray(body.files) ? body.files : []) as Record<string, unknown>[];
        const added: DocumentRecord[] = files
          .filter((f) => f && typeof f.url === "string" && /^https:\/\//.test(f.url))
          .map((f) => ({ id: randomUUID(), owner: contactId, name: text(f.name) || "Document", type: text(f.type), size: Number(f.size) || 0, path: "", url: String(f.url), addedAt: new Date().toISOString() }));
        if (!added.length) return mobileError("No uploaded files to record");
        const next = [...(await contactDocs(contactId)), ...added];
        await saveDocs(contactId, next);
        return mobileJson({ files: next });
      }
      case "delete-document": {
        if (!isSupabaseConfigured()) return mobileError("Supabase is not configured", 503);
        const id = text(body.id);
        if (!contactId || !id) return mobileError("Missing owner or id");
        const next = (await contactDocs(contactId)).filter((d) => d.id !== id);
        await saveDocs(contactId, next);
        return mobileJson({ files: next });
      }
      default:
        return mobileError("Unknown action.");
    }
  } catch (e) {
    return mobileError(e instanceof Error ? e.message : "Something went wrong. Try again.", 500);
  }
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
