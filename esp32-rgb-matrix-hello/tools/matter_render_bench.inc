// USB-only engineering fixture, compiled exclusively with LED_PLANE_TIMING_BENCH.
// Runs the normal loop/renderer. Both samples use the same two synthetic cards.
void runTimingSample(const char* name) {
  routeCount = 2;
  routeIndex = 0;
  routes[0] = {};
  routes[1] = {};
  for (uint8_t i = 0; i < 2; ++i) {
    Route& r = routes[i];
    strlcpy(r.flightNumber, i ? "ACA231" : "WJA142", sizeof(r.flightNumber));
    strlcpy(r.operatorCode, i ? "ACA" : "WJA", sizeof(r.operatorCode));
    strlcpy(r.registration, i ? "TEST002" : "TEST001", sizeof(r.registration));
    strlcpy(r.aircraftType, i ? "DH8D" : "B738", sizeof(r.aircraftType));
    strlcpy(r.origin, i ? "YYZ" : "YEG", sizeof(r.origin));
    strlcpy(r.destination, i ? "YVR" : "YYC", sizeof(r.destination));
    r.altFt = 19000; r.verticalSpeedFpm = 300; r.flightProgressPercent = i ? 0.75f : 0.2f;
  }
  bootTransitionPending = false;
  bootIntoMatterPairingScreen = bootIntoWifiSetupPortal = false;
  drawCurrentRoute();
  frameStats = {};
  nextFlightRotationMillis = millis() + 750;
  // Allow several normal handoffs and settled intervals on one physical board.
  const uint32_t began = millis();
  while (millis() - began < 24000) {
    loop();
    if (!displayAnimationInProgress() && int32_t(nextFlightRotationMillis - millis()) > 6000)
      nextFlightRotationMillis = millis() + 6000;
    delay(1);
  }
  while (displayAnimationInProgress()) { loop(); delay(1); }
  Serial.printf("TIMING %s frames=%lu missed=%lu maxGapUs=%lu maxDrawUs=%lu\n", name,
                frameStats.frames, frameStats.missed, frameStats.maxGap, frameStats.maxDraw);
}

// Drive real cluster attributes through the SDK and the ordinary render loop.
// Leave off so the subsequent USB pilot boot also exercises boot recovery.
void checkLightCommands() {
  bool ok = true;
  for (auto state : {std::make_pair(true, 80), std::make_pair(false, 80),
                     std::make_pair(true, 254), std::make_pair(false, 12)}) {
    ok &= DisplayMatter::exerciseLight(state.first, state.second);
    const unsigned long began = millis();
    do { loop(); delay(1); } while (millis() - began < 100);
    ok &= matterDisplayEnabled == state.first &&
          matterBrightness == DisplayMatterRules::panelBrightness(state.second);
  }
  Serial.printf("TIMING cluster dim/off/wake/off %s\n", ok ? "PASS" : "FAIL");
}
