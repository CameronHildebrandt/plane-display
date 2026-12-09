import tempfile
import unittest
from pathlib import Path

from PIL import Image
from png_to_aircraft_sprites import read_mask


class AircraftSpriteLightTests(unittest.TestCase):
    def test_solid_white_markers_are_preserved_without_dithering(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "lights.png"
            image = Image.new("RGBA", (33, 33), (0, 0, 0, 255))
            image.putpixel((1, 32), (170, 170, 170, 255))
            image.putpixel((2, 32), (171, 171, 171, 255))
            image.putpixel((3, 32), (85, 85, 85, 255))
            image.save(path)
            _, body, _, _, _, lights = read_mask(path)
            self.assertEqual(lights[3][32], (1 << 31) | (1 << 30))
            self.assertEqual(lights[2][32], 1 << 29)
            self.assertEqual(body[32], 0)

    def test_twin_prop_tail_light_is_a_solid_white_marker(self):
        path = Path(__file__).resolve().parent.parent / "assets/aircraft-sprites/twin_engine_prop.png"
        _, body, _, _, _, lights = read_mask(path)
        tail_bit = 1 << (32 - 16)
        self.assertTrue(lights[3][32] & tail_bit)
        self.assertFalse(body[32] & tail_bit)


if __name__ == "__main__":
    unittest.main()
