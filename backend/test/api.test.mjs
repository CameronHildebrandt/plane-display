import test from "node:test";
import assert from "node:assert/strict";
import { D1Store, handle, hash } from "../src/worker.mjs";
import { LocalStore } from "../src/local-store.mjs";

const base = "http://local.test";
async function setup() { const key = "test-device-key-123456789012345678901234567890123"; return { key, store: new LocalStore({ id: "test", name: "Test display", apiKeyHash: await hash(key), latitude: 53.5, longitude: -113.5, radiusKm: 100, includeGrounded: false, hideIncompleteData: false, debugMode: false, rotationRequested: false }) }; }
function request(path, options = {}) { return new Request(base + path, options); }
const liveSource = { fetch: async (url, init = {}) => {
  if (String(url).includes("/api/0/routeset")) { assert.equal(init.headers.Referer, "https://adsb.lol/"); return new Response(JSON.stringify([{ callsign: "WJA410", plausible: true, _airports: [{ iata: "YVR", lat: 49.1947, lon: -123.1792 }, { iata: "YEG", lat: 53.3097, lon: -113.58 }] }])); }
  if (String(url).includes("/v2/callsign/ACA123")) return new Response(JSON.stringify({ ac: [{ hex: "c0tracked", flight: "ACA123", r: "C-TRACK", t: "A320", alt_baro: 36000, gs: 450, track: 90, lat: 51.0, lon: -114.0 }] }));
  if (String(url).includes("api.adsbdb.com/v0/airline/WJA")) return new Response(JSON.stringify({ response: [{ name: "WestJet", icao: "WJA", country: "Canada" }] }));
  if (String(url).includes("api.adsbdb.com/v0/aircraft/c04abc")) return new Response(JSON.stringify({ response: { aircraft: { type: "737 MAX 8", manufacturer: "Boeing", registered_owner: "WestJet", registered_owner_country_name: "Canada" } } }));
  assert.match(String(url), /api\.adsb\.lol\/v2\/point/);
  return new Response(JSON.stringify({ ac: [{ hex: "c04abc", flight: "WJA410  ", r: "C-TEST", t: "B38M", alt_baro: 35000, baro_rate: -630, gs: 441, track: 67, lat: 53.6, lon: -113.6, dst: 5 }] }));
} };

test("physical reset changes only the authenticated display's name and is safe to retry", async () => {
  const { store, key } = await setup();
  const other = { ...await store.getDevice("test"), id: "other", name: "Other display", apiKeyHash: "other-key" };
  store.devices.set(other.id, other);
  const reset = (deviceKey, resetId) => handle(request("/api/device/config", {
    method: "POST", headers: { "X-Device-Key": deviceKey }, body: JSON.stringify({ resetId, id: other.id })
  }), store);
  assert.equal((await reset("invalid", 123)).status, 401);
  assert.equal((await reset(key, 0)).status, 422);
  const before = { ...await store.getDevice("test") };
  assert.equal((await (await reset(key, 123)).json()).name, "Identifly Plane Display");
  assert.deepEqual(await store.getDevice("test"), { ...before, name: "Identifly Plane Display", lastNameReset: 123 });
  await store.updateSettings("test", { name: "Renamed after reset" });
  assert.equal((await (await reset(key, 123)).json()).name, "Renamed after reset");
  assert.equal((await store.getDevice("other")).name, "Other display");
});

test("device fetches cached flight-data contract", async () => {
  const { store, key } = await setup();
  const response = await handle(request("/flightdata", { headers: { "X-Device-Key": key } }), store, liveSource);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.source, "adsb.lol");
  assert.equal(body.flights.length, 1);
  assert.equal(body.flights[0].altFt, 35000);
  assert.equal(body.flights[0].speedKt, 441);
  assert.equal(body.flights[0].origin, "YVR");
  assert.equal(body.flights[0].destination, "YEG");
  assert.equal(body.flights[0].airlineName, "WestJet");
  assert.equal(body.flights[0].aircraftType, "B38M");
  assert.equal(body.flights[0].aircraftTypeName, "737 MAX 8");
  assert.equal(body.flights[0].registeredOwner, "WestJet");
  assert.equal(Number.isFinite(body.flights[0].flightProgressPercent), true);
  assert.equal(body.flights[0].flightProgressEstimated, true);
});

test("the ADSB.lol secret is sent to the provider and omitted from client responses", async () => {
  const { store, key } = await setup();
  const apiKey = "test-adsb-api-key";
  const calls = [];
  const env = { ADSBLOL_API_KEY: apiKey, fetch: async (url, init) => {
    const { hostname, pathname } = new URL(url);
    calls.push({ hostname, pathname, key: new Headers(init.headers).get("x-api-key"), redirect: init.redirect });
    if (hostname === "auth.opensky-network.org") {
      return new Response(JSON.stringify({ access_token: "test-opensky-token" }));
    }
    if (hostname === "opensky-network.org") return new Response("{}");
    return liveSource.fetch(url, init);
  } };
  const headers = { "X-Device-Key": key };
  const flightData = await handle(request("/flightdata", { headers }), store, env);
  const health = await handle(request("/api/device/provider-health", { headers }), store, env);
  assert.equal(flightData.status, 200);
  const payload = await flightData.text();
  assert.equal(JSON.parse(payload).source, "adsb.lol");
  assert.equal(JSON.parse(payload).flights[0].origin, "YVR");
  assert.equal(health.status, 200);
  const diagnostics = await health.text();
  assert.equal(JSON.parse(diagnostics).providers[0].ok, true);
  assert.equal(payload.includes(apiKey) || diagnostics.includes(apiKey), false);
  assert.equal(calls.filter(call => call.pathname.startsWith("/v2/point/")).length, 2);
  assert.equal(calls.some(call => call.pathname === "/api/0/routeset"), true);
  assert.equal(calls.some(call => call.hostname === "api.adsbdb.com"), true);
  for (const call of calls) {
    assert.equal(call.key, call.hostname === "api.adsb.lol" ? apiKey : null);
    if (call.key) assert.equal(call.redirect, "error");
  }
});

