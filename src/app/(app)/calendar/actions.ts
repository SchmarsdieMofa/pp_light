"use server";

import { revalidatePath } from "next/cache";
import { runAction } from "@/server/action-result";
import { requireActor } from "@/server/auth/session";
import { createFeed, revokeFeed } from "@/server/calendar/feed";
import { db } from "@/server/db/client";

export async function createFeedAction(includePrivate: boolean) {
  const actor = await requireActor();
  return runAction(async () => {
    const token = await createFeed(db(), actor, includePrivate);
    revalidatePath("/calendar");
    return `/api/calendar/${token}.ics`;
  });
}

export async function revokeFeedAction() {
  const actor = await requireActor();
  return runAction(async () => {
    await revokeFeed(db(), actor);
    revalidatePath("/calendar");
  });
}
