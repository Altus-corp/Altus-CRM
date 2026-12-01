"use server";

import { redirect } from "next/navigation";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { createClient } from "@/app/lib/supabase/server";
import { isAmbassadorWorkspace } from "@/app/lib/roles";

function validPassword(password: string) {
  return password.length >= 12 && /[a-z]/.test(password) && /[A-Z]/.test(password) && /\d/.test(password) && /[^A-Za-z0-9]/.test(password);
}

export async function changePassword(formData: FormData) {
  const password = String(formData.get("password") ?? "");
  const confirmPassword = String(formData.get("confirmPassword") ?? "");

  if (!validPassword(password)) {
    redirect("/change-password?error=weak-password");
  }

  if (password !== confirmPassword) {
    redirect("/change-password?error=password-mismatch");
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const { error: passwordError } = await supabase.auth.updateUser({ password });
  if (passwordError) redirect("/change-password?error=update-failed");

  const admin = createAdminClient();
  const { error: metadataError } = await admin.auth.admin.updateUserById(user.id, {
    app_metadata: {
      ...user.app_metadata,
      must_change_password: false,
    },
  });

  if (metadataError) redirect("/change-password?error=update-failed");

  const { data: roles } = await supabase.from("user_roles").select("role").eq("user_id", user.id);
  // A pure Ambassador login lands straight on the new CRM, not the classic one — same rule as a normal login.
  if (isAmbassadorWorkspace((roles ?? []).map((r) => r.role))) redirect("/crm");

  redirect("/dashboard");
}
