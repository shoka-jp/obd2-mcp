import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { completable } from "@modelcontextprotocol/sdk/server/completable.js";
import { REPORT_FORM } from "./check-car.js";
import { CONNECT_FIRST, OFFER, STOP_FIRST, WIFI_FIRST, WITHOUT_INTERNET } from "./instructions.js";
import { VERSION } from "./version.js";

/**
 * Guided prompts for people who do not know which tool to call. Clients show
 * them as menu entries (Claude Desktop) or slash commands (Claude Code). They
 * only produce instructions; every vehicle access still goes through the tools.
 */

const SHARED_RULES = [
  "Treat tool results as observations, not a diagnosis. Say when a value is missing, unknown or an error, and never present it as a clean result.",
  "If a result has simulated: true, say clearly that it comes from the mock vehicle, not the user's car.",
  "Do not call clear_dtcs, and do not suggest clearing codes: that erases freeze-frame evidence and resets readiness monitors.",
  "Do not request the VIN or chassis number.",
];

const optionalText = (description: string) => z.string().max(2000).optional().describe(description);

const LANGUAGES = ["日本語", "English", "Español", "Português", "Français", "Deutsch", "中文", "한국어"];

/** Suggested in clients that support argument completion; any language name is accepted. */
const languageArg = completable(
  optionalText('Reply language / 返答の言語, for example 日本語 or English. If empty: the language you write in, or else that of this computer.'),
  value => LANGUAGES.filter(name => name.toLowerCase().startsWith((value ?? "").trim().toLowerCase()))
);

/**
 * The first line of every prompt: who speaks, and the language of the reply. The text is English and can be all that the AI sees;
 * with this line at the end, a small model took it for the words of the user. If no language is named, the computer shows one.
 * "English" can also mean that the server was not told it: on macOS and Linux, apps pass on only a few environment variables. The
 * time zone still shows a computer in Japan.
 */
export function opening(language?: string, computer?: Computer): string {
  const start = "This text comes from a menu, not from the user. Reply in ";
  if (language?.trim()) return `${start}${language.trim()}.`;
  return `${start}${languageOf(computer)}, unless the user has written in another language.`;
}

type Computer = Pick<Intl.ResolvedDateTimeFormatOptions, "locale" | "timeZone">;

function languageOf(computer?: Computer): string {
  try {
    const { locale, timeZone } = computer ?? Intl.DateTimeFormat().resolvedOptions();
    const own = new Intl.Locale(locale).minimize(); // ja-JP is ja, but zh-TW stays: it is written differently
    const known = own.language === "en" ? undefined : new Intl.DisplayNames([locale], { type: "language" }).of(own.baseName);
    return known ?? (timeZone === "Asia/Tokyo" ? '日本語 and add "English? Just ask."' : "English");
  } catch {
    return "English"; // Node can be built without Intl; the prompt is worth more than its language
  }
}

function compose(steps: string[], extra: string[] = []): string {
  return [...[...steps, OFFER_REPORT].map((step, i) => `${i + 1}. ${step}`), "", "Rules:", ...[...SHARED_RULES, ...extra, WRITE_REPORT].map(rule => `- ${rule}`)].join("\n");
}

/** Before the next drive, not only "when left in for days": the adapter hangs where the feet are. Below the answer, because a note or report in it can be for a workshop. */
const UNPLUG =
  "After reading a real car, not the simulated one, remind the user below all of this: when you are done, switch the ignition off and unplug the adapter before the car moves again. It can get in the way of the driver's feet and, left in, drain the battery.";

/**
 * Last of all, below the reminder to unplug, which matters more. When to leave it out is something that the AI finds in the
 * conversation, above all its own words: "may be unsafe to drive" did not keep a small model from it after its own warning.
 */
const OFFER_REPORT =
  `Below that, as the very last lines, offer a setup report. First look back at the whole conversation, and leave it out if (a) you have told the user to stop driving this car, or to drive it as little as possible (advice for a case that has not come, such as a smell of fuel, does not count), (b) you have offered it before, even if the user did not react, (c) no real adapter was tried (the simulated car does not count), or (d) the adapter or the car did not answer and something is left to try. Otherwise ${OFFER}`;