test("flight responses include solar day and night, including cached and unavailable flights", async () => {
  for (const night of [false, true]) {
    const { store, key } = await setup();
    store.devices.get("test").latitude = night ? 51.1234 : 51.1235;
    let solarCalls = 0;
    const now = Math.floor(Date.now() / 1000);
    const env = { fetch: async url => {
      if (String(url).includes("api.sunrise-sunset.org")) {
        solarCalls++;
        return Response.json({ date: new Date().toISOString().slice(0, 10), tzid: "UTC", sunrise: now - 100, sunset: now + (night ? -1 : 100), sun_status: "normal" });
      }
      if (night) throw new Error("offline");
      return Response.json({ ac: [] });
    } };
    const headers = { "X-Device-Key": key };
    const first = await (await handle(request("/flightdata", { headers }), store, env)).json();
    const second = await (await handle(request("/flightdata", { headers }), store, env)).json();
    assert.equal(first.night, night);
    assert.equal(second.night, night);
    assert.equal(solarCalls, 1);
    if (night) assert.equal(first.source, "unavailable");
  }
});

test("does not turn a stale ADSB.lol position into a fresh nearby flight", async () => {
  const { store, key } = await setup();
  const source = { fetch: async url => {
    if (String(url).includes("/api/0/routeset")) return new Response(JSON.stringify([]));
    assert.match(String(url), /api\.adsb\.lol\/v2\/point/);
    return new Response(JSON.stringify({ ac: [{ hex: "c0stale", flight: "CFTEN", r: "C-FTEN", t: "C208", lat: 53.6, lon: -113.6, seen_pos: 4 * 60 * 60 }] }));
  } };
  const response = await handle(request("/flightdata", { headers: { "X-Device-Key": key } }), store, source);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).flights, []);
});

test("expires a stale snapshot instead of preserving departed flights indefinitely", async () => {
  const { store, key } = await setup();
  await store.putSnapshot("test", { generatedAt: "2026-01-01T00:00:00.000Z", source: "adsb.lol", flights: [{ flightNumber: "CFTEN" }] }, Math.floor(Date.now() / 1000) - 301);
  const source = { fetch: async () => { throw new Error("provider offline"); } };
  const response = await handle(request("/flightdata", { headers: { "X-Device-Key": key } }), store, source);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.source, "unavailable");
  assert.deepEqual(body.flights, []);
});

test("firmware is offered only when an admin explicitly selects a build", async () => {
  const { store, key } = await setup();
  const release = {
    FIRMWARE_RELEASE_VERSION: "42",
    FIRMWARE_RELEASE_URL: "https://github.com/CameronHildebrandt/plane-display/releases/download/firmware-0.42/firmware.bin",
    FIRMWARE_RELEASE_SHA256: "a".repeat(64)
  };
  const headers = { "X-Device-Key": key };
  const initial = await (await handle(request("/flightdata", { headers }), store, { ...liveSource, ...release })).json();
  assert.equal(initial.firmware, null);
  store.firmwareBuilds = [{ label: "0.42", version: 42, url: release.FIRMWARE_RELEASE_URL, sha256: release.FIRMWARE_RELEASE_SHA256 }];
  const token = "firmware-admin-session-123456789012345678901234567890";
  await store.createAdminSession(await hash(token), "admin", Math.floor(Date.now() / 1000) + 60);
  const deploy = await handle(request("/admin/api/firmware/deploy", { method: "POST", headers: { Cookie: `plane_admin_session=${token}` }, body: JSON.stringify({ deviceId: "test", label: "0.42" }) }), store, {});
  assert.equal(deploy.status, 200);
  const response = await handle(request("/flightdata", { headers }), store, { ...liveSource, ...release });
  const body = await response.json();
  assert.equal(body.firmwareVersion, 42);
  assert.deepEqual(body.firmware, {
    version: 42,
    label: "0.42",
    deploymentId: 1,
    url: release.FIRMWARE_RELEASE_URL,
    sha256: release.FIRMWARE_RELEASE_SHA256
  });

  const { store: localStore, key: localKey } = await setup();
  localStore.devices.get("test").firmwareChannel = "local";
  const localResponse = await handle(request("/flightdata", { headers: { "X-Device-Key": localKey, "X-Firmware-Version": "17" } }), localStore, { ...liveSource, ...release });
  const localBody = await localResponse.json();
  assert.equal(localBody.firmware, null);
  assert.equal(localStore.devices.get("test").lastFirmwareVersion, 17);
  const again = await handle(request("/admin/api/firmware/deploy", { method: "POST", headers: { Cookie: `plane_admin_session=${token}` }, body: JSON.stringify({ deviceId: "test", label: "0.42" }) }), store, {});
  assert.equal(again.status, 200);
  assert.equal((await store.getFirmwareTarget("test")).deploymentId, 2);
  store.firmwareBuilds.push({ label: "0.12", version: 12, url: "https://github.com/CameronHildebrandt/plane-display/releases/download/firmware-0.12/firmware.bin", sha256: "b".repeat(64) });
  const rollback = await handle(request("/admin/api/firmware/deploy", { method: "POST", headers: { Cookie: `plane_admin_session=${token}` }, body: JSON.stringify({ deviceId: "test", label: "0.12" }) }), store, {});
  assert.equal(rollback.status, 200);
  const rolledBackTarget = await (await handle(request("/flightdata", { headers }), store, { ...liveSource, ...release })).json();
  assert.equal(rolledBackTarget.firmware.version, 12);
  assert.equal(rolledBackTarget.firmware.deploymentId, 3);
  const unauthorized = await handle(request("/admin/api/firmware/deploy", { method: "POST", body: JSON.stringify({ deviceId: "test", label: "0.42" }) }), store, {});
  assert.equal(unauthorized.status, 401);
  store.devices.set("other", { ...store.devices.get("test"), id: "other", name: "Other" });
  assert.equal(await store.getFirmwareTarget("other"), null);
  const fleetDeploy = await handle(request("/admin/api/firmware/deploy", { method: "POST", headers: { Cookie: `plane_admin_session=${token}` }, body: JSON.stringify({ all: true, label: "0.42" }) }), store, {});
  assert.equal(fleetDeploy.status, 200);
  assert.equal((await fleetDeploy.json()).count, 2);
  assert.equal((await store.getFirmwareTarget("other")).label, "0.42");
  const missing = await handle(request("/admin/api/firmware/deploy", { method: "POST", headers: { Cookie: `plane_admin_session=${token}` }, body: JSON.stringify({ deviceId: "test", label: "0.999" }) }), store, {});
  assert.equal(missing.status, 404);
});

