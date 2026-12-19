import type { NextRequest } from "next/server";
import { setLeadProposalApproval } from "@/app/dashboard/leads/actions";
import { runAction, text } from "@/app/api/mobile/_lib/run";
import { mobileError } from "@/app/api/mobile/_lib/respond";

/** Admin only: { proposalId, approved } approves a proposal or removes the approval, with the web's own action. */
export async function POST(request: NextRequest) {
  return runAction(request, async (user, body) => {
    if (!user.roles.includes("admin")) return mobileError("Only an admin can approve a proposal.", 403);
    const proposalId = text(body.proposalId);
    if (!proposalId || typeof body.approved !== "boolean") return mobileError("Choose a proposal.");
    const form = new FormData();
    form.set("proposalId", proposalId);
    form.set("approved", String(body.approved));
    return setLeadProposalApproval(form, user);
  });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
