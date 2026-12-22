# Marketing Manager inside Altus CRM

Status: branch `marketing-manager`, not merged, not live.

## What is here
- `marketing-manager/` is the Marketing Manager app, exactly as it runs today on marketing.altuscorp.in
  (Vercel deployment dpl_CkijeYryRX2xhb2CxjadaiqmDTK7). The build-time patches that production applied
  (WhatsApp tracker, Altus agent rounds 4 and 5) are already in the files, so it builds with plain `npm run build`.
- It is its own Next.js app (Next 16.3, Tailwind 3, its own login, Neon database) with its own deploy.
  The CRM's TypeScript and ESLint skip the folder, the same way they skip `altus-crm-mobile/`.
- The CRM's **Marketing Manager** module (top bar, formerly "Marketing KPI"; address still /crm/marketing-kpi) now shows Marketing Manager in a frame instead of "Coming soon".
  Neither app's own screens changed. `NEXT_PUBLIC_MARKETING_MANAGER_URL` sets the address (default
  https://marketing.altuscorp.in).
- Marketing Manager now allows being framed only by the CRM (`frame-ancestors`: crm.altuscorp.in, altuscrm.vercel.app and the CRM's Vercel previews; change with `MM_FRAME_ANCESTORS`),
  instead of refusing all frames. This takes effect only once Marketing Manager is deployed from this folder.

## Not done yet
- Linking the two databases (CRM on Supabase, Marketing Manager on Neon, refreshed from the Kartik PC every 15 min).
- Pointing the marketing-manager Vercel project at this repo (Root Directory `marketing-manager`).
- One sign-in for both apps. Today Marketing Manager asks for its own login inside the frame.
