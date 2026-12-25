/**
 * What the name of an adapter tells about it. Most ELM327 adapters hold a copy of the chip. Many copies work; others know only a
 * part of the commands or lose data, and then an owner looks for a fault in the car that is in the adapter.
 */

/** The versions that the maker of the chip released (https://en.wikipedia.org/wiki/ELM327, read 2026-12-25). */
const RELEASED = new Set(["1.0", "1.0a", "1.1", "1.2", "1.2a", "1.3", "1.3a", "1.4", "1.4b", "2.0", "2.1", "2.2", "2.3"]);

/** Nearly every low-cost adapter gets this text. So it begins with why there is nothing to do, and what may cost money comes last. */
const NEXT_STEP =
  "Many copies work: this alone is no fault, and no reason to buy another adapter. If the car does not answer or readings fail although the ignition is on, the adapter can be the reason. Then try this adapter on another car, or a borrowed one on this car, before you look for a fault in the car.";

/** Undefined when the name says nothing special, or has another form ("ELM327 v2.3BT"). The simulated adapter is no real one. */
export function adapterNote(identity: string): string | undefined {
  const version = /ELM ?327\s*v?\s*(\d\.\d+[a-z]?)(?![a-z\d])/i.exec(identity)?.[1].toLowerCase();
  if (version === undefined || identity.includes("obd2-mcp mock")) return undefined;
  if (!RELEASED.has(version)) return `The maker of the ELM327 chip never released a version ${version}, so this adapter holds a copy of the chip. ${NEXT_STEP}`;
  if (version === "2.1") return `Version 2.1 is a real one, but many copies of the ELM327 chip call themselves so, too, and some of them know only a part of the commands. ${NEXT_STEP}`;
  return undefined;
}
