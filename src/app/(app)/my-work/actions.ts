"use server";

import { revalidatePath } from "next/cache";
import { runAction, type ActionResult } from "@/server/action-result";
import { requireActor } from "@/server/auth/session";
import { db } from "@/server/db/client";
import { completeTask, createMyTask, reopenTask, setMyTaskOrder } from "@/server/my-work/service";

export async function setMyTaskOrderAction(ids: string[]): Promise<ActionResult<void>> {
  const actor = await requireActor();
  return runAction(async () => {
    await setMyTaskOrder(db(), actor, ids);
    revalidatePath("/", "page");
  });
}

export async function completeTaskAction(taskId: string): Promise<ActionResult<{ previousStatusId: string }>> {
  const actor = await requireActor();
  return runAction(async () => {
    const result = await completeTask(db(), actor, taskId);
    revalidatePath("/", "layout");
    return result;
  });
}

export async function reopenTaskAction(taskId: string, statusId?: string): Promise<ActionResult<void>> {
  const actor = await requireActor();
  return runAction(async () => {
    await reopenTask(db(), actor, taskId, statusId);
    revalidatePath("/", "layout");
  });
}

export async function createMyTaskAction(input: { projectId: string | null; title: string; dueDate: string | null }) {
  const actor = await requireActor();
  return runAction(async () => {
    const task = await createMyTask(db(), actor, input);
    revalidatePath("/", "layout");
    return task;
  });
}
