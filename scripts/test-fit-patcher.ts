import assert from "node:assert/strict";
import { Decoder, Encoder, Profile, Stream } from "@garmin/fitsdk";
import { patchFitFileForGarminVo2Max } from "../src/lib/fit/patcher.ts";

// 1. Build a synthetic MyWhoosh-like cycling FIT file (15 min ride with power + HR, missing session averages, bogus temp)
const encoder = new Encoder();
const startTime = new Date("2026-11-29T10:00:00Z");

encoder.writeMesg({
  mesgNum: Profile.MesgNum.FILE_ID,
  type: 4, // activity
  manufacturer: 255, // development / third-party
  product: 999,
  serialNumber: 12345,
  timeCreated: startTime,
});

encoder.writeMesg({
  mesgNum: Profile.MesgNum.EVENT,
  timestamp: startTime,
  event: 0, // timer
  eventType: 0, // start
});

const durationSec = 900; // 15 minutes
for (let i = 0; i < durationSec; i++) {
  const ts = new Date(startTime.getTime() + i * 1000);
  const power = 210 + Math.round(Math.sin(i / 30) * 35);
  const hr = 148 + Math.round(Math.sin(i / 60) * 10);
  encoder.writeMesg({
    mesgNum: Profile.MesgNum.RECORD,
    timestamp: ts,
    distance: i * 9.5,
    speed: 9.5,
    power,
    heartRate: hr,
    cadence: 88,
    altitude: 100 + Math.sin(i / 100) * 15,
    temperature: 25, // bogus MyWhoosh indoor temperature
  });
}

const endTime = new Date(startTime.getTime() + durationSec * 1000);

encoder.writeMesg({
  mesgNum: Profile.MesgNum.EVENT,
  timestamp: endTime,
  event: 0,
  eventType: 4, // stop_all
});

encoder.writeMesg({
  mesgNum: Profile.MesgNum.SESSION,
  timestamp: endTime,
  startTime,
  totalElapsedTime: durationSec,
  totalTimerTime: durationSec,
  sport: 2,
  subSport: 0,
  avgTemperature: 25,
});

encoder.writeMesg({
  mesgNum: Profile.MesgNum.ACTIVITY,
  timestamp: endTime,
  totalTimerTime: durationSec,
  numSessions: 1,
  type: 0,
  event: 26,
  eventType: 1,
});

const rawFit = encoder.close();

// 2. Patch for Garmin Edge 1040 (productId 3843)
const result = patchFitFileForGarminVo2Max(rawFit, {
  deviceName: "Garmin Edge 1040",
  productId: 3843,
  serialNumber: 3428910452,
  softwareVersion: 24.19,
  fixSessionAverages: true,
  stripTemperature: true,
  setVirtualCycling: true,
});

assert.equal(result.metrics.vo2maxEligible, true, "Ride should be VO2 max eligible");
assert.ok(
  (result.metrics.avgPowerWatts ?? 0) >= 209 && (result.metrics.avgPowerWatts ?? 0) <= 212,
  `Avg power should be recomputed (~210W), got ${result.metrics.avgPowerWatts}`
);
assert.ok(
  (result.metrics.normalizedPowerWatts ?? 0) >= 210,
  "Normalized power should be computed"
);
assert.ok(
  (result.metrics.avgHrBpm ?? 0) >= 145 && (result.metrics.avgHrBpm ?? 0) <= 152,
  "Avg HR should be recomputed"
);

// 3. Re-decode the patched FIT file to verify binary integrity & Garmin headers
const verifyDecoder = new Decoder(Stream.fromByteArray(result.patchedBytes));
assert.equal(verifyDecoder.isFIT(), true, "Patched output must be valid FIT");
assert.equal(verifyDecoder.checkIntegrity(), true, "Patched FIT CRC integrity must pass");

const { messages, errors } = verifyDecoder.read({
  convertTypesToStrings: false,
  convertDateTimesToDates: true,
});

assert.equal(errors.length, 0, `Unexpected decode errors: ${errors.join(", ")}`);
assert.equal(messages.fileIdMesgs[0].manufacturer, 1, "file_id manufacturer must be Garmin (1)");
assert.equal(messages.fileIdMesgs[0].product, 3843, "file_id product must be Edge 1040 (3843)");
assert.equal(messages.fileIdMesgs[0].serialNumber, 3428910452, "file_id serial must match");
assert.ok(messages.deviceInfoMesgs.length >= 1, "creator device_info must be present");
assert.equal(messages.deviceInfoMesgs[0].manufacturer, 1, "device_info manufacturer must be Garmin (1)");
assert.equal(messages.deviceInfoMesgs[0].product, 3843, "device_info product must be Edge 1040 (3843)");
assert.equal(messages.sessionMesgs[0].sport, 2, "session sport must be cycling (2)");
assert.equal(messages.sessionMesgs[0].subSport, 58, "session subSport must be virtual_activity (58)");
assert.ok(
  messages.sessionMesgs[0].avgPower >= 209 && messages.sessionMesgs[0].avgPower <= 212,
  "session avgPower must be written into FIT"
);
assert.equal(messages.sessionMesgs[0].avgTemperature, undefined, "session temperature must be stripped");
assert.equal(messages.recordMesgs[0].temperature, undefined, "record temperature must be stripped");

console.log("PASS: FIT patcher verified with valid CRC, Garmin Edge 1040 headers, NP/HR/Power averages, and VO2 Max eligibility!");
console.log("Metrics:", result.metrics);
