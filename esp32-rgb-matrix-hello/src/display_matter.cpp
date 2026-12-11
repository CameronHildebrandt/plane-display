#include "display_matter.h"
#include "matter_display_rules.h"

#if LED_PLANE_ENABLE_MATTER
#include <Matter.h>
#include <Wire.h>
#include <mbedtls/platform.h>
#include <esp_heap_caps.h>
#include <atomic>
#include <platform/CommissionableDataProvider.h>
#include <app/server/Server.h>

namespace DisplayMatter {
namespace {
using namespace chip::app::Clusters;
using DisplayMatterRules::Reading;
MatterDimmableLight light;
MatterTemperatureSensor temperature;
MatterHumiditySensor humidity;
std::atomic<bool> paired{false}, station{false}, controller{false}, quiet{false};
bool acceptCommands = false;  // CHIP lock only
bool operational = false;    // immutable once worker starts
bool active = false;         // boot/renderer only
chip::FabricIndex completedFabric = chip::kUndefinedFabricIndex;  // CHIP lock only
bool pairingSession = false; // CHIP lock only
TaskHandle_t worker = nullptr;
constexpr unsigned kFull = 0x100u | 255u;
std::atomic<unsigned> desired{kFull};
unsigned lastApplied = kFull;  // renderer only
std::atomic<bool> wakeRequested{false};
constexpr TickType_t kSampleTicks = pdMS_TO_TICKS(5000);

// A single atomic word keeps two separate Matter attributes coherent. The SDK
// serializes attribute callbacks with the CHIP lock. A slider flood costs the
// renderer one read per frame irrespective of the number of packets received.
void publishLight(bool on, uint8_t level) {
  if (acceptCommands)
    desired.store((on ? 0x100u : 0u) | DisplayMatterRules::panelBrightness(level), std::memory_order_release);
}

bool resetLightAttributes() {
  // From inside the CHIP lock only. Update the *actual* data model even if
  // Arduino's wrapper already thinks the initial level is full after reboot.
  acceptCommands = false;
  auto level = esp_matter_nullable_uint8(static_cast<uint8_t>(254));
  auto on = esp_matter_bool(true);
  const bool levelOk = light.updateAttributeVal(LevelControl::Id, LevelControl::Attributes::CurrentLevel::Id, &level);
  const bool onOk = light.updateAttributeVal(OnOff::Id, OnOff::Attributes::OnOff::Id, &on);
  desired.store(kFull, std::memory_order_release);
  acceptCommands = levelOk && onOk;
  return acceptCommands;
}

void* tlsCalloc(size_t count, size_t bytes) {
  if (bytes && count > SIZE_MAX / bytes) return nullptr;
  return heap_caps_calloc(count, bytes, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
}

bool unavailable(const char* stage) {
  Serial.printf("Matter startup unavailable at %s.\n", stage);
  return false;
}

bool command(uint16_t word) {
  Wire.beginTransmission(0x70);
  Wire.write(static_cast<uint8_t>(word >> 8));
  Wire.write(static_cast<uint8_t>(word));
  return Wire.endTransmission() == 0;
}

// A missing SHTC3 must not wedge a task. The convenience library retries
// indefinitely on a missing read. Here each I²C transfer has a hard timeout.
Reading readShtc3() {
  if (!command(0x3517)) return {};  // wake
  delay(1);
  uint8_t bytes[6] = {};
  bool received = false;
  if (command(0x7866)) {  // temperature first, normal mode without clock stretching
    delay(15);
    received = Wire.requestFrom(uint8_t(0x70), sizeof(bytes)) == sizeof(bytes);
    if (received) for (auto& b : bytes) b = static_cast<uint8_t>(Wire.read());
  }
  command(0xb098);  // sleep until next sample
  return received ? DisplayMatterRules::decodeShtc3(bytes) : Reading{};
}

// Called under the CHIP lock. Keep normal reports to meaningful changes;
// null is a real Matter unavailable value, including before the first read.
bool publishReading(Reading r) {
  auto t = esp_matter_nullable_int16(r.valid ? nullable<int16_t>(r.temperature) : nullable<int16_t>());
  auto h = esp_matter_nullable_uint16(r.valid ? nullable<uint16_t>(r.humidity) : nullable<uint16_t>());
  const bool tOk = temperature.updateAttributeVal(TemperatureMeasurement::Id, TemperatureMeasurement::Attributes::MeasuredValue::Id, &t);
  const bool hOk = humidity.updateAttributeVal(RelativeHumidityMeasurement::Id, RelativeHumidityMeasurement::Attributes::MeasuredValue::Id, &h);
  return tOk && hOk;
}

void service(void*) {
  bool bus = false, first = true;
  Reading last{};
  TickType_t lastSample = xTaskGetTickCount() - kSampleTicks;
  for (;;) {
    if (wakeRequested.exchange(false)) {
      esp_matter::lock::ScopedChipStackLock lock(portMAX_DELAY);
      if (!resetLightAttributes()) wakeRequested.store(true);
    }
    const auto now = xTaskGetTickCount();
    if (now - lastSample >= kSampleTicks) {
      lastSample = now;
      if (!quiet.load() && (first || operational || paired.load())) {
        if (!bus) { bus = Wire.begin(47, 48); if (bus) Wire.setTimeOut(25); }
        Reading next = bus ? readShtc3() : Reading{};
        // A 0.1 degree / 0.5% threshold avoids reporting sensor noise to HA.
        if ((first || next.valid != last.valid || (next.valid && (abs(int(next.temperature) - last.temperature) >= 10 ||
             abs(int(next.humidity) - last.humidity) >= 50))) && !quiet.load()) {
          esp_matter::lock::ScopedChipStackLock lock(portMAX_DELAY);
          if (publishReading(next)) {
            if (first || last.valid != next.valid) Serial.printf("Matter SHTC3: %s\n", next.valid ? "online" : "unavailable");
            first = false;
            last = next;
          }
        }
        // isOnline scans secure CASE sessions and takes the stack lock. The
        // HTTP and render tasks read the cached result and never call it.
        controller.store(paired.load() && Matter.isOnline());
      }
    }
    const auto elapsed = xTaskGetTickCount() - lastSample;
    ulTaskNotifyTake(pdTRUE, elapsed < kSampleTicks ? kSampleTicks - elapsed : 1);
  }
}

void onEvent(matterEvent_t event, const chip::DeviceLayer::ChipDeviceEvent* detail) {
  switch (event) {
    case MATTER_COMMISSIONING_SESSION_STARTED: pairingSession = true; break;
    case MATTER_COMMISSIONING_SESSION_STOPPED:
    case MATTER_FAIL_SAFE_TIMER_EXPIRED: pairingSession = false; break;
    case MATTER_COMMISSIONING_COMPLETE:
      completedFabric = detail->CommissioningComplete.fabricIndex;
      pairingSession = false;
      paired.store(Matter.isDeviceCommissioned());
      Serial.println("Matter controller sent CommissioningComplete.");
      break;
    case MATTER_FABRIC_REMOVED:
      if (!Matter.isDeviceCommissioned()) { paired.store(false); controller.store(false); }
      break;
    case MATTER_WIFI_CONNECTIVITY_CHANGE:
    case MATTER_INTERFACE_IP_ADDRESS_CHANGED:
      station.store(Matter.isWiFiConnected());
      if (!station.load()) controller.store(false);
      break;
    default: break;
  }
}
}  // namespace

bool begin(bool pairing, const char* name, const char* serial, uint32_t pin, uint16_t disc) {
  if (!DisplayMatterRules::validSetupPin(pin) || disc > 4095 || !psramFound()) return unavailable("identity or PSRAM");
  // The driver already owns its internal DMA rows and descriptors. The
  // prebuilt CHIP stack also calls ordinary malloc for small allocations.
  // Keep the remaining internal heap for radio, RTOS and crypto DMA.
  heap_caps_malloc_extmem_enable(0);
  // Let the SDK shut BLE down after startup. This prebuilt CHIP may still
  // briefly initialise its controller even in operational mode. Releasing
  // controller RAM early makes that initialization crash.
  Serial.printf("Matter memory before endpoints: internal=%u largest=%u.\n",
                heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT),
                heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT));
  // The bundled mbedTLS otherwise allocates HTTPS/commissioning handshakes
  // in internal RAM. Install before either stack is started.
  if (mbedtls_platform_set_calloc_free(tlsCalloc, heap_caps_free) != 0) return unavailable("TLS allocator");
  char label[33];
  strlcpy(label, name, sizeof(label));
  if (!Matter.setVendorName("identi.fly") || !Matter.setProductName("Plane Display") ||
      !Matter.setDeviceName(label) || !Matter.setSerialNumber(serial) ||
      !Matter.selectNetwork(MATTER_NETWORK_WIFI) || !Matter.setBLECommissioningEnabled(pairing) ||
      !Matter.setBLEMemoryReleaseEnabled(!pairing) || !Matter.setSetupPasscode(pin) ||
      !Matter.setSetupDiscriminator(disc)) return unavailable("profile");
  Matter.onEvent(onEvent);
  light.onChange([](bool on, uint8_t level) { publishLight(on, level); return true; });
  if (!light.begin(true, 254) || !temperature.begin(0.0) ||
      !humidity.begin(0.0)) return unavailable("endpoints");
  // The Arduino humidity constructor accepts only 0..100%; explicitly start
  // both endpoints at unavailable while no measurement has been taken.
  auto unknown = esp_matter_nullable_uint16(nullable<uint16_t>());
  auto unknownTemperature = esp_matter_nullable_int16(nullable<int16_t>());
  if (!temperature.setAttributeVal(TemperatureMeasurement::Id, TemperatureMeasurement::Attributes::MeasuredValue::Id, &unknownTemperature)) return unavailable("temperature model");
  if (!humidity.setAttributeVal(RelativeHumidityMeasurement::Id, RelativeHumidityMeasurement::Attributes::MeasuredValue::Id, &unknown)) return unavailable("humidity model");
  Serial.printf("Matter memory before CHIP: internal=%u largest=%u.\n",
                heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT),
                heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT));
  Matter.begin();
  // The Arduino entry point returns void. Its read-only lifecycle query is
  // protected for sketched subclasses; expose it without accessing internals.
  struct Started : ArduinoMatter { using ArduinoMatter::isStackStarted; };
  if (!Started::isStackStarted()) return unavailable("CHIP startup");
  {
    esp_matter::lock::ScopedChipStackLock lock(portMAX_DELAY);
    auto* provider = chip::DeviceLayer::GetCommissionableDataProvider();
    uint32_t actualPin = 0;
    uint16_t actualDisc = 0;
    if (!provider || provider->GetSetupPasscode(actualPin) != CHIP_NO_ERROR || actualPin != pin ||
        provider->GetSetupDiscriminator(actualDisc) != CHIP_NO_ERROR || actualDisc != disc) {
      // The Arduino wrapper can silently fall back to the SDK test identity.
      chip::Server::GetInstance().GetCommissioningWindowManager().CloseCommissioningWindow();
      Serial.println("Matter setup disabled: board identity was not installed.");
      return false;
    }
    // A temporary AddNOC/new network during pairing is never treated as
    // completed. Only restore a fabric at boot in the operational mode.
    if (!pairing) paired.store(Matter.isDeviceCommissioned());
    station.store(Matter.isWiFiConnected());
    if (!resetLightAttributes()) return unavailable("full-brightness synchronization");
  }
  // Lower priority than networking; explicitly keep I²C and CHIP locking on
  // core 0, away from the Arduino render loop on core 1.
  operational = !pairing;
  if (xTaskCreatePinnedToCore(service, "matter-shtc3", 4096, nullptr, 1, &worker, 0) != pdPASS) {
    Serial.println("Matter sensor worker unavailable; readings remain unknown.");
    // Retain functional light + commissioning. BOOT still wakes the panel.
  }
  active = true;
  Serial.printf("Matter light + sensors ready (%s).\n", pairing ? "BLE setup" : "operational");
  return true;
}

