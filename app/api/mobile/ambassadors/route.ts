import type { NextRequest } from "next/server";
import { createAmbassadorAccount, createOwnAmbassador } from "@/app/dashboard/my-ambassador/actions";
import { formOf, runAction, text } from "@/app/api/mobile/_lib/run";
import { mobileError } from "@/app/api/mobile/_lib/respond";

/** Add an ambassador to the CRM ("record"), or give one a login whose password is emailed to them ("account"). */
export async function POST(request: NextRequest) {
  return runAction(request, async (user, body) => {
    if (body.kind === "record")
      return createOwnAmbassador({ firstName: text(body.firstName), lastName: text(body.lastName), cellNumber: text(body.phone), email: text(body.email), salesPersonId: "" }, user);
    if (body.kind === "account") {
      const result = await createAmbassadorAccount({}, formOf(body, ["firstName", "lastName", "email", "phone", "password"], { passwordMode: body.generate === true ? "generated" : "manual" }), user);
      return { ok: !result.error, message: result.error ?? result.success ?? "The account was created." };
    }
    return mobileError("Unknown ambassador action.");
  });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
