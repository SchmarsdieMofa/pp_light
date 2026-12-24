import { errorResponse, jsonError } from "@/app/api/http-errors";
import { getActor } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { asCsv, asExcel, exportTasks } from "@/server/tasks/export";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await getActor();
  if (!actor) return jsonError(401, "Bitte anmelden.");
  const query = Object.fromEntries(new URL(request.url).searchParams);
  if (!["xlsx", "csv"].includes(query.format)) return jsonError(400, "Unbekanntes Dateiformat.");
  try {
    const { key, data } = await exportTasks(db(), actor, (await params).id, query);
    const excel = query.format === "xlsx";
    return new Response(excel ? await asExcel(data) : asCsv(data), { headers: {
      "Content-Type": excel ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${key}-Aufgaben.${query.format}"`,
      "Cache-Control": "private, no-store",
    } });
  } catch (error) {
    return errorResponse(error);
  }
}
