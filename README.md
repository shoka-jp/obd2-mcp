# obd2-mcp

**English** | [日本語](./README.ja.md) | [Español (guías rápidas)](./docs/README.es.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Mock and package checks](https://github.com/shoka-jp/obd2-mcp/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/shoka-jp/obd2-mcp/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/shoka-jp/obd2-mcp)](https://github.com/shoka-jp/obd2-mcp/releases/latest)
[![MCP Registry](https://img.shields.io/badge/MCP_Registry-io.github.shoka--jp%2Fobd2--mcp-4b7bec)](https://registry.modelcontextprotocol.io/v0/servers?search=io.github.shoka-jp/obd2-mcp)
[![Claude Desktop extension](https://img.shields.io/badge/Claude_Desktop-one--file_extension_%28.mcpb%29-d97757)](https://github.com/shoka-jp/obd2-mcp/releases/latest)

**Let Claude read your own car.** obd2-mcp is a free MCP server, a program that adds abilities to an AI app. Through a cheap ELM327 adapter in the car's diagnostic socket (OBD-II), it reads trouble codes, the values recorded when a fault came up (freeze frame), live sensors, the state and results of the car's self-tests (readiness monitors) and the VIN.

Ask Claude *"why is my check-engine light on?"* and it reads the actual codes from your car, before anything gets erased, and reasons about causes. It also helps you check a used car before you buy, prepare for an emissions inspection and look again after a repair, and writes a report to hand to a workshop.

**Look before you install:** [read a practice car in your browser](https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.html), on a phone or a computer, without an account. The page runs on the reading code of obd2-mcp. The picture shows the first part of a result.

<a href="https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.html"><img src="docs/images/practice-car-en.png" width="340" alt="Practice data, not your car: the check-engine light is on. One trouble code is stored: P0420. A code names the test that failed, not the part that is broken. This looks mainly at the engine; brakes, airbags, tires and steering were not looked at."></a>

**Read-only by default.** It starts with a simulated car, and the tools only read from the vehicle: there is no tool for sending arbitrary commands, and the one tool that changes something, clearing codes, stays off for real cars unless you turn it on and approve a confirmation ([safety and scope](#safety-and-scope)).

**Not yet confirmed on a real car.** The project tests with simulated cars and adapters only. What people report from real ones is listed in [reported setups](./docs/compatibility.md).

![Three steps: install with the Claude Desktop extension or npx, try the simulated car with the check_engine_light prompt, then plug in your adapter, turn the ignition on and ask Claude to connect. It starts with mock data, reads only by default, and code clearing is off for real cars.](docs/images/get-started-en.svg)

### What you need

- **A computer you can take to the car,** with [Claude Desktop](https://claude.ai/download) (the Claude app for computers) and a Claude account. obd2-mcp is free; what Claude costs depends on your Claude plan. For Claude, a phone alone is not enough, but its hotspot can give the computer the internet connection that Claude needs there. No internet at the car? [Read now, ask later](./docs/adapters.md#without-internet-at-the-car). No computer? With an adapter, [the page in the browser](https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.html) reads the codes in Chrome on Android; nobody has tried that with a real adapter yet.
- **An ELM327 adapter,** USB or classic Bluetooth. One made for the iPhone (Bluetooth LE only) does not work with the Claude Desktop extension or the Claude Code plugin. Already have one? Open [the page in the browser](https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.html) in Chrome or Edge on a computer with Windows or macOS, read the car there without pairing the adapter, and paste the text into Claude (not on an iPhone; nobody has tried it with a real adapter yet). **Which kind is mine?** Its cable fits the computer: USB. It makes a WiFi network of its own: WiFi, which the page cannot use. Otherwise the box tells: “Windows”, “2.0”, “2.1” or “3.0” is classic Bluetooth, even if pairing asks for no number; only “BLE”, “4.0” or “iPhone” is usually Bluetooth LE. Do not pair that one.
- **A car that answers.** Many electric cars, some of the newest cars and some older ones do not. Only the standard data on engine and emissions can be read, not the codes behind an ABS or airbag light.

Check [which adapters and cars can work](./docs/adapters.md) before you buy an adapter.

### Install

- **Claude Desktop:** download `obd2-mcp-0.12.0.mcpb` from the [latest release](https://github.com/shoka-jp/obd2-mcp/releases/latest) and open it ([details](#claude-desktop-install-as-an-extension)).
- **Claude Code:** type `/plugin install obd2-mcp --marketplace shoka-jp/obd2-mcp` ([what it needs](#claude-code-install-the-plugin), [other MCP clients](#without-git-or-a-build)).

It starts with a simulated car (a warm idling sedan with a stored P0420), so you can try everything before buying an adapter. Ask: *"Read the simulated car's trouble codes and tell me what to check before I spend money."* With a real car, plug in the adapter, turn the ignition on and ask Claude to connect ([how](#connecting-a-real-car)).

### Or try it in a terminal, without Claude

No AI client and no car needed: with Node.js 22 or 24 and npm installed, run

```bash
npm exec --yes --package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.12.0/obd2-mcp-0.12.0.tgz -- obd2-mcp --demo --summary
```

It downloads the package attached to the [v0.12.0 release](https://github.com/shoka-jp/obd2-mcp/releases/tag/v0.12.0) (no Git or build) and prints a summary of a simulated car: stored code `P0420`, the warning light on, the engine at about 740 rpm. Add `--lang ja` for Japanese, or remove `--summary` for the complete tool responses. [See what they contain](./docs/demo-results.md), or follow the [step-by-step mock demo](./docs/try-mock.md).

## Choose how to start

| You want to… | Start here | You need |
|---|---|---|
| See a result right away | [Read a practice car in your browser](https://shoka-jp.github.io/automotive-ai-skills/tools/obd2-reader.html) | A phone or a computer |
| See what the tools return, without an AI client or a car | The demo command above | Node.js 22 or 24 |
| Use it in Claude Desktop | [Install the `.mcpb` extension](#claude-desktop-install-as-an-extension) | Claude Desktop |
| Use it in Claude Code | [Install the plugin](#claude-code-install-the-plugin) | Git, and Node.js 22 or 24 |
| Use it in another MCP client | [Register the release package with `npx`](#without-git-or-a-build) | Node.js 22 or 24 |
| Check a used car, before buying it or just after | [Prepare at home, then use the `used_car_check` prompt at the car](./docs/used-car-check.md) | [Computer and adapter](#what-you-need), and the seller's permission while the car is not yours |
| Prepare for the inspection in Japan (車検) | [What you can check yourself some weeks before](./docs/shaken-check.md) | [Computer and adapter](#what-you-need) |
| Read your own car | Plug in the adapter and ask Claude to connect ([steps](#connecting-a-real-car)), then [troubleshooting](./docs/troubleshooting.md) if needed | [Computer and adapter](#what-you-need) |
| Change the code or contribute | [Build from source](#from-source) and the [contribution guide](./CONTRIBUTING.md) | Git and Node.js |

Every path starts with the simulated vehicle, so you can check the setup before connecting a car. In your MCP client, the [guided prompts](#guided-prompts) such as `check_engine_light` are an easy first question. Claude then offers to connect to your car first; to practise, say that you want the simulated one.

**Comparing OBD-II MCP servers?** [Choosing an OBD-II MCP server](./docs/alternatives.md) says plainly where obd2-mcp fits and where another project may suit you better.

## Claude Desktop: install as an extension

Each [GitHub release](https://github.com/shoka-jp/obd2-mcp/releases/latest) includes `obd2-mcp-<version>.mcpb`, a Claude Desktop extension. It needs no Git, build step or JSON editing:

1. Download the `.mcpb` file from the release.
2. Open it with Claude Desktop (double-click it, or install it from **Settings → Extensions**) and confirm the installation.
3. Ask: *"Read the simulated car's trouble codes and tell me what to check before I spend money."* The extension starts with the simulated vehicle.

**To use a real adapter, just ask** ([steps at the car](#connecting-a-real-car)). The connection lasts until Claude Desktop restarts, which brings back the simulated car; to keep it, set **Adapter connection** in the extension's settings to the value Claude shows (for example `serial:COM3` or `tcp:192.168.0.10:35000`). The extension includes its dependencies and serial-port support for Windows, macOS and Linux. Release checks start it with the mock vehicle on Linux; Windows and macOS installs and real adapters have not been verified.

## Connecting a real car

You need [a computer that is online at the car, and an adapter](#what-you-need). Support varies by vehicle, market, protocol, adapter and connection method; this project has not yet verified a real vehicle or adapter.

1. **Park,** plug the adapter into the car's OBD-II port ([where it is](./docs/adapters.md#where-to-plug-it-in)) and turn the ignition on (with a start button: press it, without touching a pedal, until the warning lights come on).
2. **USB:** connect the cable to the computer. **Classic Bluetooth:** pair the adapter now, in the computer's settings; it gets its power from the car, so the computer cannot find it at home. **WiFi and Bluetooth LE** have limits: read the [adapter guide](./docs/adapters.md) before you go to the car.
3. **Ask:** *"Connect to my car's adapter."* No port name or restart is needed. That the adapter answers does not mean that the car does, so start with a read-only check such as the trouble codes.
4. **Unplug the adapter when you are done.** Many draw power all the time and can drain the battery if left in for days.

If something fails, see [connection troubleshooting](./docs/troubleshooting.md).

**What happens in step 3:** `find_adapter` opens only ports that look like an adapter (a known USB-serial chip or a Bluetooth serial port; for a WiFi adapter, the usual factory addresses) and asks each to identify itself (`ATZ`), without contacting the vehicle. After asking you, Claude connects this session with `use_adapter`, which first checks that the adapter answers. For safety, it accepts only serial port names, Bluetooth LE device IDs and local-network WiFi addresses, and clearing codes stays disabled unless you have enabled it.

**To keep a connection** after a restart, set it as **Adapter connection** in the settings of the extension or the [plugin](#claude-code-install-the-plugin), or as `OBD2MCP_CONNECTION` or `--connection` in other clients:

| Adapter | Connection |
|---|---|
| USB / Bluetooth (serial port) | `serial:COM3` (Windows) / `serial:/dev/ttyUSB0` (Linux) / `serial:/dev/tty.usbserial-XXXX` (macOS) |
| Bluetooth on Linux | `serial:/dev/rfcomm0`, after pairing the adapter and binding it with `rfcomm` ([steps](./docs/troubleshooting.md#bluetooth-adapters)) |
| WiFi | `tcp:192.168.0.10:35000`; an IPv6 address in brackets, such as `tcp:[fe80::1]:35000` |
| Bluetooth LE only (experimental, since v0.10.0, not in the extension or the plugin) | `ble:<id>`, with an extra package ([steps](./docs/adapters.md#bluetooth-le-only-adapters-experimental)) |
| Simulated car (default) | `mock` |

**Port name:** ask Claude to run `list_serial_ports`, or run `obd2-mcp --list-ports` in a terminal. Both show the `serial:` values without opening a port ([which one is the adapter?](./docs/troubleshooting.md#find-the-right-connection-value)).

**Other settings:** `OBD2MCP_BAUD` is the serial baud rate (default 38400; some adapters need 115200). `OBD2MCP_UNITS=imperial` shows °F, mph, miles and psi in answers and the readable report; tool data stays metric. The extension and the plugin call them *Serial baud rate* and *Units*. In a command, `--units imperial` does the same without a setting, for example `obd2-mcp --report --units imperial`.

**Can you try it with a real car?** Nobody has reported one yet: [be the first, in 20 minutes](./docs/first-real-car.md). Please [report your setup](https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml), whether it worked or not; the reports are listed in [reported setups](./docs/compatibility.md). `obd2-mcp --check` prints a summary for the report: with the adapter plugged in and the ignition on, it finds the adapter, runs the read-only reads one by one and shows the adapter, the protocol, the voltage and a result for each step, without the VIN or chassis number, port names or addresses. Add `--wifi` or `--ble` for such an adapter, or `--connection serial:COM3`. With `--record my-car.txt` it also writes down what the adapter and the car said, for looking into a problem.

In a terminal, `obd2-mcp` stands for `npm exec --yes --package=<release .tgz URL> -- obd2-mcp`, as in the [demo command](#or-try-it-in-a-terminal-without-claude), or for `node dist/index.js` after a build from source. `npm exec` and `npx` ask for the package at every start, so they need the internet even if it is there already. To read a car where there is no internet, install the command once: `npm install -g <release .tgz URL>`.

## Guided prompts

Not sure what to ask? The server provides six ready-made prompts. Claude Desktop lists them in the attachment (+) menu under the server's name, and in Claude Code they are slash commands: type `/` and a part of the name, for example `/check_engine_light`.

| Prompt | What it does |
|---|---|
| `check_engine_light` | Reads the diagnostic report, explains each code in plain words, keeps the freeze frame separate from live readings, and lists inexpensive checks before a workshop visit. Optional: your symptoms and reply language. |
| `workshop_handover` | Collects the diagnostic report for a mechanic and puts a short note in front of it: your words, what could not be read, and questions. The VIN or chassis number and personal details are left out. |
| `inspection_check` | Before an emissions (smog) inspection, or after a repair or battery change: reads the warning light, codes, permanent codes and readiness monitors, explains the typical rules of the country where the car is inspected (it knows those of the US and Japan) rather than a verdict, and what to do if monitors are not ready yet. For the 車検 in Japan it says how to see whether the car gets the OBD inspection, what that looks at, which part of it this tool can read, and what to ask the workshop ([what to do some weeks before](./docs/shaken-check.md)). Never suggests clearing codes. Optional: model year, fuel and region, and reply language. |
| `after_repair_check` | After a repair or a part replacement: reads codes, permanent codes and readiness monitors, compares with a report from before the repair when there is one (`compare_diagnostic_reports`), and explains whether the fault has shown up again, why a remaining permanent code means the fix is not confirmed yet rather than failed, and what driving is still needed. Does not judge the workshop's work. Optional: what was repaired and reply language. |
| `used_car_check` | For a used car that you are considering or have just bought (before you buy, with the seller's permission): reads codes, permanent codes (`read_permanent_dtcs`) and readiness monitors, points out signs that codes were cleared recently as questions rather than proof, suggests reading again after the test drive, and lists questions for the seller and for an inspection. Optional: what the seller says and reply language. [Walkthrough](docs/used-car-check.md) |
| `connect_adapter` | Finds a USB, Bluetooth or WiFi adapter with `find_adapter`, connects with `use_adapter` after asking, checks the connection, and explains how to keep the setting. Written for users who are not technical: it does not ask for a port name. |

The server also sends usage instructions when a client connects, so Claude knows to label mock data, to offer a connection before it reads the simulated car and to leave codes uncleared, even without a prompt. The prompts only instruct Claude; every vehicle access still goes through the read-only tools. They tell Claude not to clear codes or request the VIN, and to label mock data and missing values.

## Other MCP clients, and from source

### Claude Code: install the plugin

You need Claude Code 2.1.275 or later, Git, and Node.js 22 or 24. In a terminal, run

```bash
claude plugin install obd2-mcp --marketplace shoka-jp/obd2-mcp
```

or, in a session, `/plugin install obd2-mcp --marketplace shoka-jp/obd2-mcp`, which asks first whether you trust it. The first start after an install or update downloads the file that Claude Desktop uses, too, so do that at home. The command is the same on Windows, but so far it was tried on Linux only.

- **Settings:** the same as those of the Claude Desktop extension. Open `/plugin`, choose **OBD-II Car Diagnostics (ELM327)** under **Installed**, then **Configure**. To keep a real adapter, set **Adapter connection**, for example to `serial:COM3`. The variables that this page names for other clients do not change these settings.
- **Update:** run `claude plugin update obd2-mcp@obd2-mcp`, then start Claude Code again.
- **No tools?** `/plugin` shows the reason under **Errors**, for example that the download failed. Then start Claude Code again where you have internet.
- **Added with `claude mcp add` before?** Remove that entry, in the folder where you added it: `claude mcp remove obd2`. Otherwise Claude sees every tool twice, and one of the two may still read the simulated car.

### Without Git or a build

With Node.js 22 or 24 and npm installed, an MCP client can start the v0.12.0 release package directly. First run the demo command near the top of this page once: it downloads the package into npm's cache, so the client's first start does not wait for the download (about 40 seconds in a Windows test).

**Claude Code without the plugin:**

```bash
claude mcp add obd2 -- npx -y --package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.12.0/obd2-mcp-0.12.0.tgz obd2-mcp
```

On native Windows, put `cmd /c` before `npx`. For a real adapter, put `--env OBD2MCP_CONNECTION=serial:COM3` before the `--`.

**Claude Desktop without the extension** (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "obd2": {
      "command": "npx",
      "args": ["-y", "--package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.12.0/obd2-mcp-0.12.0.tgz", "obd2-mcp"]
    }
  }
}
```

To open this file, use **Settings > Developer > Edit Config** in Claude Desktop. It is at `~/Library/Application Support/Claude/claude_desktop_config.json` on macOS and `%APPDATA%\Claude\claude_desktop_config.json` on Windows. After saving, quit Claude Desktop completely and start it again; the server is loaded only at startup. If the server still does not start or no tools appear, see [the troubleshooting section for Claude Desktop](./docs/troubleshooting.md#the-server-does-not-start-in-claude-desktop-or-no-tools-appear).

On Windows, use `"command": "cmd"` and start `args` with `"/c", "npx"`. For a real adapter, add `"env": {"OBD2MCP_CONNECTION": "serial:COM3"}`. The release URL always refers to v0.12.0; change it to upgrade.

**Codex CLI:**

```bash
codex mcp add obd2 -- npx -y --package=https://github.com/shoka-jp/obd2-mcp/releases/download/v0.12.0/obd2-mcp-0.12.0.tgz obd2-mcp
```

This adds the server to `~/.codex/config.toml`. For a real adapter, use `--env` as with Claude Code.

**Gemini CLI** (`~/.gemini/settings.json`, or `.gemini/settings.json` in a project): add the same `mcpServers` entry as for Claude Desktop above, including `env` for a real adapter.

**VS Code (GitHub Copilot)** (`~/.copilot/mcp-config.json`, or `.mcp.json` at the workspace root): add the same `mcpServers` entry as for Claude Desktop above, with `"type": "stdio"` and `"tools": ["*"]` added inside `"obd2"`. `["*"]` makes all of the server's tools available; list tool names instead to limit them. The older `.vscode/mcp.json` is deprecated.

The Codex CLI, Gemini CLI and VS Code settings follow each project's own source and documentation as of 2026-12-02. This project has not run obd2-mcp in any of these clients, so please [report](https://github.com/shoka-jp/obd2-mcp/issues/new?template=first-experience.yml) what worked or did not.

### From source

With Git, Node.js and npm installed:

```bash
git clone https://github.com/shoka-jp/obd2-mcp.git
cd obd2-mcp
npm ci
npm run build
node -p "require('node:path').resolve('dist/index.js')"
```

The last command prints an absolute path. Use it below in place of `/absolute/path/to/obd2-mcp/dist/index.js`; on Windows, JSON configuration can use forward slashes.

- **Claude Code:** `claude mcp add obd2 -- node "/absolute/path/to/obd2-mcp/dist/index.js"`
- **Claude Desktop:** in the entry shown above, use `"command": "node"` and `"args": ["/absolute/path/to/obd2-mcp/dist/index.js"]`.

### Try another mock scenario

Choose another simulated car with **Mock scenario** in the settings of the extension or the plugin, or with `OBD2MCP_MOCK_SCENARIO` in the configuration of another client, and restart the server. The demo command takes for example `--scenario cleared`.

- `catalyst` (default): P0420
- `healthy`: no codes
- `misfire`: P0301, on an engine with two cylinder banks
- `lean`: P0171 with high fuel trims
- `evap`: P0456, a small leak in the evaporative system
- `cleared`: codes cleared recently; try it with the `used_car_check` prompt
- `partial`: P0128, with sensors that do not answer and no freeze frame
- `diesel`: P2463, soot in the particulate filter, with diesel readiness monitors

The mock walkthrough shows [what each one contains, with a question to try](./docs/try-mock.md#a-question-to-try-in-each-scenario). They are synthetic teaching examples, not diagnoses or verified vehicle profiles. Clearing codes changes only the simulated car; its permanent code stays, as on a real one. An unknown name stops startup, and a real connection ignores the setting.

## One-call evidence report

Ask *"Make a report for my mechanic"*, or use the `workshop_handover` prompt. `read_diagnostic_report` collects stored, pending and permanent codes, the freeze frame, live sensors and readiness, with times. `format_diagnostic_report` turns that into a readable version, in English or Japanese, to print or send; you can also attach it as `obd2://report/latest.md`.

What could not be read stays visible, as `null` or an error. The readable version says at its top when a part is missing, and where it lists no codes, that this does not mean no fault. Sensors are read one after another, so their values can come from different moments. The report does not read the VIN or chassis number, leaves out the adapter's port and address, and clears no codes. Still, read it before you share it: an adapter's error text can contain device details. It is a record to discuss with a workshop, not a diagnosis.

**No AI app or no internet at the car?** In a terminal, `obd2-mcp --report` reads and shows the same report, and you ask about it later ([how](./docs/adapters.md#without-internet-at-the-car)). If the car has named a code, a link below the report leads to a [page that explains many trouble codes](https://shoka-jp.github.io/automotive-ai-skills/tools/trouble-codes.html), for later, when you are online: what they mean, what to look at first and what to ask a workshop.

**Related sensors.** When one of these codes is stored, pending or permanent, the report also reads the sensors that go with it, and keeps those the car answers (many cars do not report them; that is no sign of a fault). `added_for_codes` and the readable version say what was added and what one reading cannot show.

| Code present | Sensors added |
|---|---|
| Fuel pressure (`P0087`-`P0094`, `P0190`-`P0194`) | `fuel_pressure`, `fuel_rail_pressure`, `fuel_rail_abs_pressure` |
| Air flow sensor (`P0100`-`P0104`) | `intake_map`, `baro` |
| Intake air temperature sensor (`P0110`-`P0114`) | `ambient_temp` |
| Throttle or pedal position sensor (`P0120`-`P0124`, `P0220`-`P0229`) | `relative_throttle`, `throttle_b`, `accelerator_pedal`, `accelerator_pedal_e` |
| Coolant warm-up or thermostat (`P0125`, `P0126`, `P0128`) | `run_time`, `ambient_temp` |
| Oxygen sensor before the catalyst, bank 1 (`P0130`-`P0135`) | `o2_b1s1_voltage`, `o2_b1s1_lambda`, `o2_b1s1_lambda_pid34` |
| The same, bank 2 (`P0150`-`P0155`) | `o2_b2s1_voltage` or `o2_b2s1_voltage_pid16` * |
| Oxygen sensor after the catalyst, bank 1 (`P0136`-`P0141`) | `o2_b1s2_voltage` |
| The same, bank 2 (`P0156`-`P0161`) | `o2_b2s2_voltage` or `o2_b2s2_voltage_pid17` * |
| Lean or rich mixture, bank 1 (`P0171`, `P0172`) | `stft_b2`, `ltft_b2`, `o2_b1s1_lambda`, `o2_b1s1_lambda_pid34` |
| Lean or rich mixture, bank 2 (`P0174`, `P0175`), misfire (`P0300`-`P0312`) | `stft_b2`, `ltft_b2` |
| Exhaust gas recirculation, EGR (`P0400`-`P0409`) | `commanded_egr`, `egr_error` |
| Catalyst efficiency, bank 1 (`P0420`-`P0424`) | `o2_b1s1_voltage`, `o2_b1s2_voltage`, `catalyst_temp_b1s1`, `catalyst_temp_b1s2` |
| Catalyst efficiency, bank 2 (`P0430`-`P0434`) | `o2_b2s1_voltage`, `o2_b2s2_voltage` or `o2_b2s1_voltage_pid16`, `o2_b2s2_voltage_pid17` *; `catalyst_temp_b2s1`, `catalyst_temp_b2s2` |
| Evaporative system, EVAP (`P0440`-`P0459`) | `evap_purge`, `evap_vapor_pressure` |

\* Which name is right depends on how the car numbers its oxygen sensors. The report asks that first (PID 13 or 1D); without an answer, it reads neither.

**One reading does not show whether a part is good or bad.** To check one, do not touch the exhaust system (very hot), loosen fuel lines (under pressure) or try the pedal while the car is moving.

To choose the live sensors yourself, name them, for example `{"pids":["rpm","coolant_temp"]}`. Only these are then read, and an unknown name is an error for that sensor alone. Without names, or with an empty list, it reads the default set and, if the car counts them, the distance and the warm-ups since its codes were cleared.

**See what changed.** Collect another report later, for example after a test drive or a repair, and ask *"Compare it with the previous report."* `compare_diagnostic_reports` lists new and gone codes, the warning light, readiness monitors that completed or were reset, and live values side by side, and points out signs that codes were cleared in between. For a code that is gone it says whether the car has looked at that part again since: only then is it a good sign, because a workshop normally clears the codes after a repair ([try it with the simulated car](./docs/try-mock.md#compare-two-reports)). To compare across days, set a **report history folder** (*Report history folder* in the settings of the extension or the plugin; other clients: `OBD2MCP_REPORT_DIR`): reports from your real car are then saved there as JSON, and the latest ten come back after a restart. Without a folder, save `obd2://report/latest`, and Claude can pass it to the tool as `earlier_report_json`.

## Discover available live sensors

Ask Claude to run `read_supported_pids` before you choose live sensors. It asks the car which ones it supports (Mode 01, from `0100` as far as the car says, up to `01A0`), without reading their values or the VIN. Pass the names from `supported_sensor_names` as `pids` to `read_live_data` or `read_diagnostic_report`.

Each sensor is `supported`, `not_advertised` or, if the answer could not be read, `unknown`. `NO DATA` or a damaged answer never counts as "not supported": the result is then an error with `complete: false`, and what was read before stays in it. That a car names a sensor does not guarantee a reading.

Protocol references: [ELM327 datasheet, “Talking to the Vehicle”](https://elmelectronics.com/wp-content/uploads/2020/05/ELM327DSL.pdf) and [python-OBD command tables](https://python-obd.readthedocs.io/en/latest/Command%20Tables/).

## Tools

| Tool | What it does |
|---|---|
| `read_supported_pids` | Asks the car which live sensors it supports ([details](#discover-available-live-sensors)). Sensors that only another control module offers, for example that of a hybrid battery, are listed with the module's address. |
| `read_diagnostic_report` | Collects codes, permanent codes, the freeze frame, live data and readiness in one timestamped report ([details](#one-call-evidence-report)). |
| `read_dtcs` | Stored and pending trouble codes, the warning light (MIL) and the number of codes. If several control modules answer, such as engine and transmission, the lists hold the codes of all of them, and `modules` shows whose they are. `null` means no answer, not "no codes"; an older car can stay silent because it has none: only if its status says so (0 codes, light off) is the list empty, and `stored_dtcs_note` tells how this is known. If the car counts more stored codes than it sends, `stored_dtcs` is `null` and `stored_dtcs_incomplete` holds those it sent. `code_info` gives each code's system, who defines its meaning (SAE or the manufacturer) and, where known, the `area` of its range (for example `ignition system or misfire`; a group of codes, not the meaning of one). |
| `read_permanent_dtcs` | Permanent trouble codes (Mode 0A). They stay after codes are cleared until the car confirms the repair: a clue that codes were cleared recently, for example on a used car. `null` when the car does not support them (common before about 2010), which does not mean "no codes". |
| `read_freeze_frame` | The code that set the freeze frame, and the engine conditions at that moment. |
| `read_live_data` | 63 live sensors, such as engine speed, temperatures, fuel trims, air flow, oxygen sensors, lambda, fuel rate, torque and hybrid battery. Other common names (`speed`, `coolant`, `水温`) and PID codes (`010C`) work, too; an unknown name gets a suggestion. Bank 2 oxygen sensors have several names, because cars number them differently: one that does not fit the car is refused, so you never get another sensor's value. Cars with a scale of their own (PID 4F and 50) and the PIDs of newer cars (66, 67 and 68) are understood; if the scale cannot be read, the value is left out. |
| `watch_live_data` | Repeats up to 4 live sensors for 5–30 seconds while parked, to see how they change, for example the coolant temperature while warming up. Returns timestamped samples and min/max/first/last per sensor. |
| `read_readiness` | Which of the car's emissions self-tests (readiness monitors) are complete. Clearing codes or disconnecting the battery resets them. If the car reports it, also the progress on this drive (`this_drive_cycle`), the OBD standard (`obd_standard`), the fuel (`fuel_type`), closed or open loop (`fuel_system_status`) and the fitted oxygen sensors (`oxygen_sensors`). |
| `format_diagnostic_report` | Turns a report, also one from earlier, into readable Markdown, in English or Japanese, to save or hand to a workshop. |
| `compare_diagnostic_reports` | Compares two reports, for example before and after a repair: the last 10 of this session, or one saved earlier. |
| `read_battery_voltage` | The voltage at the OBD-II port as measured by the adapter (`ATRV`), with a rough guide for a 12 V battery. Works with the ignition off. Not a battery load test. |
| `read_vin` | The VIN and what its characters say (`decoded`: region, country, common makers, possible model years, check digit), worked out offline; unknown values stay `null`. Cars sold in Japan usually have a shorter chassis number (車台番号) instead, for example `ABC12-1234567` (made up): `chassis_number` holds it, and `type_code` the part before the hyphen, usually the type code (型式) without a prefix such as `DAA-`. In Japan, the recall lookups of the makers ask for the whole number; the list of the transport ministry and [automotive-ai-skills](https://github.com/shoka-jp/automotive-ai-skills) go by the type code. Not a history or recall check. |
| `read_monitor_tests` | The results of the car's own emissions self-tests (Mode 06): each value with its limits, and pass, fail or not run (what a manufacturer-defined test means is not shown); misfire counts per cylinder if the car reports them. CAN vehicles only (most cars from 2008 on). |
| `read_ecu_info` | The control modules that answer, with name, software version (calibration ID) and verification number (Mode 09), for example when a workshop wants to know whether an update applies. Does not read the VIN. CAN vehicles only. |
| `connection_status` | The adapter's identity and the port voltage. That the adapter answers does not mean that the car does. If the adapter's name points to a copy of the ELM327 chip, `adapter_note` says what that means ([adapter or car?](./docs/troubleshooting.md#is-it-the-adapter-or-the-car)). If the report history folder holds reports from earlier, `saved_reports` says so. |
| `find_adapter` | Finds a USB or classic Bluetooth adapter; with `include_wifi` or `include_ble` also a WiFi or Bluetooth LE one. Sends only the identification command `ATZ`, only to what looks like an adapter, and nothing to the car. |
| `reconnect` | Reconnects to an adapter that stopped answering (timeout, unplugged, Bluetooth or WiFi dropped), without a restart. Sends nothing to the car. |
| `use_adapter` | Connects this session to a found adapter, or back to the simulated car, without editing settings or restarting. If the adapter does not answer, the old connection stays. Accepts only serial ports, Bluetooth LE device IDs and local-network WiFi addresses. |
| `list_serial_ports` | Lists this computer's serial ports with their `serial:` values, without opening one. |
| `clear_dtcs` | Clears the stored codes of all control modules that answer, together with the freeze frame, and resets the readiness monitors. **Disabled for real cars by default**; when it is enabled, the app asks for your approval each time, in English or Japanese ([conditions](#safety-and-scope)). |

## Resources

Reference material you can attach to a conversation without asking Claude to call a tool. In Claude Desktop, find them under obd2-mcp in the attachment (+) menu. Resources never contact the adapter or the car.

| Resource | What it contains |
|---|---|
| `obd2://guide/adapters` | [Choosing and plugging in an adapter](./docs/adapters.md) (EN/JA) |
| `obd2://guide/troubleshooting` | [Troubleshooting a connection](./docs/troubleshooting.md) (EN/JA) |
| `obd2://guide/used-car-check` | [Checking a used car](./docs/used-car-check.md) (EN/JA) |
| `obd2://sensors` | Every live sensor name with its PID and unit, and whether it is in the default set or the freeze frame |
| `obd2://scenarios` | The simulated vehicle scenarios |
| `obd2://report/latest` | The latest `read_diagnostic_report` from this session, without the adapter's port or address; empty until one is collected and after a restart |
| `obd2://report/latest.md`, `obd2://report/latest.ja.md` | The same report as readable Markdown in English or Japanese, to save or hand to a workshop |
| `obd2://reports/{number}` | A report from this session by its `session_report_number` (the last 10 are kept), without the adapter's port or address; listed after it is collected. Save one before a repair or a test drive to compare later |
| `obd2://code/{code}` | A trouble code's system, whether SAE or the manufacturer defines its meaning and, where known, the area its range covers (no individual code meanings bundled); completes codes read in this session |
| `obd2://sensor/{name}` | One sensor's PID, unit and description; completes sensor names |

## Pairs with automotive-ai-skills 🔧

This server is the *tool* layer. The knowledge layer — how to reason from codes to causes, what to test before buying parts, when to see a professional — lives in [automotive-ai-skills](https://github.com/shoka-jp/automotive-ai-skills):

```text
/plugin install automotive-ai-skills --marketplace shoka-jp/automotive-ai-skills
```

With both installed, Claude reads the codes from your car *and* runs the diagnostic workflow on them.

## Safety and scope

- **Real vehicle code clearing is disabled by default.** To enable mode 04, set `OBD2MCP_ENABLE_CLEAR=1` before starting the server, set the tool's `confirm` argument to true, and approve the separate MCP form confirmation. The Claude Desktop extension and the Claude Code plugin have no setting for this, and clients without form elicitation cannot clear real codes. This relies on the client displaying the confirmation to a human; the server cannot verify the identity of the approver. Mock clearing remains available for testing.
- **Tool annotations.** The readers are annotated read-only and `clear_dtcs` destructive, so MCP clients can present or confirm them differently. These are hints and do not replace the safeguards above.
- **Response limitations.** When several control modules answer, for example the engine and an automatic transmission, trouble codes come from all of them and other values from the engine module. If it is not clear who answered or which module is the engine, you get an error instead of a guess ([more on this](./docs/troubleshooting.md#cars-from-before-about-2008-older-protocols)). Diesel engines have their own readiness monitors; those from before about 2007 list them under the names of petrol cars, and `engine_type` is `null` when the car does not show which engine it has. A VIN or chassis number that is not whole is an error that shows the form of the answer, but not the number.
- **Diagnosis support, not a verdict.** Codes identify failed tests, not failed parts. Verify with physical tests before spending money, and defer safety-critical work (brakes, fuel, SRS, high-voltage) to professionals.
- Never drive while interacting with an AI assistant. Read with the vehicle parked.
- **Found a safety or security problem?** Report it privately as described in [SECURITY.md](./SECURITY.md), not in a public issue.

## Privacy policy

obd2-mcp runs on your computer and sends nothing to its author or to any other server. The AI app that you connect, for example Claude, gets the readings and sends them to its AI service, like your own messages. Reports are saved only if you choose a folder for them. [What it reads, who gets it and what it stores](./PRIVACY.md).

## Development

After the [build from source](#from-source):

```bash
npm test        # builds, then runs all tests against the mock vehicle
npm run test:package  # tests an isolated installation of the actual npm tarball
npm run build:mcpb    # stages the Claude Desktop extension in build/mcpb (see docs/releasing.md)
node dist/index.js --help  # command-line options and environment variables
```

The mock vehicle answers at the ELM327 protocol level, so tests exercise the full parsing stack (including multi-frame ISO-TP VIN responses).

A page in a browser can read a car with the same code, without a server or Node.js ([how](./docs/browser.md); experimental).

## Roadmap

See the [product roadmap](./docs/roadmap.md) for current release status, proposed improvements, and ways to help. Priorities are open to feedback and are not a release schedule.

## Support the project

- **Ask or tell:** use [Discussions](https://github.com/shoka-jp/obd2-mcp/discussions), or send [first-use feedback](https://github.com/shoka-jp/obd2-mcp/issues/new?template=first-experience.yml) (a public GitHub issue), in English, Japanese or Spanish.
- **Report a problem:** open an [issue](https://github.com/shoka-jp/obd2-mcp/issues) with your adapter type, operating system, connection mode, and expected versus actual behavior. Remove VINs, chassis numbers and other personal information from logs.
- **Help:** [find a first issue](https://github.com/shoka-jp/obd2-mcp/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22) and read the [contribution guide](./CONTRIBUTING.md).
- **Support:** star this repository, share it, [follow shoka-jp](https://github.com/shoka-jp) or [sponsor the maintainer](https://github.com/sponsors/shoka-jp).

## License

[MIT](./LICENSE) © 2026 Sho Kamakura
