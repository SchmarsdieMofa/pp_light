import { redirect } from "next/navigation";
import { requireActor } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { ensurePersonalProject } from "@/server/projects/service";

/** Stable address of the personal space; creates it on the first visit. */
export default async function PersonalPage() {
  const { id } = await ensurePersonalProject(db(), await requireActor());
  redirect(`/projects/${id}/board`);
}
