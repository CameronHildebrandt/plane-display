import sqlite3
import unittest
from pathlib import Path

MIGRATIONS = Path(__file__).resolve().parents[1] / "migrations"


class RetiredFirmwareMigrationTests(unittest.TestCase):
    def test_hides_only_unselected_versions_without_erasing_history(self):
        db = sqlite3.connect(":memory:")
        db.executescript("CREATE TABLE devices (id TEXT PRIMARY KEY);")
        db.executescript((MIGRATIONS / "0016_firmware_catalog.sql").read_text())
        db.executemany("INSERT INTO devices VALUES (?)", [("one",), ("two",)])
        for version in (14, 15, 16, 17, 18):
            db.execute("INSERT INTO firmware_builds VALUES (?, ?, ?, ?, ?, ?)", (f"0.{version}", version, "url", "sha", "commit", 0))
        db.execute("INSERT INTO firmware_deployments (device_id,build_label,created_at) VALUES ('one','0.16',1)")
        db.execute("INSERT INTO firmware_deployments (device_id,build_label,created_at) VALUES ('one','0.18',2)")
        db.execute("INSERT INTO firmware_deployments (device_id,build_label,created_at) VALUES ('two','0.15',3)")
        db.executescript((MIGRATIONS / "0017_hide_retired_firmware.sql").read_text())
        visible = {row[0] for row in db.execute("SELECT label FROM firmware_builds WHERE hidden=0")}
        self.assertEqual(visible, {"0.15", "0.18"})  # A currently selected version is protected.
        self.assertEqual(db.execute("SELECT COUNT(*) FROM firmware_deployments").fetchone()[0], 3)


if __name__ == "__main__":
    unittest.main()