#ifdef LED_PLANE_TIMING_BENCH
bool exerciseLight(bool on, uint8_t level) {
  if (!active) return false;
  esp_matter::lock::ScopedChipStackLock lock(portMAX_DELAY);
  auto brightness = esp_matter_nullable_uint8(level);
  auto power = esp_matter_bool(on);
  return light.updateAttributeVal(LevelControl::Id, LevelControl::Attributes::CurrentLevel::Id, &brightness) &&
         light.updateAttributeVal(OnOff::Id, OnOff::Attributes::OnOff::Id, &power);
}
#endif

String onboardingUrl() { return active ? Matter.getOnboardingQRCodeUrl() : String(); }
SetupStatus setupStatus() {
  if (!active) return SetupStatus::Unavailable;
  esp_matter::lock::ScopedChipStackLock lock(portMAX_DELAY);
  auto& server = chip::Server::GetInstance();
  if (!server.GetFailSafeContext().IsFailSafeFullyDisarmed()) return SetupStatus::Connecting;
  if (completedFabric != chip::kUndefinedFabricIndex && server.GetFabricTable().FindFabricWithIndex(completedFabric))
    return SetupStatus::Confirmed;
  if (pairingSession) return SetupStatus::Connecting;
  return server.GetCommissioningWindowManager().IsCommissioningWindowOpen() ? SetupStatus::Ready : SetupStatus::Closed;
}
bool openSetupWindow() {
  // Physical setup mode only. The SDK can already have a window on a blank
  // board. An existing fabric requires an explicit local request to add another.
  if (!active || operational) return false;
  esp_matter::lock::ScopedChipStackLock lock(portMAX_DELAY);
  auto& server = chip::Server::GetInstance();
  auto& window = server.GetCommissioningWindowManager();
  if (window.IsCommissioningWindowOpen()) return true;
  if (pairingSession || !server.GetFailSafeContext().IsFailSafeFullyDisarmed()) return false;
  return window.OpenBasicCommissioningWindow() == CHIP_NO_ERROR;
}
bool commissioned() { return paired.load(); }
bool wifiConnected() { return station.load(); }
bool controllerConnected() { return controller.load(); }
void setQuiet(bool value) {
  static bool previous = false;  // render task only
  if (value != previous) { quiet.store(value, std::memory_order_relaxed); previous = value; }
}
bool takeLight(bool& on, uint8_t& level) {
  const unsigned state = desired.load(std::memory_order_acquire);
  if (state == lastApplied) return false;
  lastApplied = state;
  on = (state & 0x100u) != 0; level = static_cast<uint8_t>(state);
  return true;
}
void requestFullBrightness() {
  if (!active) return;
  // Physical override is immediate, with CHIP reconciliation on the worker.
  desired.store(kFull);
  lastApplied = kFull;
  if (worker) { wakeRequested.store(true); xTaskNotifyGive(worker); }
}
}
#else
namespace DisplayMatter {
SetupStatus setupStatus() { return SetupStatus::Unavailable; }
bool openSetupWindow() { return false; }
bool begin(bool, const char*, const char*, uint32_t, uint16_t) { return false; }
String onboardingUrl() { return {}; }
bool commissioned() { return false; }
bool wifiConnected() { return false; }
bool controllerConnected() { return false; }
void setQuiet(bool) {}
bool takeLight(bool&, uint8_t&) { return false; }
void requestFullBrightness() {}
}
#endif
