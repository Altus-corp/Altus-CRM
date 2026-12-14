import {
  BarChart3,
  BellRing,
  BookOpen,
  ClipboardList,
  Cog,
  FileText,
  Film,
  GraduationCap,
  HelpCircle,
  LayoutDashboard,
  ListChecks,
  MessageSquareText,
  PhoneOff,
  PlayCircle,
  Send,
  FileLock2,
  Server,
  ShieldCheck,
  Sliders,
  Users,
  UserRound,
  UsersRound,
  Workflow,
} from "lucide-react";
import type { NavGroup, NavItem } from "@lms/components/layout/AppShell";
import type { Role } from "@lms/features/authorization/domain/permissions";

const icon = (Icon: typeof BookOpen) => <Icon size={16} strokeWidth={1.9} />;

type Item = NavItem & { roles: readonly Role[] };
type Group = { label: string; items: Item[] };

const STAFF: readonly Role[] = ["sales_executive", "sales_manager", "admin"];
const ALL: readonly Role[] = ["ambassador", "sales_executive", "sales_manager", "admin"];

/**
 * Sidebars from 02 §3–7. A user with several roles sees the union, without duplicates.
 * The server checks the role again on every page, so hiding a link is presentation only.
 */
function groups(counts: ShellCounts, learner: boolean): Group[] {
  return [
    {
      label: "Main",
      items: [
        { href: "/dashboard", label: "Dashboard", icon: icon(LayoutDashboard), roles: ALL },
        { href: "/leads", label: "Leads", icon: icon(UsersRound), roles: STAFF },
        { href: "/ambassadors", label: "My Ambassadors", icon: icon(Users), roles: STAFF },
        { href: "/team", label: "Team", icon: icon(UsersRound), roles: ["sales_manager", "admin"] },
        {
          href: "/tasks",
          label: "Tasks",
          icon: icon(ListChecks),
          roles: STAFF,
          count: counts.openTasks,
        },
      ],
    },
    {
      label: "Learning (LMS)",
      items: [
        ...(learner
          ? [{ href: "/learning", label: "My learning", icon: icon(GraduationCap), roles: ALL }]
          : []),
        { href: "/tracker", label: "Ambassador learning", icon: icon(ClipboardList), roles: STAFF },
        { href: "/demos", label: "Demo videos", icon: icon(PlayCircle), roles: ALL },
        { href: "/shares", label: "My shares", icon: icon(Send), roles: ALL },
        { href: "/analytics/demos", label: "Demo analytics", icon: icon(BarChart3), roles: STAFF },
      ],
    },
    {
      label: "LMS admin",
      items: [
        {
          href: "/admin/learning",
          label: "Learning content",
          icon: icon(BookOpen),
          roles: ["admin", "sales_manager"],
        },
        {
          href: "/admin/demo-videos",
          label: "Demo video manager",
          icon: icon(Film),
          roles: ["admin"],
        },
        {
          href: "/admin/feedback-forms",
          label: "Feedback forms",
          icon: icon(FileText),
          roles: ["admin", "sales_manager"],
        },
        {
          href: "/admin/nurture",
          label: "Nurture series",
          icon: icon(Workflow),
          roles: ["admin", "sales_manager"],
        },
        {
          href: "/admin/rules",
          label: "LMS rules",
          icon: icon(Sliders),
          roles: ["admin", "sales_manager"],
        },
      ],
    },
    {
      label: "CRM",
      items: [
        { href: "/dnd", label: "Do Not Call", icon: icon(PhoneOff), roles: STAFF },
        { href: "/templates", label: "Templates", icon: icon(MessageSquareText), roles: STAFF },
      ],
    },
    {
      label: "Settings",
      items: [
        { href: "/admin/users", label: "Users", icon: icon(ShieldCheck), roles: ["admin"] },
        { href: "/admin/config", label: "Configuration", icon: icon(Cog), roles: ["admin"] },
        { href: "/admin/system", label: "System status", icon: icon(Server), roles: ["admin"] },
        {
          href: "/admin/data-requests",
          label: "Data requests",
          icon: icon(FileLock2),
          roles: ["admin"],
        },
      ],
    },
    {
      label: "Account",
      items: [
        {
          href: "/notifications",
          label: "Notifications",
          icon: icon(BellRing),
          roles: ALL,
          count: counts.unread,
        },
        { href: "/profile", label: "My profile", icon: icon(UserRound), roles: ALL },
        { href: "/help", label: "Help", icon: icon(HelpCircle), roles: ALL },
      ],
    },
  ];
}

export type ShellCounts = { unread: number; openTasks: number };

export function buildMenu(
  roles: readonly Role[],
  counts: ShellCounts,
  learner: boolean,
): NavGroup[] {
  const seen = new Set<string>();
  const out: NavGroup[] = [];
  for (const group of groups(counts, learner)) {
    const items = group.items
      .filter((item) => item.roles.some((r) => roles.includes(r)))
      .filter((item) => (seen.has(item.href) ? false : (seen.add(item.href), true)))
      .map(({ roles: _roles, ...item }) => item);
    if (items.length) out.push({ label: group.label, items });
  }
  return out;
}

/** Phone bottom tabs (02 §5 MR, §8 MA). */
export function buildMobileMenu(primary: Role): NavItem[] {
  const me = { href: "/profile", label: "Me", icon: icon(UserRound) };
  switch (primary) {
    case "ambassador":
      return [
        { href: "/dashboard", label: "Home", icon: icon(LayoutDashboard) },
        { href: "/learning", label: "Learn", icon: icon(GraduationCap) },
        { href: "/demos", label: "Demos", icon: icon(PlayCircle) },
        { href: "/shares", label: "Shares", icon: icon(Send) },
        me,
      ];
    case "sales_executive":
      return [
        { href: "/dashboard", label: "Today", icon: icon(LayoutDashboard) },
        { href: "/tasks", label: "Follow ups", icon: icon(ListChecks) },
        { href: "/leads", label: "Leads", icon: icon(UsersRound) },
        { href: "/tracker", label: "LMS", icon: icon(ClipboardList) },
        me,
      ];
    case "sales_manager":
      return [
        { href: "/dashboard", label: "Today", icon: icon(LayoutDashboard) },
        { href: "/team", label: "Team", icon: icon(Users) },
        { href: "/leads", label: "Leads", icon: icon(UsersRound) },
        { href: "/tracker", label: "LMS", icon: icon(ClipboardList) },
        me,
      ];
    default:
      return [
        { href: "/dashboard", label: "Home", icon: icon(LayoutDashboard) },
        { href: "/leads", label: "Leads", icon: icon(UsersRound) },
        { href: "/admin/learning", label: "Content", icon: icon(BookOpen) },
        { href: "/admin/users", label: "Users", icon: icon(ShieldCheck) },
        me,
      ];
  }
}
