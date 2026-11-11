-- Source times describe the report; collection times describe our own activity.
CREATE TABLE artists (
    artist_mbid uuid PRIMARY KEY,
    name text NOT NULL CHECK (btrim(name) <> '')
);

CREATE TABLE snapshots (
    snapshot_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source text NOT NULL CHECK (btrim(source) <> ''),
    scope text NOT NULL CHECK (btrim(scope) <> ''),
    report_type text NOT NULL CHECK (btrim(report_type) <> ''),
    source_period_start timestamptz,
    source_period_end timestamptz,
    source_updated_at timestamptz,
    first_collected_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    payload_sha256 bytea NOT NULL CHECK (octet_length(payload_sha256) = 32),
    CONSTRAINT snapshots_period_check CHECK (
        (source_period_start IS NULL AND source_period_end IS NULL)
        OR (source_period_start IS NOT NULL AND source_period_end IS NOT NULL
            AND source_period_end >= source_period_start)
    ),
    CONSTRAINT snapshots_report_unique UNIQUE NULLS NOT DISTINCT (
        source, scope, report_type, source_period_start, source_period_end,
        source_updated_at, payload_sha256
    ),
    -- Supports a composite FK preventing a run from linking to a different report.
    CONSTRAINT snapshots_context_unique UNIQUE (snapshot_id, source, scope, report_type)
);

-- Compute in the database: callers cannot bypass deduplication by inventing a hash.
CREATE FUNCTION set_snapshot_payload_sha256() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    NEW.payload_sha256 := sha256(convert_to(NEW.payload::text, 'UTF8'));
    RETURN NEW;
END;
$$;

CREATE TRIGGER snapshots_payload_hash
BEFORE INSERT OR UPDATE ON snapshots
FOR EACH ROW EXECUTE FUNCTION set_snapshot_payload_sha256();

CREATE TABLE artist_observations (
    observation_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    snapshot_id bigint NOT NULL REFERENCES snapshots(snapshot_id) ON DELETE RESTRICT,
    position integer NOT NULL CHECK (position > 0),
    reported_artist_name text NOT NULL CHECK (btrim(reported_artist_name) <> ''),
    artist_mbid uuid REFERENCES artists(artist_mbid) ON DELETE RESTRICT,
    listen_count bigint NOT NULL CHECK (listen_count >= 0),
    CONSTRAINT artist_observations_position_unique UNIQUE (snapshot_id, position)
);

CREATE INDEX artist_observations_artist_idx ON artist_observations(artist_mbid);

CREATE TABLE collection_runs (
    run_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source text NOT NULL CHECK (btrim(source) <> ''),
    scope text NOT NULL CHECK (btrim(scope) <> ''),
    report_type text NOT NULL CHECK (btrim(report_type) <> ''),
    started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    finished_at timestamptz,
    status text NOT NULL DEFAULT 'running',
    snapshot_id bigint,
    error_code text CHECK (btrim(error_code) <> ''),
    CONSTRAINT collection_runs_snapshot_fk FOREIGN KEY (snapshot_id, source, scope, report_type)
        REFERENCES snapshots(snapshot_id, source, scope, report_type) ON DELETE RESTRICT,
    CONSTRAINT collection_runs_time_check CHECK (finished_at >= started_at),
    CONSTRAINT collection_runs_state_check CHECK (
        (status = 'running' AND finished_at IS NULL AND snapshot_id IS NULL AND error_code IS NULL)
        OR (status = 'succeeded' AND finished_at IS NOT NULL AND snapshot_id IS NOT NULL AND error_code IS NULL)
        OR (status = 'failed' AND finished_at IS NOT NULL AND snapshot_id IS NULL AND error_code IS NOT NULL)
    )
);

CREATE INDEX collection_runs_snapshot_idx ON collection_runs(snapshot_id);
