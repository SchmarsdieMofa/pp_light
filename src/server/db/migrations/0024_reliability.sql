ALTER TABLE "mail_outbox" ADD COLUMN "next_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "recurrence_day" integer;--> statement-breakpoint
-- Leftovers: assignments of people who lost their access through a group in a folder and were not cleaned up then.
DELETE FROM "task_assignees" ta USING "tasks" t
WHERE t.id = ta.task_id AND NOT EXISTS (SELECT 1 FROM "project_access" pa WHERE pa.project_id = t.project_id AND pa.user_id = ta.user_id);
