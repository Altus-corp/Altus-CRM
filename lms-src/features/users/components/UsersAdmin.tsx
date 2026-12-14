"use client";

import { Copy, MessageCircle, Plus, UsersRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@lms/components/ui/Button";
import { CheckboxField, PhoneField, SelectField, TextField } from "@lms/components/ui/Field";
import { Pill } from "@lms/components/ui/Pill";
import { EmptyState } from "@lms/components/ui/States";
import { Table, Td, Th, Tr } from "@lms/components/ui/Table";
import { useToast } from "@lms/components/ui/Toast";
import { Window } from "@lms/components/ui/Window";
import { ROLE_LABELS, ROLES, type Role } from "@lms/features/authorization/domain/permissions";
import { api, ApiError } from "@lms/lib/client/api";

type UserRow = {
  id: string;
  fullName: string;
  email: string;
  mobile: string | null;
  status: "invited" | "active" | "suspended";
  roles: Role[];
  salesExecutiveName: string | null;
  teamName: string | null;
  joinedOn: string | null;
  joined: string | null;
  lastSeen: string | null;
  inviteFailed: boolean;
};
type Options = {
  salesExecutives: { id: string; name: string }[];
  managers: { id: string; name: string }[];
  teams: { id: string; name: string; managerId: string; managerName: string; members: number }[];
};
type Detail = {
  id: string;
  full_name: string;
  email: string;
  mobile_e164: string | null;
  status: string;
  suspended_reason: string | null;
  roles: Role[];
  sales_executive_id: string | null;
  joined_on: string | null;
  agreement_signed_on: string | null;
  city: string | null;
  region: string | null;
  team_id: string | null;
};

const statusTone = { invited: "pend", active: "ok", suspended: "bad" } as const;

export function UsersAdmin({
  users,
  options,
  currentUserId,
}: {
  users: UserRow[];
  options: Options;
  currentUserId: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const [teamOpen, setTeamOpen] = useState(false);
  const [editing, setEditing] = useState<Detail | null>(null);
  const [link, setLink] = useState<{ name: string; mobile: string | null; url: string } | null>(
    null,
  );

  async function openEdit(id: string) {
    try {
      setEditing(await api<Detail>(`/api/v1/admin/users/${id}`));
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not open the user.");
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b border-line-2 px-3.5 py-2.5">
        <p className="text-cell text-muted">
          {users.length} user{users.length === 1 ? "" : "s"} · {options.teams.length} team
          {options.teams.length === 1 ? "" : "s"}
        </p>
        <div className="ml-auto flex gap-2">
          <Button icon={<UsersRound aria-hidden size={14} />} onClick={() => setTeamOpen(true)}>
            Teams
          </Button>
          <Button
            variant="primary"
            icon={<Plus aria-hidden size={14} />}
            onClick={() => setCreating(true)}
          >
            Add user
          </Button>
        </div>
      </div>
      {users.length === 0 ? (
        <EmptyState title="No users match" body="Change the filters, or add a user." />
      ) : (
        <Table label="Users">
          <thead>
            <tr>
              <Th>Name</Th>
              <Th>Roles</Th>
              <Th>Mobile</Th>
              <Th>Sales Executive / team</Th>
              <Th>Joined</Th>
              <Th>Status</Th>
              <Th>Last seen</Th>
              <Th>
                <span className="sr-only">Actions</span>
              </Th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <Tr key={u.id}>
                <Td>
                  <button
                    type="button"
                    onClick={() => openEdit(u.id)}
                    className="text-left font-bold text-ink hover:text-brand"
                  >
                    {u.fullName}
                  </button>
                  <span className="block text-[11px] text-muted">{u.email}</span>
                </Td>
                <Td>
                  <span className="flex flex-wrap gap-1">
                    {u.roles.map((r) => (
                      <Pill
                        key={r}
                        tone={r === "admin" ? "bad" : r === "ambassador" ? "info" : "new"}
                        dot={false}
                      >
                        {ROLE_LABELS[r]}
                      </Pill>
                    ))}
                  </span>
                </Td>
                <Td className="tabular-nums">{u.mobile ?? "—"}</Td>
                <Td>{u.salesExecutiveName ?? u.teamName ?? "—"}</Td>
                <Td>{u.joined ?? "—"}</Td>
                <Td>
                  <span className="flex items-center gap-1">
                    <Pill tone={statusTone[u.status]}>
                      {u.status === "invited"
                        ? "Invited"
                        : u.status === "active"
                          ? "Active"
                          : "Suspended"}
                    </Pill>
                    {u.inviteFailed && <Pill tone="bad">Login not delivered</Pill>}
                  </span>
                </Td>
                <Td>{u.lastSeen ?? "Never"}</Td>
                <Td>
                  <Button size="sm" onClick={() => openEdit(u.id)}>
                    Edit
                  </Button>
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      )}

      <UserForm
        open={creating}
        onClose={() => setCreating(false)}
        options={options}
        onSaved={(result) => {
          setCreating(false);
          setLink(result);
          router.refresh();
        }}
      />
      {editing && (
        <UserForm
          open
          detail={editing}
          currentUserId={currentUserId}
          onClose={() => setEditing(null)}
          options={options}
          onSaved={(result) => {
            setEditing(null);
            if (result) setLink(result);
            router.refresh();
          }}
        />
      )}
      <TeamsWindow
        open={teamOpen}
        onClose={() => setTeamOpen(false)}
        options={options}
        onSaved={() => router.refresh()}
      />
      <LinkWindow link={link} onClose={() => setLink(null)} />
    </>
  );
}

function RoleChecks({
  value,
  onChange,
  error,
}: {
  value: Role[];
  onChange: (v: Role[]) => void;
  error?: string | undefined;
}) {
  return (
    <fieldset>
      <legend className="mb-1 text-label font-bold tracking-[0.3px] text-muted uppercase">
        Roles *
      </legend>
      <div className="flex flex-wrap gap-3">
        {ROLES.map((r) => (
          <CheckboxField
            key={r}
            label={ROLE_LABELS[r]}
            checked={value.includes(r)}
            onChange={(e) =>
              onChange(e.currentTarget.checked ? [...value, r] : value.filter((x) => x !== r))
            }
          />
        ))}
      </div>
      {error && <p className="mt-1 text-[11px] font-bold text-bad-ink">{error}</p>}
    </fieldset>
  );
}

function UserForm({
  open,
  onClose,
  options,
  onSaved,
  detail,
  currentUserId,
}: {
  open: boolean;
  onClose: () => void;
  options: Options;
  onSaved: (link: { name: string; mobile: string | null; url: string } | null) => void;
  detail?: Detail;
  currentUserId?: string;
}) {
  const toast = useToast();
  const [roles, setRoles] = useState<Role[]>(detail?.roles ?? ["ambassador"]);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const editing = Boolean(detail);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    const text = (k: string) => {
      const v = f.get(k);
      return typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
    };
    const body = {
      fullName: text("fullName"),
      ...(editing ? {} : { email: text("email"), sendInvite: f.get("sendInvite") === "on" }),
      mobile: text("mobile") ?? "",
      roles,
      ...(roles.includes("ambassador")
        ? {
            salesExecutiveId: text("salesExecutiveId"),
            joinedOn: text("joinedOn"),
            agreementSignedOn: text("agreementSignedOn") ?? (editing ? null : undefined),
            city: text("city") ?? "",
            region: text("region") ?? "",
          }
        : {}),
      ...(roles.includes("sales_executive")
        ? { teamId: text("teamId") ?? (editing ? null : undefined) }
        : {}),
    };
    setBusy("save");
    setError(null);
    try {
      if (detail) {
        await api(`/api/v1/admin/users/${detail.id}`, { method: "PATCH", body });
        toast.success("User saved");
        onSaved(null);
      } else {
        const res = await api<{ id: string; link: string }>("/api/v1/admin/users", { body });
        toast.success(body.sendInvite ? "User created · login email queued" : "User created");
        onSaved({ name: body.fullName ?? "", mobile: body.mobile || null, url: res.link });
      }
    } catch (e) {
      setError(e instanceof ApiError ? e : null);
    } finally {
      setBusy(null);
    }
  }

  async function action(kind: "invite" | "suspend" | "reactivate") {
    if (!detail) return;
    let reason: string | null = null;
    if (kind === "suspend") {
      reason = window.prompt(`Why are you suspending ${detail.full_name}? (kept in the audit log)`);
      if (!reason) return;
    }
    setBusy(kind);
    try {
      const res = await api<{ link?: string }>(`/api/v1/admin/users/${detail.id}/${kind}`, {
        body: reason ? { reason } : {},
      });
      toast.success(
        kind === "invite"
          ? "New login link created and emailed"
          : kind === "suspend"
            ? "User suspended"
            : "User reactivated",
      );
      onSaved(
        res.link ? { name: detail.full_name, mobile: detail.mobile_e164, url: res.link } : null,
      );
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "That didn't work.");
    } finally {
      setBusy(null);
    }
  }

  const general = error && !Object.keys(error.fields).length ? error.message : null;
  return (
    <Window
      open={open}
      onClose={onClose}
      variant="drawer"
      title={detail ? detail.full_name : "Add user"}
      footer={
        <div className="flex w-full flex-wrap items-center gap-2">
          {detail && detail.id !== currentUserId && (
            <>
              {detail.status !== "suspended" ? (
                <Button
                  variant="danger"
                  loading={busy === "suspend"}
                  onClick={() => action("suspend")}
                >
                  Suspend
                </Button>
              ) : (
                <Button loading={busy === "reactivate"} onClick={() => action("reactivate")}>
                  Reactivate
                </Button>
              )}
              {detail.status !== "suspended" && (
                <Button loading={busy === "invite"} onClick={() => action("invite")}>
                  Resend login
                </Button>
              )}
            </>
          )}
          <span className="ml-auto flex gap-2">
            <Button onClick={onClose}>Cancel</Button>
            <Button type="submit" form="user-form" variant="primary" loading={busy === "save"}>
              {detail ? "Save" : "Create user"}
            </Button>
          </span>
        </div>
      }
    >
      <form id="user-form" onSubmit={submit} noValidate className="flex flex-col gap-3">
        {general && (
          <p
            role="alert"
            className="rounded-control border border-bad-line bg-bad-bg px-3 py-2 text-cell text-bad-ink"
          >
            {general}
          </p>
        )}
        {detail?.status === "suspended" && (
          <p className="rounded-control border border-bad-line bg-bad-bg px-3 py-2 text-cell text-bad-ink">
            Suspended: {detail.suspended_reason ?? "no reason recorded"}
          </p>
        )}
        <TextField
          label="Full name"
          name="fullName"
          required
          defaultValue={detail?.full_name}
          error={error?.field("fullName")}
        />
        {detail ? (
          <TextField
            label="Email"
            name="email"
            disabled
            defaultValue={detail.email}
            hint="Email is the sign-in name and can't be changed here."
          />
        ) : (
          <TextField
            label="Email"
            name="email"
            type="email"
            required
            error={error?.field("email")}
          />
        )}
        <PhoneField
          label="Mobile (WhatsApp)"
          name="mobile"
          defaultValue={detail?.mobile_e164?.replace(/^\+91/, "") ?? ""}
          error={error?.field("mobile")}
        />
        <RoleChecks value={roles} onChange={setRoles} error={error?.field("roles")} />
        {roles.includes("ambassador") && (
          <div className="grid gap-3 rounded-control border border-line-2 bg-page p-3 sm:grid-cols-2">
            <SelectField
              label="Sales Executive"
              name="salesExecutiveId"
              required
              className="sm:col-span-2"
              defaultValue={detail?.sales_executive_id ?? ""}
              placeholder="Pick the Sales Executive"
              options={options.salesExecutives.map((s) => ({ value: s.id, label: s.name }))}
              error={error?.field("salesExecutiveId")}
            />
            <TextField
              label="Joining date"
              name="joinedOn"
              type="date"
              required
              defaultValue={detail?.joined_on ?? ""}
              error={error?.field("joinedOn")}
            />
            <TextField
              label="Agreement signed on"
              name="agreementSignedOn"
              type="date"
              defaultValue={detail?.agreement_signed_on ?? ""}
              hint="From the CRM (AMB-12)."
            />
            <TextField label="City" name="city" defaultValue={detail?.city ?? ""} />
            <TextField label="Region" name="region" defaultValue={detail?.region ?? ""} />
          </div>
        )}
        {roles.includes("sales_executive") && (
          <SelectField
            label="Team (Sales Manager)"
            name="teamId"
            defaultValue={detail?.team_id ?? ""}
            placeholder="No team yet"
            options={options.teams.map((t) => ({
              value: t.id,
              label: `${t.name} · ${t.managerName}`,
            }))}
          />
        )}
        {!detail && (
          <CheckboxField label="Email the set-password link now" name="sendInvite" defaultChecked />
        )}
      </form>
    </Window>
  );
}

function TeamsWindow({
  open,
  onClose,
  options,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  options: Options;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const f = new FormData(form);
    setBusy(true);
    setError(null);
    try {
      await api("/api/v1/admin/teams", {
        body: { name: String(f.get("name") ?? ""), managerId: String(f.get("managerId") ?? "") },
      });
      toast.success("Team created");
      form.reset();
      onSaved();
    } catch (e) {
      setError(e instanceof ApiError ? e : null);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Window open={open} onClose={onClose} title="Sales teams">
      <ul className="mb-4 divide-y divide-line-2 rounded-control border border-line">
        {options.teams.length === 0 && (
          <li className="px-3 py-2 text-cell text-muted">No teams yet.</li>
        )}
        {options.teams.map((t) => (
          <li key={t.id} className="flex items-center justify-between px-3 py-2 text-cell">
            <span className="font-bold">{t.name}</span>
            <span className="text-muted">
              {t.managerName} · {t.members} SE{t.members === 1 ? "" : "s"}
            </span>
          </li>
        ))}
      </ul>
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        <p className="text-cell font-bold">New team</p>
        {error && !Object.keys(error.fields).length && (
          <p role="alert" className="text-cell text-bad-ink">
            {error.message}
          </p>
        )}
        <TextField label="Team name" name="name" required error={error?.field("name")} />
        <SelectField
          label="Sales Manager"
          name="managerId"
          required
          placeholder="Pick a Sales Manager"
          options={options.managers.map((m) => ({ value: m.id, label: m.name }))}
          error={error?.field("managerId")}
        />
        <Button type="submit" variant="primary" loading={busy}>
          Create team
        </Button>
        <p className="text-[11px] text-muted">
          Add Sales Executives to a team from their user record.
        </p>
      </form>
    </Window>
  );
}

/** F3.05: the login also goes by WhatsApp. Without the Business API that is a click-to-chat link. */
function LinkWindow({
  link,
  onClose,
}: {
  link: { name: string; mobile: string | null; url: string } | null;
  onClose: () => void;
}) {
  const toast = useToast();
  if (!link) return null;
  const message = `Hi ${link.name}, your Altus LMS account is ready. Set your password here (works once, expires in 24 hours): ${link.url}`;
  return (
    <Window open onClose={onClose} title="Set-password link">
      <p className="text-cell text-ink-2">
        This one-time link lets <b>{link.name}</b> choose a password. It was also emailed if you
        ticked that option. Share it only with them.
      </p>
      <p className="mt-2 rounded-control border border-line bg-page p-2 font-mono text-[11px] break-all">
        {link.url}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          icon={<Copy aria-hidden size={14} />}
          onClick={async () => {
            await navigator.clipboard.writeText(link.url);
            toast.success("Link copied");
          }}
        >
          Copy link
        </Button>
        {link.mobile && (
          <a
            className="inline-flex h-8 items-center gap-1.5 rounded-control border border-line bg-card px-3 text-btn font-bold text-ink hover:bg-hover"
            href={`https://wa.me/${link.mobile.replace(/\D/g, "")}?text=${encodeURIComponent(message)}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <MessageCircle aria-hidden size={14} className="text-contact-whatsapp" /> Open WhatsApp
          </a>
        )}
      </div>
    </Window>
  );
}
