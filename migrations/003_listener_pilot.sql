-- Feasibility only. No FK or write path into the assessed public tables.
CREATE SCHEMA pilot_private;
REVOKE ALL ON SCHEMA pilot_private FROM PUBLIC;

CREATE TABLE pilot_private.pilots (
    pilot_id uuid PRIMARY KEY,
    purpose text NOT NULL DEFAULT 'feasibility_only' CHECK (purpose = 'feasibility_only'),
    cohort_version text NOT NULL CHECK (btrim(cohort_version) <> ''),
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL,
    config jsonb NOT NULL CHECK (jsonb_typeof(config) = 'object'),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    next_request_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    stop_requested boolean NOT NULL DEFAULT false,
    worker_pid integer,
    heartbeat_at timestamptz,
    finished_at timestamptz,
    CHECK (ends_at = starts_at + interval '24 hours'),
    CHECK (finished_at IS NULL OR finished_at >= ends_at)
);

CREATE TABLE pilot_private.accounts (
    pilot_id uuid NOT NULL REFERENCES pilot_private.pilots ON DELETE RESTRICT,
    account_id uuid NOT NULL,
    pseudonym text NOT NULL CHECK (pseudonym ~ '^P[0-9]{2}$'),
    username text NOT NULL CHECK (btrim(username) <> ''),
    next_slot integer NOT NULL DEFAULT 0 CHECK (next_slot BETWEEN 0 AND 49),
    covered_until timestamptz,
    PRIMARY KEY (pilot_id, account_id),
    UNIQUE (pilot_id, pseudonym),
    UNIQUE (pilot_id, username)
);

CREATE TABLE pilot_private.polls (
    poll_id uuid PRIMARY KEY,
    pilot_id uuid NOT NULL,
    account_id uuid NOT NULL,
    slot integer NOT NULL CHECK (slot BETWEEN 0 AND 48),
    window_start timestamptz NOT NULL,
    window_end timestamptz NOT NULL,
    started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    finished_at timestamptz,
    recovered_at timestamptz,
    status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','complete','uncertain','failed','missed')),
    cursor jsonb NOT NULL,
    pages integer NOT NULL DEFAULT 0 CHECK (pages >= 0),
    new_events integer NOT NULL DEFAULT 0 CHECK (new_events >= 0),
    quiet boolean NOT NULL DEFAULT false,
    gap_reason text,
    FOREIGN KEY (pilot_id,account_id) REFERENCES pilot_private.accounts ON DELETE RESTRICT,
    UNIQUE (pilot_id,account_id,slot),
    UNIQUE (poll_id,pilot_id,account_id),
    CHECK (window_end >= window_start),
    CHECK (finished_at IS NULL OR finished_at >= started_at),
    CHECK (NOT quiet OR (status='complete' AND new_events=0)),
    CHECK ((status='running' AND finished_at IS NULL) OR (status<>'running' AND finished_at IS NOT NULL))
);

CREATE TABLE pilot_private.requests (
    request_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    pilot_id uuid NOT NULL,
    account_id uuid NOT NULL,
    poll_id uuid NOT NULL,
    page integer NOT NULL CHECK (page >= 0),
    attempt integer NOT NULL CHECK (attempt BETWEEN 1 AND 3),
    endpoint text NOT NULL,
    parameters jsonb NOT NULL CHECK (jsonb_typeof(parameters)='object'),
    started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    finished_at timestamptz,
    status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','validated','failed','invalid','interrupted')),
    http_status smallint CHECK (http_status BETWEEN 100 AND 599),
    error_code text,
    response_payload jsonb,
    response_sha256 bytea CHECK (octet_length(response_sha256)=32),
    response_headers jsonb NOT NULL DEFAULT '{}',
    returned_events integer,
    FOREIGN KEY (poll_id,pilot_id,account_id) REFERENCES pilot_private.polls(poll_id,pilot_id,account_id),
    UNIQUE (poll_id,page,attempt),
    UNIQUE (request_id,pilot_id,account_id),
    CHECK (finished_at IS NULL OR finished_at>=started_at),
    CHECK ((status='running' AND finished_at IS NULL) OR (status<>'running' AND finished_at IS NOT NULL))
);

