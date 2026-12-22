import { ChevronRight } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import type { BreadcrumbItem } from "@/types/navigation";

export interface PageHeaderProps {
  title: string;
  description?: string;
  breadcrumbs?: BreadcrumbItem[];
  metadata?: ReactNode;
  actions?: ReactNode;
  leading?: ReactNode;
  className?: string;
}

export function PageHeader({
  title,
  description,
  breadcrumbs = [],
  metadata,
  actions,
  leading,
  className,
}: PageHeaderProps) {
  return (
    <header
      className={cn(
        "flex h-[var(--header-height)] shrink-0 items-center justify-between gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-4",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        {leading}
        <div className="flex min-w-0 items-center gap-2">
          {breadcrumbs.length > 0 ? (
            <nav aria-label="Breadcrumb" className="hidden items-center gap-1.5 sm:flex">
              {breadcrumbs.map((crumb, index) => (
                <Fragment key={`${crumb.label}-${index}`}>
                  {crumb.to ? (
                    <Link
                      to={crumb.to}
                      className="truncate text-[13px] leading-[20px] text-[var(--text-secondary)] transition-colors hover:text-[var(--text)]"
                    >
                      {crumb.label}
                    </Link>
                  ) : (
                    <span className="truncate text-[13px] leading-[20px] text-[var(--text-secondary)]">
                      {crumb.label}
                    </span>
                  )}
                  <ChevronRight
                    className="size-3.5 shrink-0 text-[var(--icon-muted)]"
                    aria-hidden="true"
                  />
                </Fragment>
              ))}
            </nav>
          ) : null}

          <div className="flex min-w-0 flex-col">
            <h1
              className={cn(
                "ff-text-page-title truncate text-[var(--text)] max-[900px]:text-[16px] max-[900px]:leading-[24px]",
                description && "leading-[22px]",
              )}
            >
              {title}
            </h1>
            {description ? (
              <p className="hidden truncate text-[12px] leading-[16px] text-[var(--text-secondary)] sm:block">
                {description}
              </p>
            ) : null}
          </div>

          {metadata ? (
            <div className="hidden min-w-0 items-center gap-2 md:flex">{metadata}</div>
          ) : null}
        </div>
      </div>

      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </header>
  );
}
