#include "../include/provisioning_mode.h"
#include <assert.h>
#include <initializer_list>

using namespace provisioning;
static_assert(bootMode(true, false, false, false) == Mode::Matter, "first boot");
static_assert(bootMode(true, false, false, true) == Mode::Wifi, "alternative setup");
static_assert(bootMode(true, true, false, true) == Mode::Flight, "portal connected");
static_assert(bootMode(true, false, true, true) == Mode::Flight, "paired, router offline");
static_assert(bootMode(false, false, false, false) == Mode::Wifi, "legacy build");
int main() {
  ShortPress b;
  assert(!b.update(true, 10)); assert(!b.update(false, 15));
  assert(!b.update(false, 100)); // bounce
  assert(!b.update(true, 200)); assert(!b.update(true, 240));
  assert(!b.update(false, 280)); assert(b.update(false, 320));
  assert(!b.pairingGesture());
  assert(!b.update(false, 400)); // single release event
  assert(!b.update(true, 500)); assert(!b.update(true, 540));
  assert(!b.update(true, 5700)); assert(!b.update(false, 5800)); assert(!b.update(false, 5840));
  assert(!b.update(true, 6000)); assert(!b.update(true, 6032));
  assert(!b.update(false, 8500)); assert(b.update(false, 8531)); assert(b.pairingGesture());

  // Releasing a millisecond early stays cancelled through the debounce window.
  for (uint32_t start : {10000u, UINT32_MAX - 12000u}) {
    ShortPress hold;
    hold.update(true, start);
    hold.update(true, start + 30);
    assert(hold.heldMillis(start + 9999) < ShortPress::warnAt);
    assert(hold.heldMillis(start + 10000) == ShortPress::warnAt);
    hold.update(false, start + 14999);
    assert(hold.heldMillis(start + 15001) < ShortPress::resetAt);
    assert(!hold.update(false, start + 15030) && !hold.pressed());
    hold.update(true, start + 16000);
    hold.update(true, start + 16030);
    assert(hold.heldMillis(start + 31000) == ShortPress::resetAt);
    hold.update(false, start + 31000);
    assert(hold.heldMillis(start + 31020) == ShortPress::resetAt);
    assert(!hold.update(false, start + 31031));
  }
}
