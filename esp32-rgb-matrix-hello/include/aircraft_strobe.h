#pragma once

#include <stdint.h>

// A frame is 25 ms. Each marked pixel flashes for 200 ms, starting 200 ms
// after the previous pixel, in a 1.5 second cycle. For more than seven
// lights, extend the cycle just enough to avoid overlapping flashes.
inline unsigned aircraftStrobeCount(const uint64_t* rows, uint8_t rowCount) {
  unsigned count = 0;
  for (uint8_t row = 0; row < rowCount; ++row) count += __builtin_popcountll(rows[row]);
  return count;
}

inline int aircraftStrobeActiveIndex(unsigned count, unsigned long frame) {
  if (!count) return -1;
  const unsigned cycle = count * 8 > 60 ? count * 8 : 60;
  const unsigned phase = frame % cycle;
  return phase < count * 8 ? static_cast<int>(phase / 8) : -1;
}

inline bool aircraftStrobeIsBright(const uint64_t* rows, uint8_t rowCount,
                                   uint8_t y, uint64_t bit, int activeIndex) {
  if (activeIndex < 0) return false;
  unsigned ordinal = 0;
  for (uint8_t row = 0; row <= y && row < rowCount; ++row) {
    const uint64_t mask = rows[row];
    if (row < y) ordinal += __builtin_popcountll(mask);
    else if (row == y) ordinal += __builtin_popcountll(mask & ~(bit | (bit - 1)));
  }
  return ordinal == static_cast<unsigned>(activeIndex);
}
