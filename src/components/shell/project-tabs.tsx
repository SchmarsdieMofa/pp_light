"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

const TABS = [
  { slug: "board", label: "Board" },
  { slug: "gantt", label: "Gantt" },
  { slug: "list", label: "Liste" },
  { slug: "completed", label: "Erledigte Aufgaben" },
  { slug: "appointments", label: "Termine" },
  { slug: "questions", label: "Fragen" },
  { slug: "settings", label: "Einstellungen" },
] as const;

export function ProjectTabs({ projectId, openQuestions = 0, personal = false }: { projectId: string; openQuestions?: number; /** The personal space has nobody to ask. */ personal?: boolean }) {
  const pathname = usePathname();
  const nav = useRef<HTMLElement>(null);
  // On narrow screens the row scrolls sideways; the open tab must not start out of view.
  useEffect(() => {
    const active = nav.current?.querySelector<HTMLElement>("[aria-current=page]");
    if (!nav.current || !active) return;
    const row = nav.current.getBoundingClientRect();
    const tab = active.getBoundingClientRect();
    if (tab.right > row.right) nav.current.scrollLeft += tab.right - row.right;
    else if (tab.left < row.left) nav.current.scrollLeft -= row.left - tab.left;
  }, [pathname]);
  return (
    <nav ref={nav} aria-label={personal ? "Persönliche Ansichten" : "Projektansichten"} className="mt-2 flex gap-4 overflow-x-auto whitespace-nowrap">
      {TABS.filter((tab) => !personal || tab.slug !== "questions").map((tab) => {
        const href = `/projects/${projectId}/${tab.slug}`;
        const active = pathname === href;
        return (
          <Link
            key={tab.slug}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "border-b-2 pb-2 text-sm",
              tab.slug === "gantt" && "hidden md:block",
              active ? "border-primary font-medium" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {tab.label}
            {tab.slug === "questions" && openQuestions > 0 && (
              <span aria-label={`${openQuestions} offen`} className="ml-1.5 rounded-full bg-muted px-1.5 text-xs tabular-nums text-muted-foreground">
                {openQuestions}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
