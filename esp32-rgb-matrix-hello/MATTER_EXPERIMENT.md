# Matter on the plane display

The experiment starts at `CHECKPOINT_BEFORE_MATTER_0.20`. Only the `anderson_matter_usb` PlatformIO environment enables Matter. The release workflow still selects the ordinary firmware environment. Leave fleet targets alone when testing a USB build.

## Pairing and ordinary use

- On a board without saved Wi-Fi, startup shows a local Matter QR. Scan it with Home Assistant's **Add Matter device** flow. A short press and release of BOOT switches to the Wi-Fi portal. Only one provisioning service runs at a time.
- On a board already using Wi-Fi, tap BOOT for **Configure**, then hold BOOT for about three seconds and release. Local USB also accepts `matter pair` followed by a newline. Either action can open a pairing window on a display that already has a controller. On a Wi-Fi-only display an interrupted setup returns to the pairing page on restart.
- The white-on-black Matter QR gives way to **Pairing** during setup. If the window expires, **Scan again** offers a fresh window with a tap of BOOT. **Paired** means the controller sent CommissioningComplete, its fabric exists, and the rollback timer has disarmed. Finish adding the device in Home Assistant, then tap BOOT for flights. The board keeps serving Matter during this confirmation screen.
- Home Assistant gets one dimmable light with power and brightness, plus temperature and relative humidity. Every restart restores the physical panel to on and full and reconciles the Matter attributes. Later controller commands take effect normally. BOOT can wake a dark display.
- The experiment uses the existing provisioned device key from NVS. It does not compile in the developer's local secrets. The local HTTP firmware-upload page is disabled in this USB profile. The existing authenticated, explicitly targeted fleet update path remains available.

## Performance

The HUB75 driver allocates its internal scan buffers before the network starts. The ordinary panel uses eight bitplanes. Only the static pairing page uses two. The renderer keeps the active route queue in internal RAM. Reconciliation buffers, the flight response, the Matter data model and TLS scratch space use PSRAM.

The display loop is the sole matrix writer. Matter light callbacks update one atomic word. The display samples it at most once per frame, without writing flash or redrawing the scene for slider adjustments. Turning off closes the panel's output-enable window and pauses new flight polls. Turning back on schedules a fresh poll. A request already in flight can finish.

The SHTC3 worker runs on core 0. The renderer runs on core 1. Sensor reads have bounded I²C timeouts and a CRC check. The worker samples about every five seconds and defers optional reports around transitions. It reports an unavailable value after a read failure. CHIP still handles protocol traffic during animations.

## USB checks

From the firmware project directory, build the normal board image with `pio run -e anderson_matter_usb`. Confirm the board identity, application slot and partition layout before uploading. Preserve NVS on an existing display. Never run the blank-board provisioner to update a board already in the fleet.

For the on-board timing fixture use `PLATFORMIO_BUILD_SRC_FLAGS=-DLED_PLANE_TIMING_BENCH pio run -e anderson_matter_usb`. It runs synthetic card transitions before and after starting the operational Matter stack, prints both samples over USB, then stops. The fixture skips a board with an enrolled fabric. Reflash the ordinary experimental image afterwards. This test does not create a Home Assistant fabric or exercise encrypted controller subscriptions.

### Anderson USB results

Two 24-second runs on Anderson used the same cards, radar handoffs and full-colour panel. The scheduler targets 30 frames per second. A skipped slot means an entire 33.3 ms render period elapsed past the next scheduled frame. The maximum gap includes smaller variations that do not skip a slot.

| On-board test | Transition frames | Skipped slots | Longest frame gap | Longest draw |
| --- | ---: | ---: | ---: | ---: |
| Display alone | 183 | 0 | 34.000 ms | 30.025 ms |
| Display with operational Matter stack | 183 | 0 | 34.001 ms | 30.626 ms |

The SHTC3 returned a valid reading. Writes to the real light attributes passed the dim, off, wake and off sequence through the ordinary display loop. The fixture leaves the panel off so the next normal boot can be checked for full brightness. The colour depth of the flight screen remained eight bitplanes throughout both timing runs.

During the pairing repair a temporary Matter controller on the same Wi-Fi network commissioned Anderson through a physically opened pairing window. Both the controller and the display reported completion. The controller then reconnected and read OnOff, CurrentLevel, temperature and humidity while the display held the Paired screen. This covered the on-network handshake. First-time Bluetooth commissioning and Wi-Fi handoff from Home Assistant are separate tests.

Before considering fleet rollout, test commissioning from a phone, sustained slider changes with live traffic, sleep/wake, router outages, power cycles after dim/off, and frame timing with active subscriptions during HTTPS refreshes.