CREATE TABLE pilot_private.events (
    event_id uuid PRIMARY KEY,
    pilot_id uuid NOT NULL,
    account_id uuid NOT NULL,
    identity_data jsonb NOT NULL,
    event_key bytea NOT NULL CHECK (octet_length(event_key)=32),
    listened_at bigint NOT NULL CHECK (listened_at>0),
    first_retrieved_at timestamptz NOT NULL,
    last_retrieved_at timestamptz NOT NULL,
    recording_msid uuid,
    recording_mbid uuid,
    artist_credit text NOT NULL CHECK (btrim(artist_credit)<>''),
    track_name text NOT NULL CHECK (btrim(track_name)<>''),
    artist_mbids uuid[] NOT NULL,
    mapped_artist_mbids uuid[] NOT NULL,
    submitted_artist_mbids uuid[] NOT NULL,
    artist_id_source text NOT NULL CHECK (artist_id_source IN ('mapped','submitted','unresolved')),
    first_payload jsonb NOT NULL,
    first_payload_sha256 bytea NOT NULL CHECK (octet_length(first_payload_sha256)=32),
    ambiguity_flags text[] NOT NULL DEFAULT '{}',
    FOREIGN KEY (pilot_id,account_id) REFERENCES pilot_private.accounts,
    UNIQUE (pilot_id,account_id,event_key),
    UNIQUE (event_id,pilot_id,account_id),
    CHECK (last_retrieved_at>=first_retrieved_at)
);

CREATE TABLE pilot_private.sightings (
    request_id bigint NOT NULL,
    pilot_id uuid NOT NULL,
    account_id uuid NOT NULL,
    ordinal integer NOT NULL CHECK (ordinal>=0),
    event_id uuid NOT NULL,
    payload_sha256 bytea NOT NULL CHECK (octet_length(payload_sha256)=32),
    was_new boolean NOT NULL,
    PRIMARY KEY (request_id,ordinal),
    FOREIGN KEY (request_id,pilot_id,account_id) REFERENCES pilot_private.requests(request_id,pilot_id,account_id),
    FOREIGN KEY (event_id,pilot_id,account_id) REFERENCES pilot_private.events(event_id,pilot_id,account_id)
);
CREATE INDEX pilot_events_time_idx ON pilot_private.events(pilot_id,listened_at);
CREATE INDEX pilot_sightings_event_idx ON pilot_private.sightings(event_id);

CREATE FUNCTION pilot_private.response_hash() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.response_sha256 := CASE WHEN NEW.response_payload IS NULL THEN NULL
        ELSE sha256(convert_to(NEW.response_payload::text,'UTF8')) END;
    RETURN NEW;
END;
$$;
CREATE TRIGGER pilot_response_hash BEFORE INSERT OR UPDATE ON pilot_private.requests
FOR EACH ROW EXECUTE FUNCTION pilot_private.response_hash();

CREATE FUNCTION pilot_private.event_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p pilot_private.pilots%ROWTYPE;
BEGIN
    SELECT * INTO STRICT p FROM pilot_private.pilots WHERE pilot_id=NEW.pilot_id;
    IF to_timestamp(NEW.listened_at)<p.starts_at OR to_timestamp(NEW.listened_at)>=p.ends_at THEN
        RAISE EXCEPTION 'Event outside feasibility window' USING ERRCODE='23514';
    END IF;
    NEW.identity_data := NEW.identity_data || jsonb_build_object('listened_at',NEW.listened_at);
    NEW.event_key := sha256(convert_to(NEW.identity_data::text,'UTF8'));
    NEW.first_payload_sha256 := sha256(convert_to(NEW.first_payload::text,'UTF8'));
    RETURN NEW;
END;
$$;
CREATE TRIGGER pilot_event_rules BEFORE INSERT OR UPDATE ON pilot_private.events
FOR EACH ROW EXECUTE FUNCTION pilot_private.event_rules();

CREATE FUNCTION pilot_private.fixed_window() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF (NEW.starts_at,NEW.ends_at,NEW.cohort_version,NEW.config) IS DISTINCT FROM
       (OLD.starts_at,OLD.ends_at,OLD.cohort_version,OLD.config) THEN
        RAISE EXCEPTION 'Pilot window and configuration are fixed; resume the existing pilot' USING ERRCODE='55000';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER pilot_fixed_window BEFORE UPDATE ON pilot_private.pilots
FOR EACH ROW EXECUTE FUNCTION pilot_private.fixed_window();

REVOKE ALL ON ALL TABLES IN SCHEMA pilot_private FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA pilot_private FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA pilot_private FROM PUBLIC;
COMMENT ON SCHEMA pilot_private IS 'Private feasibility pilot only: usernames and identifiable evidence; never assessed data or public exports.';
