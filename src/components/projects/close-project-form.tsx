"use client";

import { ClipboardCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { completeProjectAction } from "@/app/(app)/projects/actions";
import { Button } from "@/components/ui/button";
import { Radio, RadioGroup } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { useRunner } from "./settings-ui";

/** Last step of the review: what to do with open tasks, a closing note, then close. */
export function CloseProjectForm(props: { projectId: string; openCount: number }) {
  const [note, setNote] = useState("");
  const [closeOpenTasks, setCloseOpenTasks] = useState(false);
  const { pending, run } = useRunner();
  const router = useRouter();
  return (
    <form
      aria-label="Projekt abschließen"
      className="space-y-3 rounded-xl border bg-card p-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => completeProjectAction(props.projectId, { note, closeOpenTasks }), () => {
          toast.success("Projekt abgeschlossen und archiviert");
          router.refresh();
        });
      }}
    >
      <h3 className="text-sm font-medium">Projekt abschließen</h3>
      <label className="block space-y-1 text-sm">
        <span className="text-muted-foreground">Abschlussnotiz (optional)</span>
        <Textarea
          value={note}
          maxLength={5000}
          rows={4}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Was wurde erreicht? Was lief gut, was nehmen wir fürs nächste Projekt mit?"
        />
      </label>
      {props.openCount > 0 && (
        <div className="space-y-1.5 text-sm">
          <p id="open-tasks" className="text-muted-foreground">{props.openCount} {props.openCount === 1 ? "Aufgabe ist" : "Aufgaben sind"} noch offen:</p>
          <RadioGroup aria-labelledby="open-tasks" value={closeOpenTasks ? "close" : "keep"} onValueChange={(value) => setCloseOpenTasks(value === "close")}>
            <label className="flex w-fit cursor-pointer items-center gap-2"><Radio value="keep" /> So lassen, wie sie sind</label>
            <label className="flex w-fit cursor-pointer items-center gap-2"><Radio value="close" /> Alle als erledigt markieren</label>
          </RadioGroup>
        </div>
      )}
      <Button type="submit" disabled={pending}>
        <ClipboardCheck /> Projekt abschließen
      </Button>
    </form>
  );
}
