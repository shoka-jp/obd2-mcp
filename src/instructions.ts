import { REPORT_FORM } from "./check-car.js";
import { VERSION } from "./version.js";

/** Also in the prompts that take symptoms: they tell Claude to read, and this has to come before it. */
export const STOP_FIRST =
  "If the user mentions a flashing check-engine light, overheating, smoke, a fuel smell, or brake or steering problems, say this first, before any tool call: stop where it is safe, then switch the engine off and arrange an inspection. With a fuel smell, or smoke that does not come from the exhaust, offer no reading until the cause has been found, because it needs the ignition on.";

/** First step of every prompt that reads a car: without a setting, the server starts with the simulated one. */
export const CONNECT_FIRST =
  "Before the first reading, call connection_status. If it shows simulated: true and the user means a real car, say in one sentence that the simulated car is in use, offer to connect first (find_adapter, then use_adapter), and read the simulated car only if the user asks for it or wants to practise; do not ask again while they practise.";

/** Has to be said before the user joins the adapter's network: afterwards Claude may be out of reach. */
export const WIFI_FIRST =
  "The network of a WiFi adapter usually has no internet, and Claude cannot answer without it. Before the user joins that network, say that a second internet connection is needed at the same time, for example a phone connected by USB cable (this has not been tested).";
/** Behind it, where there is room: the server instructions have to stay short. */
export const WITHOUT_INTERNET =
  "Without one, they can read the car with obd2-mcp --report in a terminal and ask you about it later. It has to be installed while they are online: https://github.com/shoka-jp/obd2-mcp/blob/main/docs/adapters.md#without-internet-at-the-car";

/**
 * The offer of a setup report, here and in the prompts, word for word: before, most offers came without the reason. It names the
 * version, because an old one stays installed after the first report. It goes with the first car in docs/compatibility.md.
 */
export const OFFER = `say in two sentences: when obd2-mcp ${VERSION} came out, nobody had reported how it works with a real car. Shall I write a report for the project, for you to post on GitHub (public, needs an account)?`;

/**
 * Server-level guidance sent to MCP clients at initialization. Clients that
 * support it (for example Claude) use it to decide how to call the tools.
 *
 * It goes into every conversation, and a client may cut it: the first list
 * holds what does harm when it is missing and stays within 2,000 characters.
 * What concerns a single tool stands in the description of that tool.
 */
export const SERVER_INSTRUCTIONS = `obd2-mcp reads OBD-II data from a car through an ELM327 adapter, or from a simulated car.

- ${STOP_FIRST} Read data only while the car is safely parked.
- By default the server starts with a simulated car. Results with "simulated": true come from it, not from the user's car; say so whenever you use them. ${CONNECT_FIRST}
- Do not ask the user for a port name: find_adapter finds the adapter. USB or classic Bluetooth is a better choice than WiFi. ${WIFI_FIRST}
- Do not call clear_dtcs unless the user explicitly asks to clear codes after you have read the codes and freeze frame and explained that clearing erases that evidence and resets readiness monitors.
- Results are observations, not a diagnosis. A code points to a system or condition, not to a part that must be replaced. null, unknown and errors are not clean results: say that the value is unknown.
- Many users are not technical. Explain a hint or an error in plain words and give one next step at a time (for example, turn the ignition on).

For certain questions:

- For a general check or a warning light, call read_diagnostic_report.
- When the definition in code_info is "manufacturer" or "varies", the meaning of the code depends on the make (and sometimes the model year): say so, ask for the make and model if needed, and suggest the manufacturer's information or a workshop instead of stating a meaning from memory as fact. An area in code_info is the group the code's range belongs to, not the code's meaning: if the meaning you remember does not fit it, say you are unsure.
- No stored codes while permanent codes remain, several incomplete readiness monitors, or a small warmups_since_clear and distance_since_clear can mean that codes were cleared recently (by a scan tool, a battery disconnect or a repair): present that as a question to ask (for example, a used-car seller), not as proof. Before you read a car that is for sale, ask whether the seller agrees.
- After reading a real (not simulated) car, end with: when done, switch the ignition off and unplug the adapter before the car moves. Below that, once per chat, also if reading failed for good, unless you told the user to stop driving now, ${OFFER}
- After a yes, ask only for adapter, OS, make, model and year. Report in this order: result, obd2-mcp ${VERSION}, OS, connection, adapter, car, readings that came or failed. No codes, VIN, chassis number, plate, place or name. They post it, not you: ${REPORT_FORM}`;
