# Changelog

## [Unreleased]

### Added

- `read_live_data`, `watch_live_data` and the diagnostic report can read the downstream oxygen sensor of a second bank (the one after that bank's catalytic converter, on V and boxer engines), 57 sensors in total: `o2_b2s2_voltage` (PID 19) for vehicles that list their oxygen sensors with PID 13, and `o2_b2s2_voltage_pid17` (PID 17) for vehicles that use PID 1D. They follow the same rule as the bank 2 upstream names below: the server asks the vehicle for its numbering first, a name that does not match is refused without sending its PID (PID 17 is bank 1 sensor 4 under PID 13; PID 19 is bank 3 sensor 2 under PID 1D), nothing is read when the vehicle answers neither PID 13 nor 1D, and `read_supported_pids` lists them under `oxygen_layout_dependent_sensor_names`. Only the voltage byte is used; the short-term fuel trim byte is not returned. Read-only Mode 01 requests, no new tool, and nothing about clearing codes changes. The PID assignments follow the widely published SAE J1979 tables and were not checked against the standard itself. Checked with fixed adapter answers only: the simulated cars have no bank 2 downstream sensor, so the names return no data there. Not tested on a real vehicle.

- `read_live_data`, `watch_live_data` and the diagnostic report can read the upstream oxygen sensor of a second bank (V and boxer engines), 55 sensors in total: `o2_b2s1_voltage` (PID 18) and `o2_b2s1_lambda` (PID 28) for vehicles that list their oxygen sensors with PID 13, and `o2_b2s1_voltage_pid16` (PID 16) and `o2_b2s1_lambda_pid26` (PID 26) for vehicles that use PID 1D. The same PID is a different sensor under the other numbering (PID 16 is bank 1 sensor 3 under PID 13; PID 18 is bank 3 sensor 1 under PID 1D), so the server asks the vehicle for its numbering first (once per call, and only when one of these names is requested) and refuses the name that does not match, or all four when the vehicle answers neither PID, instead of returning another sensor's value. `read_supported_pids` lists these names under `oxygen_layout_dependent_sensor_names` rather than `supported_sensor_names` when their PID is advertised, and `obd2://sensors` marks them with `only_when_oxygen_sensors_pid`. Also accepted: `o2_bank2`. Read-only, no new tool. The PID assignments and conversions follow the widely published SAE J1979 tables and were not checked against the standard's text; tested with fixed responses and, for `o2_b2s1_voltage`, the mock `misfire` scenario (the other simulated cars have one bank and report no data for the bank 2 names); not verified on a real vehicle. The current-based wide-range PIDs (36 / 38) and downstream bank 2 sensors are not covered.
- `read_readiness` (and the readiness section of the diagnostic report) adds `oxygen_sensors`: the oxygen sensor locations the vehicle says are fitted, as `present` (for example `["B1S1", "B1S2"]`; bank 1 sensor 1 is upstream of the catalyst, sensor 2 downstream, and a `B2` entry means the engine has a second bank). The two standard PIDs for this number the locations differently (PID 13: up to two banks of four sensors; PID 1D: up to four banks of two sensors), so `pid` says which one answered; PID 13 is asked first and PID 1D only if it does not answer. The value is `null` when the vehicle answers neither or answers with the wrong length. It says which sensors exist, not whether they work, and the live sensor list still covers bank 1 sensors only: reading bank 2 sensors is not added here. It is one or two more read-only Mode 01 requests; nothing about clearing codes changes. The bit layout follows the widely published SAE J1979 description and was not checked against the text of the standard. Checked with the mock vehicle and canned responses only, not with a real car. The mock vehicle answers PID 13 with bank 1 sensors 1 and 2 (the `diesel` scenario, which simulates no oxygen sensor PIDs, does not answer).

- `read_readiness` (and the readiness section of the diagnostic report) adds `fuel_system_status` (PID 03): whether the engine computer is in closed loop (correcting the mixture from the oxygen sensor) or open loop right now. It is returned as `system_1` and `system_2`, each the reported code plus its name; `system_2` is `null` on the many cars with a single fuel system, the whole value is `null` when the vehicle does not answer or answers with the wrong length, and `name` is `null` for a value outside the table instead of a guess. Open loop is normal on a cold engine, under heavy load and during deceleration, so it is context for reading fuel trims and oxygen sensor values, not a fault by itself. It is one more read-only Mode 01 request; nothing about clearing codes changes. The names follow the widely published SAE J1979 table and were not checked against the text of the standard. Checked with the mock vehicle and canned responses only, not with a real car. The mock vehicle always answers closed loop with one fuel system, in every scenario.

- `read_readiness` (and the readiness section of the diagnostic report) adds two things the vehicle reports about itself: `obd_standard` (PID 1C, the OBD standard it says it complies with, such as OBD-II, EOBD or JOBD) and `fuel_type` (PID 51, such as gasoline, diesel or hybrid gasoline). Each is the reported code plus its name. Either is `null` when the vehicle does not answer (many cars do not answer PID 51), and `name` is `null` for a code outside the table instead of a guess. Both are read-only Mode 01 requests; nothing about clearing codes changes. The names follow the widely published SAE J1979 tables and were not checked against the text of the standard. Checked with the mock vehicle and canned responses only, not with a real car. The mock vehicle now answers both (OBD-II; gasoline, or diesel in the `diesel` scenario).

- `read_live_data`, `watch_live_data` and the diagnostic report can read the measured air-fuel ratio from a wide-range (wideband) upstream oxygen sensor, 51 sensors in total: `o2_b1s1_lambda` (PID 24) and `o2_b1s1_lambda_pid34` (PID 34), both bank 1 sensor 1, as lambda (1.0 is stoichiometric, above 1 is lean, below 1 is rich). A car answers at most one of the two, depending on whether it reports the sensor's voltage or its current alongside; cars with a switching sensor answer neither and keep `o2_b1s1_voltage`. Only the lambda half of each answer is used; the voltage or current half is not reported. `wideband`, `o2_lambda` and `measured_lambda` work as other names for PID 24, and the Japanese report has labels. Unlike `commanded_lambda` (what the engine computer asks for), this is what the sensor measures. Other banks and sensors (PIDs 25–2B and 35–3B) are not read. The conversion follows the widely published SAE J1979 formula and was not checked against the standard's text. Tested with canned responses and the mock only: the simulated car has a switching sensor and reports both as unavailable, except in the `lean` scenario (see Changed). Not verified on a real vehicle.

- `read_live_data`, `watch_live_data` and the diagnostic report can read eleven more standard Mode 01 sensors (49 at that point): `egr_error` (2D), `throttle_b` (47), `accelerator_pedal_e` (4A), `commanded_throttle` (4C), `ethanol_percent` (52), `fuel_rail_abs_pressure` (59), `relative_accelerator_pedal` (5A), `injection_timing` (5D), `driver_demand_torque` (61), `actual_torque` (62) and `reference_torque` (63). `read_supported_pids` reports which of them a car advertises; many cars answer only a few, and an unsupported sensor is returned as unavailable, not as zero. `ethanol` and `torque` work as other names, and the Japanese report has labels for all of them. The conversions follow the widely published SAE J1979 formulas and were not checked against the standard's text. Tested with the mock only (the simulated car answers `accelerator_pedal_e` and `commanded_throttle`); not verified on a real vehicle.

- `read_vin` adds `decoded`: what the VIN's own characters say, worked out offline with no lookup and no new network destination. It gives the region, the country where the manufacturer identifier is registered, the manufacturer for a short list of common identifiers (otherwise `null`), the model-year candidates from position 10 (the code repeats every 30 years; `model_year_likely` is set only where position 10 must be the year), and the check digit with whether it matches and whether it is required in that market. Outside North America and China a mismatch or a missing year is normal and the note says so. It is not a vehicle history or recall check. Tested with the mock and known VIN patterns only, not on a real vehicle. The mock car's fictional VIN changed by one character (`1HGFC2F56GA000042`) so that its check digit is valid.

- `code_info` (in `read_dtcs`, `read_permanent_dtcs`, `read_freeze_frame` and the diagnostic report) and `obd2://code/{code}` add `area` for SAE-defined codes in well-known ranges: the group the code's range belongs to, such as `ignition system or misfire` for P03xx, `transmission` for P07xx–P09xx or `lost communication with a control module` for U01xx–U02xx. It is a group of codes, not the meaning of one code; individual code meanings are still not bundled. Manufacturer-defined codes and ranges not in the list get no `area` instead of a guess. The ranges follow the commonly published SAE J2012 grouping and were not checked against the text of the standard itself.

### Changed

- Mock `misfire` scenario: the simulated car now has two cylinder banks, so the bank 2 upstream oxygen sensor can be tried without a car. `read_readiness` lists `B2S1` under `oxygen_sensors` (PID 13) and `o2_b2s1_voltage` (PID 18) answers as a switching sensor; `o2_b2s1_voltage_pid16` is refused with a pointer to the right name, as on a real car that uses PID 13. The code, freeze frame, misfire counts and bank 1 sensors are unchanged, no bank 2 downstream sensor is simulated, and the other seven scenarios stay single-bank. Simulated data only: not checked against a real two-bank engine.

- Mock `lean` scenario: the simulated car now has a wide-range upstream oxygen sensor, so `o2_b1s1_lambda` (PID 24) can be tried without a car. It reads close to 1 (0.98–1.02) while the bank 1 fuel trims stay high, which is what a closed-loop engine does while it can still compensate for a lean condition; `o2_b1s1_voltage` (PID 14) is unavailable in this scenario and the downstream sensor is unchanged. The other seven scenarios keep the switching sensor. The stored code, freeze frame, fuel trims and self-test results of the scenario are unchanged; its Mode 06 results still include the upstream sensor switch-time tests of the default car. Synthetic teaching data, not a verified vehicle profile; `o2_b1s1_lambda_pid34` still has no mock scenario.

- `obd2-mcp --check`: when a step fails, the report now adds one plain next step under the table and a link to the troubleshooting guide. If the adapter does not answer at all (for example a serial port that does not exist, or a WiFi adapter that refuses the connection), it says that the other steps could not run for that reason, instead of only repeating the same error on every row. The texts are the fixed hints the tools already return, so no port name or address of the computer is added. Checked with simulated failures and a non-existent port on Windows only; not tested with a real adapter.

### Documentation

- Spanish index (`docs/README.es.md`): add a short section that links to the [reported setups](./docs/compatibility.md) page (EN/JA, still empty) and the real setup report form, and says that no adapter and vehicle combination has been verified, that reports can be written in Spanish, and to test safely parked with read-only tools and remove the VIN and personal details. The reported setups page itself is not translated. The Spanish was not reviewed by a native speaker.
- Spanish index (`docs/README.es.md`): add one paragraph that links to the Spanish documentation index of automotive-ai-skills, the companion skill collection. The Spanish was not reviewed by a native speaker.
- [Choosing an OBD-II MCP server](./docs/alternatives.md) (EN/JA): in the phone-app section, add two projects that combine the pieces differently (ObdScanner, an Android app that sends trips to your own Supabase project, which an assistant then queries through Supabase's MCP server; and Vehicle Diagnostic Assistant, a hackathon entry with an MCP server on the OBD-II device itself), as their READMEs describe them on 2026-12-04. Neither project was run.
- Short Spanish mock quick start (`docs/try-mock.es.md`): add "Comparar dos informes", a short version of the two-report comparison walkthrough (collect a report, clear the codes on the simulated car, collect another and compare), with the same notes that this shows a recent code clear rather than a repair and that clearing on a real car stays off unless enabled. The Spanish was not reviewed by a native speaker; not tried in an AI client.
- [Try vehicle diagnostics without a car](./docs/try-mock.md) (EN/JA): add "Compare two reports", three questions that collect a report, clear the codes on the simulated car and compare, with a note that this is what a recent code clear looks like and a link to comparing real reports across days. The flow matches the existing mock test (`test/compare.mjs`); it has not been tried in an AI client, and the short Spanish page is unchanged.
- Troubleshooting (EN/JA): add a section for when the server does not start in Claude Desktop or no tools appear (restart completely, where the MCP logs are, check the Node.js version, run the demo command in a terminal, what to do when `npx` is not found). The log locations and the restart step follow the Model Context Protocol documentation as read on 2026-12-03; not tried with obd2-mcp in Claude Desktop.
- README (EN/JA): after the Claude Desktop configuration example, link to that troubleshooting section for when the server still does not start or no tools appear.
- Short Spanish troubleshooting page: add a short version of the same Claude Desktop section (restart completely, where the MCP logs are, check the Node.js version, run the demo command in a terminal), with a link to the full guide for the `npx` details. The Spanish was not reviewed by a native speaker; not tried with obd2-mcp in Claude Desktop.
- README (EN/JA) and the contribution guide (EN/JA): say that questions in Spanish and fixes to the [short Spanish guides](./docs/README.es.md) are welcome, next to English and Japanese. The contribution guide itself stays in English and Japanese only, and it now says that the Spanish pages are shorter versions that do not have to follow every change.
- README (EN/JA): state near the top that the server is read-only by default, has no tool for sending arbitrary commands, and keeps real-vehicle code clearing off unless enabled and confirmed.
- New page [Choosing an OBD-II MCP server](./docs/alternatives.md) (EN/JA), linked from both READMEs: what obd2-mcp is and is not (not yet verified on a real vehicle, no Bluetooth LE-only adapters, no UDS or manufacturer-specific data, no bundled code meanings), and other open-source OBD-II MCP servers as their own READMEs describe them on 2026-12-02. The other projects were not run.
- [Choosing an OBD-II MCP server](./docs/alternatives.md) (EN/JA): add Peykan (CAN bus, OBD-II, UDS and J1939 through python-can, with a simulator), as its PyPI page and README describe it on 2026-12-02, and a line on when to look at it. The existing rows were rechecked against each repository's description. Peykan was not run.
- [Choosing an OBD-II MCP server](./docs/alternatives.md) (EN/JA): add a short section on a Claude Code plugin that reads an ELM327-class adapter without being an MCP server (`obd-diagnostics`), as its README describes it on 2026-12-03, and a line on when to look at it. The plugin was not run.
- [Choosing an OBD-II MCP server](./docs/alternatives.md) (EN/JA): add a short section on a standalone program that reads the car and calls the Claude API itself instead of being an MCP server (open-mechanic), as its README describes it on 2026-12-03, and a line on when to look at it. The program was not run.
- [Choosing an OBD-II MCP server](./docs/alternatives.md) (EN/JA): shorten the date note at the top to "early December 2026", with each section keeping its own date where it has one. The six rows of the table were compared again with each repository's description on 2026-12-03 and needed no change; none of the projects were run.
- [Choosing an OBD-II MCP server](./docs/alternatives.md) (EN/JA): add two more Python servers to the table (mbohaychuk/OBD-II-MCP-Server and noahtuckernt999/obd-ii-mcp), as their READMEs describe them on 2026-12-03, and a line on when to look at them. Neither project was run.
- README (EN/JA): add setup for Codex CLI (`codex mcp add`) and Gemini CLI (`settings.json`) to "Without Git or a build". The settings follow each project's own source and documentation as of 2026-12-02; obd2-mcp was not run in either client.
- README (EN/JA): add VS Code (GitHub Copilot) setup (`~/.copilot/mcp-config.json` or workspace-root `.mcp.json`, `mcpServers` with `"type": "stdio"`) to "Without Git or a build", following `docs/agents/reference/mcp-configuration.md` in microsoft/vscode-docs as of 2026-12-02; obd2-mcp was not run in VS Code. Cursor and Windsurf are not included because their official documentation could not be confirmed.
- Troubleshooting (EN/JA): for Bluetooth adapters, add the Linux steps (pair and trust with `bluetoothctl`, then `rfcomm bind` to get `/dev/rfcomm0`), the commonly used pairing PINs, and a note that "Paired" without "Connected" is normal for a serial-port adapter. General operating-system guidance; not tested with a real adapter.
- README (EN/JA): the "Connecting a real car" table adds a row for Bluetooth on Linux (`serial:/dev/rfcomm0`), linked to the troubleshooting steps. Not tested with a real adapter.
- New short Spanish page [Probar el diagnóstico sin coche](./docs/try-mock.es.md): the mock demo only (standalone demo, Claude Desktop and Claude Code setup, three starter questions, scenarios, safety notes), linked from both READMEs and the mock walkthrough. Tool output and the demo summary remain English or Japanese; the rest of the documentation is not translated.
- New short Spanish page [Si la conexión falla](./docs/troubleshooting.es.md): the most common connection failures and the next step for each (adapter not found, port cannot be opened, WiFi, the adapter answers but the vehicle does not, after a timeout), with safety notes, linked from the troubleshooting guide and the two other Spanish pages. Tool names and error text stay in English. The Spanish was not reviewed by a native speaker, and the steps are general guidance not tested with a real adapter or vehicle.
- Mock walkthrough (EN/JA): add a table with one question to try in each of the seven non-default mock scenarios and what the simulated data contains, linked from both READMEs and the Spanish page. The contents were checked against the mock's output; AI answers were not evaluated.
- Choosing an adapter (EN/JA): the Bluetooth Classic row says that on Linux pairing alone does not create a serial port, and links to the `rfcomm` steps in the troubleshooting guide. Not tested with a real adapter.
- New short Spanish page [Elegir y conectar un adaptador OBD-II](./docs/adapters.es.md): which kinds of adapter can work, where to plug one in, what to do before and after, and safety notes, linked from the adapter guide and the Spanish mock page. The Spanish was not reviewed by a native speaker, and no real adapter or vehicle has been verified.
- [Choosing an OBD-II MCP server](./docs/alternatives.md) (EN/JA): add a section on MCP servers that use a cloud service instead of an adapter (vehicle-data APIs, plug-in trackers and connected-car APIs), how they differ from a direct connection, and a line on when to look at one. The examples are described as their own repository descriptions and catalogue listings put it on 2026-12-02; none was run.
- [Choosing an OBD-II MCP server](./docs/alternatives.md) (EN/JA): add a section on phone apps that explain codes with AI (usually phone-only, often Bluetooth LE, often paid features) and how obd2-mcp differs, with a line on when a phone app is the better fit. It describes the category from app-store listings on 2026-12-02; no app is named and none was tried.
- [Choosing an OBD-II MCP server](./docs/alternatives.md) (EN/JA): add canbus-mcp (CAN bus reverse engineering with a PEAK PCAN-USB interface, with tools that read standard OBD-II PIDs), as its README describes it on 2026-12-03, and mention it in the line on CAN interfaces. It was not run.
- New short Spanish page [Revisar un coche de segunda mano](./docs/used-car-check.es.md): when the check helps, the steps at a viewing, trying it with the `cleared` mock scenario, limits and safety notes, linked from the used-car walkthrough and the Spanish mock and adapter pages. The Spanish mock page now says which Spanish pages exist instead of saying that only the mock demo is translated. Tool names and output stay in English. The Spanish was not reviewed by a native speaker, and nothing was checked on a real vehicle.
- README (EN/JA): next to the Claude Desktop setup in "Without Git or a build", say how to open `claude_desktop_config.json` (Settings > Developer > Edit Config), where it is on macOS and Windows, and that Claude Desktop must be quit and started again after saving. The locations follow the Model Context Protocol documentation ("Connect to local MCP servers") as of 2026-12-03; the menu names are the English ones from that page and were not checked in the app.
- New short Spanish index [obd2-mcp en español](./docs/README.es.md) listing the four Spanish quick guides (mock demo, adapters, connection problems, used-car check). The language line at the top of both READMEs now points to it instead of only the mock demo, and each Spanish guide links back to it. The rest of the documentation is still English and Japanese only; the Spanish was not reviewed by a native speaker.
- README (EN/JA): under the Resources table, say that the three `obd2://guide/…` resources are in English and Japanese, and that the shorter Spanish versions are pages in `docs/` reached from the [Spanish index](./docs/README.es.md), not resources. Documentation only; the resources themselves are unchanged.
- [Choosing an OBD-II MCP server](./docs/alternatives.md) (EN/JA): add a section on MCP servers that read the car through a phone app (AI ELM and vehicleai-mcp), how that shape differs from obd2-mcp, and a line on when to look at one. Both are described as their README, catalogue listing or PyPI page put it on 2026-12-03; neither was run.
- [Choosing an OBD-II MCP server](./docs/alternatives.md) (EN/JA): near the end, link to the companion project's page on how automotive-ai-skills differs from other automotive skill collections, so that the comparison of ways to read the car and the comparison of skill collections point at each other.

## [0.9.0] - 2026-11-28

Read more from the car and use it more easily: the car's own self-test results (Mode 06) with misfire counts per cylinder, the odometer and drive-cycle progress, control-module software versions and battery voltage; reports in readable English or Japanese, kept across days, in metric or US units; reconnecting without a restart, WiFi adapters found automatically, diesel readiness, and a compatibility check from the terminal.

### Changed

- Smaller results, so conversations use fewer tokens: tool results are compact JSON instead of indented; the diagnostic report says once whether it is simulated instead of in every section (about half the size); `read_supported_pids` returns `supported_sensor_names`, `not_advertised_sensor_names` and `unknown_sensor_names` instead of an object per sensor (about a quarter of the size); `watch_live_data` and `read_diagnostic_report` no longer repeat the list of sensor names in their descriptions. Resources and saved reports stay indented for people to read.

### Added

- Add the `read_monitor_tests` tool (Mode 06): the car's own emissions self-test results, each with its value, the minimum and maximum the car accepts, and `pass`, `fail` or `not_run` (all zero, usually not run since codes were cleared), plus misfire counts per cylinder (average of the last 10 drives, and this or the last drive) when the car reports them. Pass or fail comes from the raw numbers, so it does not depend on knowing the unit; units are shown for well-known scalings only, and manufacturer-defined tests are not given a guessed meaning. `monitor` limits the read to one system (misfire, catalyst, oxygen sensors, EVAP and others). Like `read_ecu_info`, it reads with headers on and keeps each module's answers and errors apart, on CAN vehicles only. `check_engine_light` uses it for misfire, catalyst, oxygen-sensor and EVAP codes, `after_repair_check` to see whether the repaired system's test has run, and `obd2-mcp --check` reports it. The mock car has results for every scenario (the catalyst test fails for P0420, cylinder 1 misfires in `misfire`, the tests have not run in `cleared`), and clearing codes on the mock erases them as on a real engine computer. Tested with the mock only.
- Odometer: the new `odometer` sensor (Mode 01 PID A6, also `mileage` and `走行距離`) is the distance recorded by the engine computer, on newer cars that support it. `read_supported_pids` now follows the support ranges past `0140` (`0160`, `0180`, `01A0`) when the car advertises them, so it reports whether the odometer is available; `pid_range` is now `01-C0`. A car that does not advertise those ranges gets no extra requests. `used_car_check` reads the odometer and asks the user to compare it with the dashboard, as a question for the seller and not proof of tampering; the readable report labels it in Japanese.
- `read_readiness` adds `this_drive_cycle` from Mode 01 PID 41 when the car answers it: the same monitors for the current drive only, each `complete`, `incomplete` or `not_enabled` (its conditions have not been met on this drive), with counts. It helps when driving to complete monitors after a repair or before an inspection. A car without PID 41 gets `null` and `this_drive_cycle_error`, and the rest of the readiness result is unchanged. The readable report shows the progress, and `after_repair_check` uses it.
- `obd2-mcp --check`: a read-only compatibility check from the terminal. It finds the adapter (or uses `--connection`; `--wifi` also tries WiFi addresses), runs the adapter, supported-sensor, code, permanent-code, freeze-frame, readiness and control-module reads one by one, and prints a Markdown summary with the adapter, protocol, voltage and a result and time per step, to paste into the real setup report. It never reads the VIN or clears codes, and leaves out port names and network addresses. The report form has a field for it.
- US units: `OBD2MCP_UNITS=imperial` (Claude Desktop setting *Units*) shows °F, mph, miles, psi and gallons per hour in the readable report, the `obd2://report/latest.md` resources and the demo summary, and tells the assistant to answer in US units. `format_diagnostic_report` also takes `units`. Tool data stays metric so reports, comparisons and the history folder stay consistent. Metric remains the default.
- Report history: with a folder set (Claude Desktop setting *Report history folder*, or `OBD2MCP_REPORT_DIR`), every `read_diagnostic_report` from a real vehicle is saved there as JSON (`obd2-report-<time>.json`, no VIN, no adapter address), and the latest ten are loaded at start-up as reports 1, 2, … marked `loaded_from`. `compare_diagnostic_reports` and `obd2://reports/{number}` then work across restarts and days. Reports from the simulated vehicle are not saved; a folder that cannot be written adds `history_error` without failing the read. History stays off by default.
- Sensor names are forgiving: `read_live_data`, `watch_live_data` and `read_diagnostic_report` accept common other names (`speed`, `coolant`, `battery`, `lambda`, and Japanese names such as `水温` and `回転数`) and Mode 01 PID codes (`0C`, `010C`), and say which name they used (`names_used`). An unknown name gets up to three suggestions ("Did you mean: coolant_temp?") instead of the list of every sensor.
- Readiness monitors for diesel (compression-ignition) engines: instead of an error, `read_readiness` reports NMHC catalyst, NOx/SCR, boost pressure, exhaust gas sensor, particulate filter and EGR/VVT with `engine_type: "compression_ignition"` (petrol engines report `spark_ignition`). The same response is parsed; nothing new is sent. Report comparison and the readable report (English and Japanese labels) handle the diesel monitors, `inspection_check` explains them, and a new `diesel` mock scenario (P2463, particulate filter incomplete) shows them.
- `find_adapter` can find WiFi adapters: with `include_wifi: true`, after the user has joined the adapter's WiFi network, it also tries the usual factory addresses (`192.168.0.10:35000`, and `192.168.0.74:23` for OBDLink MX WiFi), sending only `ATZ`. Without it, no network connection is made. The `connect_adapter` prompt uses it, so WiFi users no longer need to type an address.
- On Linux without `udevadm` (minimal installs, containers, some WSL setups), listing serial ports and `find_adapter` now look for `/dev/ttyUSB*`, `/dev/ttyACM*` and `/dev/rfcomm*` directly instead of failing; the descriptions are then unknown. `find_adapter` also checks `ttyUSB`/`ttyACM` devices whose USB chip it does not recognise.
- Add the `reconnect` tool: after a timeout, an adapter unplugged and plugged back in, or a dropped Bluetooth or WiFi link, it closes the connection, opens it again and initializes the adapter, so a restart of the server or Claude Desktop is no longer needed. Nothing is sent to the car. Error hints, the troubleshooting guide and the server instructions now point to it. Events from a closed connection are ignored, so a late "closed" from the old link cannot break the new one, and `use_adapter` closes the current connection first when switching to the same adapter again (Windows does not let a port be opened twice).
- Add the `read_battery_voltage` tool: the voltage at the OBD-II port as measured by the adapter (`ATRV`), with a rough guide for a 12 V battery with the engine off or running. It asks the adapter, not the car's control modules, so it also works with the ignition off; one reading is not a battery test.
- Add 12 live sensors (37 in total), read only when asked by name; the default set is unchanged: `fuel_pressure` (01 0A), `fuel_rail_pressure` (23), `commanded_egr` (2C), `evap_purge` (2E), `absolute_load` (43), `commanded_lambda` (44), `relative_throttle` (45), `accelerator_pedal` (49), `time_with_mil` (4D), `time_since_clear` (4E), `hybrid_battery_remaining` (5B) and `fuel_rate` (5E). All are in the 01–60 range that `read_supported_pids` already checks. `used_car_check` also reads time since codes were cleared and time with the warning light on, `compare_diagnostic_reports` treats a drop in time since codes were cleared as a clear, and the server instructions say `hybrid_battery_remaining` is not a battery-health figure. The mock car supports eight of them (not fuel pressure, EGR or a hybrid battery), and clearing codes resets its time counters.
- Add the `format_diagnostic_report` tool and the `obd2://report/latest.md` and `obd2://report/latest.ja.md` resources: a diagnostic report as readable Markdown, in English or Japanese, to save, print or hand to a workshop. It shows the warning light, stored, pending and permanent codes (with whether SAE or the manufacturer defines them), the freeze frame apart from live data, and readiness monitors; values that were unavailable or failed and section errors stay visible, never shown as normal. It contains no VIN and no adapter address, prints only well-formed values, and never contacts the vehicle. The `workshop_handover` prompt hands over this text unchanged and adds a short covering note. This is the roadmap's "clearer handover" item.
- Add the `read_ecu_info` tool: the control modules that answer OBD-II requests (engine, transmission and others), each with its name, calibration IDs (software version) and calibration verification numbers, from mode 09 PIDs 0A, 04 and 06. Useful when a workshop asks for software versions. Several modules can answer one request, so these reads turn message headers on (`ATH1`), group the answers by CAN address (11-bit and 29-bit) and turn headers off again (`ATH0`); if that fails, the next request re-initializes the adapter. Requests are now serialized, so no other read runs while headers are on. If the protocol is not known yet, one `0100` request finds it first. Older protocols, a vehicle without mode 09 support, fields a module does not advertise, refusals and broken answers are reported as such, per module, never guessed. It does not read the VIN, and its description and the server instructions say not to infer tuning or needed updates from the numbers. The mock now has an engine and a transmission module (the `partial` scenario has only an engine with its name). Tested with the mock only.

## [0.8.0] - 2026-11-27

See what changed: compare two diagnostic reports (before and after a test drive, a repair or some days of driving), check a car after a repair, and find permanent codes in every report.

### Changed

- `read_diagnostic_report` now also includes permanent codes (Mode 0A) as a `read_permanent_dtcs` section, so one report shows whether a code is still waiting for the car to confirm a repair. This adds one Mode 0A request per report, the same read-only request that `read_permanent_dtcs` already sends; a car that does not answer or reports it unsupported gets `null` with a note, and the other sections are unaffected. `compare_diagnostic_reports` now compares permanent codes: a stored code that is gone while still permanent usually means codes were cleared, and a permanent code that disappears means the car confirmed the repair. Reports from 0.7.x show permanent codes as unknown. The `used_car_check`, `after_repair_check` and `workshop_handover` prompts use the report's permanent codes.

### Added

- Add the `compare_diagnostic_reports` tool to see what changed between two diagnostic reports, for example before and after a test drive, a repair or some days of driving. It reports new and gone stored and pending codes, the warning light, the freeze frame code, readiness monitors that completed or were reset, and live values side by side, with neutral observations: for example, warm-ups or distance since codes were cleared going down means codes were cleared in between. By default it compares the two most recent reports of the session; a session keeps the last 10, and each `read_diagnostic_report` result now carries a `session_report_number`. A report saved from `obd2://report/latest` in an earlier session can be passed as `earlier_report_json`; only well-formed values (codes, known sensor and monitor names, numbers, timestamps) are read from it. Sections that failed are reported as unknown, never as a change. It works on reports already collected and never contacts the adapter or the vehicle. The `used_car_check` prompt uses it after the test drive.
- Add the `after_repair_check` guided prompt: after a repair or a part replacement, it reads codes, permanent codes and readiness monitors, compares with a report from before the repair when there is one (in the session, or saved and passed as `earlier_report_json`), and explains whether the fault has shown up again, that a remaining permanent code means the fix is not confirmed yet rather than failed, and what driving is still needed. It does not judge the workshop or promise that the repair worked.
- Add the resource template `obd2://reports/{number}`: a report from this session by its `session_report_number`, without the adapter's port or address. Collected reports are listed as resources, and the number completes in clients that support it, so a report can be saved before a repair or a test drive.

## [0.7.0] - 2026-11-27

More of MCP: watch how sensors change while parked, check readiness before an emissions inspection, see whether SAE or the manufacturer defines each trouble code, and attach guides and the latest report as MCP resources.

### Added

- MCP resources a user can attach without a tool call: the adapter, troubleshooting and used-car guides (EN/JA, now bundled in the `.mcpb`), the live sensor catalogue (`obd2://sensors`), the mock scenarios (`obd2://scenarios`), and the latest diagnostic report from this session without the adapter's port or address (`obd2://report/latest`). Resource templates `obd2://code/{code}` (system and who defines the meaning; completes codes read this session) and `obd2://sensor/{name}` (completes sensor names). Prompts' `language` argument suggests common languages in clients that support completion. Resources never contact the adapter or the car.
- `read_dtcs`, `read_permanent_dtcs` and `read_freeze_frame` now return `code_info` for each code: its system (powertrain, chassis, body, network) and whether its meaning is defined by SAE (the same on every make), by the manufacturer, or depends on the code. The server instructions ask the client not to state a meaning from memory for manufacturer-defined codes, but to say it depends on the make and suggest the manufacturer's information or a workshop. The vehicle requests are unchanged.
- Add the `inspection_check` guided prompt for an emissions (smog) inspection, or after a repair or battery change. It reads the warning light, codes, permanent codes and readiness monitors (and, if supported, warm-ups and distance since codes were cleared), explains the usual OBD criteria as typical rules (EPA guidance: up to two incomplete monitors for model years 1996–2000, one for 2001 and newer; stricter in some states such as California), explains how monitors complete with normal driving, and notes that Japan's 車検 OBD inspection reads manufacturer-defined codes that this tool cannot. It never suggests clearing codes or disconnecting the battery and does not promise a pass.
- Add the read-only `watch_live_data` tool: read up to four live sensors repeatedly for 5–30 seconds (every 1–5 seconds) while parked, to see how values change, for example coolant temperature while the engine warms up or idle rpm stability. It returns timestamped samples and min, max, first, last and failed reads per sensor; unsupported sensors stay `null`, unknown names are rejected before anything is sent, and a lost connection stops the watch and returns what was read. When the client asks for progress, it sends an MCP progress notification after each sample, so the client can show it and keep waiting. It sends only the Mode 01 requests that `read_live_data` already sends for those sensors.

## [0.6.2] - 2026-11-27

Listing serial ports on Linux without `udevadm` now explains what to do instead of failing with a bare error, and the README mentions the official MCP Registry listing.

### Fixed

- Turn a missing `udevadm` error (`spawn udevadm ENOENT`) during serial port listing on Linux (such as in minimal containers or WSL) into an actionable message that keeps the original error text and explains how to check `/dev/ttyUSB*` and set `serial:<path>` directly. Thanks @techkayacodes.

### Documentation

- README (EN/JA): mention the listing in the official MCP Registry as `io.github.shoka-jp/obd2-mcp`.

## [0.6.1] - 2026-11-27

The used-car check now reads how many warm-ups and kilometres have passed since codes were cleared, a guide explains which adapters work on a computer, and obd2-mcp is listed in the official MCP Registry.

### Added

- Add Mode 01 PIDs `30` (`warmups_since_clear`) and `31` (`distance_since_clear`) with mock values, Mode `04` reset behavior, and unit tests. `read_live_data` now knows 25 PIDs; the default set is unchanged. Thanks @playlikeboy.
- The `used_car_check` prompt and server instructions use these PIDs: few warm-ups or little distance since codes were cleared is the most direct sign of a recent clear, presented as a question for the seller. The demo summary shows them too (`--scenario cleared` prints 1 warm-up and 12 km), and the [used-car walkthrough](docs/used-car-check.md) explains them.
- Add the `partial` mock scenario (`P0128` with coolant at 72 °C, five unsupported sensors reported as `not_advertised` / unavailable, and no freeze frame). Thanks @playlikeboy.

### Fixed

- Reset `distance_with_mil` (PID `21`) to `0` when the mock vehicle clears trouble codes via Mode `04` (only when supported), as a real engine computer does. Thanks @playlikeboy.

### Changed

- List each release in the official MCP Registry (`io.github.shoka-jp/obd2-mcp`) so MCP clients and directories can find it. A new release-workflow job fills in `server.json` with the release's `.mcpb` URL and SHA-256 and publishes it with GitHub OIDC, without stored secrets; it can also be run manually for an existing release.
- When `find_adapter` sees no port that looks like an adapter, its `next_step` now also explains that a Bluetooth LE-only adapter (often sold for iPhone) never appears as a port on a computer and cannot be used. The `connect_adapter` prompt description now matches its connect-by-asking flow.

### Documentation

- Add [docs/adapters.md](docs/adapters.md) (EN/JA), a guide for choosing and plugging in an adapter: which connection types work on a computer (USB, classic Bluetooth, WiFi) and which do not (Bluetooth LE only), where the OBD-II port usually is, and unplugging it afterwards to protect the battery. It recommends no product. The README, troubleshooting guide and get-started image now point to it and describe connecting by asking Claude, and the `connect_adapter` row reflects the `find_adapter`/`use_adapter` flow.

## [0.6.0] - 2026-11-27

Easier for people without IT skills: connect by asking, get a next step when something fails, and check a used car before buying.

### Connect and recover without IT skills

- Connect a real adapter by asking, without knowing a port name or editing settings. New `find_adapter` finds a USB or Bluetooth ELM327 by opening only adapter-like ports (known USB-serial chips, Bluetooth serial ports) and asking each to identify itself with `ATZ`, retrying USB adapters at 115200 and 9600 baud; it never contacts the vehicle. New `use_adapter` switches the session to that adapter (or a WiFi adapter, or back to mock) after checking that it answers, keeps the previous connection on failure, and accepts only serial port names and local-network WiFi addresses. The change lasts until restart; clearing codes stays disabled for real adapters. The `connect_adapter` prompt and server instructions use this flow and tell the client not to ask non-technical users for port names.
- Tool errors from the adapter or vehicle now include a plain-language `hint` with a next step (for example "turn the ignition ON" for `UNABLE TO CONNECT`, joining the adapter's WiFi for a refused TCP connection, or unplugging and restarting after a timeout). The original error text is kept, and the server instructions ask the client to explain hints simply, one step at a time.

### Used-car check

- Add the read-only `read_permanent_dtcs` tool (Mode 0A): permanent trouble codes stay after a scan-tool clear until the car confirms the repair, which helps tell whether codes were cleared recently, for example before buying a used car. It returns `null` with a note when the vehicle gives no answer or rejects the request (common before about 2010), instead of failing or reporting an empty list. It is a separate tool, so `read_dtcs` and `read_diagnostic_report` send the same requests as before. The mock vehicle keeps its permanent code after `clear_dtcs`, as a real engine computer does, and the server instructions explain how to present the result.
- Add the `used_car_check` guided prompt: with the seller's permission, read codes, permanent codes, readiness monitors and (if supported) the distance with the warning light on and engine run time. It presents signs of recently cleared codes as questions for the seller rather than proof, explains that a battery replacement resets monitors but not permanent codes, suggests reading again after the test drive, and lists what a pre-purchase inspection should check. It never clears codes and does not judge the price or whether to buy. A new walkthrough, [docs/used-car-check.md](docs/used-car-check.md) (EN/JA), covers the viewing, trying it with the `cleared` mock scenario, and what a remaining permanent code means after a repair.
- Add the `cleared` mock scenario: codes cleared recently, with no stored codes and the MIL off, but a permanent P0420 and incomplete catalyst, evaporative-system and oxygen-sensor monitors. Try `used_car_check` without a car.
- `read_readiness` (and the readiness section of `read_diagnostic_report`) now also returns `supported_count`, `complete_count` and `incomplete_monitors`, so "several monitors incomplete" is explicit and `not_supported` monitors are never counted. The vehicle requests are unchanged.
- The demo accepts `--scenario <name>` (for example `--demo --summary --scenario cleared`) to show any mock scenario without an MCP client. The summary now also shows permanent codes and incomplete readiness monitors, and explains the "no stored codes but a permanent code" pattern as a reason to ask, not proof.

### Documentation

- Add a "Check a used car before buying" row to the README start table (EN/JA), and update the roadmap for the used-car check.

## [0.5.0] - 2026-11-27

### Security and requirements

- Security: update the MCP TypeScript SDK to 1.32.2 and zod to 4, with seven transitive packages, resolving the open Dependabot alerts. obd2-mcp only uses the stdio transport, so the reported HTTP server and OAuth issues were not reachable, but the packages shipped inside the `.mcpb` and npm package.
- Update `serialport` to 13 for USB and Bluetooth adapters. **Node.js 20 or later is now required** (22 and 24 are tested), also for the Claude Desktop extension. Checked with the simulated ELM327 over a Linux pseudo-terminal and by loading the native module on Windows and macOS; not yet checked with a real adapter.

### New readings

- Add Mode 01 PIDs `1F` (`run_time`, seconds since engine start) and `21` (`distance_with_mil`, km driven with the warning light on), with mock values and unit tests. `read_live_data` now knows 23 PIDs; the default set is unchanged. Thanks @playlikeboy.

### Documentation and community

- Add a bilingual security and vehicle-safety policy (`SECURITY.md`) with a private reporting route and obd2-mcp-specific scope (commands without safeguards, misleading results, prompt injection through tool output, identifying data, supply chain), linked from the READMEs and the new-issue page.
- Add a bilingual "Real setup report" issue form and a reported-setups page, so people can share adapter and vehicle results safely (no VIN, parked, read-only) and others can see which combinations have been tried.
- Redraw the README getting-started images (EN/JA) for the current path: install with the Claude Desktop extension or `npx`, try the mock car with a guided prompt, then connect an adapter.
- Update the mock walkthrough with the no-Git demo command and the Claude Desktop extension and `npx` setup, and point to the `check_engine_light` prompt.
- Lead the demo results page with the no-Git release-package command, and link the guided prompt and the real setup report.
- Explain in the contribution guide how AI-assisted maintenance works: the `autopilot` label, what may be merged automatically, and that contributor PRs and good first issues stay with people.

### Build and CI

- Run the mock tests, package check and serial port listing on Windows and macOS in CI, in addition to Linux.
- Turn on Dependabot version updates for npm packages and GitHub Actions: weekly, at least 7 days after a release (30 for major versions), always waiting for the maintainer's review.
- Build with TypeScript 7.

## [0.4.0] - 2026-11-26

### Easier to install, connect and start

- Install in Claude Desktop with one file: each GitHub release now includes `obd2-mcp-<version>.mcpb`, a Claude Desktop extension whose settings select the adapter connection, mock scenario and baud rate. CI validates and packs it, starts it like Claude Desktop with default, cleared and changed settings, and attaches it to published releases.
- Register the GitHub release package in Claude Code or Claude Desktop with `npx`, without Git or a local build. The README includes the Windows `cmd /c` form.
- Find a USB or Bluetooth adapter's connection value with the read-only `list_serial_ports` tool or `--list-ports` command. They do not open a port, omit serial numbers and other device identifiers, and work in mock mode.
- Add guided prompts — `check_engine_light`, `workshop_handover` and `connect_adapter` — shown in Claude Desktop's menu and as Claude Code slash commands. They accept optional symptoms and a reply language, and instruct Claude not to clear codes or request the VIN.
- Add a "Choose how to start" table to both READMEs that points to the demo, the Claude Desktop extension, `npx` registration, real-adapter setup and building from source.
- Add an English/Japanese connection troubleshooting guide covering port discovery, Bluetooth pairing and BLE limits, serial permissions, WiFi networks, adapter-versus-vehicle errors and how to report a setup.
- Add `--help` and `--version`.

### Safer and clearer behavior

- Send server instructions at initialization so MCP clients know how to use the tools safely: label mock data, check supported sensors first, keep missing values visible, avoid clearing codes and the VIN unless asked, and how to change the adapter.
- Stop startup with a hint on unknown or misspelled arguments (for example `--list-port` or `--connection=serial:COM3`). They were previously ignored, which started the mock vehicle.
- Add a next step to common serial-port open errors (permission denied, port in use, wrong port name) while keeping the original error text.
- Register every tool with a display title and MCP annotations: readers are read-only and `clear_dtcs` is destructive. The `read_vin` description now asks users to remove the VIN before sharing results publicly.
- Time out a WiFi (TCP) adapter connection after 10 seconds instead of waiting for the operating system's TCP timeout, and keep the first connection error in later restart messages.
- Stop startup with a message naming the setting for an invalid `OBD2MCP_BAUD`, TCP host or port, or an empty serial path, and accept bracketed IPv6 addresses such as `tcp:[fe80::1]:35000`.
- Treat blank `OBD2MCP_CONNECTION` and `OBD2MCP_MOCK_SCENARIO` values as unset, so a cleared setting falls back to the mock vehicle instead of stopping startup.
- Report the package version from `package.json` in the MCP server and demo instead of a hard-coded value.

### Mock vehicle and tests

- Add the `evap` mock scenario (`P0456` evaporative emission system small leak with MIL on and matching freeze frame). Thanks @playlikeboy.
- Add focused tests for the Mode 01 live-data conversion formulas in `src/pids.ts`, with known byte fixtures and a round-trip check for every PID. Thanks @playlikeboy.

### Release process

- Publishing a GitHub release now attaches the npm tarball, the `.mcpb` extension and `SHA256SUMS` automatically after the package and bundle checks pass.

## [0.3.0] - 2026-11-09

- Add read-only `read_supported_pids` discovery for Mode 01 PIDs 01–60, with per-sensor support states, partial failure evidence and matching mock bitmaps.
- Allow `read_diagnostic_report` callers to select live sensor names while retaining the default set for existing calls.
- Reject mixed multi-frame responses and ambiguous VIN payloads instead of dropping bytes or returning a potentially incorrect VIN.
- Add a bilingual first-use feedback form and browser-only contribution guidance.

- Add `read_diagnostic_report` to collect codes, freeze frame, live data and readiness into one timestamped MCP response with structured JSON.
- Preserve reader failures, unknown code lists and per-sensor errors in the report. Omit connection source fields and do not request VIN or clear codes during collection.
- Describe a freeze-frame `NO DATA` response as unavailable, preserving the distinction from a confirmed absent record.
- Preserve reader-specific notes alongside the mock simulation flag.
- Document the issue-to-PR workflow and add structured issue and PR templates.

## [0.2.0] - 2026-11-04

- Add selectable catalyst, healthy, misfire, and lean mock scenarios.
- Add `--demo` to run a safe mock demonstration without an MCP client.
- Validate adapter responses and share concurrent initialization.
- Disable real-vehicle code clearing by default and require client confirmation.
- Add illustrated English and Japanese getting-started guides.
- Add concise English/Japanese mock summaries and a GitHub release package trial command.

- Build before packing so clean-source tarballs include the executable JavaScript.
- Include demo guides, the example client, and contribution instructions in npm packages.
- Add an isolated package-installation check and a Linux CI matrix for Node.js 22/24.
- Add GitHub Sponsors funding metadata and a bilingual release checklist.

## [0.1.0] - 2026-07-03

Initial release.

### Added

- MCP server (stdio) exposing 7 tools: `read_dtcs`, `read_freeze_frame`,
  `read_live_data` (22 mode-01 PIDs), `read_readiness`, `read_vin`,
  `connection_status`, `clear_dtcs` (confirmation-gated)
- ELM327 session handling: initialization, multi-frame (ISO-TP) response
  reassembly, CAN and legacy DTC formats, NO DATA handling
- Transports: serial (USB/Bluetooth via optional `serialport`),
  TCP (WiFi adapters), and a built-in mock vehicle
- Mock vehicle scenario matching the automotive-ai-skills P0420 example:
  stored P0420, MIL on, freeze frame at 98 km/h, realistic live data
  with idle jitter
- Stdio smoke test covering the full stack (17 assertions)
