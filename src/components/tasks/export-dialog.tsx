"use client";

import { Download, FileSpreadsheet, FileText } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";

export function ExportDialog({ projectId, count }: { projectId: string; count: number }) {
  const params = useSearchParams();
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState("filtered");
  const href = (format: string) => {
    const query = new URLSearchParams({ format, scope });
    for (const key of ["status", "phase", "assignee", "label", "priority", "q", "sort", "dir"]) {
      const value = params.get(key);
      if (value && (scope === "filtered" || key === "sort" || key === "dir")) query.set(key, value);
    }
    return `/api/projects/${projectId}/export?${query}`;
  };
  return <>
    <Button size="sm" variant="outline" onClick={() => { setScope("filtered"); setOpen(true); }}><Download /> Export</Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>
        <DialogHeader><DialogTitle>Aufgaben exportieren</DialogTitle></DialogHeader>
        <Select aria-label="Umfang des Exports" value={scope} onValueChange={setScope}
          options={[{ value: "filtered", label: `Aktuelle Liste (${count})` }, { value: "all", label: "Ganzes Projekt inkl. Erledigtem" }]} />
        <p className="text-sm text-muted-foreground">Enthält auch Beschreibungen, Zuständige und Fälligkeiten. Kommentare und Anhänge bleiben im Projekt.</p>
        <div className="grid grid-cols-2 gap-2">
          {(["xlsx", "csv"] as const).map(format =>
            <a key={format} download href={href(format)} className="flex items-center justify-center gap-2 rounded-lg border p-3 text-sm font-medium hover:bg-muted">
              {format === "xlsx" ? <><FileSpreadsheet className="size-4" /> Excel</> : <><FileText className="size-4" /> CSV</>}
            </a>)}
        </div>
      </DialogContent>
    </Dialog>
  </>;
}
