import { NextResponse } from "next/server";
import { EMPTY_DB, getCachedDb } from "@/app/lib/give-ask/db-server";
import { isSupabaseConfigured } from "@/app/lib/give-ask/supabase";
import { createClient } from "@/app/lib/supabase/server";

export async function GET() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims?.sub) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!isSupabaseConfigured()) {
    return NextResponse.json({ db: EMPTY_DB, configured: false });
  }

  try {
    const db = await getCachedDb();
    return NextResponse.json(
      { db, configured: true },
      { headers: { "Cache-Control": "private, max-age=5, stale-while-revalidate=30" } },
    );
  } catch (e) {
    return NextResponse.json(
      {
        db: EMPTY_DB,
        configured: true,
        error: e instanceof Error ? e.message : "Could not load Supabase data.",
      },
      { status: 500 },
    );
  }
}
