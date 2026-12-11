"use client";
// Altus CRM v2 — Admin → Users row detail, opened as the same right-side drawer LeadWindow uses. Reuses
// the exact same updateUser server action classic CRM's EditUserModal calls (same validation, same email
// notice on password reset) — just crm2's own markup/drawer chrome instead of a centered modal, since
// EditUserModal is shared with classic CRM and its plain Tailwind modal can't assume the .crm2 CSS scope.
import { useActionState, useEffect, useState } from "react";
import { updateUser, type UpdateUserState } from "@/app/dashboard/users/actions";
import type { V2ManagedUser } from "@/app/crm/actions";
import { PasswordField } from "@/components/auth/password-field";
import { Avatar, Win } from "./ui";

export function UserWindow({ user, onClose }: { user: V2ManagedUser; onClose: () => void }) {
  const [modes, setModes] = useState<{ password: "none" | "manual" | "generated"; tpin: "none" | "manual" | "generated" | "remove" }>({ password: "none", tpin: "none" });
  const passwordMode = modes.password, tpinMode = modes.tpin;
  const setPasswordMode = (password: typeof modes.password) => setModes((m) => ({ ...m, password }));
  const setTpinMode = (tpin: typeof modes.tpin) => setModes((m) => ({ ...m, tpin }));
  const [state, action, isPending] = useActionState<UpdateUserState, FormData>(updateUser, {});
  useEffect(() => { if (state.success) setModes({ password: "none", tpin: "none" }); }, [state.success]);

  return <Win onClose={onClose} drawer title={<span style={{ display: "inline-flex", alignItems: "center", gap: 10 }}><Avatar name={user.name} /><span>{user.name}<div style={{ color: "var(--muted)", fontSize: 12, fontWeight: 400 }}>{user.email}</div></span></span>}>
    <div style={{ padding: 18, maxWidth: 640 }}>
      <form action={action}>
        <input type="hidden" name="userId" value={user.id} />
        {state.error && <div className="sample" style={{ marginBottom: 12 }}>{state.error}</div>}
        {state.success && <div className="sample" style={{ marginBottom: 12, color: "var(--mint)" }}>{state.success}</div>}
        <div className="fgrid overview-fields" style={{ padding: 0 }}>
          <div className="fld"><label>First name *</label><input name="firstName" required defaultValue={user.firstName} placeholder="John" /></div>
          <div className="fld"><label>Last name *</label><input name="lastName" required defaultValue={user.lastName} placeholder="Doe" /></div>
          <div className="fld"><label>Email address *</label><input name="email" type="email" required defaultValue={user.email} placeholder="john@company.com" /></div>
          <div className="fld"><label>Phone number *</label><input name="phone" type="tel" required defaultValue={user.phone} placeholder="+91 98765 43210" /></div>
        </div>
        <div style={{ marginTop: 16 }}>
          <div className="lbl" style={{ marginBottom: 8 }}>Password</div>
          <input type="hidden" name="passwordMode" value={passwordMode} />
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {(["none", "manual", "generated"] as const).map((mode) => <button type="button" key={mode} className="pill" style={passwordMode === mode ? { background: "var(--red)", color: "#fff", borderColor: "var(--red)" } : { border: "1px solid var(--line)" }} onClick={() => setPasswordMode(mode)}>{mode === "none" ? "Keep current password" : mode === "manual" ? "Set manually" : "Generate automatically"}</button>)}
          </div>
          {passwordMode === "manual" && <div style={{ marginTop: 10, maxWidth: 320 }}><PasswordField name="password" required minLength={12} autoComplete="new-password" placeholder="Enter new password" /></div>}
          {passwordMode !== "none" && <p style={{ marginTop: 8, fontSize: 11.5, color: "var(--muted)" }}>Minimum 12 characters: upper/lowercase, number, and symbol. The new credentials will be emailed, and this user will be signed out of any session still using the old password.</p>}
        </div>
        <div style={{ marginTop: 16 }}>
          <div className="lbl" style={{ marginBottom: 8 }}>WhatsApp bot TPIN{user.hasTpin ? " (currently set)" : " (not set)"}</div>
          <input type="hidden" name="tpinMode" value={tpinMode} />
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {(["none", "manual", "generated", "remove"] as const)
              .filter((mode) => mode !== "remove" || user.hasTpin)
              .map((mode) => <button type="button" key={mode} className="pill"
                style={tpinMode === mode ? { background: "var(--red)", color: "#fff", borderColor: "var(--red)" } : { border: "1px solid var(--line)" }}
                onClick={() => setTpinMode(mode)}>
                {mode === "none" ? "Keep current" : mode === "manual" ? "Set manually" : mode === "generated" ? "Generate automatically" : "Remove access"}
              </button>)}
          </div>
          {tpinMode === "manual" && <div style={{ marginTop: 10, maxWidth: 160 }}>
            <input name="tpin" inputMode="numeric" pattern="\d{4,6}" maxLength={6} required placeholder="4-6 digits" style={{ width: "100%" }} />
          </div>}
          {(tpinMode === "manual" || tpinMode === "generated") && <p style={{ marginTop: 8, fontSize: 11.5, color: "var(--muted)" }}>
            This PIN is what this person types into WhatsApp after &quot;Hey Bot&quot; to prove who they are — it is shown once after saving, never emailed, and is unrelated to their account password.
          </p>}
          {tpinMode === "remove" && <p style={{ marginTop: 8, fontSize: 11.5, color: "var(--muted)" }}>This person will no longer be able to use the WhatsApp bot until a new TPIN is set.</p>}
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 20, borderTop: "1px solid var(--line)", paddingTop: 14 }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn red" disabled={isPending}>{isPending ? "Saving…" : "Save changes"}</button>
        </div>
      </form>
    </div>
  </Win>;
}
