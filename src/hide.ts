type Place = "device" | "address" | "port" | "path";

/**
 * What names the place of the adapter in an error: a Bluetooth device, a network address or host, a serial port. And a path on this
 * computer, for example of a library that cannot be loaded, because it can hold the name of the user. What a pattern
 * has in a group stands in front of the place and stays; a third entry has to stand in front of it. A lookbehind would say both,
 * but Safari before 16.4 cannot read one, and a page with this file would not even start there.
 */
const PLACES: Array<[RegExp, Place, RegExp?]> = [
  // The port as it was given, whatever its name: "serial:rfcomm0", "serial:/home/jane/obd". A colon in it is not the last character.
  [/\bserial:(?:[^\s:<>"]|:(?=\w))*[^\s:<>"'.,;)]/gi, "port"],
  [/(?:ble:)?\b[0-9a-f]{2}(?:[:-][0-9a-f]{2}){5}\b/gi, "device"],
  [/ble:[0-9a-f-]+|\bperipheral [0-9a-f]{12,}|\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, "device"],
  [/\btcp:(?:\[[^\]\s]*\]|[^\s:[\]<>]+)(?::\d+)?/gi, "address"],
  [/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, "address"],
  [/\[[0-9a-f:]+\](?::\d+)?/gi, "address"],
  // An IPv6 address as Node.js writes it: "connect ECONNREFUSED fe80::1:35000". It has "::" or seven colons. The lines of an
  // answer ("0:4902"), also two of them joined by a loss ("0:4301:0113"), and a time (12:53:07) have neither.
  [/(^|[^\w:])(?=[0-9a-f:]*::|(?:[0-9a-f]{1,4}:){7})[0-9a-f.:]*[0-9a-f](?:%\w+)?/gi, "address"],
  [/\S*[^\s.,;:)]/g, "address", /\b(?:ENOTFOUND|EAI_\w+) $/],
  [/(?:\/dev\/[\w./:-]*\w|COM\d+)(?:@\d+)?/gi, "port"],
  // Windows, network and POSIX paths and file: URLs. Folder names can contain spaces, so it rather removes too much than leave a part of
  // the user's name. The group is the character in front of a POSIX path.
  [/(?:file:\/\/|\b[a-z]:[\\/]|\\\\|(^|[^\w./])\/(?=[\w.@-]))(?:[^\n"'`<>|*?:]|'(?=\w))*/gi, "path"],
];

/** An error text without them: they can identify the computer, the network or the adapter. `name`: what stands there instead. */
export function hidePlaces(text: string, name: (place: Place) => string): string {
  return PLACES.reduce((rest, [pattern, place, front]) => rest.replace(pattern, (found: string, first: string | number) => {
    if (typeof first === "string") return first + name(place); // the group; without one it is the position, or undefined
    return front?.test(rest.slice(0, first)) === false ? found : name(place);
  }), text);
}

/** For JSON.stringify: a whole report without them, to keep or to attach. */
export const withoutPlaces = (_: string, value: unknown): unknown => (typeof value === "string" ? hidePlaces(value, place => `<${place}>`) : value);
