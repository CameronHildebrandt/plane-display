#pragma once
#include <stdint.h>

namespace DisplayMatterRules {
constexpr uint8_t panelBrightness(uint8_t level) {
  return level >= 254 ? 255 : static_cast<uint8_t>((uint16_t(level) * 255 + 127) / 254);
}

constexpr bool validSetupPin(uint32_t pin) {
  // CHIP forbids repeated digits and both ordered sequences. Also refuse the
  // shared development PIN even though it is a legal Matter setup code.
  return pin >= 1 && pin <= 99999998 && pin % 11111111 != 0 &&
         pin != 12345678 && pin != 87654321 && pin != 20202021;
}

struct Reading { bool valid; int16_t temperature; uint16_t humidity; };

inline uint8_t crc8(const uint8_t* bytes) {
  uint8_t crc = 0xff;
  for (unsigned i = 0; i < 2; ++i) {
    crc ^= bytes[i];
    for (unsigned bit = 0; bit < 8; ++bit) crc = (crc & 0x80) ? (crc << 1) ^ 0x31 : crc << 1;
  }
  return crc;
}

inline Reading decodeShtc3(const uint8_t bytes[6]) {
  if (crc8(bytes) != bytes[2] || crc8(bytes + 3) != bytes[5]) return {};
  const uint32_t t = (uint32_t(bytes[0]) << 8) | bytes[1];
  const uint32_t h = (uint32_t(bytes[3]) << 8) | bytes[4];
  return {true, static_cast<int16_t>(static_cast<int32_t>((t * 17500 + 32768) >> 16) - 4500),
          static_cast<uint16_t>((h * 10000 + 32768) >> 16)};
}
}
