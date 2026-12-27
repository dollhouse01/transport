CREATE TABLE "liveness_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"status" text NOT NULL,
	"steps" jsonb NOT NULL,
	"failure" text,
	"provider" text NOT NULL,
	"provider_reference" text,
	"photos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"photos_deleted" boolean DEFAULT false NOT NULL,
	"selfie_file_id" uuid,
	"consent_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "liveness_checks" ADD CONSTRAINT "liveness_checks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "liveness_checks" ADD CONSTRAINT "liveness_checks_selfie_file_id_files_id_fk" FOREIGN KEY ("selfie_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "liveness_checks_user_id_created_at_index" ON "liveness_checks" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "liveness_checks_selfie_file_id_index" ON "liveness_checks" USING btree ("selfie_file_id");--> statement-breakpoint
CREATE INDEX "liveness_checks_created_at_index" ON "liveness_checks" USING btree ("created_at") WHERE not "liveness_checks"."photos_deleted";