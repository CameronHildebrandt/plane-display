-- Keep deployment history intact while removing retired builds from the picker.
ALTER TABLE firmware_builds ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
UPDATE firmware_builds SET hidden = 1
WHERE label IN ('0.14', '0.15', '0.16', '0.17')
  AND NOT EXISTS (
    SELECT 1 FROM firmware_deployments selected
    WHERE selected.build_label = firmware_builds.label
      AND selected.id = (SELECT MAX(history.id) FROM firmware_deployments history WHERE history.device_id = selected.device_id)
  );
