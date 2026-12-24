import Link from "next/link";
import { EmptyState } from "@/components/shell/empty-state";
import { InboxControls } from "@/components/notifications/inbox-controls";
import { requireActor } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { listNotifications } from "@/server/notifications/service";

export default async function InboxPage() {
  const actor = await requireActor();
  const items = await listNotifications(db(), actor);

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-4 sm:p-6">
      <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center">
        <h1 className="text-xl font-semibold">Benachrichtigungen</h1>
        <InboxControls />
      </div>
      {items.length === 0 ? <EmptyState title="Noch keine Benachrichtigungen" text="Hier steht, wenn dir jemand eine Aufgabe zuweist, dich erwähnt oder ein Termin näher rückt." /> : (
        <ul className="divide-y overflow-hidden rounded-xl border bg-card" aria-label="Benachrichtigungen">
          {items.map((item) => (
            <li key={item.id} className={`flex flex-col items-start justify-between gap-4 p-4 sm:flex-row ${item.readAt ? "" : "bg-primary/5"}`}>
              <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
                {item.questionId && item.projectId ? (
                  <Link className="font-medium hover:underline" href={`/projects/${item.projectId}/questions?frage=${item.questionId}`}>{item.message}</Link>
                ) : item.taskId && item.projectId ? (
                  <Link className="font-medium hover:underline" href={`/tasks/${item.taskId}`}>{item.message}</Link>
                ) : <span className="font-medium">{item.message}</span>}
                <p className="text-xs text-muted-foreground">{item.createdAt.toLocaleString("de-DE", { timeZone: "Europe/Berlin" })}</p>
              </div>
              {!item.readAt && <InboxControls notificationId={item.id} />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
