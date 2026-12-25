/** Units for the screen and the workshop note. Readings themselves stay metric, as the vehicle reports them. */
export type UnitSystem = 'metric' | 'imperial';

/**
 * The same conversions as the server's src/units.ts (OBD2MCP_UNITS=imperial)
 * for the three units this app shows; a test compares the two over every
 * value a vehicle can report. Percent, volts, rpm and counts are not converted.
 */
const IMPERIAL: Record<string, { unit: string; convert(v: number): number }> = {
  '°C': { unit: '°F', convert: v => (v * 9) / 5 + 32 },
  'km/h': { unit: 'mph', convert: v => v / 1.609344 },
  km: { unit: 'mi', convert: v => v / 1.609344 },
};

/** A metric value in the chosen system, rounded to two decimals as the server does. */
export function displayValue(value: number, unit: string, system: UnitSystem): { value: number; unit: string } {
  const rule = system === 'imperial' ? IMPERIAL[unit] : undefined;
  const shown = rule ? rule.convert(value) : value;
  return { value: Math.round(shown * 100) / 100, unit: rule ? rule.unit : unit };
}

/** The value with its unit as text. A converted value is shown with at most one decimal. */
export function formatValue(value: number, unit: string, system: UnitSystem): string {
  const shown = displayValue(value, unit, system);
  const text = shown.unit === unit ? value.toLocaleString() : shown.value.toLocaleString(undefined, { maximumFractionDigits: 1 });
  return `${text} ${shown.unit}`.trim();
}

/** Miles and °F for a device set to the United States region, km and °C for any other. */
export function pickUnits(locale: unknown): UnitSystem {
  return typeof locale === 'string' && /[-_]US([-_]|$)/i.test(locale) ? 'imperial' : 'metric';
}
