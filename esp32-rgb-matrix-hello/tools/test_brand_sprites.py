import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("brand_generator", ROOT / "tools/generate_brand_sprites.py")
generator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(generator)


class BrandSpriteTests(unittest.TestCase):
    def test_catalog_and_sprites_regenerate_exactly(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            generator.compile_catalog(ROOT / "assets/brand-sprites.json", ROOT / "assets/brand-sprites", directory / "sprites", directory / "registry.h")
            self.assertEqual((directory / "registry.h").read_bytes(), (ROOT / "include/brand_sprites.h").read_bytes())
            for file in (directory / "sprites").glob("*.h"):
                self.assertEqual(file.read_bytes(), (ROOT / "include/brand-sprites" / file.name).read_bytes(), file.name)

    def test_generated_lookup_preserves_aliases_overrides_and_unknowns(self):
        compiler = shutil.which("c++")
        if not compiler:
            self.skipTest("A C++ compiler is required")
        source = r'''
          #define PROGMEM
          #include "brand_resolver.h"
          #include <cassert>
          #include <cstring>
          int main() {
            auto westjet = resolveBrand("WJA", "WJA1164", "C-TEST");
            auto encore = resolveBrand("WEN", "WEN1", "");
            assert(westjet && strcmp(westjet->fullName, "WestJet") == 0);
            assert(encore && strcmp(encore->fullName, "WestJet Encore") == 0);
            assert(westjet->sprite == encore->sprite);
            assert(strcmp(resolveBrand("", "WS1", "")->code, "WJA") == 0);
            assert(strcmp(resolveBrand("WEN", "WS1", "")->code, "WEN") == 0);
            assert(strcmp(resolveBrand("", "ACA1", "")->code, "ACA") == 0);
            assert(strcmp(resolveBrand("CWA", "WJA1164", "")->code, "WJA") == 0);
            assert(strcmp(resolveBrand("JZA", "", "")->code, "JZA") == 0);
            assert(strcmp(resolveBrand("CWA", "CWA1", "C-GLUP")->code, "AHS") == 0);
            assert(strcmp(resolveBrand("CWA", "CGLUN", "")->code, "AHS") == 0);
            assert(strcmp(resolveBrand("", "CFC3422", "330004")->code, "CFC") == 0);
            assert(strcmp(resolveBrand("", "STAR1", "")->code, "STA") == 0);
            assert(strcmp(resolveBrand("", "RCH1", "")->code, "USM") == 0);
            assert(resolveBrand("", "UNKNOWN1", "") == nullptr);
          }
        '''
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            (path / "test.cpp").write_text(source)
            subprocess.run([compiler, "-std=c++17", "-I", str(ROOT / "include"), str(path / "test.cpp"), "-o", str(path / "test")], check=True)
            subprocess.run([str(path / "test")], check=True)

    def test_rejects_ambiguous_codes_and_accepts_full_color_alpha(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            sprite_dir = directory / "sprites"
            sprite_dir.mkdir()
            # Over 256 distinct RGBA colours exercises the full-colour format.
            im = Image.new("RGBA", (32, 32))
            im.putdata([(n % 256, n // 256, 42, n % 256) for n in range(1024)])
            im.save(sprite_dir / "test.png")
            mapping = directory / "brands.json"
            brands = {"AAA": {"fullName": "Example", "brandColor": "#123456", "logo": "test.png"}}
            mapping.write_text(json.dumps(brands))
            generator.compile_catalog(mapping, sprite_dir, directory / "out", directory / "registry.h")
            output = (directory / "out/test.h").read_text()
            self.assertIn("false, nullptr", output)
            self.assertIn("0, 0, 42, 0, 1, 0, 42, 1", output)
            brands["BBB"] = {"fullName": "Other", "brandColor": "#123456", "logo": "test.png", "aliases": ["AAA"]}
            mapping.write_text(json.dumps(brands))
            with self.assertRaisesRegex(ValueError, "Duplicate brand alias"):
                generator.compile_catalog(mapping, sprite_dir, directory / "out", directory / "registry.h")


if __name__ == "__main__":
    unittest.main()
