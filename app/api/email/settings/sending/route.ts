// Master send switch: off / test / live. Admin and marketing manager only.
import { requireEmailAdmin } from "@/app/lib/email/guard";
import { emailJson, readJson } from "@/app/lib/email/http";
import { setSendingMode, type SendingMode } from "@/app/lib/email/sending";

const LABEL: Record<SendingMode, string> = { off: "Off — nothing is sent.", test: "Test — campaigns run, no real email is delivered.", live: "Live — campaigns send real emails." };

export async function PUT(request: Request) {
  return emailJson(async () => {
    const user = await requireEmailAdmin();
    const { mode } = await readJson<{ mode?: SendingMode }>(request);
    const set = await setSendingMode(user, mode as SendingMode);
    return { mode: set, message: `Send switch: ${LABEL[set]}` };
  });
}
