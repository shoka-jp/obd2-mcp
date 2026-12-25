import { isName, type Transport } from "./stream.js";

const IDENTITY = /ELM\s?327[^\r\n>]*|OBDLink[^\r\n>]*|STN\d{4}[^\r\n>]*|v-?Link[^\r\n>]*/i;
/**
 * A copy can have any name, but it answers ATZ in the same form: the echo, if that is on, an empty line, the name, another
 * empty line and ">" right behind it. A console has a prompt as well, but does not print one line between empty ones.
 */
const OTHER_NAME = /^(?:ATZ)?(?:\r\n|\r(?!\n)|\n){2,}([ -~]{2,40})(?:\r\n|\r(?!\n)|\n){2,}$/;

/** Asks an open adapter for its name (ATZ). Nothing is sent to the car. */
export async function identify(transport: Transport, timeoutMs: number): Promise<{ status: "elm327_found" | "elm327_like"; adapter: string } | { status: "not_elm327"; detail: string }> {
  const reply = await transport.sendRaw("ATZ", timeoutMs);
  const identity = IDENTITY.exec(reply)?.[0].trim();
  if (identity) return { status: "elm327_found", adapter: identity };
  const other = OTHER_NAME.exec(reply)?.[1].trim();
  if (other && isName(other)) return { status: "elm327_like", adapter: other };
  return { status: "not_elm327", detail: reply.trim().slice(0, 80) };
}
