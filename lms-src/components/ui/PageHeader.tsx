import type { ReactNode } from "react";

type PageHeaderProps = {
  /** Module part of the breadcrumb, shown in red (for example "Learning"). */
  module?: string;
  title: string;
  sub?: ReactNode;
  actions?: ReactNode;
};

export function PageHeader({ module, title, sub, actions }: PageHeaderProps) {
  return (
    <div className="mb-2.5 flex flex-wrap items-end gap-x-3 gap-y-2">
      <div className="min-w-0 flex-[1_1_16rem]">
        <h1 className="text-title font-bold text-ink">
          {module && (
            <>
              <span className="text-brand">{module}</span>
              <span aria-hidden className="mx-1.5 text-brand">
                ›
              </span>
            </>
          )}
          {title}
        </h1>
        {sub && <p className="mt-0.5 text-body text-ink-2">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-1.5 print:hidden">{actions}</div>}
    </div>
  );
}
