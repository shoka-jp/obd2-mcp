/**
 * What the name of an adapter tells about it. Most ELM327 adapters hold a copy of the chip. Many copies work; others know only a
 * part of the commands or lose data, and then an owner looks for a fault in the car that is in the adapter.
 */

/** The versions that the maker of the chip released (https://en.wikipedia.org/wiki/ELM327, read 2026-12-25). */
const RELEASED = new Set(["1.0", "1.0a", "1.1", "1.2", "1.2a", "1.3", "1.3a", "1.4", "1.4b", "2.0", "2.1", "2.2", "2.3"]);

const NEXT_STEP = "That alone is no fault. But if the car does not answer or readings fail, try another adapter, or this one on another car, before you look for a fault in the car.";

/** Undefined when the name says nothing special. The simulated adapter is no real one. */
export function adapterNote(identity: string): string | undefined {
  const version = /\bELM ?327\s*v?\s*(\d\.\d+[a-z]?)/i.exec(identity)?.[1].toLowerCase();
  if (version === undefined || identity.includes("obd2-mcp mock")) return undefined;
  if (!RELEASED.has(version)) return `The maker of the ELM327 chip never released a version ${version}, so this adapter holds a copy of the chip. ${NEXT_STEP}`;
  if (version === "2.1") return `Many copies of the ELM327 chip call themselves version 2.1, and some of them know only a part of the commands. ${NEXT_STEP}`;
  return undefined;
}
