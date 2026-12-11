#pragma once
#include <stdint.h>

namespace provisioning {
enum class Mode { Flight, Matter, Wifi };

constexpr Mode bootMode(bool matterEnabled, bool savedWifi, bool savedFabric, bool preferPortal) {
  return savedWifi || savedFabric ? Mode::Flight :
         matterEnabled && !preferPortal ? Mode::Matter : Mode::Wifi;
}

// Confirm a short gesture on release. GPIO0 is a boot strap: restarting with
// the switch still down can put a board in the ROM loader. A held switch is
// reserved for a separate deliberate reset gesture and never changes pages.
class ShortPress {
 public:
  bool update(bool down, uint32_t now) {
    if (down != raw_) {
      raw_ = down;
      rawSince_ = now;
    }
    if (raw_ == stable_ || now - rawSince_ < 30) return false;
    stable_ = raw_;
    if (stable_) {
      downSince_ = rawSince_;
      return false;
    }
    held_ = rawSince_ - downSince_;
    return held_ < 5000;
  }
  // Freeze the duration at the first release edge during debounce, so a
  // release just before the deadline cannot accidentally confirm a reset.
  uint32_t heldMillis(uint32_t now) const {
    return stable_ ? (raw_ ? now : rawSince_) - downSince_ : 0;
  }
  bool pressed() const { return stable_; }
  static constexpr uint32_t warnAt = 10000, resetAt = 15000;
  bool pairingGesture() const { return held_ >= 2000 && held_ < 5000; }
 private:
  uint32_t held_ = 0;
  bool raw_ = false;
  bool stable_ = false;
  uint32_t rawSince_ = 0;
  uint32_t downSince_ = 0;
};
}
