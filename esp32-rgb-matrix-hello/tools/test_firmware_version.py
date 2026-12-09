import os
import runpy
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from firmware_version import local_release_base, next_local_label


class FirmwareVersionTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.repo = Path(self.directory.name)
        self.git("init", "-q")
        self.git("config", "user.name", "Test")
        self.git("config", "user.email", "test@example.com")
        self.commit("initial")

    def tearDown(self):
        self.directory.cleanup()

    def git(self, *args):
        return subprocess.run(["git", *args], cwd=self.repo, check=True,
                              capture_output=True, text=True).stdout.strip()

    def commit(self, text):
        (self.repo / "file").write_text(text, encoding="utf-8")
        self.git("add", "file")
        self.git("commit", "-qm", text)

    def test_local_label_uses_nearest_release_ancestor_and_per_base_sequence(self):
        self.git("tag", "firmware-0.18")
        self.commit("new release")
        self.git("tag", "firmware-0.19")
        self.commit("working changes")
        self.assertEqual(local_release_base(self.repo), "0.19")
        self.assertEqual(next_local_label(self.repo, "0.19"), "0.19-t0")
        self.assertEqual(next_local_label(self.repo, "0.19"), "0.19-t1")
        self.assertEqual(next_local_label(self.repo, "0.18"), "0.18-t0")

    def test_unrelated_release_tag_does_not_change_base(self):
        self.git("tag", "firmware-0.18")
        self.git("checkout", "-qb", "other")
        self.commit("other release")
        self.git("tag", "firmware-9.99")
        self.git("checkout", "-q", "-")
        self.assertEqual(local_release_base(self.repo), "0.18")

    def test_missing_tag_fails_instead_of_claiming_zero(self):
        with self.assertRaisesRegex(ValueError, "git fetch --tags"):
            local_release_base(self.repo)

    def test_release_build_keeps_explicit_label_and_integer(self):
        class FakeEnv:
            def __init__(self, project):
                self.project = project
                self.defines = []

            def subst(self, value):
                return str(self.project)

            def Append(self, CPPDEFINES):
                self.defines.extend(CPPDEFINES)

            def StringifyMacro(self, value):
                return value

        env = FakeEnv(self.repo)
        script = Path(__file__).with_name("release_version.py")
        with patch.dict(os.environ, {"PLANE_DISPLAY_RELEASE_VERSION": "19",
                                    "PLANE_DISPLAY_BUILD_LABEL": "0.19"}, clear=True):
            runpy.run_path(str(script), init_globals={"env": env, "Import": lambda _: None})
        self.assertIn(("LED_PLANE_FIRMWARE_VERSION", "19"), env.defines)
        self.assertIn(("LED_PLANE_BUILD_LABEL", "0.19"), env.defines)
        self.assertFalse((self.repo / ".pio").exists())


if __name__ == "__main__":
    unittest.main()
