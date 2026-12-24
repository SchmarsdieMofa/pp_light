"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { createProjectAction } from "@/app/(app)/projects/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DatePicker } from "@/components/ui/date-picker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import type { ProjectRole } from "@/lib/enums";
import { Textarea } from "@/components/ui/textarea";
import { todayInZone } from "@/lib/dates";

export type TemplateOption = { id: string; name: string; key: string; count: number };

type FieldErrors = Record<string, string[] | undefined>;

/** Opens the dialog from elsewhere (welcome tour); only the instance with `listen` reacts. */
export const NEW_PROJECT_EVENT = "pp:new-project";

export function NewProjectDialog({ listen = false, folders = [], templates = [], variant = "ghost" }: {
  variant?: "ghost" | "default"; listen?: boolean; folders?: { id: string; name: string; role: ProjectRole }[]; templates?: TemplateOption[];
}) {
  const [templateId, setTemplateId] = useState("");
  const [templateStart, setTemplateStart] = useState<string | null>(todayInZone);
  const [open, setOpen] = useState(false);
  const [folderId, setFolderId] = useState("");
  // Guests of a folder only look; they cannot put projects into it.
  const fillable = folders.filter((folder) => folder.role !== "guest");
  useEffect(() => {
    if (!listen) return;
    const show = () => setOpen(true);
    window.addEventListener(NEW_PROJECT_EVENT, show);
    return () => window.removeEventListener(NEW_PROJECT_EVENT, show);
  }, [listen]);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(async () => {
      const res = await createProjectAction({
        name: String(form.get("name") ?? ""),
        key: String(form.get("key") ?? ""),
        description: String(form.get("description") ?? ""),
        folderId: folderId || undefined,
        templateId: templateId || undefined,
        templateStart: templateId ? templateStart ?? todayInZone() : undefined,
      });
      if (!res.ok) {
        if (res.error.fieldErrors) setErrors(res.error.fieldErrors);
        else if (res.error.code === "KEY_TAKEN") setErrors({ key: [res.error.message] });
        else toast.error(res.error.message);
        return;
      }
      setErrors({});
      setOpen(false);
      setTemplateId("");
      setFolderId("");
      router.push(`/projects/${res.data.id}/board`);
    });
  }

  return (
    <>
      <Button variant={variant} size="sm" className="justify-start gap-2" onClick={() => setOpen(true)}>
        <Plus className="size-4" /> Neues Projekt
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) { setErrors({}); setTemplateId(""); setFolderId(""); }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Neues Projekt</DialogTitle>
          </DialogHeader>
          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            <Field id="name" label="Name" errors={errors.name}>
              <Input id="name" name="name" maxLength={100} autoFocus />
            </Field>
            <Field
              id="key"
              label="Kürzel"
              hint="2–10 Zeichen, z. B. WEB – erscheint in Aufgabennummern (WEB-1)"
              errors={errors.key}
            >
              <Input id="key" name="key" maxLength={10} className="uppercase" />
            </Field>
            <Field id="description" label="Beschreibung" errors={errors.description}>
              <Textarea id="description" name="description" rows={3} />
            </Field>
            {templates.length > 0 && <Field id="template" label="Projektvorlage" errors={errors.templateId}>
              <Select id="template" value={templateId} onValueChange={setTemplateId}
                options={[{ value: "", label: "Ohne Vorlage" }, ...templates.map(t => ({ value: t.id, label: `${t.name} · ${t.key} (${t.count})` }))]} />
            </Field>}
            {templateId && <Field id="template-start" label="Projektstart" errors={errors.templateStart}
              hint="Der früheste Tag der Vorlage fällt auf diesen Tag. Alle Aufgaben beginnen in der ersten offenen Spalte.">
              <DatePicker id="template-start" label="Projektstart" value={templateStart} onChange={setTemplateStart} />
            </Field>}
            {fillable.length > 0 && (
              <Field
                id="project-folder"
                label="Ordner"
                hint="Wer im Ordner ist, hat dort automatisch Zugriff auf das Projekt."
                errors={errors.folderId}
              >
                <Select
                  id="project-folder"
                  value={folderId}
                  onValueChange={setFolderId}
                  options={[{ value: "", label: "Kein Ordner" }, ...fillable.map((folder) => ({ value: folder.id, label: folder.name }))]}
                />
              </Field>
            )}
            <DialogFooter>
              <Button type="submit" disabled={pending}>
                Anlegen
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Field(props: { id: string; label: string; hint?: string; errors?: string[]; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={props.id}>{props.label}</Label>
      {props.children}
      {props.hint && !props.errors?.length && <p className="text-xs text-muted-foreground">{props.hint}</p>}
      {props.errors?.map((msg) => (
        <p key={msg} role="alert" className="text-xs text-destructive">
          {msg}
        </p>
      ))}
    </div>
  );
}
