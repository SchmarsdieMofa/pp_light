"use client";

import { Dialog } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useRef } from "react";
import { AdminGroups } from "@/components/admin/admin-groups";
import { AdminUsers, type UserRow } from "@/components/admin/admin-users";
import { DensityToggle } from "@/components/board/density-toggle";
import { ThemeToggle } from "@/components/shell/user-menu";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { CardDensity, GlobalRole } from "@/lib/enums";
import type { NotificationType } from "@/lib/notification-types";
import { isTypingTarget } from "@/lib/shortcuts";
import { buildHref, normalizeSearchParams } from "@/lib/urls";
import { cn } from "@/lib/utils";
import type { BackupRun } from "@/server/backups/service";
import type { GroupRow } from "@/server/groups/service";
import { PasswordForm, ProfileForm } from "./account-settings";
import { NotificationSettings } from "./notification-settings";
import { BackupPanel } from "./backup-panel";
import { ServerPanel, type ServerSettings } from "./server-panel";
import { SETTINGS_PARAM, useSettingsHref } from "./use-settings-href";

export type SettingsData = {
  name: string;
  email: string;
  ownId: string;
  ownRole: GlobalRole;
  hasPassword: boolean;
  cardDensity: CardDensity;
  /** Notification types that send no e-mail. */
  emailDisabled: NotificationType[];
  /** Only for admins. */
  users: UserRow[] | null;
  /** Only for admins. */
  groups: GroupRow[] | null;
  /** Only for admins. */
  backups: BackupRun[] | null;
  /** Only for admins. */
  server: ServerSettings | null;
};

function Block(props: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section aria-label={props.title} className="space-y-3 py-5 first:pt-0 last:pb-0">
      <div>
        <h3 className="text-sm font-semibold">{props.title}</h3>
        {props.description && <p className="mt-0.5 text-sm text-muted-foreground">{props.description}</p>}
      </div>
      {props.children}
    </section>
  );
}

/**
 * Settings as a modal overlay above the current view. The open tab lives in `?settings=`, so links,
 * reloads and the back button work; closing drops the parameter.
 */
