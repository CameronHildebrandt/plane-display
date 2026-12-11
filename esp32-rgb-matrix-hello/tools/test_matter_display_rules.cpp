#include "../include/matter_display_rules.h"
#include <assert.h>
using namespace DisplayMatterRules;
int main() {
  static_assert(panelBrightness(0) == 0 && panelBrightness(254) == 255, "physical range");
  for (unsigned level = 1; level <= 254; ++level) assert(panelBrightness(level) > panelBrightness(level - 1));
  static_assert(!validSetupPin(12345678) && !validSetupPin(20202021) &&
                !validSetupPin(87654321) && !validSetupPin(99999999), "reserved PINs");
  for (unsigned i=0; i<10; ++i) assert(!validSetupPin(i*11111111U));
  assert(validSetupPin(86724102));
  // Sensirion CRC reference vector BE EF -> 92.
  uint8_t bytes[6] = {0xbe, 0xef, 0x92, 0x80, 0x00, 0};
  bytes[5] = crc8(bytes + 3);
  Reading r = decodeShtc3(bytes);
  assert(r.valid && r.humidity == 5000 && r.temperature == 8552);
  bytes[2] ^= 1;
  assert(!decodeShtc3(bytes).valid);
  bytes[2] ^= 1; bytes[5] ^= 1;
  assert(!decodeShtc3(bytes).valid);
}