test("older firmware remains selectable as the catalog grows, without changing other displays", async () => {
  const { store, key } = await setup();
  store.devices.set("other", { ...store.devices.get("test"), id: "other", name: "Other" });
  store.firmwareBuilds = Array.from({ length: 30 }, (_, index) => {
    const version = index + 1;
    return { label: `0.${version}`, version, url: `https://github.com/CameronHildebrandt/plane-display/releases/download/firmware-0.${version}/firmware.bin`, sha256: "a".repeat(64) };
  });
  const token = "firmware-catalog-session-123456789012345678901234567890";
  await store.createAdminSession(await hash(token), "admin", Math.floor(Date.now() / 1000) + 60);
  const adminHeaders = { Cookie: `plane_admin_session=${token}` };
  const select = (deviceId, label) => handle(request("/admin/api/firmware/deploy", { method: "POST", headers: adminHeaders, body: JSON.stringify({ deviceId, label }) }), store, {});
  assert.equal((await select("test", "0.2")).status, 200);
  assert.equal((await select("other", "0.25")).status, 200);
  store.firmwareBuilds.push({ label: "0.31", version: 31, url: "https://github.com/CameronHildebrandt/plane-display/releases/download/firmware-0.31/firmware.bin", sha256: "b".repeat(64) });
  const fleet = await (await handle(request("/admin/api/fleet", { headers: adminHeaders }), store, {})).json();
  assert.equal(fleet.firmwareBuilds.length, 31);
  assert.equal(fleet.firmwareBuilds.at(-1).label, "0.1");
  assert.equal((await store.getFirmwareTarget("test")).label, "0.2");
  assert.equal((await store.getFirmwareTarget("other")).label, "0.25");
  const flight = await (await handle(request("/flightdata", { headers: { "X-Device-Key": key } }), store, liveSource)).json();
  assert.equal(flight.firmware.label, "0.2");
  assert.equal((await select("test", "0.1")).status, 200);
  assert.equal((await store.getFirmwareTarget("test")).label, "0.1");
  assert.equal((await store.getFirmwareTarget("other")).label, "0.25");
});

test("retired firmware is hidden and cannot be selected", async () => {
  const { store } = await setup();
  store.firmwareBuilds = [
    { label: "0.16", version: 16, hidden: true },
    { label: "0.18", version: 18, hidden: false },
  ];
  const token = "retired-firmware-session-123456789012345678901234567890";
  await store.createAdminSession(await hash(token), "admin", Math.floor(Date.now() / 1000) + 60);
  const headers = { Cookie: `plane_admin_session=${token}` };
  const fleet = await (await handle(request("/admin/api/fleet", { headers }), store, {})).json();
  assert.deepEqual(fleet.firmwareBuilds.map(build => build.label), ["0.18"]);
  const response = await handle(request("/admin/api/firmware/deploy", { method: "POST", headers, body: JSON.stringify({ deviceId: "test", label: "0.16" }) }), store, {});
  assert.equal(response.status, 404);
  assert.equal(await store.getFirmwareTarget("test"), null);
});

test("fleet admin sign-in starts with a registered passkey and does not expose fleet data anonymously", async () => {
  const { store } = await setup();
  await store.addAdminPasskey({ credentialId: "credential-test", publicKey: "AQID", counter: 0, transports: [], createdAt: 1, lastUsedAt: null });
  const optionsResponse = await handle(request("/admin/api/login/options", { method: "POST", body: "{}" }), store, {});
  assert.equal(optionsResponse.status, 200);
  const { options } = await optionsResponse.json();
  assert.equal(typeof options.challenge, "string");
  assert.equal(options.rpId, "local.test");
  const fleetResponse = await handle(request("/admin/api/fleet"), store, {});
  assert.equal(fleetResponse.status, 401);
});

test("device diagnostics are authenticated, bounded and exclude unapproved data", async () => {
  const { store, key } = await setup();
  const header = JSON.stringify({ isWifiConnected: true, isWifiSetup: true, flightCount: 3, freeHeapBytes: 12345, buildLabel: "1.12-t16", ssid: "PRIVATE-SSID", wifiPassword: "PRIVATE-PASSWORD", uptimeSeconds: -1 });
  const config = await handle(request("/api/device/config", { headers: { "X-Device-Key": key, "X-Firmware-Version": "42", "X-Display-Diagnostics": header } }), store, {});
  assert.equal(config.status, 200);
  const adminToken = "admin-session-123456789012345678901234567890123";
  await store.createAdminSession(await hash(adminToken), "admin", Math.floor(Date.now() / 1000) + 60);
  const fleet = await handle(request("/admin/api/fleet", { headers: { Cookie: `plane_admin_session=${adminToken}` } }), store, {});
  const body = await fleet.json();
  assert.equal(body.devices[0].lastFirmwareVersion, 42);
  assert.equal(body.devices[0].diagnostics.flightCount, 3);
  assert.equal(body.devices[0].diagnostics.isWifiConnected, true);
  assert.equal(body.devices[0].diagnostics.buildLabel, "1.12-t16");
  assert.equal(body.devices[0].diagnostics.uptimeSeconds, undefined);
  assert.equal(JSON.stringify(body).includes("PRIVATE-"), false);
  const unauthenticated = await handle(request("/api/device/config", { headers: { "X-Display-Diagnostics": header } }), store, {});
  assert.equal(unauthenticated.status, 401);
});

