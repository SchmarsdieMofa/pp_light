import { Trash2 } from "lucide-react";
import { requireActor } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { listTrash } from "@/server/tasks/trash";
import { RestoreButton } from "./restore-button";

const date = new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Berlin" });

export default async function TrashPage() {
  const entries = await listTrash(db(), await requireActor());
  return <div className="mx-auto max-w-4xl space-y-5 p-4 sm:p-6">
    <header className="space-y-1">
      <h1 className="flex items-center gap-2 text-2xl font-semibold"><Trash2 className="size-5" /> Papierkorb</h1>
      <p className="text-sm text-muted-foreground">Gelöschte Aufgaben bleiben 30 Tage erhalten. Hier siehst du aktive Projekte mit Schreibzugriff.</p>
    </header>
    {entries.length === 0 ? <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">Der Papierkorb ist leer.</p> :
      <ul className="divide-y rounded-xl border bg-card">
        {entries.map(row => <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div className="min-w-0 space-y-1 text-sm [overflow-wrap:anywhere]">
            <p className="text-xs text-muted-foreground">{row.project} · {row.key}-{row.path}</p>
            <p className="font-medium">{row.title}</p>
            <p className="text-xs text-muted-foreground">{row.count > 1 && `Mit ${row.count - 1} ${row.count === 2 ? "Unteraufgabe" : "Unteraufgaben"} · `}Gelöscht von {row.by} · Verfügbar bis {date.format(row.expiresAt)}</p>
          </div>
          <RestoreButton projectId={row.projectId} id={row.id} />
        </li>)}
      </ul>}
  </div>;
}
