import { Decoder, Encoder, Profile, Stream } from "npm:@garmin/fitsdk@21.222.0";

export interface FitPatchConfig {
  deviceName: string;
  productId: number;
  serialNumber: number;
  softwareVersion: number;
  fixSessionAverages: boolean;
  stripTemperature: boolean;
  setVirtualCycling: boolean;
}

export interface FitActivityMetrics {
  startedAt: string | null;
  durationSeconds: number | null;
  distanceMeters: number | null;
  avgPowerWatts: number | null;
  maxPowerWatts: number | null;
  normalizedPowerWatts: number | null;
  avgHrBpm: number | null;
  maxHrBpm: number | null;
  avgCadenceRpm: number | null;
  elevationGainMeters: number | null;
  calories: number | null;
  recordCount: number;
  powerCoveragePct: number;
  hrCoveragePct: number;
  vo2maxEligible: boolean;
  vo2maxEligibilityNotes: string;
}

export interface FitPatchResult {
  patchedBytes: Uint8Array;
  metrics: FitActivityMetrics;
  originalManufacturer: string | number | null;
  originalProduct: string | number | null;
  warnings: string[];
}

interface OrderedMessage {
  mesgNum: number;
  mesg: Record<string, unknown>;
}

const GARMIN_MANUFACTURER_ID = 1;

export function resolveGarminDeviceName(productId: number, fallbackKey?: string): string {
  const map = Profile.types.garminProduct as Record<string, string> | undefined;
  const raw = map?.[String(productId)];
  if (raw) {
    const formatted = raw
      .replace(/^fr(\d)/i, "Forerunner $1")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/([a-zA-Z])(\d)/g, "$1 $2")
      .replace(/\b\w/g, (c) => c.toUpperCase());
    return `Garmin ${formatted}`;
  }
  if (fallbackKey) {
    return `Garmin ${fallbackKey.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())}`;
  }
  return `Garmin (${productId})`;
}

function computeNormalizedPower(powerSamples: number[]): number | null {
  if (powerSamples.length < 30) return null;
  const rolling: number[] = [];
  let windowSum = 0;
  for (let i = 0; i < powerSamples.length; i++) {
    windowSum += powerSamples[i];
    if (i >= 30) {
      windowSum -= powerSamples[i - 30];
    }
    if (i >= 29) {
      rolling.push(windowSum / 30);
    }
  }
  if (rolling.length === 0) return null;
  let fourthSum = 0;
  for (const val of rolling) {
    fourthSum += Math.pow(val, 4);
  }
  const np = Math.pow(fourthSum / rolling.length, 0.25);
  return Number.isFinite(np) ? Math.round(np) : null;
}

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return null;
}

function toIsoDate(value: unknown): string | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  return null;
}

function sanitizeMessageForEncoder(mesg: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(mesg)) {
    if (value === undefined || value === null) continue;
    // Skip unknown numeric field keys that Encoder cannot map cleanly
    if (/^\d+$/.test(key)) continue;
    // Skip developerFields blob unless needed; standard FIT fields are what Garmin Firstbeat reads
    if (key === "developerFields") continue;
    cleaned[key] = value;
  }
  return cleaned;
}

