-- The public filters list each stored spelling as its own choice, so "tribal_gov" and "Tribal
-- governments", or "full_time" and "full-time", show twice and each finds only part of the
-- listings. This stores every spelling the site has written the one way the editors write it now.
-- Any other words are kept as they are. updated_at does not move: nothing a visitor reads changes.
UPDATE "jobs"
SET "job_type" = lower(regexp_replace(btrim("job_type", E' \t\r\n'), '[\s_-]+', '-', 'g'))
WHERE lower(regexp_replace(btrim("job_type", E' \t\r\n'), '[\s_-]+', '-', 'g')) IN
		('full-time', 'part-time', 'contract', 'temporary', 'fellowship', 'internship', 'volunteer', 'other')
	AND "job_type" <> lower(regexp_replace(btrim("job_type", E' \t\r\n'), '[\s_-]+', '-', 'g'));
--> statement-breakpoint
-- Writers wait, readers do not: the list is read and written back as a whole, so an edit saved in
-- between would be lost.
LOCK TABLE "funding" IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
UPDATE "funding"
SET "eligibility_types" = "joined"."types"
FROM (
	SELECT "id", array_agg("value" ORDER BY "place") AS "types"
	FROM (
		SELECT "listing"."id", coalesce("names"."stored", "entry"."value") AS "value", min("entry"."place") AS "place"
		FROM "funding" AS "listing"
		CROSS JOIN LATERAL unnest("listing"."eligibility_types") WITH ORDINALITY AS "entry" ("value", "place")
		LEFT JOIN (
			VALUES
				('tribal_gov', 'tribal_gov'),
				('tribal_government', 'tribal_gov'),
				('tribal_governments', 'tribal_gov'),
				('tribal_enterprise', 'tribal_enterprise'),
				('nonprofit', 'nonprofit'),
				('nonprofits', 'nonprofit'),
				('for_profit', 'for_profit'),
				('businesses', 'for_profit'),
				('individual', 'individual'),
				('individuals', 'individual'),
				('community_org', 'community_org'),
				('community_organization', 'community_org'),
				('artists', 'Artists'),
				('students', 'Students')
		) AS "names" ("written", "stored")
			ON "names"."written" = lower(regexp_replace(btrim("entry"."value", E' \t\r\n'), '[\s_-]+', '_', 'g'))
		GROUP BY "listing"."id", coalesce("names"."stored", "entry"."value")
	) AS "entries"
	GROUP BY "id"
) AS "joined"
WHERE "funding"."id" = "joined"."id"
	AND "funding"."eligibility_types" IS DISTINCT FROM "joined"."types";