test("a paired display owner can begin passkey enrolment without gaining fleet access", async () => {
  const { store } = await setup();
  const session = "owner-session-123456789012345678901234567890123";
  await store.createSession(await hash(session), "test", Math.floor(Date.now() / 1000) + 60, Math.floor(Date.now() / 1000));
  const response = await handle(request("/api/settings/passkeys/options", { method: "POST", headers: { Cookie: `plane_session=${session}` } }), store, {});
  assert.equal(response.status, 200);
  const { options } = await response.json();
  assert.equal(options.rp.id, "local.test");
  const login = await handle(request("/api/settings/passkeys/login/options", { method: "POST" }), store, {});
  assert.equal(login.status, 428);
});

test("AirLabs published routes override routeset and are reused for a week", async () => {
  const { store, key } = await setup();
  // Keep this test aircraft close to the provider route while retaining the
  // display's broad test search area, so its geometric progress is valid.
  store.devices.get("test").radiusKm = 2000;
  let airLabsCalls = 0;
  const source = { fetch: async (url) => {
    const value = String(url);
    if (value.includes("/api/0/routeset")) return new Response(JSON.stringify([{
      callsign: "WJA1476", _airports: [
        { iata: "YYC", lat: 51.1139, lon: -114.0203 }, { iata: "PSP", lat: 33.8297, lon: -116.5067 }
      ]
    }]));
    if (value.includes("airlabs.co/api/v9/flight")) {
      airLabsCalls++;
      assert.match(value, /flight_icao=WJA1476/);
      return new Response(JSON.stringify({ response: { dep_iata: "YEG", arr_iata: "LAS" } }));
    }
    if (value.includes("api.adsbdb.com/v0/airline/WJA")) return new Response(JSON.stringify({ response: [{ name: "WestJet", icao: "WJA", country: "Canada" }] }));
    if (value.includes("api.adsbdb.com/v0/aircraft/c01476")) return new Response(JSON.stringify({ response: { aircraft: {} } }));
    if (value.includes("/v2/point/")) return new Response(JSON.stringify({ ac: [{ hex: "c01476", flight: "WJA1476", r: "C-TEST", t: "B38M", alt_baro: 30000, gs: 430, track: 190, lat: 44, lon: -115.3 }] }));
    throw new Error(`unexpected lookup: ${url}`);
  } };
  const env = { ...source, AIRLABS_API_KEY: "test-key" };
  let response = await handle(request("/flightdata", { headers: { "X-Device-Key": key } }), store, env);
  let [flight] = (await response.json()).flights;
  assert.equal(flight.origin, "YEG");
  assert.equal(flight.destination, "LAS");
  assert.equal(flight.routeSource, "airlabs");
  assert.equal(Number.isFinite(flight.flightProgressPercent), true);
  assert.equal(flight.flightProgressEstimated, true);
  await store.deleteSnapshot("test");
  response = await handle(request("/flightdata", { headers: { "X-Device-Key": key } }), store, env);
  [flight] = (await response.json()).flights;
  assert.equal(flight.destination, "LAS");
  assert.equal(airLabsCalls, 1);
});

test("unresolved airport codes are explicit question marks", async () => {
  const { store, key } = await setup();
  const source = { fetch: async url => {
    if (String(url).includes("/api/0/routeset")) return new Response(JSON.stringify([]));
    if (String(url).includes("api.adsbdb.com")) return new Response(JSON.stringify({ response: [] }));
    return new Response(JSON.stringify({ ac: [{ hex: "unknown", flight: "ZZZ1", lat: 53.6, lon: -113.6 }] }));
  } };
  const response = await handle(request("/flightdata", { headers: { "X-Device-Key": key } }), store, source);
  const [flight] = (await response.json()).flights;
  assert.equal(flight.origin, "???");
  assert.equal(flight.destination, "???");
});

test("registered aircraft identity overrides an incorrect live type without carrier rules", async () => {
  const { store, key } = await setup();
  const source = { fetch: async url => {
    if (String(url).includes("/api/0/routeset")) return new Response(JSON.stringify([]));
    if (String(url).includes("api.adsbdb.com/v0/airline/CWA")) return new Response(JSON.stringify({ response: [{ name: "CanWest Air", icao: "CWA", country: "Canada" }] }));
    if (String(url).includes("api.adsbdb.com/v0/aircraft/c0c208")) return new Response(JSON.stringify({ response: { aircraft: { type: "Cessna 208 Caravan", manufacturer: "Cessna", registered_owner: "CanWest Air" } } }));
    if (String(url).includes("/v2/point/")) return new Response(JSON.stringify({ ac: [{ hex: "c0c208", flight: "CWA123", r: "C-FIXD", t: "R22", alt_baro: 12000, gs: 160, track: 5, lat: 53.6, lon: -113.6 }] }));
    throw new Error(`unexpected lookup: ${url}`);
  } };
  const response = await handle(request("/flightdata", { headers: { "X-Device-Key": key } }), store, source);
  const [flight] = (await response.json()).flights;
  assert.equal(flight.aircraftType, "C208");
  assert.equal(flight.aircraftTypeName, "Cessna 208 Caravan");
  assert.equal(flight.aircraftIdentitySource, "adsbdb");
});

