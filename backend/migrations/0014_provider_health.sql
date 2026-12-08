-- Hourly aggregate outcomes only; no aircraft positions or request details.
CREATE TABLE provider_health_hourly (
  hour INTEGER NOT NULL,
  provider TEXT NOT NULL,
  outcome TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (hour, provider, outcome)
);
