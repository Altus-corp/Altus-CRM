// Document metadata API for Give & Ask. The binary itself is uploaded directly by the browser to the
// cPanel CDN (same receiver as lead attachments — see /api/give-and-ask/documents/ticket and
// app/lib/give-ask/files.ts); this route only keeps `"bni-contacts".documents` JSONB in sync with the
// CDN links the client already has, same persisted-metadata idea `"bni-contacts".documents` always had.
import { revalidateTag } from "next/cache";
import { NextResponse } from "next/server";
import { requireUser } from "@/app/lib/auth";
import { BNI_CONTACTS_TABLE, getSupabaseServerClient, isSupabaseConfigured } from "@/app/lib/give-ask/supabase";
import type { DocumentRecord } from "@/app/lib/give-ask/types";

async function getContactDocs(owner: string): Promise<DocumentRecord[]> {
  const sb = getSupabaseServerClient();
  const { data, error } = await sb
    .from(BNI_CONTACTS_TABLE)
    .select("documents")
    .eq("id", owner)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return Array.isArray(data?.documents) ? (data.documents as DocumentRecord[]) : [];
}

export async function GET(request: Request) {
  await requireUser();
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ error: "Supabase is not configured" }, { status: 503 });
  }
  const { searchParams } = new URL(request.url);
  const owner = searchParams.get("owner");
  if (!owner) return NextResponse.json({ error: "Missing owner" }, { status: 400 });

  try {
    const files = await getContactDocs(owner);
    return NextResponse.json({ files });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Failed to list documents" }, { status: 500 });
  }
}

type UploadedCdnFile = { name: string; type: string; size: number; url: string };

export async function POST(request: Request) {
  await requireUser();
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ error: "Supabase is not configured" }, { status: 503 });
  }

  try {
    const body = await request.json() as { owner?: unknown; files?: unknown };
    const owner = typeof body.owner === "string" ? body.owner : "";
    if (!owner) return NextResponse.json({ error: "Missing owner" }, { status: 400 });
    const uploaded = Array.isArray(body.files) ? (body.files as UploadedCdnFile[]) : [];
    if (!uploaded.length) return NextResponse.json({ error: "No uploaded files to record" }, { status: 400 });

    const existing = await getContactDocs(owner);
    const addedDocs: DocumentRecord[] = uploaded.map((f) => ({
      id: crypto.randomUUID(),
      owner,
      name: f.name,
      type: f.type,
      size: f.size,
      path: "",
      url: f.url,
      addedAt: new Date().toISOString(),
    }));

    const updated = [...existing, ...addedDocs];
    const sb = getSupabaseServerClient();
    const { error: dbErr } = await sb
      .from(BNI_CONTACTS_TABLE)
      .update({ documents: updated })
      .eq("id", owner);
    if (dbErr) throw new Error(dbErr.message);
    revalidateTag("give-ask-db", { expire: 0 });

    return NextResponse.json({ added: addedDocs.length, skipped: [] as string[], files: updated });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Upload failed" }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  await requireUser();
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ error: "Supabase is not configured" }, { status: 503 });
  }
  const { searchParams } = new URL(request.url);
  const owner = searchParams.get("owner");
  const id = searchParams.get("id");
  if (!owner || !id) return NextResponse.json({ error: "Missing owner or id" }, { status: 400 });

  try {
    // The CDN receiver has no delete endpoint, so this only removes the link — same trade-off this CRM
    // already accepts elsewhere (e.g. no restore-from-export); the file itself stays on the CDN, orphaned.
    const existing = await getContactDocs(owner);
    const next = existing.filter((d) => d.id !== id);
    const sb = getSupabaseServerClient();
    const { error } = await sb
      .from(BNI_CONTACTS_TABLE)
      .update({ documents: next })
      .eq("id", owner);
    if (error) throw new Error(error.message);
    revalidateTag("give-ask-db", { expire: 0 });

    return NextResponse.json({ ok: true, files: next });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Delete failed" }, { status: 500 });
  }
}
