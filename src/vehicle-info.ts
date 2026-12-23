/**
 * Standard Mode 01 PIDs whose value is a code from a table, not a number:
 * 03 (fuel system status), 1C (OBD standard the vehicle complies with) and
 * 51 (fuel type). Also 13 and 1D (which oxygen sensor locations are fitted),
 * whose value is one bit per location.
 * The names follow the widely published SAE J1979 tables; they have not been
 * checked against the text of the standard. A code outside the tables keeps
 * its number and gets name null instead of a guess.
 */
const OBD_STANDARDS: Record<number, string> = {
  1: "OBD-II as defined by CARB",
  2: "OBD as defined by the EPA",
  3: "OBD and OBD-II",
  4: "OBD-I",
  5: "Not OBD compliant",
  6: "EOBD (Europe)",
  7: "EOBD and OBD-II",
  8: "EOBD and OBD",
  9: "EOBD, OBD and OBD-II",
  10: "JOBD (Japan)",
  11: "JOBD and OBD-II",
  12: "JOBD and EOBD",
  13: "JOBD, EOBD and OBD-II",
  17: "Engine Manufacturer Diagnostics (EMD)",
  18: "Engine Manufacturer Diagnostics Enhanced (EMD+)",
  19: "Heavy Duty On-Board Diagnostics, child/partial (HD OBD-C)",
  20: "Heavy Duty On-Board Diagnostics (HD OBD)",
  21: "World Wide Harmonized OBD (WWH OBD)",
  23: "Heavy Duty Euro OBD Stage I without NOx control (HD EOBD-I)",
  24: "Heavy Duty Euro OBD Stage I with NOx control (HD EOBD-I N)",
  25: "Heavy Duty Euro OBD Stage II without NOx control (HD EOBD-II)",
  26: "Heavy Duty Euro OBD Stage II with NOx control (HD EOBD-II N)",
  28: "Brazil OBD Phase 1 (OBDBr-1)",
  29: "Brazil OBD Phase 2 (OBDBr-2)",
  30: "Korean OBD (KOBD)",
  31: "India OBD I (IOBD I)",
  32: "India OBD II (IOBD II)",
  33: "Heavy Duty Euro OBD Stage VI (HD EOBD-IV)",
};

const FUEL_TYPES: Record<number, string> = {
  1: "Gasoline",
  2: "Methanol",
  3: "Ethanol",
  4: "Diesel",
  5: "LPG",
  6: "CNG",
  7: "Propane",
  8: "Electric",
  9: "Bifuel running gasoline",
  10: "Bifuel running methanol",
  11: "Bifuel running ethanol",
  12: "Bifuel running LPG",
  13: "Bifuel running CNG",
  14: "Bifuel running propane",
  15: "Bifuel running electricity",
  16: "Bifuel running electric and combustion engine",
  17: "Hybrid gasoline",
  18: "Hybrid ethanol",
  19: "Hybrid diesel",
  20: "Hybrid electric",
  21: "Hybrid running electric and combustion engine",
  22: "Hybrid regenerative",
  23: "Bifuel running diesel",
};

/** PID 03: exactly one bit is set per fuel system. Any other value is not in the table. */
const FUEL_SYSTEM_STATES: Record<number, string> = {
  1: "Open loop: engine not warm enough yet",
  2: "Closed loop: using oxygen sensor feedback",
  4: "Open loop: engine load or deceleration fuel cut",
  8: "Open loop: system failure",
  16: "Closed loop: using at least one oxygen sensor, with a fault in the feedback system",
};

/** Newer tables give this monitor's bit another meaning. Its key stays, so that reports saved earlier can still be compared. */
export const REFRIGERANT_NOTE = "ac_refrigerant is the particulate filter (GPF) of a petrol car. Older tables call this monitor A/C refrigerant, but hardly any car ever used it for that.";

export type CodedValue = { code: number; name: string | null };
export type FuelSystemStatus = { system_1: CodedValue | null; system_2: CodedValue | null };

/** PID 1C byte A. */
export const decodeObdStandard = (code: number): CodedValue => ({ code, name: OBD_STANDARDS[code] ?? null });

/**
 * PID 03 bytes A and B: fuel system 1 and 2. 0 means the vehicle reports no
 * such fuel system (most cars have only system 1), which is null here.
 */
export const decodeFuelSystemStatus = (a: number, b: number): FuelSystemStatus => {
  const one = (code: number): CodedValue | null => (code === 0 ? null : { code, name: FUEL_SYSTEM_STATES[code] ?? null });
  return { system_1: one(a), system_2: one(b) };
};

export type OxygenSensors = { pid: "13" | "1D"; present: string[] };

/**
 * PID 13 or 1D byte A: one bit per oxygen sensor location. A vehicle answers
 * one of the two, and they number the locations differently:
 * PID 13 is up to two banks with four sensors each (bits 0-3 bank 1, bits 4-7 bank 2),
 * PID 1D is up to four banks with two sensors each (two bits per bank).
 * Sensor 1 is the one closest to the engine (upstream of the catalyst).
 */
export const decodeOxygenSensors = (pid: "13" | "1D", a: number): OxygenSensors => {
  const perBank = pid === "13" ? 4 : 2;
  const present: string[] = [];
  for (let bit = 0; bit < 8; bit++) {
    if (a & (1 << bit)) present.push(`B${Math.floor(bit / perBank) + 1}S${(bit % perBank) + 1}`);
  }
  return { pid, present };
};

export type EngineType = "spark_ignition" | "compression_ignition";

/** The kind of engine that burns a fuel (PID 51). Undefined for electricity, and for hybrids whose code does not name their fuel. */
export function engineFor(fuelCode: number | undefined): EngineType | undefined {
  if ([4, 19, 23].includes(fuelCode!)) return "compression_ignition";
  return [1, 2, 3, 5, 6, 7, 9, 10, 11, 12, 13, 14, 17, 18].includes(fuelCode!) ? "spark_ignition" : undefined;
}

/** PID 51 byte A. 0 means the vehicle reports "not available", which is no fuel type. */
export const decodeFuelType = (code: number): CodedValue | null => (code === 0 ? null : { code, name: FUEL_TYPES[code] ?? null });
