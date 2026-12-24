import { cn } from "@/lib/utils";
import { ScrollArea } from "@/components/ui/scroll-area";
import { requireActor } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { getTaskDetail } from "@/server/tasks/queries";
import { PanelHeader } from "./panel-header";
import { TaskEditor } from "./task-editor";
import { TaskOverlay } from "./task-overlay";

export async function TaskPanel({ taskId }: { taskId: string }) {
  const actor = await requireActor();
  const detail = await getTaskDetail(db(), actor, taskId);
  return (
    <TaskOverlay label={detail ? `Aufgabe ${detail.key}-${detail.path}` : "Aufgabe"}>
      <PanelHeader
        taskId={detail?.id}
        reference={detail ? `${detail.key}-${detail.path}` : undefined}
        project={detail ? { id: detail.projectId, name: detail.projectName, personal: detail.personal } : undefined}
      />
      <ScrollArea className="flex-1" contentClassName="p-4 md:p-6" scrollFade>
        {detail ? <TaskEditor key={detail.id} detail={detail} /> : <p className="text-sm text-muted-foreground">Aufgabe nicht gefunden.</p>}
      </ScrollArea>
    </TaskOverlay>
  );
}

/** The view itself plus, when `?task=` is set, the task overlay above it. */
export function WithTaskPanel({ taskId, className, children }: { taskId?: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("flex", className)}>
      <div className="min-w-0 flex-1">{children}</div>
      {taskId && <TaskPanel taskId={taskId} />}
    </div>
  );
}
