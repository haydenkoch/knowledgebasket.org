-- Launch audit for the pre-rebuild database. Run with psql -X -v ON_ERROR_STOP=1 -f.
-- Run against the intended database using an existing read-only connection.
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;

-- The newest of publication, source confirmation and creation starts the 60-day clock.
-- JSON lookups also work before 0001, when confirmation and open-until-filled did not exist.
WITH inactive AS (
    SELECT 'jobs' AS listing_type, id, title
    FROM jobs AS j
    WHERE status = 'published'
      AND application_deadline IS NULL
      AND NOT coalesce((to_jsonb(j)->>'open_until_filled')::boolean, false)
      AND greatest(published_at, (to_jsonb(j)->>'last_confirmed_at')::timestamptz, created_at)
          + interval '1440 hours' <= now()
    UNION ALL
    SELECT 'funding', id, title
    FROM funding AS f
    WHERE status = 'published'
      AND deadline IS NULL
      AND application_status !~* '(rolling|ongoing)'
      AND lower(btrim(application_status)) <> 'closed'
      AND greatest(published_at, (to_jsonb(f)->>'last_confirmed_at')::timestamptz, created_at)
          + interval '1440 hours' <= now()
)
SELECT listing_type, id, title, count(*) OVER (PARTITION BY listing_type) AS matches
FROM inactive
UNION ALL
SELECT kinds.listing_type, NULL, NULL, 0
FROM (VALUES ('jobs'), ('funding')) AS kinds(listing_type)
WHERE NOT EXISTS (SELECT 1 FROM inactive WHERE inactive.listing_type = kinds.listing_type)
ORDER BY listing_type, title, id;

-- Add any other old media hostnames to the array below. Query strings, fragments and
-- URL credentials are omitted from the report.
WITH media AS (
    SELECT 'events' AS record_type, id::text AS id, title,
           jsonb_build_array(image_url) AS urls, image_urls AS extras, description AS html FROM events
    UNION ALL SELECT 'funding', id::text, title, jsonb_build_array(image_url), image_urls, description FROM funding
    UNION ALL SELECT 'jobs', id::text, title, jsonb_build_array(image_url), image_urls,
        concat_ws(' ', description, qualifications, application_instructions, benefits) FROM jobs
    UNION ALL SELECT 'toolbox', id::text, title, jsonb_build_array(image_url, file_url), image_urls,
        concat_ws(' ', description, body) FROM toolbox_resources
    UNION ALL SELECT 'red_pages', id::text, name, jsonb_build_array(image_url, logo_url), image_urls, description FROM red_pages_businesses
    UNION ALL SELECT 'organizations', id::text, name, jsonb_build_array(logo_url), NULL, description FROM organizations
    UNION ALL SELECT 'venues', id::text, name, jsonb_build_array(image_url), NULL, description FROM venues
    UNION ALL SELECT 'avatar', id, NULL, jsonb_build_array(image), NULL, NULL FROM "user"
    UNION ALL SELECT 'branding', key, NULL, jsonb_build_array(value), NULL, NULL FROM site_settings
        WHERE key IN ('brand_logo_url', 'brand_favicon_url')
    UNION ALL SELECT 'homepage', key, NULL,
        jsonb_path_query_array(
            CASE WHEN pg_input_is_valid(value, 'jsonb') THEN value::jsonb ELSE 'null'::jsonb END,
            '$.**.imageUrl'
        ), NULL, NULL FROM site_settings WHERE key IN ('homepage_config', 'homepage_config_draft')
    UNION ALL SELECT 'record_images', id::text, NULL, jsonb_build_array(image_url), NULL, NULL FROM record_images
    UNION ALL SELECT 'record_links', id::text, NULL, jsonb_build_array(url), NULL, NULL FROM record_links
        WHERE role IN ('image_source', 'attachment')
), parsed AS (
    SELECT record_type, id, title, parts
    FROM media
    CROSS JOIN LATERAL (
        SELECT address FROM jsonb_array_elements_text(
            urls || CASE WHEN jsonb_typeof(extras) = 'array' THEN extras ELSE '[]'::jsonb END
        ) AS typed(address)
        UNION ALL
        SELECT coalesce(src[1], src[2], src[3]) FROM regexp_matches(
            html, $image$<img\y[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))$image$, 'gi'
        ) AS inline(src)
    ) AS addresses(address)
    CROSS JOIN LATERAL regexp_match(
        btrim(address), '^((?:https?:)?//)(?:[^/?#]*@)?([^:/?#]+)(:[0-9]+)?([^?#]*)', 'i'
    ) AS parsed(parts)
    WHERE lower(parts[2]) = ANY (ARRAY['knowledgebasket.org', 'www.knowledgebasket.org'])
      AND parts[4] !~ '^/(uploads|kb-uploads|resources)/.+'
), unmatched AS (
    SELECT DISTINCT record_type, id, title,
           concat(parts[1], parts[2], parts[3], parts[4]) AS address
    FROM parsed
)
SELECT record_type, id, title, address, count(*) OVER () AS matches
FROM unmatched
UNION ALL
SELECT NULL, NULL, NULL, NULL, 0 WHERE NOT EXISTS (SELECT 1 FROM unmatched)
ORDER BY record_type, title, id, address;

COMMIT;
