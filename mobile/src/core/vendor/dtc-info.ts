/**
 * What the format of a trouble code says about it (SAE J2012 / ISO 15031-6
 * structure), without claiming a specific meaning. A code's exact meaning is
 * defined by SAE for generic codes and by each manufacturer otherwise; this
 * module only reports the system, which of those applies and, for SAE-defined
 * codes in well-known ranges, the area the range belongs to.
 */

export type DtcDefinition = "sae" | "manufacturer" | "varies";

export type DtcInfo = {
  system: "powertrain" | "chassis" | "body" | "network";
  /** Who defines the meaning: SAE (same on every make), the manufacturer, or it depends on the exact code. */
  definition: DtcDefinition;
  /** The area an SAE-defined code's range belongs to (a group of codes, not this code's meaning). Absent when not known. */
  area?: string;
};

const SYSTEMS = { P: "powertrain", C: "chassis", B: "body", U: "network" } as const;

const FUEL_AIR = "fuel and air metering";
const FUEL_AIR_EMISSION = "fuel and air metering and auxiliary emission controls";
const IGNITION = "ignition system or misfire";
const EMISSION = "auxiliary emission controls";
const COMPUTER = "computer and output circuits";
const TRANSMISSION = "transmission";
const HYBRID = "hybrid or electric propulsion";
const LOST_COMMUNICATION = "lost communication with a control module";

/**
 * Areas of SAE-defined ranges, keyed by the first three characters. Only the
 * commonly published ranges are listed; anything else gets no area rather
 * than a guess.
 */
const AREAS: Record<string, string> = {
  P00: FUEL_AIR_EMISSION, P01: FUEL_AIR, P02: FUEL_AIR, P03: IGNITION, P04: EMISSION,
  P05: "vehicle speed, idle control and auxiliary inputs", P06: COMPUTER,
  P07: TRANSMISSION, P08: TRANSMISSION, P09: TRANSMISSION,
  P0A: HYBRID, P0B: HYBRID, P0C: HYBRID,
  P20: FUEL_AIR_EMISSION, P21: FUEL_AIR_EMISSION, P22: FUEL_AIR_EMISSION, P23: IGNITION, P24: EMISSION,
  P25: "auxiliary inputs", P26: COMPUTER, P27: TRANSMISSION, P2A: FUEL_AIR_EMISSION,
  U00: "network electrical (the data bus itself)",
  U01: LOST_COMMUNICATION, U02: LOST_COMMUNICATION,
  U03: "software incompatibility between control modules",
  U04: "invalid data received from a control module",
};

export function describeDtc(code: string): DtcInfo | null {
  const m = /^([PCBU])([0-3])([0-9A-F])[0-9A-F]{2}$/.exec(code);
  if (!m) return null;
  const letter = m[1] as keyof typeof SYSTEMS;
  const type = m[2];
  const third = m[3];
  let definition: DtcDefinition;
  if (letter === "P") {
    // P0 and P2 are SAE-defined, P1 is manufacturer-defined, and P3 is split:
    // P3000-P33FF manufacturer-defined, P3400 and above SAE-defined.
    if (type === "0" || type === "2") definition = "sae";
    else if (type === "1") definition = "manufacturer";
    else definition = parseInt(third, 16) <= 3 ? "manufacturer" : "sae";
  } else {
    // B, C and U: 0 is SAE-defined, 1 and 2 are manufacturer-defined, and 3 depends on the code.
    definition = type === "0" ? "sae" : type === "3" ? "varies" : "manufacturer";
  }
  const area = definition === "sae" ? AREAS[code.slice(0, 3)] : undefined;
  return { system: SYSTEMS[letter], definition, ...(area ? { area } : {}) };
}

/** code_info for a result: one entry per distinct code, or undefined when there are none. */
export function codeInfo(codes: Array<string | null | undefined>): Record<string, DtcInfo> | undefined {
  const out: Record<string, DtcInfo> = {};
  for (const code of codes) {
    if (!code || code in out) continue;
    const info = describeDtc(code);
    if (info) out[code] = info;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
