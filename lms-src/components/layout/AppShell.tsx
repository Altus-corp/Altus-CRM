import type { ReactNode } from "react";
import Link from "next/link";
import { Bell } from "lucide-react";
import { BottomNavLink, SidebarLink } from "./NavLink";
import { ShellFrame } from "./ShellFrame";
import { UserMenu } from "./UserMenu";

export type NavItem = { href: string; label: string; icon: ReactNode; count?: number };
export type NavGroup = { label: string; items: NavItem[] };

type AppShellProps = {
  /** Role-specific menu groups, for example "LEARNING (LMS)" and "ACCOUNT" (01 §3.1). */
  groups: NavGroup[];
  /** Up to five items for the phone bottom tab bar. */
  mobileItems: NavItem[];
  user: { name: string; roleLabel: string };
  notificationCount: number;
  /** Optional strip above the top bar, for example the gallery notice. */
  banner?: ReactNode;
  children: ReactNode;
};

/**
 * Signed-in layout: 212px sidebar (collapsible to 56px), 52px top bar, 62px bottom tab bar
 * on phones (≤767px). Server component; only the collapse toggle and active links run on
 * the client.
 */
export function AppShell({
  groups,
  mobileItems,
  user,
  notificationCount,
  banner,
  children,
}: AppShellProps) {
  const sidebar = (
    <>
      <div className="flex h-[52px] items-center gap-2 border-b border-line-2 px-3.5">
        <span
          aria-hidden
          className="grid size-7 shrink-0 place-items-center rounded-small bg-brand text-[13px] font-bold text-white"
        >
          A
        </span>
        <span className="text-heading font-bold group-data-[collapsed=true]/shell:sr-only">
          Altus <span className="text-brand">LMS</span>
        </span>
      </div>
      <nav aria-label="Main" className="flex-1 overflow-y-auto px-2 py-2.5">
        {groups.map((group) => (
          <div key={group.label} className="mb-3">
            <p className="mb-1 px-2.5 text-label font-bold text-muted uppercase group-data-[collapsed=true]/shell:sr-only">
              {group.label}
            </p>
            <ul className="flex flex-col gap-0.5">
              {group.items.map((item) => (
                <li key={item.href}>
                  <SidebarLink href={item.href} count={item.count}>
                    <span aria-hidden className="shrink-0">
                      {item.icon}
                    </span>
                    <span className="truncate group-data-[collapsed=true]/shell:sr-only">
                      {item.label}
                    </span>
                  </SidebarLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
    </>
  );

  return (
    <ShellFrame sidebar={sidebar}>
      {banner}
      <header className="sticky top-0 z-30 flex h-[52px] print:hidden items-center gap-2 border-b border-line bg-card px-3.5">
        <span className="text-heading font-bold md:hidden">
          Altus <span className="text-brand">LMS</span>
        </span>
        <div className="ml-auto flex items-center gap-2">
          <Link
            href="/notifications"
            aria-label={
              notificationCount > 0 ? `Notifications, ${notificationCount} unread` : "Notifications"
            }
            className="relative grid size-[34px] place-items-center rounded-icon border border-line bg-card text-ink-2 hover:bg-hover"
          >
            <Bell aria-hidden size={15} strokeWidth={1.9} />
            {notificationCount > 0 && (
              <span className="absolute -top-1 -right-1 min-w-4 rounded-full bg-brand px-1 text-center text-[10px] leading-4 font-bold text-white">
                {notificationCount > 99 ? "99+" : notificationCount}
              </span>
            )}
          </Link>
          <UserMenu name={user.name} roleLabel={user.roleLabel} />
        </div>
      </header>
      <main id="main" className="flex-1 p-3 pb-24 md:p-4 md:pb-6">
        {children}
      </main>
      <nav
        aria-label="Quick menu"
        className="fixed inset-x-0 bottom-0 z-30 flex h-[62px] print:hidden border-t border-line bg-card pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        {mobileItems.slice(0, 5).map((item) => (
          <BottomNavLink key={item.href} href={item.href} label={item.label} icon={item.icon} />
        ))}
      </nav>
    </ShellFrame>
  );
}
