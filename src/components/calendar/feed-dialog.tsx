"use client";

import { CalendarSync } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { createFeedAction, revokeFeedAction } from "@/app/(app)/calendar/actions";
import { useRunner } from "@/components/projects/settings-ui";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { CopyButton } from "@/components/ui/copy-button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

export function FeedDialog({ settings }: { settings: { includePrivate: boolean } | null }) {
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState("");
  const [includePrivate, setIncludePrivate] = useState(false);
  const { pending, run } = useRunner();
  return <>
    <Button size="sm" variant="outline" onClick={() => { setOpen(true); setIncludePrivate(settings?.includePrivate ?? false); }}>
      <CalendarSync /> iCal-Abo
    </Button>
    <Dialog open={open} onOpenChange={next => { if (!pending) { setOpen(next); setLink(""); } }}>
      <DialogContent className="grid-cols-[minmax(0,1fr)] text-sm sm:max-w-md">
        <DialogHeader><DialogTitle>Kalender abonnieren</DialogTitle></DialogHeader>
        <p>Alle Projekttermine deiner aktiven Projekte und deine offenen Fälligkeiten werden laufend aktualisiert. Die Ansichtsfilter gelten nur hier in der App.</p>
        <p className="text-muted-foreground">Wer den Link hat, kann die Einträge lesen. Verwende ihn nur in deiner eigenen Kalender-App.</p>
        {settings && <p className="rounded-lg bg-muted p-3">Abo aktiv · {settings.includePrivate ? "mit persönlichen Aufgaben und privaten Zeitblöcken" : "ohne persönliche Aufgaben und private Zeitblöcke"}</p>}
        {link ? <div className="space-y-2">
          <Input aria-label="Abonnement-Link" readOnly value={link} onFocus={e => e.currentTarget.select()} />
          <CopyButton text={link} label="Abo-Link kopieren">Link kopieren</CopyButton>
          <p>Der Link wird nur jetzt angezeigt. Füge ihn in deiner Kalender-App als Internetkalender oder URL-Abonnement ein.</p>
        </div> : <>
          <label className="flex items-center gap-2"><Checkbox checked={includePrivate}
            onCheckedChange={v => setIncludePrivate(!!v)} disabled={pending} /> Persönliche Aufgaben und private Zeitblöcke einschließen</label>
          {settings && <p className="text-xs text-muted-foreground">Ein neuer Link ersetzt den bisherigen sofort.</p>}
          <Button disabled={pending} onClick={() => run(() => createFeedAction(includePrivate), path => {
            setLink(new URL(path, window.location.origin).href);
          })}>{settings ? "Link ersetzen" : "Abo-Link erstellen"}</Button>
        </>}
        {settings && <Button variant="outline" disabled={pending} onClick={() => run(revokeFeedAction, () => {
          setLink(""); setIncludePrivate(false); toast.success("Abo-Link widerrufen");
        })}>Link widerrufen</Button>}
      </DialogContent>
    </Dialog>
  </>;
}
