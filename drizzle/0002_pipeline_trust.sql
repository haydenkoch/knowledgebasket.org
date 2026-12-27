-- The new unique indexes cover a subset of the rows the old ones did, so they
-- cannot fail on existing data. Create them before dropping the old ones so
-- uniqueness is enforced throughout.
ALTER TABLE "imported_candidates" ADD COLUMN "source_content_hash" text;
--> statement-breakpoint
ALTER TABLE "source_record_links" ADD COLUMN "content_hash" text;
--> statement-breakpoint
ALTER TABLE "sources" ADD COLUMN "auto_apply_updates" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX "imported_candidates_source_item_open_unique" ON "imported_candidates" USING btree ("source_id","source_item_id") WHERE "imported_candidates"."source_item_id" is not null and "imported_candidates"."status" in ('pending_review', 'needs_info');
--> statement-breakpoint
CREATE UNIQUE INDEX "imported_candidates_fingerprint_open_unique" ON "imported_candidates" USING btree ("coil","content_fingerprint") WHERE "imported_candidates"."content_fingerprint" is not null and "imported_candidates"."status" in ('pending_review', 'needs_info');
--> statement-breakpoint
DROP INDEX "imported_candidates_source_item_active_unique";
--> statement-breakpoint
DROP INDEX "imported_candidates_fingerprint_active_unique";
