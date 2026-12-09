#include "../include/aircraft_strobe.h"
#include <cassert>

int main() {
  uint64_t rows[33] = {};
  const uint64_t first = 1ULL << 30;
  const uint64_t second = 1ULL << 20;
  rows[4] = first;
  assert(aircraftStrobeCount(rows, 33) == 1);
  for (unsigned frame = 0; frame < 120; ++frame) {
    const int active = aircraftStrobeActiveIndex(1, frame);
    assert(aircraftStrobeIsBright(rows, 33, 4, first, active) == (frame % 60 < 8));
  }
  rows[4] |= second;
  rows[18] = 1ULL << 15;
  assert(aircraftStrobeCount(rows, 33) == 3);
  for (unsigned frame = 0; frame < 120; ++frame) {
    const unsigned phase = frame % 60;
    const int active = aircraftStrobeActiveIndex(3, frame);
    for (int light = 0; light < 3; ++light) {
      const unsigned start = 8 * light;
      const bool expected = phase >= start && phase < start + 8;
      const uint8_t row = light == 2 ? 18 : 4;
      const uint64_t bit = light == 0 ? first : light == 1 ? second : rows[18];
      assert(aircraftStrobeIsBright(rows, 33, row, bit, active) == expected);
    }
  }
  assert(aircraftStrobeActiveIndex(0, 8) == -1);
  // A crowded sprite extends its cycle so every light gets its full slot.
  assert(aircraftStrobeActiveIndex(8, 63) == 7);
  assert(aircraftStrobeActiveIndex(8, 64) == 0);
  return 0;
}