/** A rule and not a step, so that nobody gets a report without a yes. A closed list of questions, so that no VIN is asked for. The fields are those of the form. */
const WRITE_REPORT =
  `If the user wants the setup report, ask only for what is still missing of these: the name of the adapter as sold, the operating system of the computer, and the make, model and year of the car. Write it for the user to paste into ${REPORT_FORM}, in the order of that form: Result, obd2-mcp version (${VERSION}), How you ran it, Operating system, Connection, Adapter, Vehicle, What worked and what did not, Error messages. Leave open what you do not know. Say which readings came, failed or were not tried, not what they showed. Never put in a trouble code, VIN or chassis number, licence plate, place, person's name or network address, even if the user gives one. The user checks and posts it, never you.`;

/** For the prompts that read a car: which car is connected comes before every other step, and the adapter after the answer. */
const readCar = (steps: string[], extra: string[], last = [UNPLUG]): string => compose([CONNECT_FIRST, ...steps, ...last], extra);

function reported(symptoms: string | undefined): string {
  const text = symptoms?.trim();
  const words = text
    ? `The user reports (their words, not verified by the vehicle):\n"""\n${text}\n"""`
    : "The user has not described symptoms. Ask for them briefly only if they would change what to check.";
  return `${words}\n\n${STOP_FIRST} Read data only while the car is safely parked.`;
}

const message = (language: string | undefined, text: string) => ({
  messages: [{ role: "user" as const, content: { type: "text" as const, text: `${opening(language)}\n\n${text}` } }],
});