test("registry identity is the default operator source when a callsign is absent", async () => {
  const { store, key } = await setup();
  const source = { fetch: async url => {
    if (String(url).includes("/api/0/routeset")) return new Response(JSON.stringify([]));
    if (String(url).includes("api.adsbdb.com/v0/aircraft/c06c95")) return new Response(JSON.stringify({ response: { aircraft: { icao_type: "B350", type: "King Air B350", manufacturer: "Beech", registered_owner_operator_flag_code: "CFC", registered_owner: "Royal Canadian Air Force", registered_owner_country_name: "Canada" } } }));
    if (String(url).includes("/v2/point/")) return new Response(JSON.stringify({ ac: [{ hex: "c06c95", flight: "CGPDC", r: "C-GPDC", t: "B350", alt_baro: 9775, gs: 267, track: 282, lat: 53.36, lon: -112.83 }] }));
    throw new Error(`a callsign-airline lookup was not expected: ${url}`);
  } };
  const response = await handle(request("/flightdata", { headers: { "X-Device-Key": key } }), store, source);
  const [flight] = (await response.json()).flights;
  assert.equal(flight.airline, "CFC");
  assert.equal(flight.airlineName, "Royal Canadian Air Force");
  assert.equal(flight.aircraftType, "B350");
  assert.equal(flight.aircraftIdentitySource, "adsbdb");
});

test("a live callsign wins over a different registry owner operator", async () => {
  const { store, key } = await setup();
  const source = { fetch: async url => {
    if (String(url).includes("/api/0/routeset")) return new Response(JSON.stringify([]));
    if (String(url).includes("api.adsbdb.com/v0/aircraft/c0west")) {
      return new Response(JSON.stringify({ response: { aircraft: {
        icao_type: "B38M", type: "737 MAX 8", manufacturer: "Boeing",
        registered_owner_operator_flag_code: "SWG", registered_owner: "Sunwing Airlines"
      } } }));
    }
    if (String(url).includes("api.adsbdb.com/v0/airline/WJA")) {
      return new Response(JSON.stringify({ response: [{ name: "incorrect external name", icao: "WJA", country: "Canada" }] }));
    }
    if (String(url).includes("/v2/point/")) {
      return new Response(JSON.stringify({ ac: [{ hex: "c0west", flight: "WJA1164", r: "C-WEST", t: "B38M", alt_baro: 32000, gs: 430, track: 90, lat: 53.6, lon: -113.6 }] }));
    }
    throw new Error(`unexpected lookup: ${url}`);
  } };
  const response = await handle(request("/flightdata", { headers: { "X-Device-Key": key } }), store, source);
  const [flight] = (await response.json()).flights;
  assert.equal(flight.airline, "WJA");
  assert.equal(flight.airlineName, "WestJet");
  assert.equal(flight.registeredOwner, "Sunwing Airlines");
});

test("live responses put richer aircraft first and alphabetize equal records", async () => {
  const { store, key } = await setup();
  const source = { fetch: async url => {
    if (String(url).includes("/api/0/routeset")) return new Response(JSON.stringify([]));
    if (String(url).includes("api.adsbdb.com")) return new Response(JSON.stringify({ response: [] }));
    return new Response(JSON.stringify({ ac: [
      { hex: "rich", flight: "ZZZ1", r: "C-RICH", t: "A320", alt_baro: 30000, baro_rate: 0, gs: 400, track: 200, lat: 53.6, lon: -113.6 },
      { hex: "alpha", flight: "AAA1", r: "C-ALPHA", t: "A320", alt_baro: 30000, baro_rate: 0, gs: 400, track: 200, lat: 53.6, lon: -113.6 },
      { hex: "sparse", flight: "MID1", lat: 53.6, lon: -113.6 }
    ] }));
  } };
  const response = await handle(request("/flightdata", { headers: { "X-Device-Key": key } }), store, source);
  const body = await response.json();
  assert.deepEqual(body.flights.map(flight => flight.flightNumber), ["AAA1", "ZZZ1", "MID1"]);
  assert.equal(body.flights[0].trackDeg, 200);
});

test("hide incomplete data removes flights without both company and route", async () => {
  const { store, key } = await setup();
  await store.updateSettings("test", { hideIncompleteData: true });
  const source = { fetch: async url => {
    if (String(url).includes("/api/0/routeset")) return new Response(JSON.stringify([{ callsign: "WJA410", _airports: [{ iata: "YEG", lat: 53.3, lon: -113.6 }, { iata: "YYC", lat: 51.1, lon: -114.0 }] }]));
    if (String(url).includes("api.adsbdb.com/v0/airline/WJA")) return new Response(JSON.stringify({ response: [{ name: "WestJet", icao: "WJA", country: "Canada" }] }));
    if (String(url).includes("api.adsbdb.com")) return new Response(JSON.stringify({ response: [] }));
    return new Response(JSON.stringify({ ac: [
      { hex: "known", flight: "WJA410", r: "C-KNOWN", t: "B38M", alt_baro: 35000, gs: 440, track: 90, lat: 53.6, lon: -113.6 },
      { hex: "missing", flight: "NOCOMP", r: "C-MISS", t: "A320", alt_baro: 32000, gs: 400, track: 90, lat: 53.6, lon: -113.6 }
    ] }));
  } };
  const response = await handle(request("/flightdata", { headers: { "X-Device-Key": key } }), store, source);
  assert.deepEqual((await response.json()).flights.map(flight => flight.flightNumber), ["WJA410"]);
});

