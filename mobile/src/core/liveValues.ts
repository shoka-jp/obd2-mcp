/** Current values beyond engine speed and coolant temperature; each is one Mode 01 PID. */
export type LiveReading = 'vehicleSpeed' | 'intakeTemp' | 'fuelTrimShort' | 'fuelTrimLong' | 'moduleVoltage'
  | 'engineLoad' | 'throttle' | 'fuelLevel' | 'ambientTemp' | 'oilTemp' | 'runTime'
  | 'intakePressure' | 'timingAdvance' | 'airFlow';

/**
 * The same formulas as the server's src/pids.ts (vehicle_speed,
 * intake_air_temp, stft_b1, ltft_b1, module_voltage, engine_load, throttle,
 * fuel_level, ambient_temp, oil_temp, run_time, intake_map, timing_advance
 * and maf); a test compares the two over every possible response.
 * Units: km/h, °C, %, %, V, %, %, %, °C, °C, s, kPa, degrees before top dead
 * centre, g/s.
 */
export const LIVE_READINGS: readonly { name: LiveReading; pid: number; bytes: number; decode(b: number[]): number }[] = [
  { name: 'vehicleSpeed', pid: 0x0d, bytes: 1, decode: b => b[0] },
  { name: 'intakeTemp', pid: 0x0f, bytes: 1, decode: b => b[0] - 40 },
  { name: 'fuelTrimShort', pid: 0x06, bytes: 1, decode: b => ((b[0] - 128) * 100) / 128 },
  { name: 'fuelTrimLong', pid: 0x07, bytes: 1, decode: b => ((b[0] - 128) * 100) / 128 },
  { name: 'moduleVoltage', pid: 0x42, bytes: 2, decode: b => (b[0] * 256 + b[1]) / 1000 },
  { name: 'engineLoad', pid: 0x04, bytes: 1, decode: b => (b[0] * 100) / 255 },
  { name: 'throttle', pid: 0x11, bytes: 1, decode: b => (b[0] * 100) / 255 },
  { name: 'fuelLevel', pid: 0x2f, bytes: 1, decode: b => (b[0] * 100) / 255 },
  { name: 'ambientTemp', pid: 0x46, bytes: 1, decode: b => b[0] - 40 },
  { name: 'oilTemp', pid: 0x5c, bytes: 1, decode: b => b[0] - 40 },
  { name: 'runTime', pid: 0x1f, bytes: 2, decode: b => b[0] * 256 + b[1] },
  { name: 'intakePressure', pid: 0x0b, bytes: 1, decode: b => b[0] },
  { name: 'timingAdvance', pid: 0x0e, bytes: 1, decode: b => b[0] / 2 - 64 },
  { name: 'airFlow', pid: 0x10, bytes: 2, decode: b => (b[0] * 256 + b[1]) / 100 },
];

/** The values also read as the vehicle recorded them with a code (the freeze frame, Mode 02). */
export type FreezeReading = 'freezeSpeed' | 'freezeLoad' | 'freezeIntakeTemp' | 'freezeTrimShort' | 'freezeTrimLong';

/**
 * Freeze frame values beyond engine speed and coolant temperature. Each is the
 * Mode 02 request for the PID of a current value above and uses its formula.
 * Units: km/h, %, °C, %, %.
 */
export const FREEZE_READINGS: readonly { name: FreezeReading; live: LiveReading }[] = [
  { name: 'freezeSpeed', live: 'vehicleSpeed' },
  { name: 'freezeLoad', live: 'engineLoad' },
  { name: 'freezeIntakeTemp', live: 'intakeTemp' },
  { name: 'freezeTrimShort', live: 'fuelTrimShort' },
  { name: 'freezeTrimLong', live: 'fuelTrimLong' },
];
