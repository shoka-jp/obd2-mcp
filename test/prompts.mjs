import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Elm327 } from '../dist/elm327.js';
import { MockTransport } from '../dist/mock.js';
import { opening } from '../dist/prompts.js';
import { buildServer } from '../dist/server.js';
import { VERSION } from '../dist/version.js';

async function withClient(check, { mock = true, units } = {}) {
  const server = buildServer(new Elm327(new MockTransport()), mock, { units });
  const client = new Client({ name: 'prompts-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  try { await check(client); } finally { await client.close(); await server.close(); }
}

const text = result => {
  assert.equal(result.messages.length, 1);
  assert.equal(result.messages[0].role, 'user');
  return result.messages[0].content.text;
};

test('six guided prompts are listed with titles and optional arguments', async () => {
  await withClient(async client => {
    const { prompts } = await client.listPrompts();
    assert.deepEqual(prompts.map(p => p.name).sort(), ['after_repair_check', 'check_engine_light', 'connect_adapter', 'inspection_check', 'used_car_check', 'workshop_handover']);
    for (const prompt of prompts) {
      assert.ok(prompt.title && prompt.description, prompt.name);
      assert.ok(prompt.arguments.every(arg => arg.required !== true), `${prompt.name} arguments are optional`);
      assert.ok(prompt.arguments.some(arg => arg.name === 'language'), `${prompt.name} accepts a reply language`);
    }
  });
});

test('every prompt that reads a car first asks which one is connected, and offers to connect', async () => {
  await withClient(async client => {
    const names = (await client.listPrompts()).prompts.map(p => p.name).filter(name => name !== 'connect_adapter');
    assert.equal(names.length, 5);
    for (const name of names) {
      const body = text(await client.getPrompt({ name, arguments: {} }));
      const [first, ...others] = body.split('\n').filter(line => /^\d+\. /.test(line));
      assert.match(first, /^1\. Before the first reading, call connection_status\./, name);
      assert.match(first, /simulated: true and the user means a real car, say in one sentence that the simulated car is in use, offer to connect first \(find_adapter, then use_adapter\)/, name);
      assert.match(first, /read the simulated car only if the user asks for it or wants to practise; do not ask again while they practise/, name);
      assert.ok(others.some(step => /call read_/i.test(step)), `${name} reads after that`);
      assert.doesNotMatch(body.slice(0, body.indexOf(first)), /read_/, `${name} reads nothing before`);
    }
  });
});

test('every prompt that reads a car says below its answer to take the adapter out before the next drive, and only for a real car', async () => {
  const last = 'After reading a real car, not the simulated one, remind the user below all of this: when you are done, switch the ignition off and unplug the adapter before the car moves again. It can get in the way of the driver\'s feet and, left in, drain the battery.';
  await withClient(async client => {
    for (const { name } of (await client.listPrompts()).prompts) {
      const body = text(await client.getPrompt({ name, arguments: {} }));
      const steps = body.split('\n').filter(line => /^\d+\. /.test(line)).map(line => line.replace(/^\d+\. /, ''));
      const [first, ...more] = steps.filter(step => /unplug/.test(step));
      assert.deepEqual(more, [], `${name} says it once`);
      if (name === 'connect_adapter') assert.equal(first, undefined, 'the reading comes only now');
      // Whoever buys a car takes it for a drive in the middle of this.
      else if (name === 'used_car_check') assert.match(first, /^Before the test drive of a real car, or before the user drives one that is already theirs, tell the user to switch the ignition off and unplug the adapter, .*driver's feet.*once parked: plug the adapter in, call reconnect, then read_diagnostic_report/);
      else assert.equal(first, last, name);
      // Below it stands only the offer of a setup report, which matters less.
      if (name !== 'connect_adapter' && name !== 'used_car_check') assert.equal(steps.at(-2), last, name);
    }
  });
});

/** Every prompt, and the server instructions for whoever types a question instead: the offer, and what to do after a yes. */
const setupReport = check => withClient(async client => {
  const find = (name, body, offer, write) => {
    const [offers, writes] = [offer, write].map(part => body.split('\n').filter(line => part.test(line)));
    assert.deepEqual([offers.length, writes.length], [1, 1], name);
    check({ name, body, offer: offers[0], write: writes[0] });
  };
  for (const { name } of (await client.listPrompts()).prompts) find(name, text(await client.getPrompt({ name, arguments: {} })), /offer a setup report\./, /^- If the user wants the setup report, /);
  find('instructions', client.getInstructions(), /Shall I write a report/, /^- After a yes, /);
});

test('after a real car, and below everything else, a setup report is offered once: never in danger, never while something is left to try', async () => {
  // Word for word, and the reason first. When only the content was given, most offers came without the reason.
  const sentences = `say in two sentences: when obd2-mcp ${VERSION} came out, nobody had reported how it works with a real car. Shall I write a report for the project, for you to post on GitHub (public, needs an account)?`;
  await setupReport(({ name, body, offer }) => {
    assert.ok(offer.endsWith(sentences), name);
    if (name !== 'instructions') assert.equal(offer, body.split('\n').filter(line => /^\d+\. /.test(line)).at(-1), `${name}: the last step`);
    for (const [what, inPrompt, inInstructions] of [
      ['below the reminder to unplug', /^\d+\. Below that, as the very last lines, offer a setup report\./, /end with: when done, switch the ignition off and unplug the adapter before the car moves\. Below that, /], // not "before driving": it can stand below "do not drive"
      // "If the car may be unsafe to drive" was too abstract. Its own words are something that the AI can find.
      ['never in danger', /First look back at the whole conversation, and leave it out if \(a\) you have told the user to stop driving this car, or to drive it as little as possible/, /unless you told the user to stop driving now, say/],
      // "Park", "have it looked at" and "do not drive if it smells of fuel" are said with an ordinary fault, too.
      ['but with an ordinary fault', /as little as possible \(advice for a case that has not come, such as a smell of fuel, does not count\)/, /stop driving now/],
      ['once, also after a no or no answer', /\(b\) you have offered it before, even if the user did not react/, /Below that, once per chat, /],
      ['only for a real car', /\(c\) no real adapter was tried \(the simulated car does not count\)/, /^- After reading a real \(not simulated\) car, /],
      ['after a failure, too, but not while something is left to try', /\(d\) the adapter or the car did not answer and something is left to try\. Otherwise say/, /also if reading failed for good, /],
    ]) assert.match(offer, name === 'instructions' ? inInstructions : inPrompt, `${name}: ${what}`);
    if (name === 'check_engine_light') assert.match(body, /loss of power, also put a clear warning first: stop driving when safe and arrange an inspection\. Offer no setup report then\./);
    // Connecting comes before the first reading. Without this rule, the one offer of the chat came before anybody knew what the adapter can read.
    assert.equal(/^- If the car answers, offer no setup report yet: it belongs below the first reading of codes\.$/m.test(body), name === 'connect_adapter', name);
  });
});

test('the setup report asks for the setup only, follows the form, and the user posts it', async () => {
  const form = readFileSync(new URL('../.github/ISSUE_TEMPLATE/hardware-report.yml', import.meta.url), 'utf8').split(/^ {2}- type: /m).slice(1)
    .filter(field => /^(?:dropdown|input|textarea)/.test(field)).map(field => ({ label: /label: "([^("/]+?) *[("/]/.exec(field)[1], required: /required: true/.test(field) }));
  assert.ok(form.length >= 9 && form.some(({ required }) => !required), 'the form was understood');
  const address = 'https://github.com/shoka-jp/obd2-mcp/issues/new?template=hardware-report.yml';
  await setupReport(({ name, write }) => {
    if (name === 'instructions') {
      // In short. Without the version here, it was missing in the report.
      assert.equal(write, `- After a yes, ask only for adapter, OS, make, model and year. Report in this order: result, obd2-mcp ${VERSION}, OS, connection, adapter, car, readings that came or failed. No codes, VIN, chassis number, plate, place or name. They post it, not you: ${address}`);
      return;
    }
    assert.match(write, /^- If the user wants the setup report, ask only for what is still missing of these: the name of the adapter as sold, the operating system of the computer, and the make, model and year of the car\. /, name);
    assert.ok(write.includes(`for the user to paste into ${address}, in the order of that form: `), name);
    assert.ok(write.includes(`obd2-mcp version (${VERSION})`), `${name}: nobody makes up the version`);
    const fields = /in the order of that form: (.*?)\. /.exec(write.replace(VERSION, ''))[1].split(', ').map(field => field.replace(/ \(.*/, ''));
    assert.deepEqual(fields, form.map(({ label }) => label).filter(label => fields.includes(label)), `${name}: the fields of the form, in its order`);
    assert.deepEqual(form.filter(({ label, required }) => required && !fields.includes(label)), [], `${name}: all that have to be filled in`);
    assert.match(write, /Leave open what you do not know\. Say which readings came, failed or were not tried, not what they showed\. Never put in a trouble code, VIN or chassis number, licence plate, place, person's name or network address, even if the user gives one\. The user checks and posts it, never you\.$/, name);
  });
});

test('"nobody had reported how it works with a real car": this reason goes as soon as docs/compatibility.md lists one', async () => {
  const page = readFileSync(new URL('../docs/compatibility.md', import.meta.url), 'utf8');
  await setupReport(({ name, offer }) => assert.equal(/nobody had reported/.test(offer), /\| No reports yet \|/.test(page), `${name}: change OFFER in src/instructions.ts with the first row`));
});

test('a prompt that takes symptoms says to stop before it says to read', async () => {
  await withClient(async client => {
    for (const name of ['check_engine_light', 'workshop_handover']) {
      for (const args of [{}, { symptoms: 'the light is flashing and it smells of petrol' }]) {
        const body = text(await client.getPrompt({ name, arguments: args }));
        const stop = body.indexOf('say this first, before any tool call: stop where it is safe');
        assert.ok(stop >= 0 && stop < body.indexOf('\n1. '), name);
        assert.match(body, /offer no reading until the cause has been found/, name);
      }
    }
  });
});

// Every conversation carries these texts, and a client may cut each of them after about 2 KB.
const SHORT = 2000;

test('no tool description is longer than 2,000 characters', async () => {
  await withClient(async client => {
    for (const { name, description } of (await client.listTools()).tools) {
      assert.ok(Buffer.byteLength(description) <= SHORT, `${name}: ${description.length} characters; what its result already says can go`);
    }
  });
});

test('what does harm when it is missing comes first in the server instructions, within 2,000 characters', async () => {
  const rules = [
    /flashing check-engine light, overheating, smoke, a fuel smell, or brake or steering problems, say this first, before any tool call: stop where it is safe, then switch the engine off/,
    /With a fuel smell, or smoke that does not come from the exhaust, offer no reading until the cause has been found/,
    /only while the car is safely parked/,
    /By default the server starts with a simulated car\..*say so whenever you use them\. Before the first reading, call connection_status\..*offer to connect first.*wants to practise/,
    /Before the user joins that network, say that a second internet connection is needed at the same time/,
    /Do not call clear_dtcs unless the user explicitly asks to clear codes after you have read the codes and freeze frame and explained that clearing erases that evidence and resets readiness monitors/,
    /Results are observations, not a diagnosis\. .*not to a part that must be replaced\. null, unknown and errors are not clean results/,
    /Many users are not technical\. .*one next step at a time/,
  ];
  for (const units of ['metric', 'imperial']) {
    await withClient(async client => {
      const instructions = client.getInstructions();
      assert.ok(instructions.length <= 4000, `${instructions.length} characters`);
      const places = rules.map(rule => instructions.slice(0, SHORT).search(rule));
      assert.ok(places.every(place => place >= 0), `missing in the first ${SHORT}: ${rules[places.indexOf(-1)]}`);
      assert.equal(Math.min(...places), places[0], 'stopping comes before everything else');
      // What only certain questions need comes after that and may lie beyond the limit.
      assert.match(instructions, /For a general check or a warning light, call read_diagnostic_report\./);
      assert.match(instructions, /"manufacturer" or "varies", .*instead of stating a meaning from memory as fact\./);
      assert.match(instructions, /codes were cleared recently .*question to ask .*not as proof\. Before you read a car that is for sale, ask whether the seller agrees\./);
    }, { units });
  }
});

test('a rule that concerns one tool stands in the description of that tool', async () => {
  await withClient(async client => {
    const { tools } = await client.listTools();
    for (const [name, rule] of [
      ['connection_status', /Call it before the first reading/],
      ['list_serial_ports', /when find_adapter finds nothing\..*ask the user, then call use_adapter/],
      ['use_adapter', /lasts until the server restarts; to keep it, the user sets Adapter connection.*Ask the user before switching/],
      ['reconnect', /Call it once .*ask the user to restart only if this fails/],
      ['read_dtcs', /do not state the meaning of a manufacturer-defined code from memory/],
      ['read_permanent_dtcs', /a question for the seller, not proof\)\. After a repair, .*not confirmed yet, not that it failed/],
      ['read_freeze_frame', /Keep these values separate from live readings/],
      // Its result has codes and permanent codes too, and a client may load this description only.
      ['read_diagnostic_report', /manufacturer-defined code \(see code_info\) from memory\. .*a question to ask, not proof\. After a repair, .*not confirmed yet, not that it failed/],
      ['read_live_data', /call read_supported_pids and pass only supported ones\. .*a question to ask, not proof of tampering.*do not present it as battery health/],
      ['compare_diagnostic_reports', /Collect the current report first.*select another one if it is not the day the user means.*evidence and questions, not as a diagnosis/],
      ['read_battery_voltage', /One reading is not a battery test: .*say whether the engine was running/],
      ['read_vin', /only when the user needs it, and remind them to remove it before sharing/],
      ['read_ecu_info', /Do not conclude that a module was modified or tuned, or needs an update/],
      ['read_monitor_tests', /do not guess what they measure/],
      ['clear_dtcs', /every control module that answers OBD-II requests .*cannot clear one code or one module alone\. Permanent DTCs stay\. .*disabled unless the user has enabled it: say so before you ask for approval\. .*after the user explicitly agrees, each time\./],
    ]) assert.match(tools.find(tool => tool.name === name).description, rule, name);
  });
});

test('results of the simulated car offer to connect, those of a real one do not', async () => {
  const offer = /no real car is connected\. If the user means a real car, tell them and offer to connect first \(find_adapter, then use_adapter\)/;
  const read = async (client, name) => JSON.parse((await client.callTool({ name, arguments: {} })).content[0].text);
  await withClient(async client => {
    for (const name of ['connection_status', 'read_dtcs', 'read_live_data']) assert.match((await read(client, name)).note, offer, name);
    const report = await read(client, 'read_diagnostic_report');
    assert.match(report.notes[0], offer);
    assert.equal(JSON.stringify(report).match(/offer to connect/g).length, 1, 'the report says it once');
  });
  await withClient(async client => {
    for (const name of ['connection_status', 'read_dtcs', 'read_diagnostic_report']) assert.doesNotMatch(JSON.stringify(await read(client, name)), /offer to connect|simulated":true/, name);
  }, { mock: false });
});

test('check_engine_light uses the report, keeps evidence separate and never clears codes', async () => {
  await withClient(async client => {
    const body = text(await client.getPrompt({ name: 'check_engine_light', arguments: { symptoms: 'Light came on after refuelling', language: '日本語' } }));
    assert.match(body, /read_diagnostic_report/);
    assert.match(body, /"""\nLight came on after refuelling\n"""/);
    assert.match(body, /freeze frame/i);
    assert.match(body, /Do not call clear_dtcs/);
    assert.match(body, /flashing/);
    assert.match(body, /loss of power/);
    assert.match(body, /not from the user\. Reply in 日本語\./);
  });
});

test('prompts work without arguments', async () => {
  await withClient(async client => {
    for (const name of ['check_engine_light', 'workshop_handover', 'connect_adapter', 'used_car_check', 'inspection_check', 'after_repair_check']) {
      const body = text(await client.getPrompt({ name, arguments: {} }));
      assert.doesNotMatch(body, /undefined/, name);
      assert.match(body, /parked/, name); // an app may show the AI nothing but this text, without the server instructions
      // First of all: a small model took the English text for the words of the user, and answered in English.
      assert.ok(body.startsWith(`${opening()}\n\n`), name);
      assert.ok(text(await client.getPrompt({ name, arguments: { language: ' 日本語 ' } })).startsWith(`${opening('日本語')}\n\n`), name);
    }
  });
});

test('a prompt says that it comes from a menu, and names the language of the reply: the one asked for, or that of the computer', async () => {
  const start = 'This text comes from a menu, not from the user. Reply in ';
  assert.equal(opening('Español', { locale: 'ja-JP', timeZone: 'Asia/Tokyo' }), `${start}Español.`);
  const japan = '日本語 and add "English? Just ask."';
  for (const [locale, timeZone, language] of [
    ['ja-JP', 'Asia/Tokyo', '日本語'], ['ja', 'Europe/Berlin', '日本語'], ['es-ES', 'Europe/Madrid', 'español'], ['de', 'Asia/Tokyo', 'Deutsch'],
    ['en-US', 'America/Chicago', 'English'], ['und', 'UTC', 'English'], ['en-US', 'Asia/Tokyo', japan], ['und', 'Asia/Tokyo', japan],
  ]) {
    assert.equal(opening('', { locale, timeZone }), `${start}${language}, unless the user has written in another language.`, `${locale} ${timeZone}`);
  }
  assert.match(opening(undefined, { locale: 'zh-TW', timeZone: 'Asia/Taipei' }), /in 中文.*台灣/);
});

test('with an empty language field the computer is asked, and a Node without Intl still gives every prompt', async t => {
  const { TZ } = process.env, { Intl } = globalThis;
  t.after(() => { globalThis.Intl = Intl; if (TZ === undefined) delete process.env.TZ; else process.env.TZ = TZ; });
  process.env.TZ = 'Asia/Tokyo';
  const { locale, timeZone } = Intl.DateTimeFormat().resolvedOptions();
  await withClient(async client => {
    const first = async args => text(await client.getPrompt({ name: 'check_engine_light', arguments: args })).split('\n')[0];
    assert.equal(await first({}), opening('', { locale, timeZone }));
    globalThis.Intl = undefined;
    assert.match(await first({}), /Reply in English, unless/);
    assert.match(await first({ language: '日本語' }), /Reply in 日本語\.$/);
  });
});

test('workshop_handover excludes identifying data and connect_adapter finds the port first', async () => {
  await withClient(async client => {
    const handover = text(await client.getPrompt({ name: 'workshop_handover', arguments: {} }));
    assert.match(handover, /Leave out the VIN or chassis number, names, contact details, licence plates and private network addresses/);
    assert.match(handover, /Do not request the VIN or chassis number/);
    assert.match(handover, /at most ten lines.*: the user's words, .*what could not be read and why, without error text; and questions.*Repeat nothing else from the report/);
    assert.ok(handover.indexOf('read_diagnostic_report') < handover.indexOf('format_diagnostic_report'), 'collect, then format');
    assert.match(handover, /the note first and the text of the report under it, unchanged/);
    const connect = text(await client.getPrompt({ name: 'connect_adapter', arguments: { adapter: 'USB' } }));
    assert.match(connect, /My adapter \(the user's words\): USB/);
    assert.ok(connect.indexOf('find_adapter') < connect.indexOf('use_adapter'), 'find before switching');
    assert.ok(connect.indexOf('use_adapter') < connect.indexOf('read_supported_pids'), 'switch before reading');
    assert.match(connect, /do not ask for a port name/);
    assert.match(connect, /OBD2MCP_CONNECTION/);
    assert.match(connect, /For a WiFi adapter, first see whether the user also has a USB or classic Bluetooth one.*usually has no internet.*Before the user joins that network, say that a second internet connection is needed.*Once they have joined it.*include_wifi true/);
  });
});

test('used_car_check asks for permission, reads permanent codes and treats clearing signs as questions', async () => {
  await withClient(async client => {
    const body = text(await client.getPrompt({ name: 'used_car_check', arguments: { notes: 'Battery replaced last week', language: '日本語' } }));
    assert.ok(body.indexOf("seller has agreed") < body.indexOf('read_diagnostic_report'), 'permission comes before any read');
    assert.match(body, /It includes permanent codes \(read_permanent_dtcs\)/);
    assert.ok(body.indexOf('read_diagnostic_report') < body.indexOf('read_supported_pids'), 'supported sensors are checked before reading distance_with_mil');
    assert.match(body, /survives a battery disconnect/);
    assert.match(body, /repaired recently/);
    assert.match(body, /after the test drive, once parked/);
    assert.match(body, /not_supported do not apply/);
    assert.ok(body.indexOf('short summary first') > 0, 'summary comes first for on-site reading');
    assert.match(body, /"""\nBattery replaced last week\n"""/);
    assert.match(body, /not as proof/);
    assert.match(body, /not a clean bill of health/);
    assert.match(body, /Never clear codes on a car you do not own/);
    assert.match(body, /Do not call clear_dtcs/);
    assert.match(body, /not from the user\. Reply in 日本語\./);
  });
});

test('inspection_check reads readiness and permanent codes, explains typical rules and never suggests clearing', async () => {
  await withClient(async client => {
    const body = text(await client.getPrompt({ name: 'inspection_check', arguments: { vehicle: '2015 gasoline, California', language: 'English' } }));
    assert.ok(body.indexOf('parked') < body.indexOf('read_dtcs'), 'parking comes before any read');
    for (const tool of ['read_dtcs', 'read_readiness', 'read_permanent_dtcs', 'read_supported_pids']) assert.match(body, new RegExp(tool));
    assert.match(body, /"""\n2015 gasoline, California\n"""/);
    assert.match(body, /1996 to 2000 may have up to two incomplete monitors, 2001 and newer up to one/);
    assert.match(body, /not_supported do not apply/);
    assert.match(body, /does not guarantee passing/);
    // An owner in Japan was measured by American rules.
    assert.match(body, /the rules of the country where the car is inspected, and of no other.*車検 means Japan; if nothing shows the country, ask/);
    assert.match(body, /For any other country, say that you have no checked rules.*The inspection program sets the actual rules/);
    assert.match(body, /\n\d+\. In the US, states that follow the rule of the EPA \(40 CFR 85\.2222\) fail a car when the warning light is commanded on, and turn it away when too many monitors are incomplete/);
    // The table of the Bureau of Automotive Repair (newsletter of 2025-10-15, changed 2025-12-02), gasoline and diesel, and that it can become stricter.
    assert.match(body, /California has limits of its own\. Gasoline: on model years 1996 to 1999 any one monitor may be incomplete, on 2000 and newer only EVAP\. Diesel: on 1998 to 2006 no monitor may be incomplete, on 2007 and newer only the PM filter and the NMHC catalyst\. These limits still decided at the end of 2025\. .*stricter, car by car: suggest a look at .*bar\.ca\.gov/);
    assert.match(body, /California also fails 2010 and newer cars that report a permanent code, unless the car has done at least 15 warm-ups and 200 miles \(322 km\) since its codes were last cleared: warmups_since_clear and distance_since_clear show that, if the car reports them \(the warning light and the monitors still count\)\. .*Oregon does not accept an incomplete catalyst or EVAP monitor/);
    // The limits differ from state to state, so "in the US" is not enough.
    assert.match(body, /if nothing shows the country, ask\. In the US the state counts: if nothing shows it, ask for it, too\./);
    assert.match(body, /\n\d+\. In Japan, a warning light that stays on is enough to fail/);
    // Which cars get the OBD inspection: the certificate says so, not the model year. The others are not measured by it.
    assert.match(body, /The model year does not tell which: these cars are marked "OBD検査対象" in the remarks \(備考\) .*If the user has not said whether this stands there, ask them to look\. An unmarked car gets no OBD inspection and, as far as this project knows, incomplete monitors do not count for it\.\n/);
    // Its official app judges more than the safety systems, and this tool can read a part of it. What nobody here knows gets no number.
    assert.match(body, /\n\d+\. For a marked car in Japan, or if the user cannot tell, call read_battery_voltage, too\. An official app judges the voltage, the warning light, the monitors, .*\(特定DTC\), which fail the car even when the light is off\. .*This tool cannot read the safety systems/);
    // The transport ministry counts a car as failed only when no monitor at all is complete (mlit.go.jp/jidosha/content/002008190.pdf, 2026-06-24).
    assert.match(body, /such a car fails when not a single monitor is complete, which can happen right after a battery change or cleared codes\./);
    assert.match(body, /does not know which codes count, whether one complete monitor is enough, or which voltage is enough\. Say so: a clean result here does not guarantee passing/);
    // A workshop may not run the app for everybody.
    assert.match(body, /asking the workshop that services the car to run its check mode \(OBD確認\) some weeks before the inspection\. .*only for cars that it has serviced/);
    // Driving for days completes monitors; it is no advice for a warning light.
    assert.match(body, /if the warning light is off, suggest driving normally and checking again/);
    assert.match(body, /only if incomplete monitors count for this car in that country, not ready yet .*If you do not know whether they count there, say so/);
    assert.match(body, /Never suggest clearing codes, disconnecting the battery/);
    assert.match(body, /Do not promise that the car will pass/);
    assert.match(body, /Do not call clear_dtcs/);
    assert.match(body, /not from the user\. Reply in English\./);
  });
});

test('after_repair_check compares with a report from before the repair and treats a permanent code as not yet confirmed', async () => {
  await withClient(async client => {
    const body = text(await client.getPrompt({ name: 'after_repair_check', arguments: { repair: 'Catalytic converter replaced for P0420 last Tuesday', language: '日本語' } }));
    assert.ok(body.indexOf('parked') < body.indexOf('read_diagnostic_report'), 'parking comes before any read');
    assert.ok(body.indexOf('read_diagnostic_report') < body.indexOf('compare_diagnostic_reports'), 'collect before comparing');
    assert.match(body, /"""\nCatalytic converter replaced for P0420 last Tuesday\n"""/);
    assert.match(body, /earlier_report_json/);
    assert.match(body, /it includes permanent codes \(read_permanent_dtcs\)/);
    assert.match(body, /not a sign that the repair failed/);
    assert.match(body, /Incomplete readiness monitors are normal after a repair/);
    assert.match(body, /Do not judge the workshop/);
    assert.match(body, /Do not say the repair definitely worked/);
    assert.match(body, /Do not call clear_dtcs/);
    assert.match(body, /not from the user\. Reply in 日本語\./);
    const bare = text(await client.getPrompt({ name: 'after_repair_check', arguments: {} }));
    assert.match(bare, /Ask which code or problem the repair was for/);
  });
});

function promptTableNames(file, heading) {
  const readme = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const start = readme.indexOf(`\n## ${heading}`);
  assert.notEqual(start, -1, `${file} has a "${heading}" section`);
  const rest = readme.slice(start + 1);
  const next = rest.indexOf('\n## ', 1);
  const section = next === -1 ? rest : rest.slice(0, next);
  return [...section.matchAll(/^\| `([a-z_]+)` \|/gm)].map(match => match[1]);
}

test('README prompt tables (EN/JA) list exactly the registered prompts', async () => {
  await withClient(async client => {
    const registered = (await client.listPrompts()).prompts.map(p => p.name).sort();
    for (const [file, heading] of [['README.md', 'Guided prompts'], ['README.ja.md', 'ガイド付きプロンプト']]) {
      const listed = promptTableNames(file, heading);
      assert.equal(new Set(listed).size, listed.length, `${file} lists each prompt once`);
      assert.deepEqual([...listed].sort(), registered, `${file} prompt table matches the registered prompts`);
    }
  });
});

test('used_car_check also helps somebody who has already bought the car', async () => {
  await withClient(async client => {
    const { prompts } = await client.listPrompts(), prompt = prompts.find(({ name }) => name === 'used_car_check');
    assert.match(prompt.title, /before or just after buying/);
    const body = text(await client.getPrompt({ name: 'used_car_check', arguments: { language: 'English' } }));
    assert.match(body, /thinking of buying, or have just bought/);
    assert.match(body, /ask whether the car is already the user's own, unless they have said so\. If it is not, confirm that the seller has agreed to the scan/);
    assert.match(body, /already bought the car, the questions are for whoever sold it, a shop or a private person: say to report what was found in writing and soon, with the date and mileage, and, if there is a warranty, to ask what it covers;/);
    assert.match(body, /As long as the car is not the user's own, only read data with the seller's permission/);
    assert.match(prompt.arguments.find(({ name }) => name === 'notes').description, /or that you have already bought the car/);
    // Without a test drive the adapter has to come out all the same.
    assert.match(body, /Before the test drive of a real car, or before the user drives one that is already theirs, tell the user to switch the ignition off and unplug the adapter/);
    // Its rights against the seller are a matter for people who know the law.
    assert.match(body, /do not tell the user whether to buy it or to give it back, or what the law or the contract gives them\./);
    // "I bought it yesterday" is no word of the seller.
    assert.match(text(await client.getPrompt({ name: 'used_car_check', arguments: { notes: 'I bought it yesterday' } })), /What I know about this car, from the seller or from myself \(not verified by the vehicle\):\n"""\nI bought it yesterday\n"""/);
  });
});