test("a debug pack returns a full stable brand-test roster without calling a provider", async () => {
  const { store, key } = await setup();
  await store.updateSettings("test", { name: "Test display", latitude: 53.5, longitude: -113.5, radiusKm: 100, includeGrounded: false, debugMode: "canadian-scheduled" });
  const response = await handle(request("/flightdata", { headers: { "X-Device-Key": key } }), store, { fetch: async () => { throw new Error("debug mode must not fetch live data"); } });
  const body = await response.json();
  assert.equal(body.source, "debug:canadian-scheduled");
  assert.equal(body.flights.length, 20);
  assert.deepEqual(body.flights.slice(0, 10).map(flight => flight.flightNumber), ["WJA1", "ACA2", "JZA3", "ROU4", "WEN5", "FLE6", "POE7", "TSC8", "AKT9", "CAV10"]);
  assert.equal(new Set(body.flights.map(flight => flight.icao24)).size, 20);
});

test("the specialist debug pack uses STAR for STARS, never STA", async () => {
  const { store, key } = await setup();
  await store.updateSettings("test", { debugMode: "canadian-specialist" });
  const response = await handle(request("/flightdata", { headers: { "X-Device-Key": key } }), store, { fetch: async () => { throw new Error("debug mode must not fetch live data"); } });
  const flights = (await response.json()).flights;
  assert.equal(flights.length, 20);
  assert.equal(flights.find(flight => flight.airlineName === "STARS Air Ambulance").flightNumber, "STAR7");
  assert.equal(flights.find(flight => flight.airlineName === "STARS Air Ambulance").airline, "STAR");
  assert.equal(flights.some(flight => flight.airline === "STA" || /^STA\d/.test(flight.flightNumber)), false);
});

test("live callsigns distinguish STAR helicopters from STA flights", async () => {
  const { store, key } = await setup();
  const source = { fetch: async url => {
    if (String(url).includes("api.adsb.lol/v2/point")) return Response.json({ ac: [
      { hex: "star01", flight: "STAR1", t: "B407", lat: 53.6, lon: -113.6 },
      { hex: "sta001", flight: "STA1", t: "C172", lat: 53.6, lon: -113.6 }
    ] });
    return new Response("{}", { status: 404 });
  } };
  const response = await handle(request("/flightdata", { headers: { "X-Device-Key": key } }), store, source);
  const flights = (await response.json()).flights;
  assert.equal(flights.find(flight => flight.flightNumber === "STAR1").airline, "STAR");
  assert.equal(flights.find(flight => flight.flightNumber === "STA1").airline, "STA");
});

test("D1 keeps the selected debug pack identifier instead of collapsing it to a boolean", async () => {
  let bindings = null;
  const db = {
    prepare: () => ({
      bind: (...values) => {
        bindings = values;
        return { run: async () => ({}) };
      }
    })
  };
  await new D1Store(db).updateSettings("test", {
    name: "Test display", latitude: 53.5, longitude: -113.5, radiusKm: 100,
    includeGrounded: false, hideIncompleteData: false, debugMode: "canadian-scheduled"
  }, 123);
  assert.equal(bindings[5], 0);
  assert.equal(bindings[6], "canadian-scheduled");
});

test("an active special flight is added outside the local radius and marked for display priority", async () => {
  const { store, key } = await setup();
  await store.addTrackedFlight({ id: crypto.randomUUID(), deviceId: "test", flightNumber: "ACA123", title: "Family arrival", flightDate: new Date().toISOString().slice(0, 10), createdAt: Date.now() });
  const response = await handle(request("/flightdata", { headers: { "X-Device-Key": key } }), store, liveSource);
  const body = await response.json();
  const flight = body.flights.find(item => item.flightNumber === "ACA123");
  assert.equal(flight.isTrackedFlight, true);
  assert.equal(flight.specialFlight, true);
  assert.equal(flight.trackedFlightTitle, "Family arrival");
  assert.equal(flight.distanceKm > 100, true);
  assert.equal(body.flights[0].specialFlight, true);
  // The backend remains a complete live-data feed. The firmware, rather than
  // the API, decides to hide ordinary flights while this special one is live.
  assert.equal(body.flights.some(item => item.flightNumber === "WJA410"), true);
});

test("a special flight created by one display is delivered to every display", async () => {
  const { store } = await setup();
  const otherKey = "other-device-key-123456789012345678901234567890";
  store.devices.set("other", {
    id: "other", name: "Other display", apiKeyHash: await hash(otherKey), latitude: 53.5, longitude: -113.5,
    radiusKm: 100, includeGrounded: false, hideIncompleteData: false, debugMode: false, rotationRequested: false
  });
  await store.addTrackedFlight({ id: crypto.randomUUID(), deviceId: "test", flightNumber: "ACA123", title: "Family arrival", flightDate: new Date().toISOString().slice(0, 10), createdAt: Date.now() });
  const response = await handle(request("/flightdata", { headers: { "X-Device-Key": otherKey } }), store, liveSource);
  const body = await response.json();
  const flight = body.flights.find(item => item.flightNumber === "ACA123");
  assert.equal(flight.specialFlight, true);
  assert.equal(flight.trackedFlightTitle, "Family arrival");
});

test("an active special tail number uses the registration lookup and is marked for display priority", async () => {
  const { store, key } = await setup();
  await store.addTrackedFlight({ id: crypto.randomUUID(), deviceId: "test", flightNumber: "C-GMPO", identifierType: "tailNumber", title: "RCMP aircraft", flightDate: new Date().toISOString().slice(0, 10), createdAt: Date.now() });
  const source = { fetch: async url => {
    if (String(url).includes("/v2/reg/C-GMPO")) return new Response(JSON.stringify({ ac: [{ hex: "c0tail", flight: "CGMPO", r: "C-GMPO", t: "PC12", alt_baro: 12000, gs: 178, track: 350, lat: 53.576, lon: -113.614 }] }));
    if (String(url).includes("/api/0/routeset")) return new Response(JSON.stringify([]));
    if (String(url).includes("/v2/point/")) return new Response(JSON.stringify({ ac: [] }));
    return new Response(JSON.stringify({ response: [] }));
  } };
  const response = await handle(request("/flightdata", { headers: { "X-Device-Key": key } }), store, source);
  const [flight] = (await response.json()).flights;
  assert.equal(flight.registration, "C-GMPO");
  assert.equal(flight.specialFlight, true);
  assert.equal(flight.trackedFlightTitle, "RCMP aircraft");
});

