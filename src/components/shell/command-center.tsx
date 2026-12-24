"use client";

import { Bell, CalendarDays, ChartNoAxesColumn, FolderKanban, Home, LockKeyhole, MessageCircleQuestion, Search, Trash2 } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { searchAction } from "@/app/(app)/search/actions";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { formatDate } from "@/lib/dates";
import { appointmentLocalTime } from "@/lib/schemas/appointment";
import { isTypingTarget, resolveShortcut, SHORTCUT_HELP } from "@/lib/shortcuts";
import { buildHref, normalizeSearchParams } from "@/lib/urls";
import { cn } from "@/lib/utils";
import type { SearchResult } from "@/server/search/service";

type Item = { id: string; label: string; hint: string; href: string; icon: keyof typeof ICONS };

export const OPEN_PALETTE_EVENT = "pp:open-palette";

const ICONS = {
  home: Home, inbox: Bell, project: FolderKanban, task: Search, calendar: CalendarDays,
  question: MessageCircleQuestion, private: LockKeyhole, dashboard: ChartNoAxesColumn, trash: Trash2,
};

/** Global keyboard shortcuts plus the Strg+K command palette. Mounted once in the app layout. */
export function CommandCenter({ personalId, projects }: { personalId: string | null; projects: { id: string; key: string; name: string }[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing) return;
      const shortcut = resolveShortcut(event, isTypingTarget(document.activeElement as HTMLElement | null), pathname);
      if (!shortcut) return;
      // Base UI keeps closing dialogs mounted during the exit animation.
      if (shortcut.kind !== "palette" && shortcut.kind !== "closePanel" && event.target instanceof Element &&
        event.target.closest(':is([role="dialog"], [role="listbox"], [role="menu"]):not([data-closed])')) return;
      if (shortcut.kind === "closePanel") {
        if (!searchParams.get("task") || paletteOpen || helpOpen) return;
        router.push(buildHref(pathname, normalizeSearchParams(Object.fromEntries(searchParams.entries())), { task: null }));
      } else if (shortcut.kind === "palette") {
        setPaletteOpen(true);
      } else if (shortcut.kind === "help") {
        setHelpOpen(true);
      } else if (shortcut.kind === "view") {
        // There is nobody to ask in the personal space.
        if (shortcut.href === `/projects/${personalId}/questions`) return;
        router.push(shortcut.href);
      } else if (shortcut.kind === "newTask") {
        const input = document.querySelector<HTMLInputElement>("[data-quick-add] input");
        if (input) input.focus();
        else toast.info("Neue Aufgaben legst du auf der Startseite, im Board oder in der Liste an.");
      }
      event.preventDefault();
    }
    const openPalette = () => setPaletteOpen(true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(OPEN_PALETTE_EVENT, openPalette);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(OPEN_PALETTE_EVENT, openPalette);
    };
  }, [pathname, searchParams, router, paletteOpen, helpOpen, personalId]);

  return (
    <>
      <Palette open={paletteOpen} onOpenChange={setPaletteOpen} projects={projects} />
      <Dialog open={helpOpen} onOpenChange={setHelpOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Tastenkürzel</DialogTitle>
          </DialogHeader>
          <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
            {SHORTCUT_HELP.map((s) => (
              <div key={s.keys} className="contents">
                <dt>
                  <kbd className="rounded border bg-muted px-1.5 py-0.5 text-xs">{s.keys}</kbd>
                </dt>
                <dd>{s.text}</dd>
              </div>
            ))}
          </dl>
          <button
            type="button"
            className="justify-self-start text-sm underline underline-offset-4"
            onClick={() => {
              setHelpOpen(false);
              router.push(buildHref(pathname, normalizeSearchParams(Object.fromEntries(searchParams.entries())), { welcome: "1" }), { scroll: false });
            }}
          >
            Einführung ansehen
          </button>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Palette(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projects: { id: string; key: string; name: string }[];
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="grid-cols-[minmax(0,1fr)] gap-3 p-3 sm:max-w-xl">
        <DialogHeader className="sr-only">
          <DialogTitle>Suche und Befehle</DialogTitle>
        </DialogHeader>
        {props.open && <PaletteSearch projects={props.projects} onClose={() => props.onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function PaletteSearch(props: {
  projects: { id: string; key: string; name: string }[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<SearchResult | "error" | null>(null);
  const [active, setActive] = useState(0);
  const q = query.trim();
  useEffect(() => {
    if (!q) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const found = await searchAction(q);
        if (!cancelled) setResult(found);
      } catch {
        if (!cancelled) setResult("error");
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [q]);

  const staticItems: Item[] = [
    { id: "home", label: "Meine Arbeit", hint: "Startseite", href: "/", icon: "home" },
    { id: "dashboard", label: "Dashboard", hint: "Auslastung und Fristen", href: "/dashboard", icon: "dashboard" },
    { id: "personal", label: "Persönlich", hint: "Aufgaben ohne Projekt", href: "/personal", icon: "private" },
    { id: "trash", label: "Papierkorb", hint: "Aufgaben wiederherstellen", href: "/trash", icon: "trash" },
    { id: "projects", label: "Projektübersicht", hint: "Alle Projekte", href: "/projects", icon: "project" },
    { id: "calendar", label: "Kalender", hint: "Termine aller Projekte", href: "/calendar", icon: "calendar" },
    { id: "inbox", label: "Benachrichtigungen", hint: "Inbox", href: "/inbox", icon: "inbox" },
    ...props.projects.map((p) => ({ id: `p-${p.id}`, label: p.name, hint: p.key, href: `/projects/${p.id}/board`, icon: "project" as const })),
  ];
  const found = result === "error" ? null : result;
  const loading = !!q && result === null;
  const items: Item[] = !q
    ? staticItems
    : [
        ...(found?.tasks ?? []).map((t) => ({
          id: t.id,
          label: t.title,
          hint: `${t.key}-${t.path} · ${t.projectName}`,
          href: `/tasks/${t.id}`,
          icon: "task" as const,
        })),
        ...(found?.projects ?? []).map((p) => ({ id: `p-${p.id}`, label: p.name, hint: p.key, href: `/projects/${p.id}/board`, icon: "project" as const })),
        ...(found?.questions ?? []).map((question): Item => ({
          id: `q-${question.id}`, label: question.title, icon: "question",
          hint: `${question.key} · ${question.status === "resolved" ? "Geklärt" : "Offene Frage"}`,
          href: `/projects/${question.projectId}/questions?status=${question.status}&frage=${question.id}`,
        })),
        ...(found?.appointments ?? []).map((entry): Item => {
          const local = appointmentLocalTime(entry.startsAt);
          return {
            id: `a-${entry.id}`, label: entry.title, icon: entry.personal ? "private" : "calendar",
            hint: `${entry.key} · ${entry.personal ? "Privat" : "Termin"} · ${formatDate(local.slice(0, 10))} ${local.slice(11)}`,
            href: `/projects/${entry.projectId}/appointments#${entry.id}`,
          };
        }),
        ...staticItems.filter((i) => (i.id === "projects" || i.icon !== "project") && i.label.toLowerCase().includes(q.toLowerCase())),
      ];

  const activeId = items[active] ? `palette-${items[active].id}` : undefined;
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  function open(item: Item | undefined) {
    if (!item) return;
    props.onClose();
    // Let the browser handle same-page anchors so the mounted list receives hashchange.
    if (item.href.startsWith(`${window.location.pathname}${window.location.search}#`)) {
      window.location.assign(item.href);
      return;
    }
    router.push(item.href);
  }

  return (
    <>
      <Input
        autoFocus
        aria-label="Suche"
        role="combobox"
        aria-expanded="true"
        aria-controls="palette-results"
        aria-activedescendant={activeId}
        aria-autocomplete="list"
        maxLength={100}
        className="pr-10"
        placeholder="Aufgaben, Projekte, Fragen und Termine suchen…"
        value={query}
        onChange={(e) => {
          const value = e.target.value;
          setQuery(value);
          if (value.trim() !== q) {
            setResult(null);
            setActive(0);
          }
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || !items.length) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((i) => Math.min(i + 1, items.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            open(items[active]);
          }
        }}
      />
      <ScrollArea className="max-h-80" viewportClassName="h-auto max-h-80" scrollFade>
        <ul id="palette-results" role="listbox" aria-label="Ergebnisse" aria-busy={loading}>
          {items.map((item, index) => {
            const Icon = ICONS[item.icon];
            return (
              <li
                key={item.id}
                id={`palette-${item.id}`}
                role="option"
                aria-selected={index === active}
                className={cn("flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm", index === active && "bg-accent")}
                onMouseMove={() => setActive(index)}
                onClick={() => open(item)}
              >
                <Icon className="size-4 shrink-0 text-muted-foreground" />
                <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:gap-2">
                  <span className="truncate">{item.label}</span>
                  <span className="truncate text-xs text-muted-foreground sm:ml-auto sm:max-w-1/2 sm:shrink-0">{item.hint}</span>
                </span>
              </li>
            );
          })}
        </ul>
      </ScrollArea>
      <p role="status" className="px-2 text-xs text-muted-foreground empty:hidden">
        {loading ? "Suche läuft…" : result === "error" ? "Suche fehlgeschlagen. Bitte erneut versuchen."
          : !items.length ? "Keine Treffer" : null}
      </p>
    </>
  );
}
