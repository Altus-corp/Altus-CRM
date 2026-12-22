import { guarded } from "@mm/lib/guard";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
const types: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm" };
async function handleGet(_: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  if (!/^[a-f0-9]{20}\.[a-z0-9]{1,5}$/i.test(name)) return new Response("Not found", { status: 404 });
  try { const buf = await readFile(resolve(".local/uploads", name));
    return new Response(buf, { headers: { "Content-Type": types[name.split(".").pop()!.toLowerCase()] ?? "application/octet-stream" } });
  } catch { return new Response("Not found", { status: 404 }); }
}

export const GET = guarded(handleGet);
