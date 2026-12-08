import importlib.util
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

spec = importlib.util.spec_from_file_location("provision_board", Path(__file__).with_name("provision_board.py"))
provision = importlib.util.module_from_spec(spec)
spec.loader.exec_module(provision)


class ProvisionSafetyTests(unittest.TestCase):
    def test_rejects_test_versions(self):
        with self.assertRaises(ValueError):
            provision.create_state("0.14-t1", "Display", 43.676111, -79.630556, 50, "00:11:22:33:44:55")

    def test_nonblank_board_is_never_registered_or_flashed(self):
        def fake_chip(port, *args, **kwargs):
            self.assertEqual(args[0], "verify-flash")
            self.assertEqual(Path(args[-1]).read_bytes(), b"\xff" * provision.NVS_SIZE)
            raise subprocess.CalledProcessError(1, "verify-flash")

        args = ["provision_board.py", "--version", "0.14"]
        with mock.patch.object(sys, "argv", args), \
             mock.patch.object(provision, "ensure_build_tools"), \
             mock.patch.object(provision, "assert_partition_layout"), \
             mock.patch.object(provision, "board_port", return_value="fake-port"), \
             mock.patch.object(provision, "board_mac", return_value="00:11:22:33:44:55"), \
             mock.patch.object(provision, "chip_command", side_effect=fake_chip) as chip, \
             mock.patch.object(provision, "database") as database:
            with self.assertRaisesRegex(RuntimeError, "not verified blank"):
                provision.main()
            database.assert_not_called()
            self.assertEqual(chip.call_count, 1)

    def test_unexpected_partition_table_is_rejected(self):
        with tempfile.NamedTemporaryFile() as file:
            file.write(b"\xff" * 128)
            file.flush()
            with self.assertRaisesRegex(RuntimeError, "partition layout"):
                provision.assert_partition_layout(Path(file.name))


if __name__ == "__main__":
    unittest.main()