test("special-flight merging never replaces speed or track with missing telemetry", async () => {
  const { store, key } = await setup();
  await store.addTrackedFlight({ id: crypto.randomUUID(), deviceId: "test", flightNumber: "C-MERGE", identifierType: "tailNumber", title: "WestJet visit", flightDate: new Date().toISOString().slice(0, 10), createdAt: Date.now() });
  const source = { fetch: async url => {
    if (String(url).includes("/api/0/routeset")) return new Response(JSON.stringify([]));
    if (String(url).includes("api.adsbdb.com/v0/aircraft/c0merge")) return new Response(JSON.stringify({ response: { aircraft: {} } }));
    if (String(url).includes("/v2/reg/C-MERGE")) return new Response(JSON.stringify({ ac: [{ hex: "c0merge", flight: "WJA1164", r: "C-MERGE", t: "B38M", alt_baro: 31000, gs: null, track: null, lat: 53.6, lon: -113.6 }] }));
    if (String(url).includes("/v2/point/")) return new Response(JSON.stringify({ ac: [{ hex: "c0merge", flight: "WJA1164", r: "C-MERGE", t: "B38M", alt_baro: 31000, gs: 438, track: 117, lat: 53.6, lon: -113.6 }] }));
    throw new Error(`unexpected lookup: ${url}`);
  } };
  const response = await handle(request("/flightdata", { headers: { "X-Device-Key": key } }), store, source);
  const [flight] = (await response.json()).flights;
  assert.equal(flight.specialFlight, true);
  assert.equal(flight.speedKt, 438);
  assert.equal(flight.trackDeg, 117);
});

test("confirmed carrier corrections override a stale third-party airline record", async () => {
  const { store, key } = await setup();
  let airlineLookupCalled = false;
  const source = { fetch: async (url) => {
    if (String(url).includes("/api/0/routeset")) return new Response(JSON.stringify([]));
    if (String(url).includes("api.adsbdb.com/v0/airline/AKT")) {
      airlineLookupCalled = true;
      return new Response(JSON.stringify({ response: [{ name: "Karat", icao: "AKT", country: "Russia" }] }));
    }
    assert.match(String(url), /api\.adsb\.lol\/v2\/point/);
    return new Response(JSON.stringify({ ac: [{ flight: "AKT1605", t: "B737", lat: 53.6, lon: -113.6, dst: 5 }] }));
  } };
  const response = await handle(request("/flightdata", { headers: { "X-Device-Key": key } }), store, source);
  const [flight] = (await response.json()).flights;
  assert.equal(flight.airline, "AKT");
  assert.equal(flight.airlineName, "Canadian North");
  assert.equal(flight.airlineCountry, "Canada");
  assert.equal(airlineLookupCalled, false);
});

