PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS robots (
    robot_id TEXT PRIMARY KEY,
    snapshot TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
    task_id TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    robot_id TEXT REFERENCES robots(robot_id),
    assignment_epoch INTEGER,
    goal_uuid TEXT,
    snapshot TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_task_per_robot ON tasks(robot_id)
    WHERE status IN ('ASSIGNED', 'EXECUTING');
CREATE TABLE IF NOT EXISTS station_moves (
    move_id TEXT PRIMARY KEY,
    robot_id TEXT NOT NULL REFERENCES robots(robot_id),
    station_id TEXT NOT NULL REFERENCES reservations(station_id),
    status TEXT NOT NULL,
    snapshot TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_station_move_per_robot ON station_moves(robot_id)
    WHERE status = 'ASSIGNED';
CREATE TABLE IF NOT EXISTS reservations (
    station_id TEXT PRIMARY KEY,
    state TEXT NOT NULL CHECK(state IN ('FREE','RESERVED','OCCUPIED','RELEASING','BLOCKED')),
    reserved_by TEXT REFERENCES robots(robot_id),
    occupied_by TEXT REFERENCES robots(robot_id),
    snapshot TEXT NOT NULL,
    CHECK(reserved_by IS NULL OR occupied_by IS NULL OR reserved_by = occupied_by),
    CHECK(state != 'FREE' OR (reserved_by IS NULL AND occupied_by IS NULL))
);
CREATE TABLE IF NOT EXISTS processed_events (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT NOT NULL UNIQUE,
    outcome TEXT NOT NULL,
    stream TEXT,
    status_seq INTEGER,
    task_id TEXT,
    assignment_epoch INTEGER,
    goal_uuid TEXT
);
CREATE INDEX IF NOT EXISTS event_stream_sequence ON processed_events(stream, status_seq);
CREATE TABLE IF NOT EXISTS outbox_events (
    sequence INTEGER PRIMARY KEY AUTOINCREMENT,
    command_id TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL,
    task_id TEXT NOT NULL,
    assignment_epoch INTEGER NOT NULL,
    goal_uuid TEXT NOT NULL,
    payload TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'PENDING'
        CHECK(state IN ('PENDING','SENDING','RETRY','SENT','SUPERSEDED','HELD_FOR_REVIEW')),
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at REAL NOT NULL DEFAULT 0,
    last_error TEXT
);
CREATE TABLE IF NOT EXISTS task_review_holds (
    task_id TEXT PRIMARY KEY,
    robot_id TEXT NOT NULL,
    assignment_epoch INTEGER NOT NULL,
    goal_uuid TEXT NOT NULL,
    reason TEXT NOT NULL,
    held_at REAL NOT NULL
);
-- Default product has no actuator sender. The explicit native zero test seam
-- only forwards matching committed T2 context; PENDING never means APPLIED.
CREATE TABLE IF NOT EXISTS traffic_state (
    singleton INTEGER PRIMARY KEY CHECK(singleton=1), snapshot TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS traffic_decisions (
    event_id TEXT PRIMARY KEY, payload TEXT NOT NULL, decision TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS traffic_outbox (
    event_id TEXT PRIMARY KEY REFERENCES traffic_decisions(event_id),
    payload TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'PENDING' CHECK(state='PENDING')
);

-- Experimental native zero-only transport replay fence, owned by the same consumer.
CREATE TABLE IF NOT EXISTS traffic_native_receivers (
    robot_id TEXT PRIMARY KEY,
    fm_session TEXT NOT NULL,
    receiver_session TEXT NOT NULL,
    report_seq INTEGER NOT NULL,
    fenced INTEGER NOT NULL DEFAULT 0 CHECK (fenced IN (0,1))
);
-- Display-only route trace of a task attempt for the C5 task detail; never read by FM decisions.
CREATE TABLE IF NOT EXISTS task_traces (
    task_id TEXT NOT NULL,
    assignment_epoch INTEGER NOT NULL,
    seq INTEGER NOT NULL,
    x REAL NOT NULL,
    y REAL NOT NULL,
    loaded INTEGER NOT NULL,
    sample_ns INTEGER NOT NULL,
    PRIMARY KEY (task_id, assignment_epoch, seq)
);
