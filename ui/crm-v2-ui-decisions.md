# Altus CRM v2 UI — decisions and deliverables (17 Nov 2026)

## Deliverables
1. Web wireframes: https://claude.ai/artifact/LbmGqLJ8WFdcAFMvBcU7ZA
2. Mobile wireframes: https://claude.ai/artifact/8jFTt7e1DgFXA35RR2cKce
3. Web clickable prototype: https://claude.ai/artifact/9oYGqG4bTV1gXyAjjb3pvk
4. Mobile clickable prototype: https://claude.ai/artifact/S7Va8UzHgr67M8RahsvvSz
5. Implementation pack for Claude: `05-Altus-CRM-v2-Implementation-Pack.md`. 24 new files. Built against repo commit 6fd74dc.

## Decisions agreed
- **Stack:** Next.js 16 + Supabase + Tailwind (repo Altus-corp/Altus-CRM). Mobile is the same code as an installable web app (no Play Store).
- **Where v2 lives:** at `/crm`, alongside the untouched classic `/dashboard`. Optional switch: `CRM_DEFAULT_UI=v2`.
- **Writes:** all go through the existing server actions, so no business-logic change.
- **Top bar:** Dashboards, Marketing*, Sales, Ambassadors, LMS*, Billing (links to Altus OS), Incentives*, Marketing KPI*, Sales KPI*, Admin Panel, Control Panel. *Coming soon. The left menu is retained.
- **Dashboards:** an ALL dashboard plus one per product (product bar), and a dashboard strip. Each role sees its own set.
- **Colours:** chrome is red/white/grey/black. KPI and dashboard colours are pastel, each with a meaning (see Colour Legend).
- **Priority buckets:** Closing → Negotiation → Follow-up → Approach. Editable in Control Panel → Stage Buckets.
- **Hygiene:** counted only from Follow-up onwards. Editable in Control Panel → Hygiene Rules.
- **Weekly targets:** sales = 3 demos, 15 references, 3 ambassadors appointed, 60 calls/day; ambassador = 3 demos, 10 leads. Editable in Admin → Targets Setup.
- **Ranking weights:** closures 30, demos 20, connects 15, references 15, ambassadors 10, follow-up discipline 10.
- **AI:** Claude API via `ANTHROPIC_API_KEY`, falling back to the rule engine.
- **Exports:** WhatsApp via wa.me (Business API later). Email via each user's own SMTP.
- **Lead detail:** opens as a window, not a side panel.

## Open items
- Next.js 16.4.2 is flagged with a security advisory at build time. Update it separately.
- The repo is public. Consider making it private.
- Phase 2: port the classic settings screens (users, round robin, columns, templates, importer) to v2.
