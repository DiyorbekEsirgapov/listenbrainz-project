-- Run inside the migration runner's transaction. Block writes between preflight and DDL.
LOCK TABLE snapshots, collection_runs, artist_observations IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM snapshots
        GROUP BY source, scope, report_type, source_period_start, source_period_end, source_updated_at
        HAVING count(*) > 1
    ) THEN
        RAISE EXCEPTION '002 blocked: logical snapshot conflicts; run db:inspect' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (
        SELECT 1 FROM snapshots WHERE source_period_start IS NULL OR source_period_end IS NULL
            OR source_updated_at IS NULL OR source_period_end <= source_period_start
    ) THEN
        RAISE EXCEPTION '002 blocked: incomplete or invalid published metadata; run db:inspect' USING ERRCODE = 'P0001';
    END IF;
END;
$$;

ALTER TABLE snapshots
    DROP CONSTRAINT snapshots_report_unique,
    DROP CONSTRAINT snapshots_period_check,
    ALTER COLUMN source_period_start SET NOT NULL,
    ALTER COLUMN source_period_end SET NOT NULL,
    ALTER COLUMN source_updated_at SET NOT NULL,
    ADD CONSTRAINT snapshots_period_check CHECK (source_period_end > source_period_start),
    ADD CONSTRAINT snapshots_report_unique UNIQUE (
        source, scope, report_type, source_period_start, source_period_end, source_updated_at
    );

CREATE FUNCTION reject_snapshot_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Published snapshots are immutable; retain revisions in collection_runs'
        USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER snapshots_immutable
BEFORE UPDATE OR DELETE ON snapshots
FOR EACH ROW EXECUTE FUNCTION reject_snapshot_mutation();

ALTER TABLE collection_runs
    ADD COLUMN outcome text,
    ADD COLUMN response_sha256 bytea,
    ADD COLUMN raw_response_path text,
    ADD COLUMN http_status smallint,
    ADD COLUMN response_payload jsonb;

-- Do not guess the historical outcome of an old completed run. Lifecycle and links survive.
UPDATE collection_runs SET outcome = 'legacy_unclassified' WHERE status <> 'running';

ALTER TABLE collection_runs
    DROP CONSTRAINT collection_runs_state_check,
    ADD CONSTRAINT collection_runs_response_hash_check CHECK (
        response_sha256 IS NULL OR octet_length(response_sha256) = 32
    ),
    ADD CONSTRAINT collection_runs_http_status_check CHECK (
        http_status IS NULL OR http_status BETWEEN 100 AND 599
    ),
    -- Local paths only, beneath an ignored directory: no URLs, queries, credentials or traversal.
    ADD CONSTRAINT collection_runs_raw_path_check CHECK (
        raw_response_path IS NULL OR (
            raw_response_path ~ '^responses/[A-Za-z0-9_-][A-Za-z0-9_./-]*[A-Za-z0-9_.-]$'
            AND raw_response_path !~ '(^|/)\.\.?(/|$)'
            AND raw_response_path !~ '//'
        )
    ),
    ADD CONSTRAINT collection_runs_state_check CHECK (
        (status = 'running' AND outcome IS NULL AND finished_at IS NULL
            AND snapshot_id IS NULL AND error_code IS NULL)
        OR (status = 'succeeded' AND outcome IS NOT NULL AND finished_at IS NOT NULL AND error_code IS NULL
            AND (
                (outcome IN ('new_snapshot', 'repeated_snapshot', 'revision_detected')
                    AND snapshot_id IS NOT NULL AND response_sha256 IS NOT NULL)
                OR outcome IN ('stale_response', 'previous_period')
                OR (outcome = 'legacy_unclassified' AND snapshot_id IS NOT NULL)
            ))
        OR (status = 'failed' AND outcome IS NOT NULL AND finished_at IS NOT NULL
            AND snapshot_id IS NULL AND error_code IS NOT NULL
            AND outcome IN ('invalid_response', 'request_failed', 'legacy_unclassified'))
    ),
    ADD CONSTRAINT collection_runs_revision_evidence_check CHECK (
        outcome IS DISTINCT FROM 'revision_detected'
        OR (response_payload IS NOT NULL OR raw_response_path IS NOT NULL)
    );

CREATE FUNCTION check_collection_response() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    published_hash bytea;
BEGIN
    IF NEW.response_payload IS NOT NULL THEN
        NEW.response_sha256 := sha256(convert_to(NEW.response_payload::text, 'UTF8'));
    END IF;
    IF NEW.outcome IN ('new_snapshot', 'repeated_snapshot', 'revision_detected')
        AND NEW.snapshot_id IS NOT NULL AND NEW.response_sha256 IS NOT NULL THEN
        SELECT payload_sha256 INTO published_hash FROM snapshots WHERE snapshot_id = NEW.snapshot_id;
        -- A missing reference is handled by the existing foreign key.
        IF published_hash IS NOT NULL AND (
            (NEW.outcome = 'revision_detected' AND NEW.response_sha256 = published_hash)
            OR (NEW.outcome IN ('new_snapshot', 'repeated_snapshot') AND NEW.response_sha256 <> published_hash)
        ) THEN
            RAISE EXCEPTION 'Response hash does not match the declared collection outcome'
                USING ERRCODE = '23514';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER collection_runs_response_check
BEFORE INSERT OR UPDATE ON collection_runs
FOR EACH ROW EXECUTE FUNCTION check_collection_response();

COMMENT ON COLUMN snapshots.source_period_end IS
    'Source reporting boundary (to_ts), not an exact latest included event timestamp.';
COMMENT ON COLUMN artist_observations.position IS
    'Source list position, not competition rank. Duplicate non-null MBIDs are diagnostic evidence.';
COMMENT ON COLUMN collection_runs.outcome IS
    'Classification separate from lifecycle. legacy_unclassified is reserved for migration backfill.';