export function SettingsOverlay({ data }: { data: SettingsData }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const hrefFor = useSettingsHref();
  const activeTab = useRef<HTMLAnchorElement>(null);
  const requested = searchParams.get(SETTINGS_PARAM);
  const tab =
    requested === "benachrichtigungen"
      ? "benachrichtigungen"
      : requested === "nutzer" && data.users
        ? "nutzer"
        : requested === "gruppen" && data.users && data.groups
          ? "gruppen"
          : requested === "backups" && data.backups
            ? "backups"
            : requested === "server" && data.server
              ? "server"
              : requested
                ? "konto"
                : null;
  if (!tab) return null;
  // Lists and tables use the full width; forms stay readable at a narrower one.
  const wide = tab === "nutzer" || tab === "gruppen";

  function close() {
    // Blur first: fields save on blur, and an unmounted input never fires it.
    (document.activeElement as HTMLElement | null)?.blur();
    router.push(hrefFor(null), { scroll: false });
  }

  const tabs = [
    { value: "konto" as const, label: "Mein Konto" },
    { value: "benachrichtigungen" as const, label: "Benachrichtigungen" },
    ...(data.users ? [{ value: "nutzer" as const, label: "Nutzerverwaltung" }] : []),
    ...(data.users && data.groups ? [{ value: "gruppen" as const, label: "Gruppen" }] : []),
    ...(data.backups ? [{ value: "backups" as const, label: "Backups" }] : []),
    ...(data.server ? [{ value: "server" as const, label: "Server" }] : []),
  ];

  return (
    <Dialog.Root
      open
      onOpenChange={(open, details) => {
        if (open) return;
        if (details.reason === "escape-key") {
          const event = details.event as KeyboardEvent;
          event.preventDefault();
          const active = document.activeElement as HTMLElement | null;
          // A focused field is left first (and saves); a second Esc closes.
          if (isTypingTarget(active)) {
            details.cancel();
            active?.blur();
            return;
          }
        }
        close();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/40 supports-backdrop-filter:backdrop-blur-[2px]" />
        <Dialog.Popup
          aria-label="Einstellungen"
          // Focus starts on the open tab, not always on the first one.
          initialFocus={tabs.length > 1 ? activeTab : undefined}
          className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-background outline-none md:inset-x-0 md:top-[4svh] md:bottom-auto md:mx-auto md:h-[92svh] md:w-[min(64rem,calc(100%-3rem))] md:rounded-xl md:border md:shadow-2xl"
        >
          <header className="flex items-center gap-2 border-b px-5 pt-4">
            <div className="min-w-0 flex-1">
              <Dialog.Title className="text-base font-semibold">Einstellungen</Dialog.Title>
              {tabs.length > 1 ? (
                <nav aria-label="Einstellungsbereiche" className="mt-2 flex flex-wrap gap-x-1">
                  {tabs.map((t) => (
                    <Link
                      key={t.value}
                      ref={tab === t.value ? activeTab : undefined}
                      href={hrefFor(t.value)}
                      replace
                      scroll={false}
                      aria-current={tab === t.value ? "page" : undefined}
                      className={cn(
                        "-mb-px whitespace-nowrap border-b-2 border-transparent px-2 py-2 text-sm text-muted-foreground transition-colors hover:text-foreground",
                        tab === t.value && "border-foreground font-medium text-foreground",
                      )}
                    >
                      {t.label}
                    </Link>
                  ))}
                </nav>
              ) : (
                <div className="h-3" />
              )}
            </div>
            <Button type="button" variant="ghost" size="icon-sm" aria-label="Schließen" className="self-start" onClick={close}>
              <X />
            </Button>
          </header>

          <ScrollArea className="flex-1" contentClassName={cn("px-5 py-5", wide ? "" : "mx-auto max-w-2xl divide-y")} scrollFade>
            {tab === "konto" ? (
              <>
                <Block title="Profil" description="So sehen dich andere in Projekten, Kommentaren und Zuweisungen.">
                  <ProfileForm name={data.name} email={data.email} />
                </Block>
                <Block title="Darstellung" description="Gilt für dein Konto auf allen Geräten.">
                  <div className="grid gap-3 text-sm sm:grid-cols-[8rem_1fr] sm:items-center">
                    <span className="text-muted-foreground">Farbschema</span>
                    <ThemeToggle withLabels />
                    <span className="text-muted-foreground">Board-Karten</span>
                    <DensityToggle density={data.cardDensity} />
                  </div>
                </Block>
                <Block title="Einführung" description="Der kurze Rundgang durch pp_light.">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => router.push(buildHref(pathname, normalizeSearchParams(Object.fromEntries(searchParams.entries())), { [SETTINGS_PARAM]: null, welcome: "1" }), { scroll: false })}
                  >
                    Einführung ansehen
                  </Button>
                </Block>
                <Block title="Passwort">
                  {data.hasPassword ? (
                    <PasswordForm />
                  ) : (
                    <p className="text-sm text-muted-foreground">Du meldest dich über Single Sign-on an – das Passwort verwaltest du dort.</p>
                  )}
                </Block>
              </>
            ) : tab === "benachrichtigungen" ? (
              <Block title="E-Mail-Benachrichtigungen" description="Wofür du zusätzlich zur Mitteilung im Postfach eine E-Mail bekommst. Mails werden gebündelt verschickt.">
                <NotificationSettings disabled={data.emailDisabled} />
              </Block>
            ) : tab === "nutzer" ? (
              <Block title="Nutzerverwaltung" description={data.ownRole === "admin" ? "Personen einladen, Rollen vergeben und Konten deaktivieren." : "Personen einladen und Konten von Mitgliedern deaktivieren."}>
                <AdminUsers users={data.users!} ownId={data.ownId} ownRole={data.ownRole} />
              </Block>
            ) : tab === "gruppen" ? (
              <Block title="Gruppen" description="Teams zusammenstellen. Wer ein Projekt verwaltet, kann eine ganze Gruppe auf einmal hinzufügen.">
                <AdminGroups groups={data.groups!} users={data.users!} />
              </Block>
            ) : tab === "backups" ? (
              <Block title="Backups" description="Sicherungen von Datenbank und Anhängen.">
                <BackupPanel runs={data.backups!} />
              </Block>
            ) : (
              <Block title="Server" description="Wie pp_light im Netz erreichbar ist.">
                <ServerPanel settings={data.server!} />
              </Block>
            )}
          </ScrollArea>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
