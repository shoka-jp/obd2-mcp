/**
 * Offline reading of a VIN's structure (ISO 3779 / ISO 3780, and the North
 * American check digit and model-year rules). Nothing is looked up online:
 * the result comes only from the 17 characters and the small tables below.
 *
 * It is deliberately modest. The country is where the manufacturer identifier
 * is registered, the manufacturer table holds common identifiers only, and
 * the model year is given as candidates because the code repeats every 30
 * years and is not used by every manufacturer outside North America. Unknown
 * values are null, never guessed.
 */

/** Order of the second WMI character within a country block. */
const ORDER = "ABCDEFGHJKLMNPRSTUVWXYZ1234567890";

/** [first character, from, to, country]; ranges are inclusive in ORDER. */
const COUNTRIES: Array<[string, string, string, string]> = [
  ["A", "A", "H", "South Africa"],
  ["J", "A", "0", "Japan"],
  ["K", "L", "R", "South Korea"],
  ["L", "A", "0", "China"],
  ["M", "A", "E", "India"],
  ["M", "F", "K", "Indonesia"],
  ["M", "L", "R", "Thailand"],
  ["N", "L", "R", "Turkey"],
  ["P", "L", "R", "Malaysia"],
  ["R", "F", "K", "Taiwan"],
  ["S", "A", "M", "United Kingdom"],
  ["S", "N", "T", "Germany"],
  ["S", "U", "Z", "Poland"],
  ["T", "J", "P", "Czech Republic"],
  ["T", "R", "V", "Hungary"],
  ["T", "W", "1", "Portugal"],
  ["U", "U", "Z", "Romania"],
  ["U", "5", "7", "Slovakia"],
  ["V", "A", "E", "Austria"],
  ["V", "F", "R", "France"],
  ["V", "S", "W", "Spain"],
  ["W", "A", "0", "Germany"],
  ["X", "L", "R", "Netherlands"],
  ["Y", "A", "E", "Belgium"],
  ["Y", "F", "K", "Finland"],
  ["Y", "S", "W", "Sweden"],
  ["Z", "A", "R", "Italy"],
  ["1", "A", "0", "United States"],
  ["2", "A", "0", "Canada"],
  ["3", "A", "W", "Mexico"],
  ["4", "A", "0", "United States"],
  ["5", "A", "0", "United States"],
  ["6", "A", "W", "Australia"],
  ["7", "A", "E", "New Zealand"],
  ["7", "F", "0", "United States"],
  ["8", "A", "E", "Argentina"],
  ["9", "A", "E", "Brazil"],
  ["9", "3", "9", "Brazil"],
];

const REGIONS: Array<[string, string]> = [
  ["ABCDEFGH", "Africa"],
  ["JKLMNPR", "Asia"],
  ["STUVWXYZ", "Europe"],
  ["12345", "North America"],
  ["67", "Oceania"],
  ["89", "South America"],
];

/** Countries where position 9 must be a check digit and position 10 the model year. */
const CHECK_DIGIT_REQUIRED = new Set(["United States", "Canada", "Mexico", "China"]);
const NORTH_AMERICA = new Set(["United States", "Canada", "Mexico"]);

/** Common manufacturer identifiers only; anything else is reported as null. */
const MANUFACTURERS: Record<string, string> = {
  JA3: "Mitsubishi", JA4: "Mitsubishi", JF1: "Subaru", JF2: "Subaru", JHM: "Honda",
  JM1: "Mazda", JMZ: "Mazda", JN1: "Nissan", JS2: "Suzuki", JTD: "Toyota", JTE: "Toyota", JTH: "Lexus",
  KMH: "Hyundai", KNA: "Kia", KND: "Kia",
  SAJ: "Jaguar", SAL: "Land Rover",
  TMB: "Skoda", VF1: "Renault", VF3: "Peugeot", VF7: "Citroen", VSS: "SEAT",
  WAU: "Audi", WBA: "BMW", WDB: "Mercedes-Benz", WDD: "Mercedes-Benz", WMW: "MINI",
  WP0: "Porsche", WVW: "Volkswagen", W0L: "Opel",
  YV1: "Volvo", ZFA: "Fiat", ZFF: "Ferrari",
  "1FA": "Ford", "1FT": "Ford", "1G1": "Chevrolet", "1GC": "Chevrolet", "1HG": "Honda", "1N4": "Nissan",
  "2HG": "Honda", "2T1": "Toyota", "3VW": "Volkswagen", "4T1": "Toyota",
  "5TD": "Toyota", "5YJ": "Tesla", "7SA": "Tesla",
};