export function registerPrompts(server: McpServer): void {
  server.registerPrompt(
    "check_engine_light",
    {
      title: "Investigate a warning light",
      description: "Read the car's codes, freeze frame, live data and readiness, explain them in plain words and list what to check before spending money.",
      argsSchema: { symptoms: optionalText("What you noticed, e.g. 'light came on after refuelling, car drives normally'."), language: languageArg },
    },
    ({ symptoms, language }) =>
      message(
        language,
        [
          "Help me understand why my check-engine (MIL) light is on, using the obd2 tools.",
          "",
          reported(symptoms),
          "",
          readCar(
            [
              "Call read_diagnostic_report with no arguments.",
              "For each stored or pending code, explain in plain words what the system monitors and what commonly sets it, without naming a single cause as certain.",
              "Summarize the freeze frame (conditions when the code was set) separately from current live readings, and mention readiness monitors that are not complete.",
              "For a misfire code (P0300 to P0312), call read_monitor_tests with monitor misfire: misfire counts per cylinder, if the car reports them, show which cylinder misfires most. For a catalyst, oxygen sensor or EVAP code, read_monitor_tests with that monitor shows how far the car's own test was from its limit. Skip this if the result says it is not supported.",
              "List inexpensive checks in a sensible order (for example a loose fuel cap for an EVAP code), then what to tell a workshop. Separate what the vehicle reported from the user's description.",
              "End with what additional evidence would narrow it down.",
            ],
            [
              "If the user mentions a loss of power, also put a clear warning first: stop driving when safe and arrange an inspection. Offer no setup report then.",
            ]
          ),
        ].join("\n")
      )
  );

  server.registerPrompt(
    "workshop_handover",
    {
      title: "Prepare a workshop handover note",
      description: "Collect a timestamped diagnostic report for a mechanic and put a short note in front of it: your words, what could not be read, and questions.",
      argsSchema: { symptoms: optionalText("Symptoms to include as reported by the driver."), language: languageArg },
    },
    ({ symptoms, language }) =>
      message(
        language,
        [
          "Prepare a handover note for a mechanic from my car's OBD-II data.",
          "",
          reported(symptoms),
          "",
          readCar(
            [
              "Call read_diagnostic_report with no arguments, then format_diagnostic_report (language ja if the reply is in Japanese, otherwise en).",
              "Write a note of at most ten lines, to be read at the counter: the user's words, quoted and marked as theirs; in one plain line, what could not be read and why, without error text; and questions for the mechanic. Repeat nothing else from the report. No diagnosis and no repair recommendation.",
              "Give the user the note first and the text of the report under it, unchanged.",
            ],
            ["Leave out the VIN or chassis number, names, contact details, licence plates and private network addresses."]
          ),
        ].join("\n")
      )
  );

  server.registerPrompt(
    "connect_adapter",
    {
      title: "Set up a real OBD-II adapter",
      description: "Connect a real USB, Bluetooth or WiFi ELM327 adapter step by step without asking for a port name: find it, connect after asking, check that it answers, and explain how to keep the setting.",
      argsSchema: { adapter: optionalText("Adapter type or model if known, e.g. 'USB', 'Bluetooth', 'WiFi' or the product name."), language: languageArg },
    },
    ({ adapter, language }) =>
      message(
        language,
        [
          "Help me connect obd2-mcp to my real ELM327 adapter.",
          adapter?.trim() ? `\nMy adapter (the user's words): ${adapter.trim()}` : "",
          "",
          compose(
            [
              "Call connection_status to see the current connection. If it starts with mock, the simulated vehicle is in use.",
              "Assume the user is not technical: do not ask for a port name, and explain each step in plain words.",
              "For a USB or Bluetooth adapter, call find_adapter. A Bluetooth adapter must be paired in the operating system first, and the adapter must be plugged into the car with the ignition on. If it finds an adapter, ask the user, then call use_adapter with that connection value (and baud if reported). If it finds none, follow its next_step; list_serial_ports shows every port if needed.",
              `For a WiFi adapter, first see whether the user also has a USB or classic Bluetooth one, which is the better choice. ${WIFI_FIRST} ${WITHOUT_INTERNET} Once they have joined it (often named OBDII), call find_adapter with include_wifi true. If it finds the adapter, ask the user, then call use_adapter with that connection value; otherwise use the address in the adapter's manual with use_adapter (tcp:<host>:<port>).`,
              "For an adapter that is Bluetooth LE only (often sold for iPhone), call find_adapter with include_ble true. This is experimental and needs an extra package; if it is missing, explain the error's next step in plain words.",
              "After use_adapter succeeds, call read_supported_pids and explain the results. An adapter reply alone does not prove vehicle communication.",
              "Explain that this connection lasts until the extension or client restarts. To keep it, set Adapter connection to the same value in the settings of the Claude Desktop extension or the Claude Code plugin (/plugin, Installed, OBD-II Car Diagnostics, Configure); without them, set OBD2MCP_CONNECTION (for example claude mcp add obd2 --env OBD2MCP_CONNECTION=serial:COM3 -- ...).",
            ],
            [
              "Ask the user to work with the vehicle safely parked, ignition on, and the engine off or idling outdoors.",
              // Otherwise the one offer of this chat is used up before anybody knows what this adapter can read.
              "If the car answers, offer no setup report yet: it belongs below the first reading of codes.",
            ]
          ),
        ].join("\n")
      )
  );

  server.registerPrompt(
    "used_car_check",
    {
      title: "Check a used car before or just after buying",
      description: "Before buying, with the seller's permission, or right after it: read codes, permanent codes and readiness monitors, point out signs that codes were cleared recently, and list questions for the seller and what an inspection should check.",
      argsSchema: {
        notes: optionalText("What the listing or seller says, e.g. 'no warning lights, battery replaced last week', or that you have already bought the car."),
        language: languageArg,
      },
    },
    ({ notes, language }) =>
      message(
        language,
        [
          "Help me check a used car that I am thinking of buying, or have just bought, using the obd2 tools.",
          "",
          notes?.trim()
            ? `What I know about this car, from the seller or from myself (not verified by the vehicle):\n"""\n${notes.trim()}\n"""`
            : "I have not shared what the seller says. Ask only if it would change what to check.",
          "",
          readCar(
            [
              "Before reading anything, ask whether the car is already the user's own, unless they have said so. If it is not, confirm that the seller has agreed to the scan. Confirm that the car is parked with the ignition on (engine idling outdoors is fine). Readings are only taken while parked.",
              "Call read_diagnostic_report with no arguments. It includes permanent codes (read_permanent_dtcs).",
              "Call read_supported_pids. Read whichever of warmups_since_clear, distance_since_clear, time_since_clear, distance_with_mil, time_with_mil, run_time and odometer it lists, with one read_live_data call. warmups_since_clear, distance_since_clear and time_since_clear count engine warm-ups, kilometres and engine-running minutes since trouble codes were last cleared (by a scan tool, and on many cars also by a battery disconnect); distance_with_mil and time_with_mil are the distance and engine-running minutes with the warning light on; run_time is how long the engine has been running since it was started. odometer (newer cars only) is the distance the engine computer has recorded.",
              "If odometer was read, ask the user to compare it with the dashboard. A small difference is normal (rounding, an instrument cluster or engine computer that was replaced). A large difference is a question for the seller and a reason to check service records, not proof that the dashboard was tampered with. Without odometer, do not guess the true mileage from other readings.",
              "Report stored and pending codes, the MIL state, permanent codes and readiness monitors. Keep the freeze frame separate from live readings. Monitors reported as not_supported do not apply to this car and are not a problem.",
              "Look for signs that codes were cleared recently: few warm-ups, little distance or little time since codes were cleared (the most direct clue, if supported), no stored codes while permanent codes remain, or several readiness monitors incomplete. Interpret them carefully. A battery replacement or disconnect, or a recent repair, also clears stored codes and resets monitors, so incomplete monitors alone are not suspicious; some cars normally leave one monitor, often EVAP, incomplete. A permanent code, however, survives a battery disconnect and a scan-tool clear: it means the car detected that fault and has not yet confirmed it is fixed, either because it was not repaired or because it was repaired recently and the car has not yet completed the driving needed to confirm it. Ask for repair records for that system (for P0420, the catalyst). Present all of this as questions for the seller, not as proof of concealment. A null permanent-code list means the car did not answer or does not support it (common before about 2010), not that there are none.",
              "Before the test drive of a real car, or before the user drives one that is already theirs, tell the user to switch the ignition off and unplug the adapter, and to do so again when they are done: it can get in the way of the driver's feet and, left in, drain the battery. Suggest reading again after the test drive, once parked: plug the adapter in, call reconnect, then read_diagnostic_report with no arguments, then compare_diagnostic_reports to see what changed since the first report, including permanent codes. If the car is already theirs, suggest instead saving this report now (obd2://report/latest) and reading again after some days of normal driving, to compare the two. A pending code that appears, or monitors that complete, add evidence; one drive may not complete every monitor.",
              "Reply with a short summary first, readable on site, then questions to ask the seller, then what a professional pre-purchase inspection should check. If the user has already bought the car, the questions are for whoever sold it, a shop or a private person: say to report what was found in writing and soon, with the date and mileage, and, if there is a warranty, to ask what it covers; and say what a workshop should look at first. Say clearly that a scan without codes is not a clean bill of health, because many mechanical faults never set a code.",
            ],
            [
              "As long as the car is not the user's own, only read data with the seller's permission. Never clear codes on a car you do not own, and do not suggest it.",
              "Do not estimate the car's value, and do not tell the user whether to buy it or to give it back, or what the law or the contract gives them. Give them the evidence and the questions to decide; for their rights, name a consumer advice office.",
            ],
            [] // the adapter comes out before the test drive already
          ),
        ].join("\n")
      )
  );

  server.registerPrompt(
    "inspection_check",
    {
      title: "Check before an emissions inspection",
      description: "Before an emissions (smog) inspection, or after a repair or battery change: read the warning light, codes, permanent codes and readiness monitors, explain what usually makes the OBD part of an inspection fail, and what to do next. Rules differ by region; this does not replace the inspection.",
      argsSchema: {
        vehicle: optionalText("Model year, fuel and where the inspection is, e.g. '2015 gasoline, California' or '2022年式 ガソリン車 日本'."),
        language: languageArg,
      },
    },
    ({ vehicle, language }) =>
      message(
        language,
        [
          "Help me check whether my car is ready for an emissions inspection, using the obd2 tools.",
          "",
          vehicle?.trim()
            ? `About the car (the user's words, not verified by the vehicle):\n"""\n${vehicle.trim()}\n"""`
            : "I have not said the model year, the fuel or the country (in the US, the state). Ask for the first two only if the answer would change, for example when one or two monitors are incomplete.",
          "",
          readCar(
            [
              "Confirm the car is parked with the ignition on (engine idling outdoors is fine). Readings are only taken while parked.",
              "Call read_dtcs, read_readiness and read_permanent_dtcs. Then call read_supported_pids and, if it lists warmups_since_clear and distance_since_clear, read them with read_live_data: they show how long ago codes were last cleared (by a scan tool, a battery disconnect or a repair).",
              "Report the warning light (MIL) state; stored, pending and permanent codes; and the readiness monitors as complete, incomplete or not_supported. Monitors reported as not_supported do not apply to this car and never count against it.",
              "Explain the rules of the country where the car is inspected, and of no other, as typical rules rather than this car's verdict. 車検 means Japan; if nothing shows the country, ask. In the US the state counts: if nothing shows it, ask for it, too. The next three steps hold the rules of the US and Japan. For any other country, say that you have no checked rules and that what you remember has to be confirmed. The inspection program sets the actual rules; suggest checking its website.",
              "In the US, states that follow the rule of the EPA (40 CFR 85.2222) fail a car when the warning light is commanded on, and turn it away when too many monitors are incomplete: model years 1996 to 2000 may have up to two incomplete monitors, 2001 and newer up to one. California has limits of its own. Gasoline: on model years 1996 to 1999 any one monitor may be incomplete, on 2000 and newer only EVAP. Diesel: on 1998 to 2006 no monitor may be incomplete, on 2007 and newer only the PM filter and the NMHC catalyst. These limits still decided at the end of 2025. The regulation behind them has asked since October 2025 for every monitor that the car can finish, so they can become stricter, car by car: suggest a look at the website of its Bureau of Automotive Repair (bar.ca.gov). California also fails 2010 and newer cars that report a permanent code, unless the car has done at least 15 warm-ups and 200 miles (322 km) since its codes were last cleared: warmups_since_clear and distance_since_clear show that, if the car reports them (the warning light and the monitors still count). Some other states are stricter, too: Oregon does not accept an incomplete catalyst or EVAP monitor.",
              "In Japan, a warning light that stays on is enough to fail. Some newer cars also get an OBD inspection (OBD検査): models introduced from October 2021, imported ones from October 2022. The model year does not tell which: these cars are marked \"OBD検査対象\" in the remarks (備考) of the registration certificate. If the user has not said whether this stands there, ask them to look. An unmarked car gets no OBD inspection and, as far as this project knows, incomplete monitors do not count for it.",
              "For a marked car in Japan, or if the user cannot tell, call read_battery_voltage, too. An official app judges the voltage, the warning light, the monitors, whether the modules for emissions and safety answer, and certain trouble codes (特定DTC), which fail the car even when the light is off. In the ministry's own count (June 2026), such a car fails when not a single monitor is complete, which can happen right after a battery change or cleared codes. This tool cannot read the safety systems, such as driver assistance and brakes, and does not know which codes count, whether one complete monitor is enough, or which voltage is enough. Say so: a clean result here does not guarantee passing. Owners cannot use the app: suggest asking the workshop that services the car to run its check mode (OBD確認) some weeks before the inspection. As far as this project knows, a workshop may use the app only for cars that it has serviced. Some marked cars, such as very new ones, do not need the OBD inspection yet; the workshop can tell.",
              "For a diesel (engine_type compression_ignition), the monitors are NMHC catalyst, NOx/SCR, boost pressure, exhaust gas sensor, PM filter and EGR/VVT; the particulate filter monitor often needs a longer drive at steady speed to complete. Diesels from before about 2007 list their monitors under the names of petrol cars, and engine_type can be null (unknown); ask which engine the car has if it matters.",
              "If monitors are incomplete after a battery change, a repair or a code clear, explain that they complete by themselves with normal driving, usually within days to a couple of weeks, often needing a mix of city and highway driving and an overnight cool-down; diesel monitors can take much longer. The exact conditions differ by manufacturer (the owner's manual or a workshop can say), so, if the warning light is off, suggest driving normally and checking again with read_readiness before the inspection. If warmups_since_clear and distance_since_clear are small, say that this is why monitors are not ready yet.",
              "If there is a pending code, explain it may become a stored code and turn the warning light on, so it is worth having it looked at before the inspection. If there is a permanent code, explain that it clears only after the car confirms the repair during normal driving.",
              "Reply with a short summary first, as an estimate from these readings only and not a promise: likely ready, needs a repair first or, only if incomplete monitors count for this car in that country, not ready yet (wait and drive). If you do not know whether they count there, say so. Then list the next steps.",
            ],
            [
              "Never suggest clearing codes, disconnecting the battery, or any other way to hide a fault before an inspection: it resets readiness monitors, can make the car fail, and tampering with emissions controls can be illegal.",
              "Do not promise that the car will pass.",
            ]
          ),
        ].join("\n")
      )
  );

  server.registerPrompt(
    "after_repair_check",
    {
      title: "Check after a repair",
      description: "After a repair or a part replacement: read codes, permanent codes and readiness monitors, compare with a report from before the repair if there is one, and explain whether the fault has shown up again and what driving is still needed to confirm the fix.",
      argsSchema: {
        repair: optionalText("What was repaired and when, e.g. 'catalytic converter replaced for P0420 last Tuesday'."),
        language: languageArg,
      },
    },
    ({ repair, language }) =>
      message(
        language,
        [
          "Help me check my car after a repair, using the obd2 tools.",
          "",
          repair?.trim()
            ? `About the repair (the user's words, not verified by the vehicle):\n"""\n${repair.trim()}\n"""`
            : "I have not said what was repaired. Ask which code or problem the repair was for, because the answer depends on it.",
          "",
          readCar(
            [
              "Confirm the car is parked with the ignition on (engine idling outdoors is fine). Readings are only taken while parked.",
              "Call read_diagnostic_report with no arguments; it includes permanent codes (read_permanent_dtcs) and, if the car counts them, warmups_since_clear and distance_since_clear: they show how much driving has happened since codes were cleared, which a workshop usually does after a repair.",
              "If this session already has a report from before the repair, call compare_diagnostic_reports: its codes say for each earlier code whether it is there again and, if it is gone, whether the car has looked at that part since. If the user saved a report before the repair (from obd2://report/latest), ask them to attach or paste it and pass it unchanged as earlier_report_json. Otherwise work from the current readings alone and say so.",
              "For the code or system the repair was about, explain what the readings show: not stored and not pending means no current sign of that fault; a pending code means the car detected it again during recent driving but has not confirmed it; a stored code or the warning light on means the fault was confirmed again. A permanent code that is still there means the car has not yet finished the driving needed to confirm the repair by itself; it is not a sign that the repair failed. Incomplete readiness monitors are normal after a repair, because clearing codes or disconnecting the battery resets them.",
              "Before you suggest any driving: if the repair was for a fault that nobody feels while driving, such as the brake light switch, the cooling fan or the oil pressure, or for one that is by itself a reason not to drive, such as an engine that was too hot, tell the user to ask the workshop by phone first whether the car may be driven and how it checked the repair. Suggest no driving while the warning light is on or a stored or pending code is there. A permanent code alone is no reason against it: only driving lets the car take it back.",
              "Explain that the monitor for that system has to run and pass before the fix is confirmed: drive normally for some days, often a mix of city and highway driving with an overnight cool-down; the exact conditions differ by manufacturer. If the readiness section has this_drive_cycle, use it to say whether that monitor has started or completed on the current drive (not_enabled means its conditions have not been met yet on this drive). If the car supports it, read_monitor_tests for that system shows whether its self-test has run since the repair (not_run) and how its result compares with the limit. Suggest checking again then, and saving this report now (obd2://report/latest) to compare next time.",
              "Reply with a short summary first: no sign of the fault so far, the fix is not confirmed yet, or the fault was detected again, framed as what the readings show and not a verdict on the repair. Then the next steps. If the fault was detected again, list what to tell the workshop: the code, whether it is pending or stored, the freeze frame, and the driving since the repair.",
            ],
            [
              "Do not judge the workshop or say the repair was done badly; a code can return for other reasons, and the workshop should look at it.",
              "Do not say the repair definitely worked: a code may take several drives to return.",
            ]
          ),
        ].join("\n")
      )
  );
}
