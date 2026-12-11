CREATE TYPE "public"."batch_status" AS ENUM('running', 'completed', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."candidate_priority" AS ENUM('low', 'normal', 'high');--> statement-breakpoint
CREATE TYPE "public"."candidate_status" AS ENUM('pending_review', 'approved', 'rejected', 'archived', 'needs_info', 'auto_approved');--> statement-breakpoint
CREATE TYPE "public"."coil_type" AS ENUM('events', 'funding', 'jobs', 'red_pages', 'toolbox');--> statement-breakpoint
CREATE TYPE "public"."dedupe_result" AS ENUM('new', 'duplicate', 'update', 'ambiguous');--> statement-breakpoint
CREATE TYPE "public"."dedupe_strategy" AS ENUM('url_match', 'title_fuzzy', 'composite_key', 'content_hash', 'external_id');--> statement-breakpoint
CREATE TYPE "public"."fetch_cadence" AS ENUM('hourly', 'every_6h', 'daily', 'weekly', 'biweekly', 'monthly', 'manual');--> statement-breakpoint
CREATE TYPE "public"."fetch_error_category" AS ENUM('network', 'timeout', 'rate_limit', 'server_error', 'auth', 'not_found', 'parse', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."fetch_status" AS ENUM('success', 'failure', 'partial', 'timeout', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."ingestion_method" AS ENUM('manual_only', 'manual_with_reminder', 'rss_import', 'ical_import', 'api_import', 'html_scrape', 'directory_sync', 'document_extraction', 'newsletter_triage', 'hybrid');--> statement-breakpoint
CREATE TYPE "public"."merge_type" AS ENUM('auto_merge', 'manual_merge', 'field_update');--> statement-breakpoint
CREATE TYPE "public"."record_image_role" AS ENUM('feed', 'detail', 'structured', 'attachment', 'inline', 'logo', 'fallback', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."record_link_role" AS ENUM('source_page', 'detail_page', 'canonical_item', 'registration', 'application', 'organizer', 'venue', 'feed', 'image_source', 'attachment');--> statement-breakpoint
CREATE TYPE "public"."rejection_reason" AS ENUM('duplicate', 'irrelevant', 'expired', 'low_quality', 'inaccurate', 'incomplete', 'out_of_scope', 'spam', 'other');--> statement-breakpoint
CREATE TYPE "public"."risk_level" AS ENUM('low', 'medium', 'high');--> statement-breakpoint
CREATE TYPE "public"."source_category" AS ENUM('government_federal', 'government_state', 'government_tribal', 'nonprofit', 'foundation', 'aggregator', 'news_media', 'academic', 'professional_association', 'private_business', 'community');--> statement-breakpoint
CREATE TYPE "public"."source_health" AS ENUM('healthy', 'degraded', 'unhealthy', 'stale', 'broken', 'auth_required', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."source_run_stage" AS ENUM('fetch', 'discover', 'detail_enrich', 'structured_extract', 'ai_enrich', 'link_classify', 'image_discover', 'normalize', 'entity_match', 'quality_flag', 'dedupe', 'persist');--> statement-breakpoint
CREATE TYPE "public"."source_run_stage_status" AS ENUM('running', 'success', 'failure', 'partial', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."source_run_status" AS ENUM('running', 'completed', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."source_status" AS ENUM('discovered', 'configuring', 'active', 'paused', 'deprecated', 'disabled', 'manual_only');--> statement-breakpoint
CREATE TABLE "account" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp,
	"refresh_token_expires_at" timestamp,
	"scope" text,
	"password" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	"impersonated_by" text,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"role" text DEFAULT 'contributor' NOT NULL,
	"banned" boolean DEFAULT false NOT NULL,
	"ban_reason" text,
	"ban_expires" timestamp,
	"bio" text,
	"avatar_url" text,
	"tribal_affiliation" text,
	"location" text,
	"newsletter_opt_in" boolean DEFAULT false,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "taxonomy_options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"value" text NOT NULL,
	"label" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "taxonomy_tags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"label" text NOT NULL,
	"group" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"description" text,
	"color" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "taxonomy_tags_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "site_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"aliases" text[] DEFAULT '{}' NOT NULL,
	"description" text,
	"website" text,
	"email" text,
	"phone" text,
	"logo_url" text,
	"org_type" text,
	"org_types" text[],
	"region" text,
	"address" text,
	"city" text,
	"state" text,
	"zip" text,
	"lat" real,
	"lng" real,
	"tribal_affiliation" text,
	"tribal_affiliations" text[],
	"social_links" jsonb DEFAULT '{}'::jsonb,
	"verified" boolean DEFAULT false,
	"verified_at" timestamp with time zone,
	"verified_by_id" text,
	"verification_notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organizations_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "venues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"aliases" text[] DEFAULT '{}' NOT NULL,
	"description" text,
	"address" text,
	"city" text,
	"state" text,
	"zip" text,
	"lat" real,
	"lng" real,
	"website" text,
	"image_url" text,
	"venue_type" text,
	"organization_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "venues_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "event_list_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"list_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "event_lists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_lists_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "event_slug_redirects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"from_slug" text NOT NULL,
	"to_slug" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_slug_redirects_from_slug_unique" UNIQUE("from_slug")
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"location" text,
	"address" text,
	"region" text,
	"audience" text,
	"cost" text,
	"event_url" text,
	"host_org" text,
	"lat" real,
	"lng" real,
	"type" text,
	"types" text[],
	"start_date" timestamp with time zone,
	"end_date" timestamp with time zone,
	"image_url" text,
	"image_urls" jsonb DEFAULT '[]'::jsonb,
	"status" text DEFAULT 'published' NOT NULL,
	"source" text DEFAULT 'seed' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"organization_id" uuid,
	"venue_id" uuid,
	"parent_event_id" uuid,
	"submitted_by_id" text,
	"reviewed_by_id" text,
	"pricing_tiers" jsonb DEFAULT '[]'::jsonb,
	"price_min" real,
	"price_max" real,
	"registration_url" text,
	"registration_deadline" timestamp with time zone,
	"event_format" text,
	"timezone" text,
	"doors_open_at" timestamp with time zone,
	"capacity" integer,
	"sold_out" boolean DEFAULT false,
	"age_restriction" text,
	"accessibility_notes" text,
	"virtual_event_url" text,
	"waitlist_url" text,
	"contact_email" text,
	"contact_name" text,
	"contact_phone" text,
	"tags" text[],
	"is_all_day" boolean DEFAULT false,
	"featured" boolean DEFAULT false,
	"unlisted" boolean DEFAULT false,
	"published_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"rejected_at" timestamp with time zone,
	"rejection_reason" text,
	"admin_notes" text,
	CONSTRAINT "events_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "funding" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"funder_name" text,
	"organization_id" uuid,
	"funding_type" text,
	"funding_types" text[],
	"eligibility_type" text,
	"eligibility_types" text[],
	"focus_areas" text[],
	"tags" text[],
	"application_status" text DEFAULT 'open' NOT NULL,
	"open_date" timestamp with time zone,
	"deadline" timestamp with time zone,
	"award_date" timestamp with time zone,
	"funding_cycle_notes" text,
	"is_recurring" boolean DEFAULT false,
	"recurring_schedule" text,
	"amount_min" real,
	"amount_max" real,
	"amount_description" text,
	"funding_term" text,
	"match_required" boolean DEFAULT false,
	"match_requirements" text,
	"eligible_costs" text,
	"region" text,
	"geographic_restrictions" text,
	"apply_url" text,
	"contact_email" text,
	"contact_name" text,
	"contact_phone" text,
	"image_url" text,
	"image_urls" jsonb DEFAULT '[]'::jsonb,
	"status" text DEFAULT 'pending' NOT NULL,
	"source" text DEFAULT 'seed' NOT NULL,
	"featured" boolean DEFAULT false,
	"unlisted" boolean DEFAULT false,
	"published_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"rejected_at" timestamp with time zone,
	"rejection_reason" text,
	"admin_notes" text,
	"submitted_by_id" text,
	"reviewed_by_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "funding_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "red_pages_businesses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"organization_id" uuid,
	"owner_name" text,
	"service_type" text,
	"service_types" text[],
	"service_area" text,
	"tags" text[],
	"tribal_affiliation" text,
	"tribal_affiliations" text[],
	"ownership_identity" text[],
	"website" text,
	"email" text,
	"phone" text,
	"address" text,
	"city" text,
	"state" text,
	"zip" text,
	"lat" real,
	"lng" real,
	"region" text,
	"business_hours" jsonb DEFAULT '[]'::jsonb,
	"logo_url" text,
	"image_url" text,
	"image_urls" jsonb DEFAULT '[]'::jsonb,
	"certifications" text[],
	"social_links" jsonb DEFAULT '{}'::jsonb,
	"status" text DEFAULT 'pending' NOT NULL,
	"source" text DEFAULT 'seed' NOT NULL,
	"featured" boolean DEFAULT false,
	"unlisted" boolean DEFAULT false,
	"published_at" timestamp with time zone,
	"rejected_at" timestamp with time zone,
	"rejection_reason" text,
	"admin_notes" text,
	"submitted_by_id" text,
	"reviewed_by_id" text,
	"verified" boolean DEFAULT false,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "red_pages_businesses_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "job_interests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_interests_unique" UNIQUE("job_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"qualifications" text,
	"employer_name" text,
	"organization_id" uuid,
	"job_type" text,
	"seniority" text,
	"sector" text,
	"sectors" text[],
	"department" text,
	"tags" text[],
	"work_arrangement" text,
	"location" text,
	"address" text,
	"city" text,
	"state" text,
	"zip" text,
	"lat" real,
	"lng" real,
	"region" text,
	"compensation_type" text,
	"compensation_min" real,
	"compensation_max" real,
	"compensation_description" text,
	"benefits" text,
	"apply_url" text,
	"application_deadline" timestamp with time zone,
	"application_instructions" text,
	"indigenous_priority" boolean DEFAULT false,
	"tribal_preference" text,
	"image_url" text,
	"image_urls" jsonb DEFAULT '[]'::jsonb,
	"status" text DEFAULT 'pending' NOT NULL,
	"source" text DEFAULT 'seed' NOT NULL,
	"featured" boolean DEFAULT false,
	"unlisted" boolean DEFAULT false,
	"published_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"rejected_at" timestamp with time zone,
	"rejection_reason" text,
	"admin_notes" text,
	"submitted_by_id" text,
	"reviewed_by_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "jobs_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "toolbox_resources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"body" text,
	"source_name" text,
	"organization_id" uuid,
	"resource_type" text NOT NULL,
	"media_type" text,
	"category" text,
	"categories" text[],
	"tags" text[],
	"content_mode" text DEFAULT 'link' NOT NULL,
	"external_url" text,
	"file_url" text,
	"image_url" text,
	"image_urls" jsonb DEFAULT '[]'::jsonb,
	"author" text,
	"publish_date" timestamp with time zone,
	"last_reviewed_at" timestamp with time zone,
	"status" text DEFAULT 'pending' NOT NULL,
	"source" text DEFAULT 'seed' NOT NULL,
	"featured" boolean DEFAULT false,
	"unlisted" boolean DEFAULT false,
	"published_at" timestamp with time zone,
	"rejected_at" timestamp with time zone,
	"rejection_reason" text,
	"admin_notes" text,
	"submitted_by_id" text,
	"reviewed_by_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "toolbox_resources_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "bookmarks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"item_type" text NOT NULL,
	"item_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bookmarks_unique" UNIQUE("user_id","item_type","item_id")
);
--> statement-breakpoint
CREATE TABLE "content_list_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"list_id" uuid NOT NULL,
	"item_type" text NOT NULL,
	"item_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "content_lists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"coil" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "content_lists_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "content_views" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_type" text NOT NULL,
	"item_id" uuid NOT NULL,
	"viewed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notification_preferences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"email_submission_updates" boolean DEFAULT true,
	"email_org_activity" boolean DEFAULT true,
	"email_followed_orgs" boolean DEFAULT true,
	"email_bookmark_reminders" boolean DEFAULT true,
	"email_newsletter" boolean DEFAULT true,
	"in_app_submission_updates" boolean DEFAULT true,
	"in_app_org_activity" boolean DEFAULT true,
	"in_app_followed_orgs" boolean DEFAULT true,
	"in_app_bookmark_reminders" boolean DEFAULT true,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_preferences_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"type" text NOT NULL,
	"title" text NOT NULL,
	"message" text,
	"link" text,
	"read" boolean DEFAULT false,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "org_follows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"organization_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_follows_unique" UNIQUE("user_id","organization_id")
);
--> statement-breakpoint
CREATE TABLE "organization_claim_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"requester_user_id" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"requested_email" text NOT NULL,
	"email_domain" text,
	"evidence" text,
	"review_notes" text,
	"reviewed_by_id" text,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organization_invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"email" text NOT NULL,
	"role" text DEFAULT 'editor' NOT NULL,
	"token" text NOT NULL,
	"invited_by_id" text,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_invites_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "personal_calendar_feeds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"rotated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "personal_calendar_feeds_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "personal_calendar_feeds_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "user_org_memberships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"organization_id" uuid NOT NULL,
	"role" text DEFAULT 'editor' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"invited_by_id" text,
	"accepted_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_org_memberships_unique" UNIQUE("user_id","organization_id")
);
--> statement-breakpoint
CREATE TABLE "canonical_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coil" "coil_type" NOT NULL,
	"published_record_id" uuid NOT NULL,
	"canonical_title" text NOT NULL,
	"composite_key" text,
	"content_fingerprint" text,
	"canonical_url" text,
	"external_ids" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"source_snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"source_count" integer DEFAULT 1 NOT NULL,
	"primary_source_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "import_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"source_run_id" uuid,
	"fetch_log_id" uuid,
	"status" "batch_status" DEFAULT 'running' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"items_fetched" integer DEFAULT 0 NOT NULL,
	"items_parsed" integer DEFAULT 0 NOT NULL,
	"items_normalized" integer DEFAULT 0 NOT NULL,
	"items_new" integer DEFAULT 0 NOT NULL,
	"items_duplicate" integer DEFAULT 0 NOT NULL,
	"items_updated" integer DEFAULT 0 NOT NULL,
	"items_failed" integer DEFAULT 0 NOT NULL,
	"errors" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "imported_candidates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"coil" "coil_type" NOT NULL,
	"status" "candidate_status" DEFAULT 'pending_review' NOT NULL,
	"priority" "candidate_priority" DEFAULT 'normal' NOT NULL,
	"raw_data" jsonb NOT NULL,
	"normalized_data" jsonb NOT NULL,
	"source_item_id" text,
	"source_item_url" text,
	"dedupe_result" "dedupe_result" DEFAULT 'new' NOT NULL,
	"dedupe_strategy_used" "dedupe_strategy",
	"matched_canonical_id" uuid,
	"content_fingerprint" text,
	"source_attribution" text,
	"reviewed_at" timestamp with time zone,
	"reviewed_by" text,
	"review_notes" text,
	"rejection_reason" "rejection_reason",
	"field_provenance" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"url_roles" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"image_candidates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"extracted_facts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"quality_flags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"confidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"diagnostics" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "merge_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"canonical_record_id" uuid NOT NULL,
	"candidate_id" uuid,
	"source_id" uuid NOT NULL,
	"merge_type" "merge_type" NOT NULL,
	"fields_updated" text[] DEFAULT '{}'::text[] NOT NULL,
	"previous_data" jsonb,
	"new_data" jsonb,
	"merged_by" text,
	"merged_at" timestamp with time zone DEFAULT now() NOT NULL,
	"notes" text
);
--> statement-breakpoint
CREATE TABLE "record_images" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coil" "coil_type" NOT NULL,
	"published_record_id" uuid NOT NULL,
	"canonical_record_id" uuid,
	"source_id" uuid,
	"candidate_id" uuid,
	"image_url" text NOT NULL,
	"source_url" text,
	"role" "record_image_role" DEFAULT 'unknown' NOT NULL,
	"width" integer,
	"height" integer,
	"mime_type" text,
	"file_size" integer,
	"quality_score" real,
	"is_meaningful" boolean DEFAULT true NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "record_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"coil" "coil_type" NOT NULL,
	"published_record_id" uuid NOT NULL,
	"canonical_record_id" uuid,
	"source_id" uuid,
	"candidate_id" uuid,
	"url" text NOT NULL,
	"role" "record_link_role" NOT NULL,
	"source_url" text,
	"provenance" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"confidence" real,
	"extracted" boolean DEFAULT true NOT NULL,
	"inferred" boolean DEFAULT false NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "source_fetch_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"attempted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" "fetch_status" NOT NULL,
	"http_status_code" integer,
	"response_time_ms" integer,
	"content_hash" text,
	"content_changed" boolean,
	"items_found" integer DEFAULT 0 NOT NULL,
	"items_new" integer DEFAULT 0 NOT NULL,
	"error_message" text,
	"error_category" "fetch_error_category",
	"response_bytes" integer
);
--> statement-breakpoint
CREATE TABLE "source_record_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"canonical_record_id" uuid NOT NULL,
	"source_item_id" text,
	"source_item_url" text,
	"source_attribution" text,
	"last_seen_at" timestamp with time zone,
	"last_sync_at" timestamp with time zone,
	"is_primary" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "source_run_stages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_run_id" uuid NOT NULL,
	"stage" "source_run_stage" NOT NULL,
	"status" "source_run_stage_status" DEFAULT 'running' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"duration_ms" integer,
	"item_count" integer,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"metrics" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "source_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"trigger" text NOT NULL,
	"trigger_run_id" text,
	"retry_of_run_id" uuid,
	"triggered_by" text,
	"adapter_type" text,
	"adapter_version" text,
	"status" "source_run_status" DEFAULT 'running' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"duration_ms" integer,
	"fetch_url" text,
	"content_hash" text,
	"content_changed" boolean,
	"items_fetched" integer DEFAULT 0 NOT NULL,
	"items_parsed" integer DEFAULT 0 NOT NULL,
	"items_normalized" integer DEFAULT 0 NOT NULL,
	"items_new" integer DEFAULT 0 NOT NULL,
	"items_duplicate" integer DEFAULT 0 NOT NULL,
	"items_updated" integer DEFAULT 0 NOT NULL,
	"items_failed" integer DEFAULT 0 NOT NULL,
	"candidates_created" integer DEFAULT 0 NOT NULL,
	"auto_approved_count" integer DEFAULT 0 NOT NULL,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"metrics" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "source_tags" (
	"source_id" uuid NOT NULL,
	"tag_key" text NOT NULL,
	"tag_value" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "source_tags_source_id_tag_key_tag_value_pk" PRIMARY KEY("source_id","tag_key","tag_value")
);
--> statement-breakpoint
CREATE TABLE "sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"description" text,
	"source_url" text NOT NULL,
	"homepage_url" text,
	"coils" "coil_type"[] DEFAULT '{}'::coil_type[] NOT NULL,
	"ingestion_method" "ingestion_method" DEFAULT 'manual_only' NOT NULL,
	"source_category" "source_category",
	"adapter_type" text,
	"adapter_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"fetch_cadence" "fetch_cadence" DEFAULT 'manual' NOT NULL,
	"fetch_url" text,
	"status" "source_status" DEFAULT 'discovered' NOT NULL,
	"health_status" "source_health" DEFAULT 'unknown' NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"last_checked_at" timestamp with time zone,
	"last_successful_fetch_at" timestamp with time zone,
	"last_content_change_at" timestamp with time zone,
	"last_content_hash" text,
	"consecutive_failure_count" integer DEFAULT 0 NOT NULL,
	"total_items_imported" integer DEFAULT 0 NOT NULL,
	"next_check_at" timestamp with time zone,
	"steward_notes" text,
	"owner_user_id" text,
	"attribution_required" boolean DEFAULT true NOT NULL,
	"attribution_text" text,
	"review_required" boolean DEFAULT true NOT NULL,
	"auto_approve" boolean DEFAULT false NOT NULL,
	"confidence_score" integer,
	"risk_profile" jsonb DEFAULT '{"freshness":"medium","duplication":"medium","legal":"low","normalization":"medium","maintenance":"medium","moderation":"medium"}'::jsonb NOT NULL,
	"dedupe_strategies" "dedupe_strategy"[] DEFAULT '{url_match}'::dedupe_strategy[] NOT NULL,
	"dedupe_config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deprecated_at" timestamp with time zone,
	"paused_at" timestamp with time zone,
	"pause_reason" text,
	"quarantined" boolean DEFAULT false NOT NULL,
	"quarantine_reason" text,
	"adapter_version" text,
	"qa_notes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "sources_slug_unique" UNIQUE("slug"),
	CONSTRAINT "sources_confidence_score_check" CHECK ("sources"."confidence_score" is null or ("sources"."confidence_score" >= 1 and "sources"."confidence_score" <= 5))
);
--> statement-breakpoint
CREATE TABLE "privacy_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text,
	"request_type" text NOT NULL,
	"channel" text DEFAULT 'account' NOT NULL,
	"status" text DEFAULT 'submitted' NOT NULL,
	"verification_status" text DEFAULT 'verified' NOT NULL,
	"subject" text,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"resolution_notes" text,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"fulfilled_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_verified_by_id_user_id_fk" FOREIGN KEY ("verified_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "venues" ADD CONSTRAINT "venues_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_list_items" ADD CONSTRAINT "event_list_items_list_id_event_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."event_lists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_list_items" ADD CONSTRAINT "event_list_items_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_venue_id_venues_id_fk" FOREIGN KEY ("venue_id") REFERENCES "public"."venues"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_submitted_by_id_user_id_fk" FOREIGN KEY ("submitted_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_reviewed_by_id_user_id_fk" FOREIGN KEY ("reviewed_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "funding" ADD CONSTRAINT "funding_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "funding" ADD CONSTRAINT "funding_submitted_by_id_user_id_fk" FOREIGN KEY ("submitted_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "funding" ADD CONSTRAINT "funding_reviewed_by_id_user_id_fk" FOREIGN KEY ("reviewed_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "red_pages_businesses" ADD CONSTRAINT "red_pages_businesses_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "red_pages_businesses" ADD CONSTRAINT "red_pages_businesses_submitted_by_id_user_id_fk" FOREIGN KEY ("submitted_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "red_pages_businesses" ADD CONSTRAINT "red_pages_businesses_reviewed_by_id_user_id_fk" FOREIGN KEY ("reviewed_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_interests" ADD CONSTRAINT "job_interests_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_interests" ADD CONSTRAINT "job_interests_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_submitted_by_id_user_id_fk" FOREIGN KEY ("submitted_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_reviewed_by_id_user_id_fk" FOREIGN KEY ("reviewed_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "toolbox_resources" ADD CONSTRAINT "toolbox_resources_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "toolbox_resources" ADD CONSTRAINT "toolbox_resources_submitted_by_id_user_id_fk" FOREIGN KEY ("submitted_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "toolbox_resources" ADD CONSTRAINT "toolbox_resources_reviewed_by_id_user_id_fk" FOREIGN KEY ("reviewed_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookmarks" ADD CONSTRAINT "bookmarks_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_list_items" ADD CONSTRAINT "content_list_items_list_id_content_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."content_lists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_follows" ADD CONSTRAINT "org_follows_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_follows" ADD CONSTRAINT "org_follows_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_claim_requests" ADD CONSTRAINT "organization_claim_requests_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_claim_requests" ADD CONSTRAINT "organization_claim_requests_requester_user_id_user_id_fk" FOREIGN KEY ("requester_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_claim_requests" ADD CONSTRAINT "organization_claim_requests_reviewed_by_id_user_id_fk" FOREIGN KEY ("reviewed_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_invites" ADD CONSTRAINT "organization_invites_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_invites" ADD CONSTRAINT "organization_invites_invited_by_id_user_id_fk" FOREIGN KEY ("invited_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_calendar_feeds" ADD CONSTRAINT "personal_calendar_feeds_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_org_memberships" ADD CONSTRAINT "user_org_memberships_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_org_memberships" ADD CONSTRAINT "user_org_memberships_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_org_memberships" ADD CONSTRAINT "user_org_memberships_invited_by_id_user_id_fk" FOREIGN KEY ("invited_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "canonical_records" ADD CONSTRAINT "canonical_records_primary_source_id_sources_id_fk" FOREIGN KEY ("primary_source_id") REFERENCES "public"."sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_source_run_id_source_runs_id_fk" FOREIGN KEY ("source_run_id") REFERENCES "public"."source_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_fetch_log_id_source_fetch_log_id_fk" FOREIGN KEY ("fetch_log_id") REFERENCES "public"."source_fetch_log"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imported_candidates" ADD CONSTRAINT "imported_candidates_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imported_candidates" ADD CONSTRAINT "imported_candidates_batch_id_import_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."import_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imported_candidates" ADD CONSTRAINT "imported_candidates_matched_canonical_id_canonical_records_id_fk" FOREIGN KEY ("matched_canonical_id") REFERENCES "public"."canonical_records"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imported_candidates" ADD CONSTRAINT "imported_candidates_reviewed_by_user_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merge_history" ADD CONSTRAINT "merge_history_canonical_record_id_canonical_records_id_fk" FOREIGN KEY ("canonical_record_id") REFERENCES "public"."canonical_records"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merge_history" ADD CONSTRAINT "merge_history_candidate_id_imported_candidates_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."imported_candidates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merge_history" ADD CONSTRAINT "merge_history_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merge_history" ADD CONSTRAINT "merge_history_merged_by_user_id_fk" FOREIGN KEY ("merged_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_images" ADD CONSTRAINT "record_images_canonical_record_id_canonical_records_id_fk" FOREIGN KEY ("canonical_record_id") REFERENCES "public"."canonical_records"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_images" ADD CONSTRAINT "record_images_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_images" ADD CONSTRAINT "record_images_candidate_id_imported_candidates_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."imported_candidates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_links" ADD CONSTRAINT "record_links_canonical_record_id_canonical_records_id_fk" FOREIGN KEY ("canonical_record_id") REFERENCES "public"."canonical_records"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_links" ADD CONSTRAINT "record_links_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_links" ADD CONSTRAINT "record_links_candidate_id_imported_candidates_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."imported_candidates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_fetch_log" ADD CONSTRAINT "source_fetch_log_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_record_links" ADD CONSTRAINT "source_record_links_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_record_links" ADD CONSTRAINT "source_record_links_canonical_record_id_canonical_records_id_fk" FOREIGN KEY ("canonical_record_id") REFERENCES "public"."canonical_records"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_run_stages" ADD CONSTRAINT "source_run_stages_source_run_id_source_runs_id_fk" FOREIGN KEY ("source_run_id") REFERENCES "public"."source_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_runs" ADD CONSTRAINT "source_runs_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_runs" ADD CONSTRAINT "source_runs_triggered_by_user_id_fk" FOREIGN KEY ("triggered_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_tags" ADD CONSTRAINT "source_tags_source_id_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sources" ADD CONSTRAINT "sources_owner_user_id_user_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "privacy_requests" ADD CONSTRAINT "privacy_requests_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_userId_idx" ON "account" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "session_userId_idx" ON "session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "verification_identifier_idx" ON "verification" USING btree ("identifier");--> statement-breakpoint
CREATE INDEX "taxonomy_options_key_idx" ON "taxonomy_options" USING btree ("key");--> statement-breakpoint
CREATE INDEX "taxonomy_tags_group_idx" ON "taxonomy_tags" USING btree ("group");--> statement-breakpoint
CREATE INDEX "organizations_slug_idx" ON "organizations" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "venues_slug_idx" ON "venues" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "venues_organization_id_idx" ON "venues" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "event_list_items_list_id_idx" ON "event_list_items" USING btree ("list_id");--> statement-breakpoint
CREATE INDEX "event_list_items_event_id_idx" ON "event_list_items" USING btree ("event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "event_list_items_list_event_unique" ON "event_list_items" USING btree ("list_id","event_id");--> statement-breakpoint
CREATE INDEX "event_lists_slug_idx" ON "event_lists" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "event_slug_redirects_from_idx" ON "event_slug_redirects" USING btree ("from_slug");--> statement-breakpoint
CREATE INDEX "events_status_idx" ON "events" USING btree ("status");--> statement-breakpoint
CREATE INDEX "events_start_date_idx" ON "events" USING btree ("start_date");--> statement-breakpoint
CREATE INDEX "events_organization_id_idx" ON "events" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "events_venue_id_idx" ON "events" USING btree ("venue_id");--> statement-breakpoint
CREATE INDEX "events_parent_event_id_idx" ON "events" USING btree ("parent_event_id");--> statement-breakpoint
CREATE INDEX "events_submitted_by_id_idx" ON "events" USING btree ("submitted_by_id");--> statement-breakpoint
CREATE INDEX "funding_status_idx" ON "funding" USING btree ("status");--> statement-breakpoint
CREATE INDEX "funding_deadline_idx" ON "funding" USING btree ("deadline");--> statement-breakpoint
CREATE INDEX "funding_organization_id_idx" ON "funding" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "funding_application_status_idx" ON "funding" USING btree ("application_status");--> statement-breakpoint
CREATE INDEX "funding_submitted_by_id_idx" ON "funding" USING btree ("submitted_by_id");--> statement-breakpoint
CREATE INDEX "red_pages_status_idx" ON "red_pages_businesses" USING btree ("status");--> statement-breakpoint
CREATE INDEX "red_pages_slug_idx" ON "red_pages_businesses" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "red_pages_organization_id_idx" ON "red_pages_businesses" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "red_pages_region_idx" ON "red_pages_businesses" USING btree ("region");--> statement-breakpoint
CREATE INDEX "red_pages_service_type_idx" ON "red_pages_businesses" USING btree ("service_type");--> statement-breakpoint
CREATE INDEX "red_pages_submitted_by_id_idx" ON "red_pages_businesses" USING btree ("submitted_by_id");--> statement-breakpoint
CREATE INDEX "job_interests_job_id_idx" ON "job_interests" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "job_interests_user_id_idx" ON "job_interests" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "jobs_status_idx" ON "jobs" USING btree ("status");--> statement-breakpoint
CREATE INDEX "jobs_application_deadline_idx" ON "jobs" USING btree ("application_deadline");--> statement-breakpoint
CREATE INDEX "jobs_organization_id_idx" ON "jobs" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "jobs_job_type_idx" ON "jobs" USING btree ("job_type");--> statement-breakpoint
CREATE INDEX "jobs_region_idx" ON "jobs" USING btree ("region");--> statement-breakpoint
CREATE INDEX "jobs_submitted_by_id_idx" ON "jobs" USING btree ("submitted_by_id");--> statement-breakpoint
CREATE INDEX "toolbox_status_idx" ON "toolbox_resources" USING btree ("status");--> statement-breakpoint
CREATE INDEX "toolbox_resource_type_idx" ON "toolbox_resources" USING btree ("resource_type");--> statement-breakpoint
CREATE INDEX "toolbox_category_idx" ON "toolbox_resources" USING btree ("category");--> statement-breakpoint
CREATE INDEX "toolbox_organization_id_idx" ON "toolbox_resources" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "toolbox_content_mode_idx" ON "toolbox_resources" USING btree ("content_mode");--> statement-breakpoint
CREATE INDEX "toolbox_submitted_by_id_idx" ON "toolbox_resources" USING btree ("submitted_by_id");--> statement-breakpoint
CREATE INDEX "bookmarks_user_id_idx" ON "bookmarks" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "bookmarks_item_type_idx" ON "bookmarks" USING btree ("item_type");--> statement-breakpoint
CREATE INDEX "content_list_items_list_id_idx" ON "content_list_items" USING btree ("list_id");--> statement-breakpoint
CREATE INDEX "content_list_items_item_id_idx" ON "content_list_items" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "content_lists_slug_idx" ON "content_lists" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "content_lists_coil_idx" ON "content_lists" USING btree ("coil");--> statement-breakpoint
CREATE INDEX "content_views_item_type_idx" ON "content_views" USING btree ("item_type");--> statement-breakpoint
CREATE INDEX "content_views_item_id_idx" ON "content_views" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "content_views_viewed_at_idx" ON "content_views" USING btree ("viewed_at");--> statement-breakpoint
CREATE INDEX "notifications_user_id_idx" ON "notifications" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "notifications_read_idx" ON "notifications" USING btree ("read");--> statement-breakpoint
CREATE INDEX "org_follows_user_id_idx" ON "org_follows" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "org_follows_org_id_idx" ON "org_follows" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "organization_claim_requests_org_id_idx" ON "organization_claim_requests" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "organization_claim_requests_requester_id_idx" ON "organization_claim_requests" USING btree ("requester_user_id");--> statement-breakpoint
CREATE INDEX "organization_claim_requests_status_idx" ON "organization_claim_requests" USING btree ("status");--> statement-breakpoint
CREATE INDEX "organization_invites_org_id_idx" ON "organization_invites" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "organization_invites_email_idx" ON "organization_invites" USING btree ("email");--> statement-breakpoint
CREATE INDEX "organization_invites_invited_by_id_idx" ON "organization_invites" USING btree ("invited_by_id");--> statement-breakpoint
CREATE INDEX "personal_calendar_feeds_token_idx" ON "personal_calendar_feeds" USING btree ("token");--> statement-breakpoint
CREATE INDEX "user_org_memberships_user_id_idx" ON "user_org_memberships" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "user_org_memberships_org_id_idx" ON "user_org_memberships" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "user_org_memberships_invited_by_id_idx" ON "user_org_memberships" USING btree ("invited_by_id");--> statement-breakpoint
CREATE INDEX "canonical_records_coil_idx" ON "canonical_records" USING btree ("coil");--> statement-breakpoint
CREATE INDEX "canonical_records_content_fingerprint_idx" ON "canonical_records" USING btree ("content_fingerprint");--> statement-breakpoint
CREATE INDEX "canonical_records_composite_key_idx" ON "canonical_records" USING btree ("composite_key");--> statement-breakpoint
CREATE INDEX "canonical_records_canonical_url_idx" ON "canonical_records" USING btree ("canonical_url");--> statement-breakpoint
CREATE INDEX "canonical_records_canonical_title_idx" ON "canonical_records" USING btree ("canonical_title");--> statement-breakpoint
CREATE INDEX "import_batches_source_started_at_idx" ON "import_batches" USING btree ("source_id","started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "imported_candidates_source_item_active_unique" ON "imported_candidates" USING btree ("source_id","source_item_id") WHERE "imported_candidates"."source_item_id" is not null and "imported_candidates"."status" not in ('rejected', 'archived');--> statement-breakpoint
CREATE UNIQUE INDEX "imported_candidates_fingerprint_active_unique" ON "imported_candidates" USING btree ("coil","content_fingerprint") WHERE "imported_candidates"."content_fingerprint" is not null and "imported_candidates"."status" not in ('rejected', 'archived');--> statement-breakpoint
CREATE INDEX "imported_candidates_review_queue_idx" ON "imported_candidates" USING btree ("coil","priority" DESC NULLS LAST,"imported_at") WHERE "imported_candidates"."status" = 'pending_review';--> statement-breakpoint
CREATE INDEX "imported_candidates_source_imported_at_idx" ON "imported_candidates" USING btree ("source_id","imported_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "imported_candidates_batch_id_idx" ON "imported_candidates" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "imported_candidates_content_fingerprint_idx" ON "imported_candidates" USING btree ("content_fingerprint");--> statement-breakpoint
CREATE INDEX "imported_candidates_dedupe_review_idx" ON "imported_candidates" USING btree ("dedupe_result") WHERE "imported_candidates"."dedupe_result" in ('duplicate', 'ambiguous');--> statement-breakpoint
CREATE INDEX "imported_candidates_expires_at_idx" ON "imported_candidates" USING btree ("expires_at") WHERE "imported_candidates"."status" = 'pending_review';--> statement-breakpoint
CREATE INDEX "merge_history_canonical_merged_at_idx" ON "merge_history" USING btree ("canonical_record_id","merged_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "merge_history_source_id_idx" ON "merge_history" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "record_images_record_idx" ON "record_images" USING btree ("coil","published_record_id");--> statement-breakpoint
CREATE INDEX "record_images_source_id_idx" ON "record_images" USING btree ("source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "record_images_unique" ON "record_images" USING btree ("coil","published_record_id","image_url");--> statement-breakpoint
CREATE INDEX "record_links_record_idx" ON "record_links" USING btree ("coil","published_record_id");--> statement-breakpoint
CREATE INDEX "record_links_role_idx" ON "record_links" USING btree ("role");--> statement-breakpoint
CREATE INDEX "record_links_source_id_idx" ON "record_links" USING btree ("source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "record_links_unique" ON "record_links" USING btree ("coil","published_record_id","role","url");--> statement-breakpoint
CREATE INDEX "source_fetch_log_source_attempted_at_idx" ON "source_fetch_log" USING btree ("source_id","attempted_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "source_fetch_log_status_idx" ON "source_fetch_log" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "source_record_links_source_canonical_unique" ON "source_record_links" USING btree ("source_id","canonical_record_id");--> statement-breakpoint
CREATE INDEX "source_record_links_canonical_record_id_idx" ON "source_record_links" USING btree ("canonical_record_id");--> statement-breakpoint
CREATE INDEX "source_record_links_source_id_idx" ON "source_record_links" USING btree ("source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "source_run_stages_run_stage_unique" ON "source_run_stages" USING btree ("source_run_id","stage");--> statement-breakpoint
CREATE INDEX "source_run_stages_status_idx" ON "source_run_stages" USING btree ("status");--> statement-breakpoint
CREATE INDEX "source_runs_source_started_at_idx" ON "source_runs" USING btree ("source_id","started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "source_runs_trigger_run_id_idx" ON "source_runs" USING btree ("trigger_run_id");--> statement-breakpoint
CREATE INDEX "source_runs_status_idx" ON "source_runs" USING btree ("status");--> statement-breakpoint
CREATE INDEX "sources_status_idx" ON "sources" USING btree ("status");--> statement-breakpoint
CREATE INDEX "sources_health_status_idx" ON "sources" USING btree ("health_status");--> statement-breakpoint
CREATE INDEX "sources_enabled_true_idx" ON "sources" USING btree ("enabled") WHERE "sources"."enabled" = true;--> statement-breakpoint
CREATE INDEX "sources_next_check_at_idx" ON "sources" USING btree ("next_check_at") WHERE "sources"."enabled" = true and "sources"."status" = 'active';--> statement-breakpoint
CREATE INDEX "sources_coils_gin_idx" ON "sources" USING gin ("coils");--> statement-breakpoint
CREATE INDEX "sources_source_category_idx" ON "sources" USING btree ("source_category");--> statement-breakpoint
CREATE INDEX "sources_ingestion_method_idx" ON "sources" USING btree ("ingestion_method");--> statement-breakpoint
CREATE INDEX "sources_owner_user_id_idx" ON "sources" USING btree ("owner_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "sources_source_url_active_unique" ON "sources" USING btree ("source_url") WHERE "sources"."status" not in ('deprecated', 'disabled');--> statement-breakpoint
CREATE UNIQUE INDEX "sources_fetch_url_active_unique" ON "sources" USING btree ("fetch_url") WHERE "sources"."fetch_url" is not null and "sources"."status" not in ('deprecated', 'disabled');--> statement-breakpoint
CREATE INDEX "privacy_requests_user_id_idx" ON "privacy_requests" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "privacy_requests_type_idx" ON "privacy_requests" USING btree ("request_type");--> statement-breakpoint
CREATE INDEX "privacy_requests_status_idx" ON "privacy_requests" USING btree ("status");--> statement-breakpoint
CREATE INDEX "privacy_requests_requested_at_idx" ON "privacy_requests" USING btree ("requested_at");