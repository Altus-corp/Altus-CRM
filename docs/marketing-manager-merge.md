# Marketing Manager inside Altus CRM

Status: branch `marketing-manager`, not merged, not live. marketing.altuscorp.in keeps running on its own
Vercel project (and Kartik's updates) until everything here is moved over and linked.

## How it is built in
Marketing Manager is now part of the CRM app, the same way the LMS is:

| Part | Where |
| --- | --- |
| Pages and API routes | `app/marketing-manager/**` (served at `/marketing-manager`) |
| Components, logic, styles | `mm-src/` (import alias `@mm/*`) |
| Tables | `marketing` schema in the CRM's Supabase project; `supabase/migrations/20261222_marketing_manager_schema.sql` |
| Tab in the CRM | **Marketing Manager** (formerly "Marketing KPI", address still `/crm/marketing-kpi`) opens `/marketing-manager` as its own full page, with nothing from the CRM around it |

- Its screens and style sheets are copied as they are, so it looks the same as marketing.altuscorp.in.
  Its style sheets load only under `/marketing-manager` (`app/marketing-manager/layout.tsx`).
- Database code uses the CRM's `pg` setup (`mm-src/lib/db.ts`, `MM_DATABASE_URL`, search path `marketing`).
  Drizzle and the embedded PGlite database are gone.
- The Altus agent calls Groq and Gemini directly with `fetch`, in the style of `app/lib/ai`
  (`mm-src/lib/ai/providers`), with the same models and fallback. The `ai` and `@ai-sdk/*` packages are gone.
- Links: `mm-src/lib/nav.ts` and `mm-src/lib/nav-link.tsx` wrap `next/navigation` and `next/link` and add `/marketing-manager`.
- Sign-in: there is no Marketing Manager login. It uses the CRM sign-in, and CRM roles decide access
  (`mm-src/lib/crm-user.ts`): CRM admin → admin, marketing manager → manager, marketing executive → agent.
  Other CRM roles can't open it, and the tab is shown only to those three roles. Passwords, 2FA and users are
  managed in the CRM, so Marketing Manager's own Users and My account settings are gone.
  Marketing Manager itself still only tells admins apart from everyone else; manager and agent get the same access for now.
- Every API route is wrapped by `mm-src/lib/guard.ts`: it needs a CRM sign-in with one of those roles (or a Marketing Manager API key for `/api/v1`),
  blocks cross-site writes, and keeps all sending off (email sending stays unavailable for now).
  Kartik's ingest endpoint is closed here.
- `marketing-manager/` still holds the original app exactly as it runs on marketing.altuscorp.in, as the reference copy.
  The CRM's TypeScript and ESLint skip that folder.

## Not done yet (each step needs a yes first)
1. Point `MM_DATABASE_URL` at the Supabase `marketing` schema.
2. Copy the data from Neon.
3. Link CRM leads with Marketing Manager contacts, and the do-not-contact lists.
