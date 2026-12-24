"use client";

import { RotateCcw } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { restoreTasksAction } from "@/app/(app)/tasks/actions";
import { useRunner } from "@/components/projects/settings-ui";
import { Button } from "@/components/ui/button";

export function RestoreButton({ projectId, id }: { projectId: string; id: string }) {
  const { pending, run } = useRunner();
  const router = useRouter();
  return <Button size="sm" variant="outline" disabled={pending} onClick={() =>
    run(() => restoreTasksAction(projectId, id), ({ taskId, skipped }) => {
      toast.success("Aufgabe wiederhergestellt", {
        description: skipped ? `${skipped} nicht mehr gültige Verknüpfungen wurden ausgelassen.` : undefined,
        action: { label: "Öffnen", onClick: () => router.push(`/tasks/${taskId}`) },
      });
    })}><RotateCcw /> Wiederherstellen</Button>;
}
