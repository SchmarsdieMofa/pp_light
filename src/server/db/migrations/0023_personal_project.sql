ALTER TABLE "projects" DROP CONSTRAINT "projects_key_unique";--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "personal_owner_id" uuid;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_personal_owner_id_users_id_fk" FOREIGN KEY ("personal_owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "projects_key_uq" ON "projects" USING btree ("key") WHERE "projects"."personal_owner_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "projects_personal_owner_uq" ON "projects" USING btree ("personal_owner_id");--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_personal_ck" CHECK ("projects"."personal_owner_id" is null or ("projects"."folder_id" is null and "projects"."archived_at" is null));