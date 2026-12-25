/**
 * Plain-language next steps for common adapter and vehicle errors. Most people
 * using obd2-mcp are car owners, not IT specialists: an error such as
 * "UNABLE TO CONNECT" should come with something they can do next. The
 * original error text is always kept; a hint is only added when it is known.
 */
const RECONNECT =
  "Then ask Claude to reconnect (the reconnect tool); no restart is needed. If that fails, unplug the adapter for a few seconds, plug it back in and reconnect again. After that, restart the server (in Claude Desktop, turn the obd2-mcp extension off and on).";

const STOPPED_ANSWERING = /Timeout waiting for adapter response|Adapter connection is unusable|adapter connection closed|ECONNRESET|ECONNABORTED|EPIPE|Bluetooth LE adapter (?:is not connected|did not accept)/i;
const BLE_STOPPED = `The Bluetooth LE adapter stopped answering. Check that the ignition is on, that the adapter is close to the computer, and that no phone app is connected to it. Do not pair it in the Bluetooth settings. ${RECONNECT}`;

const PART_LOST =
  "A part of the car's answer was lost on the way to this computer, so it is not shown. This says nothing about the car. Read again. If it keeps happening, push the adapter in fully and, with Bluetooth, move the computer closer to it.";

const HINTS: Array<[RegExp, string]> = [
  [
    /asked for more time/i,
    "A control module of the car was still working on its answer when the adapter stopped waiting for it. This is not a fault, and it says nothing about the codes. Leave the ignition ON, wait a few seconds and read again. If it always happens, this adapter does not wait long enough for this car: try another one, or ask a workshop.",
  ],
  [
    /UNABLE TO CONNECT|BUS INIT/i,
    "The adapter is working but could not talk to the car. Turn the ignition ON (the engine can stay off, or idle outdoors), push the adapter fully into the OBD-II port, wait a few seconds and try again. If that does not help, this adapter and car may not work together. Or the car does not answer the usual requests, like many electric cars, some of the newest cars (their newer standard, SAE J1979-2, is not supported yet) and some sold in Japan before about 2008. Codes may still be stored: a workshop can read them.",
  ],
  [
    /does not support "010[01]"/i,
    "The car answered, but it refuses the request that every car with the usual OBD-II supports. It may be an electric car or one of the newest cars, whose newer standard (SAE J1979-2) is not supported yet. This says nothing about trouble codes: a workshop can read them.",
  ],
  [/STOPPED/i, "The adapter was interrupted before the car had answered. Just try again."],
  [
    /(?:CAN|BUS|DATA|FB|RX) ERROR|BUS BUSY/i,
    "The adapter and the car could not exchange clean data. Make sure the ignition is ON and try again. If it keeps happening, unplug the adapter, push it back in fully and ask Claude to reconnect; after that, try another adapter.",
  ],
  [/NO DATA/i, "The car did not answer this request. Make sure the ignition is ON. If it still has no data, this car may not support this reading; that does not mean the result is clean."],
  [STOPPED_ANSWERING, `The adapter stopped answering. If the ignition was switched off, turn it ON again. Check that the adapter is plugged in and its light is on; for Bluetooth, that it is still paired and close to the computer. ${RECONNECT}`],
  [
    /ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ETIMEDOUT|Timed out after \d+ ms connecting/i,
    "Could not reach the WiFi adapter. This computer must be on the adapter's own WiFi network (often named OBDII or WiFi_OBDII). That network usually has no internet, and Claude cannot answer without it: before joining, set up a second internet connection, for example a phone connected by USB cable (this has not been tested), or read the car with obd2-mcp --report in a terminal and ask about it later (docs/adapters.md says how). Then check the address, commonly tcp:192.168.0.10:35000.",
  ],
  [/Adapter rejected AT\w+: \?/i, "The adapter does not know a command that obd2-mcp needs for this, as some low-cost copies do not, or the command was damaged on the way. Try once more. If it happens again, the reason is the adapter and not the car: this does not work with it, and searching for the adapter again does not help."],
  [/Adapter rejected AT/i, "The device on this port answered, but not like an ELM327 adapter. It may be the wrong port: ask to find the adapter (find_adapter), or check list_serial_ports. If find_adapter has already named this device, try once more; if that fails too, obd2-mcp cannot use it, and searching again does not help."],
  [/Invalid adapter identity/i, "The device on this port answered, but not like an ELM327 adapter. It may be the wrong port: ask to find the adapter again (find_adapter), or check list_serial_ports."],
  [
    /VIN response/i,
    "The car's answer is neither a complete VIN nor a chassis number in its usual form, so it is not shown. Read again. If that does not help, this car has no number stored or writes it in another way: take it from the registration document. A setup report with this error text would help; the text shows only the form of the answer, not the number.",
  ],
  [
    // The older protocols number the lines of a VIN (490201... | 490202...). The same number twice: two modules.
    /Ambiguous or invalid response to "0902": (?:.* \| )?(49 ?02 ?\d\d).* \| \1/i,
    "More than one control module of the car sent the VIN or chassis number, and the answer does not show which line is whose. This is not a fault of the car. Read the trouble codes once (read_dtcs): obd2-mcp then knows that this car has several control modules. After that, read the number again. If that does not help, take it from the registration document.",
  ],
  [
    // Two lines that begin with the same answer code (4101... | 4101...), or two answers of which one takes several lines.
    /Ambiguous (?:or invalid response to "(?!0902)[^"]*": (4[\dA-F]{1,3})[\dA-F ]* \| \1|multi-frame response to "[^"]*": more than one answer)/i,
    "More than one control module of the car answered this request, for example the engine and the automatic transmission, but the answer does not show which line is whose, and obd2-mcp does not mix them. This is not a fault of the car. Readings that only the engine answers still work, for example rpm (read_live_data). For the others, use another adapter or ask a workshop.",
  ],
  [
    /^(?:Incomplete |Invalid frame sequence|Invalid response to "[^"]*": (?!Unexpected|More than one)|Ambiguous DTC response|Ambiguous multi-frame response|Ambiguous or invalid response to "0902")|a line does not name its control module/i,
    PART_LOST,
  ],
  [
    /\d+ control modules answered/i,
    "More than one control module of the car answered this request, and their addresses and answers do not show which one is the engine, so obd2-mcp does not choose. This is not a fault of the car or the adapter. If the adapter was in another car before, call reconnect and read again. read_dtcs still shows the codes of every module. For the other readings, use another scan tool or ask a workshop.",
  ],
  [/Not every control module could be read/i, "The answer of a control module cannot be used, so the codes of this car are not complete. Read them again. What the other modules said is listed under modules."],
  [/a second read (?:with headers )?did not match/i, "The car did not give the same answer twice, for example because one control module stayed silent. Read again."],
  // The answer to 0105 begins with 4105: then only its end is missing. And 1057B or 41057 is no whole answer to any request.
  [/Unexpected response to "0([\dA-F]+)": 4\1/i, PART_LOST],
  [/Unexpected (?:response|answer) (?:to|from) [^:]*: (?!7F|4[1-9A](?: ?[\dA-F]{2})+$)[\dA-F ]+$/i, PART_LOST],
  [
    // For example 410C... as the answer to 0105. After one prompt too many, every answer is that to the request before.
    // A refusal (7F...) is an answer to the request itself.
    /Unexpected (?:response|answer) (?:to|from) [^:]*: (?!7F|\(empty)/i,
    "The adapter's answer does not fit the request, so it is not used. Perhaps its answers have got out of step. Ask Claude to reconnect (the reconnect tool), then read again. If it keeps happening, try another adapter.",
  ],
];

/** `connection` is the one in use: a timeout alone does not tell how the adapter is connected. */
export function errorHint(message: string, connection = ""): string | undefined {
  // Errors that already carry a next step (serial open errors, missing
  // serialport package) are left as they are.
  if (/See docs\/troubleshooting\.md|optional dependency/.test(message)) return undefined;
  const ble = connection.startsWith("ble:") || message.includes("Bluetooth LE adapter");
  if (ble && STOPPED_ANSWERING.test(message)) return BLE_STOPPED;
  return HINTS.find(([pattern]) => pattern.test(message))?.[1];
}

const IN_A_CHAT: Array<[string | RegExp, string]> = [
  [RECONNECT, "Then run the command again. If that fails, unplug the adapter for a few seconds, plug it back in and try once more."],
  [/ That network usually has no internet.*?(?= Then check the address)/, ""],
  [/ask to find the adapter(?: again)? \(find_adapter\), or check list_serial_ports/, "look at obd2-mcp --list-ports"],
  ["If find_adapter has already named this device", "If the program has found this device by itself"],
  ["If the adapter was in another car before, call reconnect and read again. read_dtcs still shows the codes of every module.", "The codes of every module can be read all the same."],
  ["Ask Claude to reconnect (the reconnect tool), then read again", "Run the command again"],
  ["ask Claude to reconnect", "run the command again"],
];
/** The same next step for a command in a terminal: nobody is there to ask, and the command connects anew each time. */
export const atTerminal = (hint: string): string => IN_A_CHAT.reduce((text, [chat, terminal]) => text.replace(chat, terminal), hint);

/**
 * The next step after a failed request to clear codes, if it may have reached the car: some or all codes may be gone
 * already, so repeating it is not the next step. Undefined if the car was not reached; then errorHint is right.
 */
export function clearingHint(message: string): string | undefined {
  // An error names the request ("04"), except when the link drops while it is on its way.
  if (!/"04"|connection closed|did not accept the data|ECONNRESET/i.test(message)) return undefined;
  if (/UNABLE TO CONNECT|BUS INIT|not sent|unusable/i.test(message)) return undefined;
  return "It is not certain whether the codes were cleared. Read the codes again before you do anything else.";
}
