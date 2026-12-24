import { eq } from "drizzle-orm";
import writeXlsxFile, { type Row } from "write-excel-file/node";
import { PRIORITY_LABELS } from "@/lib/priority";
import { parseTaskListParams } from "@/lib/task-list-params";
import type { SearchParams } from "@/lib/urls";
import type { DB } from "@/server/db/client";
import { tasks } from "@/server/db/schema";
import type { Actor } from "@/server/permissions";
import { requireProjectAccess } from "@/server/projects/service";
import { listProjectTasks } from "./queries";

const headers = ["Nummer", "Aufgabe", "Status", "Priorität", "Zuständige", "Phase", "Start", "Fällig", "Labels", "Checkliste", "Beschreibung"];
const widths = [18, 44, 18, 13, 30, 22, 14, 14, 24, 14, 60];

export async function exportTasks(db: DB, actor: Actor, projectId: string, params: SearchParams) {
  const { project } = await requireProjectAccess(db, actor, projectId);
  const { filters, sort } = parseTaskListParams(params);
  const [rows, descriptions] = await Promise.all([
    listProjectTasks(db, projectId, params.scope === "all" ? {} : { ...filters, completion: "open" }, sort),
    db.select({ id: tasks.id, text: tasks.description }).from(tasks).where(eq(tasks.projectId, projectId)),
  ]);
  const text = new Map(descriptions.map(d => [d.id, d.text]));
  const data = rows.map(t => [
    `${t.key}-${t.path}`, t.title, t.status.name, PRIORITY_LABELS[t.priority], t.assignees.map(a => a.name).join(", "),
    t.phase?.name ?? "", t.startDate ?? "", t.dueDate ?? "", t.labels.map(l => l.name).join(", "),
    t.checklist.total ? `${t.checklist.done} von ${t.checklist.total}` : "", text.get(t.id) ?? "",
  ]);
  return { key: project.key, data };
}

function quoteCsv(raw: string) {
  // Neutralize formulas even when the spreadsheet trims leading whitespace.
  const value = /^[\s\u0000-\u001f]*[=+\-@＝＋－＠]/u.test(raw) ? "'" + raw : raw;
  return `"${value.replaceAll('"', '""')}"`;
}

export function asCsv(data: string[][]) {
  return "\uFEFF" + [headers, ...data].map(row => row.map(quoteCsv).join(";")).join("\r\n") + "\r\n";
}

export function asExcel(data: string[][]) {
  const rows: Row[] = [headers.map(value => ({ value, fontWeight: "bold", backgroundColor: "#244238", color: "#FFFFFF" }))];
  for (const row of data) {
    rows.push(row.map((value, i) => (i === 6 || i === 7) && value
      ? { type: Date, value: new Date(value), format: "dd.mm.yyyy" }
      : { type: String, value }));
  }
  return writeXlsxFile(rows, {
    sheet: "Aufgaben", columns: widths.map(width => ({ width })), stickyRowsCount: 1,
    autoFilter: data.length > 0 ? { from: { row: 1, column: 1 }, to: { row: rows.length, column: headers.length } } : false,
  }).toArrayBuffer();
}
