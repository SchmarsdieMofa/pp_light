"use client";

import { CopyPlus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { removeTemplateAction, saveTemplateAction } from "@/app/(app)/projects/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { TemplateOption } from "./new-project-dialog";
import { ConfirmAction, useRunner } from "./settings-ui";

export function TemplateManager(props: { projectId: string; name: string; templates: TemplateOption[] }) {
  const { run, pending } = useRunner();
  return <div className="space-y-3">
    <form className="flex flex-wrap gap-2" onSubmit={event => {
      event.preventDefault();
      const name = String(new FormData(event.currentTarget).get("name"));
      run(() => saveTemplateAction(props.projectId, name), () => toast.success("Vorlage unter „Neues Projekt“ verfügbar"));
    }}>
      <Input name="name" aria-label="Vorlagenname" className="min-w-40 flex-1" required maxLength={100} defaultValue={props.name} />
      <Button disabled={pending} type="submit" variant="outline"><CopyPlus /> Als Vorlage speichern</Button>
    </form>
    {props.templates.length > 0 && <ul className="divide-y text-sm">
      {props.templates.map(t => <li key={t.id} className="flex items-center justify-between gap-2 py-1">
        <span className="min-w-0 break-words">{t.name} · {t.count} {t.count === 1 ? "Aufgabe" : "Aufgaben"}</span>
        <ConfirmAction trigger={<Trash2 />} triggerSize="icon-sm" triggerVariant="ghost" triggerLabel={`Vorlage ${t.name} löschen`}
          title="Vorlage löschen?" description={`Bereits mit „${t.name}“ angelegte Projekte bleiben erhalten.`}
          confirmLabel="Vorlage löschen" pending={pending} onConfirm={() => run(() => removeTemplateAction(t.id))} />
      </li>)}
    </ul>}
    <p className="text-xs text-muted-foreground">Deine Vorlagen bleiben verfügbar, solange du Owner dieses Projekts bist. Eine Vorlage bleibt auf dem Stand beim Speichern.</p>
  </div>;
}