export function patchFitFileForGarminVo2Max(
  inputBytes: Uint8Array,
  config: FitPatchConfig
): FitPatchResult {
  const stream = Stream.fromByteArray(inputBytes);
  const decoder = new Decoder(stream);

  if (!decoder.isFIT()) {
    throw new Error("Input file is not a valid binary FIT file.");
  }

  const orderedMessages: OrderedMessage[] = [];
  const warnings: string[] = [];

  const { errors } = decoder.read({
    applyScaleAndOffset: true,
    expandSubFields: false,
    expandComponents: true,
    convertTypesToStrings: false,
    convertDateTimesToDates: true,
    includeUnknownData: false,
    mergeHeartRates: true,
    mesgListener: (mesgNum: number, mesg: Record<string, unknown>) => {
      orderedMessages.push({
        mesgNum,
        mesg: { ...mesg },
      });
    },
  });

  if (errors && errors.length > 0) {
    for (const err of errors) {
      warnings.push(String(err));
    }
  }

  if (orderedMessages.length === 0) {
    throw new Error("FIT file decoded with zero messages.");
  }

  // Track original device metadata and compute record statistics
  let originalManufacturer: string | number | null = null;
  let originalProduct: string | number | null = null;

  const powerSamples: number[] = [];
  const hrSamples: number[] = [];
  const cadenceSamples: number[] = [];
  let recordCount = 0;
  let recordsWithPower = 0;
  let recordsWithHr = 0;
  let firstTimestamp: Date | null = null;
  let lastTimestamp: Date | null = null;
  let maxDistance = 0;
  let totalAscentCalc = 0;
  let prevAltitude: number | null = null;

  for (const item of orderedMessages) {
    if (item.mesgNum === Profile.MesgNum.FILE_ID) {
      originalManufacturer = (item.mesg.manufacturer as string | number) ?? null;
      originalProduct =
        (item.mesg.garminProduct as string | number) ??
        (item.mesg.product as string | number) ??
        null;
    }

    if (item.mesgNum === Profile.MesgNum.RECORD) {
      recordCount++;
      const ts = item.mesg.timestamp;
      if (ts instanceof Date && !Number.isNaN(ts.getTime())) {
        if (!firstTimestamp || ts < firstTimestamp) firstTimestamp = ts;
        if (!lastTimestamp || ts > lastTimestamp) lastTimestamp = ts;
      }

      const power = toFiniteNumber(item.mesg.power);
      if (power !== null && power >= 0 && power < 3000) {
        powerSamples.push(power);
        if (power > 0) recordsWithPower++;
      }

      const hr = toFiniteNumber(item.mesg.heartRate);
      if (hr !== null && hr > 30 && hr < 240) {
        hrSamples.push(hr);
        recordsWithHr++;
      }

      const cadence = toFiniteNumber(item.mesg.cadence);
      if (cadence !== null && cadence > 0 && cadence < 220) {
        cadenceSamples.push(cadence);
      }

      const dist = toFiniteNumber(item.mesg.distance);
      if (dist !== null && dist > maxDistance) {
        maxDistance = dist;
      }

      const alt =
        toFiniteNumber(item.mesg.enhancedAltitude) ?? toFiniteNumber(item.mesg.altitude);
      if (alt !== null) {
        if (prevAltitude !== null && alt > prevAltitude) {
          totalAscentCalc += alt - prevAltitude;
        }
        prevAltitude = alt;
      }
    }
  }

  const avgPowerCalc =
    powerSamples.length > 0
      ? Math.round(powerSamples.reduce((a, b) => a + b, 0) / powerSamples.length)
      : null;
  const maxPowerCalc =
    powerSamples.length > 0 ? Math.round(Math.max(...powerSamples)) : null;
  const normalizedPowerCalc = computeNormalizedPower(powerSamples);

  const avgHrCalc =
    hrSamples.length > 0
      ? Math.round(hrSamples.reduce((a, b) => a + b, 0) / hrSamples.length)
      : null;
  const maxHrCalc = hrSamples.length > 0 ? Math.round(Math.max(...hrSamples)) : null;

  const avgCadenceCalc =
    cadenceSamples.length > 0
      ? Math.round(cadenceSamples.reduce((a, b) => a + b, 0) / cadenceSamples.length)
      : null;
  const maxCadenceCalc =
    cadenceSamples.length > 0 ? Math.round(Math.max(...cadenceSamples)) : null;

  const elapsedFromRecords =
    firstTimestamp && lastTimestamp
      ? Math.max(1, Math.round((lastTimestamp.getTime() - firstTimestamp.getTime()) / 1000))
      : null;

  const safeSerial = Math.max(1, Math.min(4294967294, Math.trunc(config.serialNumber)));
  const softwareVersionInt = Math.round(config.softwareVersion * 100);

  let hasFileCreator = false;
  let hasCreatorDeviceInfo = false;
  let sessionSummary: Record<string, unknown> | null = null;

  // Patch messages in place while preserving original order
  for (const item of orderedMessages) {
    const { mesgNum, mesg } = item;

    if (mesgNum === Profile.MesgNum.FILE_ID) {
      mesg.type = 4; // activity
      mesg.manufacturer = GARMIN_MANUFACTURER_ID;
      mesg.product = config.productId;
      delete mesg.garminProduct;
      mesg.serialNumber = safeSerial;
      if (!mesg.timeCreated && firstTimestamp) {
        mesg.timeCreated = firstTimestamp;
      }
    } else if (mesgNum === Profile.MesgNum.FILE_CREATOR) {
      hasFileCreator = true;
      mesg.softwareVersion = softwareVersionInt;
      mesg.hardwareVersion = mesg.hardwareVersion ?? 0;
    } else if (mesgNum === Profile.MesgNum.DEVICE_INFO) {
      const idx = toFiniteNumber(mesg.deviceIndex);
      if (idx === null || idx === 0) {
        hasCreatorDeviceInfo = true;
        mesg.deviceIndex = 0; // creator
        mesg.manufacturer = GARMIN_MANUFACTURER_ID;
        mesg.product = config.productId;
        delete mesg.garminProduct;
        mesg.serialNumber = safeSerial;
        mesg.softwareVersion = config.softwareVersion;
        mesg.sourceType = 5; // local
      }
    } else if (mesgNum === Profile.MesgNum.RECORD) {
      if (config.stripTemperature) {
        delete mesg.temperature;
      }
    } else if (mesgNum === Profile.MesgNum.SPORT) {
      if (config.setVirtualCycling) {
        mesg.sport = 2; // cycling
        mesg.subSport = 58; // virtual_activity
      }
    } else if (mesgNum === Profile.MesgNum.SESSION) {
      sessionSummary = mesg;
      if (config.setVirtualCycling) {
        mesg.sport = 2; // cycling
        mesg.subSport = 58; // virtual_activity
      }
      if (config.stripTemperature) {
        delete mesg.avgTemperature;
        delete mesg.maxTemperature;
        delete mesg.minTemperature;
      }
      if (config.fixSessionAverages) {
        if (!toFiniteNumber(mesg.avgPower) && avgPowerCalc !== null) {
          mesg.avgPower = avgPowerCalc;
        }
        if (!toFiniteNumber(mesg.maxPower) && maxPowerCalc !== null) {
          mesg.maxPower = maxPowerCalc;
        }
        if (!toFiniteNumber(mesg.normalizedPower) && normalizedPowerCalc !== null) {
          mesg.normalizedPower = normalizedPowerCalc;
        }
        if (!toFiniteNumber(mesg.avgHeartRate) && avgHrCalc !== null) {
          mesg.avgHeartRate = avgHrCalc;
        }
        if (!toFiniteNumber(mesg.maxHeartRate) && maxHrCalc !== null) {
          mesg.maxHeartRate = maxHrCalc;
        }
        if (!toFiniteNumber(mesg.avgCadence) && avgCadenceCalc !== null) {
          mesg.avgCadence = avgCadenceCalc;
        }
        if (!toFiniteNumber(mesg.maxCadence) && maxCadenceCalc !== null) {
          mesg.maxCadence = maxCadenceCalc;
        }
        if (!toFiniteNumber(mesg.totalDistance) && maxDistance > 0) {
          mesg.totalDistance = maxDistance;
        }
        if (!toFiniteNumber(mesg.totalAscent) && totalAscentCalc > 0) {
          mesg.totalAscent = Math.round(totalAscentCalc);
        }
        if (!toFiniteNumber(mesg.totalTimerTime) && elapsedFromRecords !== null) {
          mesg.totalTimerTime = elapsedFromRecords;
        }
        if (!toFiniteNumber(mesg.totalElapsedTime) && elapsedFromRecords !== null) {
          mesg.totalElapsedTime = elapsedFromRecords;
        }
        if (!toFiniteNumber(mesg.totalCalories) && avgPowerCalc && elapsedFromRecords) {
          // Cycling mechanical work in kJ ~= kcal at ~24% human efficiency
          mesg.totalCalories = Math.round((avgPowerCalc * elapsedFromRecords) / 1000);
        }
      }
    } else if (mesgNum === Profile.MesgNum.LAP) {
      if (config.setVirtualCycling) {
        mesg.sport = 2;
        mesg.subSport = 58;
      }
      if (config.stripTemperature) {
        delete mesg.avgTemperature;
        delete mesg.maxTemperature;
        delete mesg.minTemperature;
      }
    }
  }

  // Inject missing file_creator and creator device_info right after file_id
  const fileIdIndex = orderedMessages.findIndex(
    (m) => m.mesgNum === Profile.MesgNum.FILE_ID
  );
  const insertPos = fileIdIndex >= 0 ? fileIdIndex + 1 : 0;
  const injected: OrderedMessage[] = [];

  if (!hasFileCreator) {
    injected.push({
      mesgNum: Profile.MesgNum.FILE_CREATOR,
      mesg: {
        softwareVersion: softwareVersionInt,
        hardwareVersion: 0,
      },
    });
  }

  if (!hasCreatorDeviceInfo) {
    injected.push({
      mesgNum: Profile.MesgNum.DEVICE_INFO,
      mesg: {
        timestamp: firstTimestamp ?? new Date(),
        deviceIndex: 0,
        manufacturer: GARMIN_MANUFACTURER_ID,
        product: config.productId,
        serialNumber: safeSerial,
        softwareVersion: config.softwareVersion,
        sourceType: 5,
      },
    });
  }

  if (injected.length > 0) {
    orderedMessages.splice(insertPos, 0, ...injected);
  }

  // Re-encode preserving message order
  const encoder = new Encoder();
  for (const item of orderedMessages) {
    const clean = sanitizeMessageForEncoder(item.mesg);
    try {
      encoder.writeMesg({
        mesgNum: item.mesgNum,
        ...clean,
      });
    } catch (err) {
      warnings.push(
        `Skipped non-encodable message ${item.mesgNum}: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  }

  const patchedBytes = encoder.close();

  // Compute VO2 Max eligibility report
  const durationSeconds =
    toFiniteNumber(sessionSummary?.totalTimerTime) ??
    toFiniteNumber(sessionSummary?.totalElapsedTime) ??
    elapsedFromRecords;
  const powerCoveragePct =
    recordCount > 0 ? Math.round((recordsWithPower / recordCount) * 100) : 0;
  const hrCoveragePct =
    recordCount > 0 ? Math.round((recordsWithHr / recordCount) * 100) : 0;

  const eligibilityReasons: string[] = [];
  if (!durationSeconds || durationSeconds < 600) {
    eligibilityReasons.push(
      `Duration (${Math.round((durationSeconds ?? 0) / 60)} min) is under Garmin's 10–20 min minimum for VO2 max.`
    );
  }
  if (powerCoveragePct < 50) {
    eligibilityReasons.push(
      `Low power stream coverage (${powerCoveragePct}%) — Garmin cycling VO2 max requires continuous power.`
    );
  }
  if (hrCoveragePct < 50) {
    eligibilityReasons.push(
      `Missing or low heart rate stream (${hrCoveragePct}%) — Garmin cycling VO2 max requires heart rate.`
    );
  }

  const vo2maxEligible = eligibilityReasons.length === 0;
  const vo2maxEligibilityNotes = vo2maxEligible
    ? `Ready for Garmin Cycling VO2 Max & Training Status (${Math.round(
        (durationSeconds ?? 0) / 60
      )} min, ${powerCoveragePct}% power, ${hrCoveragePct}% HR, stamped as ${config.deviceName}).`
    : eligibilityReasons.join(" ");

  const metrics: FitActivityMetrics = {
    startedAt:
      toIsoDate(sessionSummary?.startTime) ??
      toIsoDate(firstTimestamp),
    durationSeconds: durationSeconds !== null ? Math.round(durationSeconds) : null,
    distanceMeters:
      toFiniteNumber(sessionSummary?.totalDistance) ??
      (maxDistance > 0 ? Math.round(maxDistance * 100) / 100 : null),
    avgPowerWatts:
      toFiniteNumber(sessionSummary?.avgPower) !== null
        ? Math.round(sessionSummary!.avgPower as number)
        : avgPowerCalc,
    maxPowerWatts:
      toFiniteNumber(sessionSummary?.maxPower) !== null
        ? Math.round(sessionSummary!.maxPower as number)
        : maxPowerCalc,
    normalizedPowerWatts:
      toFiniteNumber(sessionSummary?.normalizedPower) !== null
        ? Math.round(sessionSummary!.normalizedPower as number)
        : normalizedPowerCalc,
    avgHrBpm:
      toFiniteNumber(sessionSummary?.avgHeartRate) !== null
        ? Math.round(sessionSummary!.avgHeartRate as number)
        : avgHrCalc,
    maxHrBpm:
      toFiniteNumber(sessionSummary?.maxHeartRate) !== null
        ? Math.round(sessionSummary!.maxHeartRate as number)
        : maxHrCalc,
    avgCadenceRpm:
      toFiniteNumber(sessionSummary?.avgCadence) !== null
        ? Math.round(sessionSummary!.avgCadence as number)
        : avgCadenceCalc,
    elevationGainMeters:
      toFiniteNumber(sessionSummary?.totalAscent) ??
      (totalAscentCalc > 0 ? Math.round(totalAscentCalc) : null),
    calories:
      toFiniteNumber(sessionSummary?.totalCalories) !== null
        ? Math.round(sessionSummary!.totalCalories as number)
        : null,
    recordCount,
    powerCoveragePct,
    hrCoveragePct,
    vo2maxEligible,
    vo2maxEligibilityNotes,
  };

  return {
    patchedBytes,
    metrics,
    originalManufacturer,
    originalProduct,
    warnings,
  };
}