/** Model-year codes in order; the first is 1980 and 2010, the last 2009 and 2039. */
const YEAR_CODES = "ABCDEFGHJKLMNPRSTVWXY123456789";

const TRANSLITERATION: Record<string, number> = {
  A: 1, B: 2, C: 3, D: 4, E: 5, F: 6, G: 7, H: 8,
  J: 1, K: 2, L: 3, M: 4, N: 5, P: 7, R: 9,
  S: 2, T: 3, U: 4, V: 5, W: 6, X: 7, Y: 8, Z: 9,
};
const WEIGHTS = [8, 7, 6, 5, 4, 3, 2, 10, 0, 9, 8, 7, 6, 5, 4, 3, 2];

export interface VinDecoded {
  wmi: string;
  region: string | null;
  country: string | null;
  manufacturer: string | null;
  model_year_candidates: number[];
  model_year_likely: number | null;
  check_digit: { found: string; expected: string; matches: boolean; required_here: boolean | null };
  note: string;
}

/** The check digit the North American rule gives for these 17 characters ("0"-"9" or "X"). */
export function vinCheckDigit(vin: string): string {
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    const ch = vin[i];
    const value = /[0-9]/.test(ch) ? Number(ch) : TRANSLITERATION[ch];
    sum += value * WEIGHTS[i];
  }
  const remainder = sum % 11;
  return remainder === 10 ? "X" : String(remainder);
}

function countryOf(wmi: string): string | null {
  const second = ORDER.indexOf(wmi[1]);
  for (const [first, from, to, country] of COUNTRIES) {
    if (first === wmi[0] && second >= ORDER.indexOf(from) && second <= ORDER.indexOf(to)) return country;
  }
  return null;
}

/**
 * Read what a valid 17-character VIN says by itself. Returns null for anything
 * that is not 17 characters of the VIN alphabet (no I, O or Q).
 */
export function decodeVin(vin: string, now: Date = new Date()): VinDecoded | null {
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) return null;
  const wmi = vin.slice(0, 3);
  const country = countryOf(wmi);
  const region = country !== null && NORTH_AMERICA.has(country)
    ? "North America"
    : REGIONS.find(([chars]) => chars.includes(vin[0]))?.[1] ?? null;

  const latest = now.getUTCFullYear() + 1;
  const index = YEAR_CODES.indexOf(vin[9]);
  const candidates = index < 0 ? [] : [1980 + index, 2010 + index].filter(year => year <= latest);
  const expected = vinCheckDigit(vin);
  const required = country === null ? null : CHECK_DIGIT_REQUIRED.has(country);
  // A year is only called likely where position 10 must be the model year.
  // Since model year 2010, North American light vehicles carry a letter in
  // position 7 and earlier ones a digit; heavy vehicles are exempt, so "likely".
  let likely: number | null = null;
  if (required === true && candidates.length === 1) likely = candidates[0];
  else if (candidates.length === 2 && country !== null && NORTH_AMERICA.has(country)) {
    likely = /[A-Z]/.test(vin[6]) ? candidates[1] : candidates[0];
  }
  const notes = ["Read offline from the VIN's own characters; nothing was looked up, and this is not a vehicle history or recall check."];
  if (country !== null) notes.push("The country is where the manufacturer identifier is registered, usually where the vehicle was built.");
  if (required !== true) notes.push("Outside North America and China, position 9 need not be a check digit and position 10 need not be the model year, so a mismatch or a missing year is not a fault.");
  else if (expected !== vin[8]) notes.push("The check digit does not match: the VIN may have been misread, so read it again and compare it with the vehicle's documents before relying on it.");

  return {
    wmi,
    region,
    country,
    manufacturer: MANUFACTURERS[wmi] ?? null,
    model_year_candidates: candidates,
    model_year_likely: likely,
    check_digit: { found: vin[8], expected, matches: expected === vin[8], required_here: required },
    note: notes.join(" "),
  };
}