test("single-use QR pairing creates a browser session that can change preferences", async () => {
  const { store, key } = await setup();
  const pairing = await handle(request("/api/device/pairing", { method: "POST", headers: { "X-Device-Key": key } }), store);
  const { pairUrl } = await pairing.json();
  const claimed = await handle(request(new URL(pairUrl).pathname), store);
  assert.equal(claimed.status, 302);
  const cookie = claimed.headers.get("set-cookie").split(";")[0];
  assert.equal((await handle(request(new URL(pairUrl).pathname), store)).status, 410);
  const freshMapSource = { fetch: async (url, init) => {
    if (String(url).includes("/v2/point/")) assert.match(String(url), /\/53\.5\/\-113\.5\/53\.995/);
    return liveSource.fetch(url, init);
  } };
  const flights = await handle(request("/api/settings/flights", { headers: { Cookie: cookie } }), store, freshMapSource);
  assert.equal(flights.status, 200);
  assert.equal((await flights.json()).flights[0].flightNumber, "WJA410");
  assert.equal(await store.getSnapshot("test"), null);
  const selectedAreaSource = { fetch: async (url, init) => {
    if (String(url).includes("/v2/point/")) assert.match(String(url), /\/53\.5\/\-113\.5\/13\.498/);
    return liveSource.fetch(url, init);
  } };
  const selectedArea = await handle(request("/api/settings/flights?latitude=53.5&longitude=-113.5&radiusKm=25", { headers: { Cookie: cookie } }), store, selectedAreaSource);
  assert.equal(selectedArea.status, 200);
  assert.equal((await selectedArea.json()).flights.length, 1);
  const changed = await handle(request("/api/settings", { method: "PUT", headers: { Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify({ name: "Kitchen sky", latitude: 51.05, longitude: -114.07, radiusKm: 50, includeGrounded: true, hideIncompleteData: true, debugPack: "canadian-scheduled" }) }), store);
  assert.equal(changed.status, 200);
  const settings = await handle(request("/api/settings", { headers: { Cookie: cookie } }), store);
  assert.deepEqual(await settings.json(), { id: "test", name: "Kitchen sky", latitude: 51.05, longitude: -114.07, radiusKm: 50, includeGrounded: true, hideIncompleteData: true, debugPack: "canadian-scheduled", rotationRequested: false });
  await store.putSnapshot("test", { flights: [] }, Math.floor(Date.now() / 1000));
  const added = await handle(request("/api/settings/tracked-flights", { method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify({ title: "A visit", flightNumber: "wja 410", flightDate: "2030-01-02" }) }), store);
  assert.equal(added.status, 201);
  const { trackedFlight } = await added.json();
  assert.equal(trackedFlight.flightNumber, "WJA410");
  assert.equal(await store.getSnapshot("test"), null);
  const list = await handle(request("/api/settings/tracked-flights", { headers: { Cookie: cookie } }), store);
  assert.equal((await list.json()).trackedFlights.length, 1);
  await store.putSnapshot("test", { flights: [{ specialFlight: true }] }, Math.floor(Date.now() / 1000));
  await store.putFlightStatus(trackedFlight.id, { payload: { status: "scheduled" }, fetchedAt: Math.floor(Date.now() / 1000) });
  const removed = await handle(request(`/api/settings/tracked-flights/${trackedFlight.id}`, { method: "DELETE", headers: { Cookie: cookie } }), store);
  assert.equal(removed.status, 200);
  assert.deepEqual(await removed.json(), { ok: true });
  assert.equal(await store.getSnapshot("test"), null);
  assert.equal(await store.getFlightStatus(trackedFlight.id), null);
  const emptyList = await handle(request("/api/settings/tracked-flights", { headers: { Cookie: cookie } }), store);
  assert.equal((await emptyList.json()).trackedFlights.length, 0);
});

test("rotation is requested by owner and applied only after authenticated device check-in", async () => {
  const { store, key } = await setup();
  const token = "a".repeat(43); await store.createSession(await hash(token), "test", Math.floor(Date.now() / 1000) + 60, Math.floor(Date.now() / 1000));
  const owner = { Cookie: `plane_session=${token}` };
  assert.equal((await handle(request("/api/settings/request-key-rotation", { method: "POST", headers: owner }), store)).status, 200);
  const config = await handle(request("/api/device/config", { headers: { "X-Device-Key": key } }), store);
  const configBody = await config.json();
  assert.equal(configBody.name, "Test display");
  assert.equal(configBody.rotateKey, true);
  assert.equal(config.headers.get("Cache-Control"), "no-store");
  const rotated = await handle(request("/api/device/rotate", { method: "POST", headers: { "X-Device-Key": key } }), store);
  const { deviceKey } = await rotated.json();
  assert.match(deviceKey, /^[A-Za-z0-9_-]{43}$/);
  assert.equal((await handle(request("/flightdata", { headers: { "X-Device-Key": deviceKey } }), store, liveSource)).status, 200);
});

test("a live special flight carries cached optional AirLabs ETA data without affecting its ADS-B tracking", async () => {
  const { store, key } = await setup();
  await store.addTrackedFlight({ id: "status-flight", deviceId: "test", flightNumber: "WJA1098", statusIdentifier: "WS1098", identifierType: "flightNumber", title: "Phoenix", flightDate: new Date().toISOString().slice(0, 10), createdAt: Date.now() });
  let airLabsCalls = 0;
  const source = { fetch: async (url, init) => {
    if (String(url).includes("airlabs.co/api/v9/flight")) {
      airLabsCalls++;
      assert.match(String(url), /flight_iata=WS1098/);
      return new Response(JSON.stringify({ response: { status: "en-route", dep_time: "2026-11-01 09:00", arr_time: "2026-11-01 10:00", arr_estimated: "2026-11-01 10:30", arr_delayed: 30 } }));
    }
    if (String(url).includes("/v2/callsign/WJA1098")) return new Response(JSON.stringify({ ac: [{ hex: "c0status", flight: "WJA1098", r: "C-ETA", t: "B38M", alt_baro: 34000, gs: 440, track: 180, lat: 44, lon: -112 }] }));
    if (String(url).includes("/api/0/routeset")) return new Response(JSON.stringify([]));
    if (String(url).includes("/v2/point/")) return new Response(JSON.stringify({ ac: [] }));
    return new Response(JSON.stringify({ response: [] }));
  } };
  const response = await handle(request("/flightdata", { headers: { "X-Device-Key": key } }), store, { ...source, AIRLABS_API_KEY: "test-key" });
  const [flight] = (await response.json()).flights;
  assert.equal(flight.flightStatus.estimatedArrival, "2026-11-01 10:30");
  assert.equal(flight.flightStatus.arrivalDelayMinutes, 30);
  assert.equal(flight.flightStatus.etaDisplay, "10:30");
  assert.equal(flight.flightStatus.arrivalDelayPercent, 50);
  assert.equal(flight.flightProgressPercent, 100);
  assert.equal(flight.flightProgressEstimated, true);
  assert.equal(airLabsCalls, 1);
});

test("ticket flight numbers resolve to operating ADS-B callsign choices", async () => {
  const { store } = await setup();
  const token = "b".repeat(43);
  await store.createSession(await hash(token), "test", Math.floor(Date.now() / 1000) + 60, Math.floor(Date.now() / 1000));
  const source = { fetch: async (url, init = {}) => {
    if (String(url).includes("/v2/callsign/WJA1098")) return new Response(JSON.stringify({ ac: [{ flight: "WJA1098", lat: 53.5, lon: -113.5 }] }));
    if (String(url).includes("/v2/callsign/WEN1098")) return new Response(JSON.stringify({ ac: [{ flight: "WEN1098", lat: 53.5, lon: -113.5 }] }));
    if (String(url).includes("/api/0/routeset")) {
      const callsign = JSON.parse(init.body).planes[0].callsign;
      const destination = callsign === "WJA1098" ? "YYC" : "YXE";
      return new Response(JSON.stringify([{ callsign, _airports: [{ iata: "YEG" }, { iata: destination }] }]));
    }
    throw new Error(`unexpected lookup: ${url}`);
  } };
  const response = await handle(request("/api/settings/tracked-flights/resolve", { method: "POST", headers: { Cookie: `plane_session=${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ identifier: "ws 1098", identifierType: "flightNumber" }) }), store, source);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(body.candidates.map(candidate => candidate.identifier), ["WJA1098", "WEN1098"]);
  assert.equal(body.candidates[0].statusIdentifier, "WS1098");
  assert.deepEqual(body.candidates.map(candidate => candidate.route), ["YEG → YYC", "YEG → YXE"]);
});
