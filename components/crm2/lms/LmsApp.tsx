"use client";
// LMS — the module shell. Lives in the top bar beside Sales and Ambassadors, lazy-loaded from pages.tsx.
// The sidebar (pages.tsx → lmsNav) lists only the pages this viewer's LMS role may open under the LMS
// rules; this component picks the screen for the current page and repeats that check, so a typed URL
// never opens a screen the sidebar would not have offered.
import { DEFAULT_ACCESS, lmsPages } from "@/app/lib/lms/config";
import { useCrm } from "../context";
import { Icon } from "../ui";
import { DemoAnalyticsPage } from "./analytics";
import { AmbDashboardPage } from "./dashboard";
import { DemoManagerPage } from "./demo";
import { DemoVideosPage } from "./demo-library";
import { FollowUpsPage } from "./followups";
import { FormsPage } from "./forms";
import { LearningPage } from "./learning";
import { MeetsPage } from "./meet";
import { MyLearningPage } from "./my-learning";
import { MySharesPage } from "./my-shares";
import { NurturePage } from "./nurture";
import { OverviewPage } from "./overview";
import { RulesPage } from "./rules";
import { TeamLearningPage } from "./team-learning";
import { TemplatesPage } from "./templates";
import { TrackerPage } from "./tracker";
import "./lms.css";

export function LmsApp({ page }: { page: string }) {
  const { ws } = useCrm();
  const allowed = lmsPages(ws.lms.role ?? null, ws.lms.access ?? DEFAULT_ACCESS).map((p) => p.id);
  const notice = ws.lms.ready === false && page === "rules"
    ? <div className="sample" style={{ flex: "none" }}>The LMS is not set up yet. Run <b>supabase/migrations/20261223_lms_foundation.sql</b> in the Supabase SQL Editor, then refresh. Until then the rules below are the defaults and cannot be saved.</div>
    : null;
  if (!allowed.includes(page)) return <div className="lms">{notice}<div className="card grow"><div className="empty"><Icon n="cap" s="l" /><div style={{ marginTop: 8 }}>{allowed.length ? "This LMS page is not available for your role." : "Nothing in the LMS is open for your role yet."}</div></div></div></div>;
  return <div className="lms">{notice}
    {page === "dashboard" && <AmbDashboardPage />}
    {page === "overview" && <OverviewPage />}
    {page === "team-learning" && <TeamLearningPage />}
    {page === "demo-analytics" && <DemoAnalyticsPage />}
    {page === "follow-ups" && <FollowUpsPage />}
    {page === "meets" && <MeetsPage />}
    {page === "learning-tracker" && <TrackerPage />}
    {page === "my-learning" && <MyLearningPage />}
    {page === "demo-videos" && <DemoVideosPage />}
    {page === "my-shares" && <MySharesPage />}
    {page === "learning" && <LearningPage />}
    {page === "demo-manager" && <DemoManagerPage />}
    {page === "feedback-forms" && <FormsPage />}
    {page === "nurture" && <NurturePage />}
    {page === "templates" && <TemplatesPage />}
    {page === "rules" && <RulesPage />}
  </div>;
}
