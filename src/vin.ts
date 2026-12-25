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
 *
 * Cars sold in Japan usually have a shorter chassis number instead. None of
 * this applies to it, so it is only read (readCarNumber) and never decoded.
 */
import type { Elm327 } from "./elm327.js";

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
 * that is not 17 characters of the VIN alphabet (no I, O or Q). None begins
 * with 0, which stands for no region: zeros in front only fill up a shorter
 * number, and a control module without a VIN can have nothing but zeros.
 */
export function decodeVin(vin: string, now: Date = new Date()): VinDecoded | null {
  if (!/^(?!0)[A-HJ-NPR-Z0-9]{17}$/.test(vin)) return null;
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

/** A chassis number (車台番号): a type code of 3 to 6 letters and digits, a hyphen, 6 or 7 digits. No VIN has a hyphen. */
export const CHASSIS_NUMBER = /([A-Z][A-Z0-9]{2,5})-\d{6,7}/;
/** Such a number between nothing but zeros or spaces, which fill it up to the 17 characters of a VIN. */
const FILLED_UP = new RegExp(`^[\\0 ]*(${CHASSIS_NUMBER.source})[\\0 ]*$`);

export type CarNumber =
  | { vin: string; decoded: VinDecoded; note?: undefined }
  | { vin: null; chassis_number: string; type_code: string; note: string };

/**
 * The number of the car in the answer to 0902. On CAN that is a count of 1, then 17 characters; on the older protocols
 * 17 characters filled up to 20 bytes with leading zeros. Accept exactly these two: dropping other bytes or just taking
 * the last 17 characters can turn a mixed response into a false VIN.
 *
 * A chassis number is shorter, and zeros or spaces fill it up to 17 characters. So its answer has the same size, and one
 * that has lost something is neither. Without a hyphen, it could be the rest of a VIN: that stays an error.
 */
export function carNumber(bytes: number[]): CarNumber {
  const unusable = (what: string) => new Error(`${what} VIN response. Its form, without the characters: ${formOf(bytes)}`);
  if (bytes.length < 18) throw unusable("Incomplete");
  const can = bytes.length === 18 && bytes[0] === 0x01;
  const older = bytes.length === 20 && bytes.slice(0, 3).every(b => b === 0x00);
  if (!can && !older) throw unusable("Invalid or ambiguous");
  const text = String.fromCharCode(...bytes.slice(-17));
  const decoded = decodeVin(text);
  if (decoded) return { vin: text, decoded };
  const [, number, type] = FILLED_UP.exec(text) ?? [];
  if (!number) throw unusable("Invalid or incomplete");
  return {
    vin: null,
    chassis_number: number,
    type_code: type,
    note: "This is a chassis number (車台番号), not a 17-character VIN. Cars sold in Japan usually have such a number, so nothing is wrong with the reading. type_code is the part before the hyphen, usually the type code (型式) without a prefix such as DAA-. For recalls in Japan, the whole number belongs in the maker's lookup, not in the transport ministry's, which goes by the type code, as automotive-ai-skills does. The number identifies the car like a VIN: remove it before sharing this result.",
  };
}

/** Reads the number of the car from the engine module, or from another one that is then named. An error can quote the answer: see withoutNumber. */
export async function readCarNumber(elm: Pick<Elm327, "answers" | "engineAnswer">) {
  const read = async () => {
    const answers = await elm.answers("0902", "4902");
    return { answers, ...elm.engineAnswer("0902", answers, true) };
  };
  const { answers, module, bytes } = await read();
  const number = carNumber(bytes);
  // A chassis number has no check digit, so nothing in it shows a mistake. And if the answer of another module arrived
  // damaged, a part of it can have got into this one. In both cases the same answer has to come twice.
  const doubtful = number.vin === null || answers.some(a => a.error);
  if (doubtful && (await read()).bytes.join() !== bytes.join()) throw new Error('Ambiguous response to "0902": a second read did not match');
  const different = answers.filter(a => a.module !== module && a.bytes.join() !== bytes.join()).map(a => a.module);
  const note = [number.note, different.length && `The answer of ${different.join(", ")} to the same request is different or could not be read. Compare the number with the registration document.`].filter(Boolean).join(" ");
  return { ...number, ...(module ? { module } : {}), ...(note ? { note } : {}) };
}

/** What an answer looks like, for a report about a car that answers in another way: A or a is a letter, 9 a digit, ? something else. */
function formOf(bytes: number[]): string {
  const symbol = (b: number, i: number) => {
    const char = String.fromCharCode(b);
    if (/[A-Z]/.test(char)) return "A";
    if (/[a-z]/.test(char)) return "a";
    if (/[0-9]/.test(char)) return "9";
    if (char === "-") return char;
    // A count in front and usual fillers say nothing about the car.
    return i === 0 || [0x00, 0x01, 0x20, 0xff].includes(b) ? `[${b.toString(16).toUpperCase().padStart(2, "0")}]` : "?";
  };
  return bytes.map(symbol).join("").replace(/(\[..\])\1+/g, (run, one: string) => `${one}x${run.length / one.length}`);
}

export const NOT_SHOWN = "(the answer is not shown, because it can contain the number of the car)";

/**
 * Errors quote what the adapter printed. For 0902 that is the number of the car in hexadecimal digits, where each of its
 * characters begins with a digit (31 is "1", 5A is "Z"). So everything from the first digit on is left out. A time limit,
 * the number of control modules, and who asked for more time without an answer after it, are no part of an answer.
 */
export const withoutNumber = (error: string) =>
  error.replace(/("0902"\D*?)(?: from)?(?:[\s:(|]+[A-F]*)?(?!\d+ (?:ms|control modules)\b|(?:[\dA-F]+ asked for more time \()?7F0978\),)\d.*$/s, `$1 ${NOT_SHOWN}`);

/**
 * When an adapter sends one prompt too many, every later answer comes one request late. Then the error of any other request
 * can quote the answer to 0902, also in a report that is meant to be shared. It begins with 4902 and the number of a line.
 * If that beginning is damaged, the lines behind it on CAN still show it: seven letters, digits or hyphens in a row. The names
 * and software numbers of control modules have such lines, too: `names` says that the text can hold them.
 *
 * Another program can also have asked a module itself for the number (22 F1 90, 1A 90). On the older protocols, such an answer stands
 * in one line: no other has ten letters, digits or hyphens in a row.
 */
export const withoutLateNumber = (text: string, names = false) =>
  (names ? text : text.replace(/(?:[12]:|2[12]) ?(?:(?:2D|3\d|4[1-9A-F]|5[\dA]) ?){7}.*$/is, NOT_SHOWN))
    .replace(/(?:(?:49 ?02 ?0[1-5]|62 ?F1 ?90)(?: ?[\dA-F]{2}){3}|5A ?90(?: ?(?:2D|3\d|4[1-9A-F]|5[\dA])){3}|(?:(?:2D|3\d|4[1-9A-F]|5[\dA]) ?){10}).*$/is, NOT_SHOWN);
