CREATE TABLE device_diagnostics (
  device_id TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
  diagnostics_json TEXT NOT NULL,
  reported_at INTEGER NOT NULL
);
