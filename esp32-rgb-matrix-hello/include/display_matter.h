#pragma once
#include <Arduino.h>

namespace DisplayMatter {
enum class SetupStatus { Ready, Connecting, Closed, Confirmed, Unavailable };
// Only used on the static provisioning page.
SetupStatus setupStatus();
bool openSetupWindow();
// Called once, on a static boot/setup screen after the matrix allocation.
bool begin(bool pairing, const char* name, const char* serial, uint32_t pin, uint16_t discriminator);
String onboardingUrl();
bool commissioned();
bool wifiConnected();
bool controllerConnected();
// Only these mailbox operations are used by the renderer after startup.
void setQuiet(bool quiet);
bool takeLight(bool& on, uint8_t& physicalBrightness);
void requestFullBrightness();
#ifdef LED_PLANE_TIMING_BENCH
bool exerciseLight(bool on, uint8_t level);
#endif
}
