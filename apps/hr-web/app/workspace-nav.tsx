import type { MembershipRoleName } from "@hrlodex/contracts";
import { cn } from "@hrlodex/ui/utils";
import Link from "next/link";
import { getWorkspaceNavItems, type WorkspaceNavItem } from "../lib/audit-logs";

export interface WorkspaceNavProps {
  activePath: WorkspaceNavItem["href"];
  role: MembershipRoleName | null | undefined;
}

export function WorkspaceNav({ activePath, role }: WorkspaceNavProps) {
  const items = getWorkspaceNavItems(role);

  return (
    <nav aria-label="Asosiy navigatsiya" className="flex flex-wrap items-center gap-1 border-b border-border pb-3">
      {items.map((item) => {
        const isActive = item.href === activePath;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={isActive ? "page" : undefined}
            className={cn(
              "inline-flex h-8 items-center rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              isActive
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
