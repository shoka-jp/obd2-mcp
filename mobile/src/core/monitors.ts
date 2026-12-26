// Readiness monitors from Mode 01 PID 01 (bytes B to D), decoded as in the
// server's read_readiness. A monitor is one of the car's own self-tests; it is
// "incomplete" until the car has run it since codes were last cleared.

const CONTINUOUS = ['misfire', 'fuel_system', 'components'] as const;
const SPARK = [
  'catalyst', 'heated_catalyst', 'evaporative_system', 'secondary_air_system',
  'ac_refrigerant', 'oxygen_sensor', 'oxygen_sensor_heater', 'egr_system',
] as const;
// Compression-ignition engines use a different meaning for the same bits;
// bits 2 and 4 are reserved.
const DIESEL = [
  [0, 'nmhc_catalyst'], [1, 'nox_scr'], [3, 'boost_pressure'],
  [5, 'exhaust_gas_sensor'], [6, 'pm_filter'], [7, 'egr_vvt_system'],
] as const;

export type MonitorName = typeof CONTINUOUS[number] | typeof SPARK[number] | typeof DIESEL[number][1];

export type MonitorSummary = {
  /** Monitors this vehicle reports as fitted, in a fixed order. */
  supported: MonitorName[];
  /** The supported monitors that have not finished since codes were last cleared. */
  incomplete: MonitorName[];
};

/** status is the four data bytes of a 0101 response (A, B, C, D). */
export function decodeMonitors(status: number[]): MonitorSummary {
  if (status.length < 4) throw new Error('Incomplete monitor status.');
  const [, b, c, d] = status;
  const supported: MonitorName[] = [];
  const incomplete: MonitorName[] = [];
  const add = (name: MonitorName, available: boolean, unfinished: boolean) => {
    if (!available) return;
    supported.push(name);
    if (unfinished) incomplete.push(name);
  };
  CONTINUOUS.forEach((name, bit) => add(name, (b & (1 << bit)) !== 0, (b & (1 << (bit + 4))) !== 0));
  const diesel = (b & 0x08) !== 0;
  const rest: readonly (readonly [number, MonitorName])[] = diesel ? DIESEL : SPARK.map((name, bit) => [bit, name] as const);
  for (const [bit, name] of rest) add(name, (c & (1 << bit)) !== 0, (d & (1 << bit)) !== 0);
  return { supported, incomplete };
}
