// Do-not-email list. GET: everyone in the module. POST (add, remark required): everyone in the module.
// DELETE ?email= (lets the address be emailed again): admin / marketing manager only.
import { requireEmailUser } from "@/app/lib/email/guard";
import { emailJson, readJson } from "@/app/lib/email/http";
import { addSuppression, listSuppression, removeSuppression } from "@/app/lib/email/suppression";

export async function GET() {
  return emailJson(async () => {
    await requireEmailUser();
    return { entries: await listSuppression() };
  });
}

export async function POST(request: Request) {
  return emailJson(async () => {
    const user = await requireEmailUser();
    await addSuppression(user, await readJson<{ email?: string; category?: string; remarks?: string }>(request));
    return { message: "Added to the do-not-email list. Any campaign emailing it has stopped for that address." };
  });
}

export async function DELETE(request: Request) {
  return emailJson(async () => {
    const user = await requireEmailUser();
    await removeSuppression(user, new URL(request.url).searchParams.get("email") ?? "");
    return { message: "Removed — this address can be emailed again." };
  });
}
