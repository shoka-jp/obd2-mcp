// What a page in a browser needs, too: the readings, the text of the report and the simulated cars work without Node.js and without
// a package, and send nothing but questions to the car.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Elm327 } from '../dist/elm327.js';
import { MOCK_SCENARIOS, MockTransport } from '../dist/mock.js';
import { carReader } from '../dist/readings.js';
import { VERSION } from '../dist/version.js';

const FILES = ['readings.js', 'elm327.js', 'mock.js', 'report-text.js'];
const dist = name => new URL(`../dist/${name}`, import.meta.url);

/** The names behind import and export in a compiled file, also behind import(). */
const imports = source => [...source.matchAll(/^\s*(?:import|export)\s(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']|\bimport\s*\(([^)]*)\)/gm)].map(([, name, called]) => name ?? `import(${called})`);

test('every file that they import is one of this program, with no import from Node.js or a package', () => {
  const found = new Set(FILES);
  for (const name of found) {
    for (const other of imports(readFileSync(dist(name), 'utf8'))) {
      assert.match(other, /^\.\/[\w-]+\.js$/, `${name} imports ${other}`);
      found.add(other.slice(2));
    }
  }
  assert.ok(found.has('vin.js') && found.size > 15, [...found].join());
  // The test itself sees the others.
  assert.deepEqual(imports('import net from "node:net";\nimport {\n  a,\n} from "zod";\nexport * from "./x.js";\nconst { S } = await import("serialport");'), ['node:net', 'zod', './x.js', 'import("serialport")']);
});

test('they read every simulated car where the names of Node.js do not exist', () => {
  const script = `
    for (const name of ['process', 'Buffer', 'setImmediate', 'clearImmediate', 'global']) delete globalThis[name];
    const [{ carReader }, { Elm327 }, { MockTransport, MOCK_SCENARIOS }, { renderReport }] = await Promise.all(${JSON.stringify(FILES.map(name => dist(name).href))}.map(file => import(file)));
    for (const scenario of MOCK_SCENARIOS) {
      const { report } = await carReader({ elm: new Elm327(new MockTransport(scenario)), mock: true }).collectReport();
      console.log(scenario, renderReport(report, 'ja').split('\\n').filter(line => /^- 記録されたコード/.test(line)).join());
    }`;
  const { stdout, stderr } = spawnSync(process.execPath, ['--input-type=module', '--eval', script], { encoding: 'utf8', timeout: 60000 });
  assert.equal(stderr, '');
  assert.deepEqual(stdout.trim().split('\n').map(line => line.split(' ')[0]), [...MOCK_SCENARIOS]);
  assert.match(stdout, /^catalyst - 記録されたコード：P0420/m);
});

test('a report asks the adapter and the car only: no clearing, no number of the car', async () => {
  for (const scenario of MOCK_SCENARIOS) {
    const mock = new MockTransport(scenario);
    const sent = [];
    const adapter = { describe: () => 'test', open: () => mock.open(), close: () => mock.close(), sendRaw: command => { sent.push(command); return mock.sendRaw(command); } };
    const { report } = await carReader({ elm: new Elm327(adapter), mock: false }).collectReport();
    assert.equal(Object.values(report.sections).filter(section => !section.is_error).length, 5, scenario);
    assert.deepEqual(sent.filter(command => !/^(?:AT\w+|01[\dA-F]{2}|02[\dA-F]{2}00|03|07|0A)$/.test(command)), [], scenario);
  }
});

test('the version that the program names is that of the package', () => {
  assert.equal(VERSION, JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
});
