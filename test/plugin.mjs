// The plugin for Claude Code starts the .mcpb of a release: both have to name the version of this package, and the files have to be
// where Claude Code and its plugin directory look for them. (`claude plugin validate --profile directory --strict plugin` checks more.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const at = path => new URL(`../${path}`, import.meta.url);
const json = path => JSON.parse(readFileSync(at(path), 'utf8'));
const pkg = json('package.json');
const plugin = json('plugin/.claude-plugin/plugin.json');

test('the plugin names the version of this package and starts the extension of that release', () => {
  assert.equal(plugin.version, pkg.version);
  assert.equal(plugin.mcpServers, `https://github.com/shoka-jp/obd2-mcp/releases/download/v${pkg.version}/obd2-mcp-${pkg.version}.mcpb`);
});

test('the marketplace of this repository leads to the plugin', () => {
  const { name, plugins } = json('.claude-plugin/marketplace.json');
  assert.equal(name, 'obd2-mcp');
  assert.deepEqual(plugins.map(p => p.name), [plugin.name]);
  assert.ok(existsSync(at(`${plugins[0].source}/.claude-plugin/plugin.json`)));
});

test('the plugin has the picture and the text that the plugin directory asks for', () => {
  const icon = readFileSync(at('plugin/.claude-plugin/icon.png'));
  assert.equal(icon.toString('latin1', 1, 4), 'PNG');
  const [width, height] = [icon.readUInt32BE(16), icon.readUInt32BE(20)];
  assert.ok(width === height && width >= 512 && width <= 2048, `${width} x ${height}`);
  assert.deepEqual(icon, readFileSync(at('mcpb/icon.png')), 'the same picture as in Claude Desktop');
  const readme = readFileSync(at('plugin/README.md'), 'utf8');
  assert.match(readme, /\/plugin install obd2-mcp --marketplace shoka-jp\/obd2-mcp/);
  assert.match(readme, /PRIVACY\.md/);
  assert.ok(existsSync(at('PRIVACY.md')));
});
