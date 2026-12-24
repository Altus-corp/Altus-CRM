import { connection } from "next/server";
import { loadWatch } from "@/app/lib/lms/watch";
import { WatchPage } from "@/components/lms-public/watch-page";

export const instant = false;

// A tracked demo link (LMS phase 5 · C1). Reads only the one send this token belongs to.
export default async function DemoWatch({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const { token } = await params;
  let data = null;
  try { data = await loadWatch(token); } catch { data = null; }
  return <WatchPage data={data} />;
}
