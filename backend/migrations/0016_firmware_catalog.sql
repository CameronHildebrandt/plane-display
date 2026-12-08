CREATE TABLE firmware_builds (
  label TEXT PRIMARY KEY,
  version INTEGER NOT NULL UNIQUE,
  url TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  commit_sha TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE firmware_deployments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  build_label TEXT NOT NULL REFERENCES firmware_builds(label),
  created_at INTEGER NOT NULL
);
CREATE INDEX firmware_deployments_device ON firmware_deployments(device_id, id DESC);
