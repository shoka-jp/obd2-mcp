import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import net from "node:net";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { ID } from "./ble-fakes.mjs";

const entry = fileURLToPath(new URL("../dist/index.js", import.meta.url));

function run(args, connection) {
  const env = { ...process.env };
  delete env.OBD2MCP_CONNECTION;
  if (connection !== undefined) env.OBD2MCP_CONNECTION = connection;
  const result = spawnSync(process.execPath, [entry, ...args], {
    env,
    encoding: "utf8",
    timeout: 60000, // only for one that hangs: a busy Mac has needed more than 5 s to start a process
  });
  assert.ifError(result.error);
  return result;
}

test("a missing --connection value fails instead of starting the mock vehicle", () => {
  const result = run(["--connection"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Missing value for --connection/);
  assert.doesNotMatch(result.stderr, /obd2-mcp ready/);
});

test("a missing CLI value does not fall back to the environment", () => {
  const result = run(["--connection"], "mock");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Missing value for --connection/);
  assert.doesNotMatch(result.stderr, /obd2-mcp ready/);
});

test("omitting --connection still uses the default mock vehicle", () => {
  const result = run([]);
  assert.equal(result.status, 0);
  assert.match(result.stderr, /obd2-mcp ready/);
});

test("an explicit mock connection overrides an invalid environment value", () => {
  const result = run(["--connection", "mock"], "invalid");
  assert.equal(result.status, 0);
  assert.match(result.stderr, /obd2-mcp ready/);
});

test("--help names every setting that the program reads", () => {
  const { stdout } = run(["--help"]);
  const folder = new URL("../dist/", import.meta.url);
  const read = readdirSync(folder).filter(name => name.endsWith(".js")).flatMap(name => readFileSync(new URL(name, folder), "utf8").match(/OBD2MCP_[A-Z_]+/g) ?? []);
  assert.deepEqual([...new Set(read)].filter(name => !stdout.includes(`  ${name} `)), []);
});

test("--help prints usage without starting the server", () => {
  for (const flag of ["--help", "-h"]) {
    const result = run([flag, "--connection", "tcp:127.0.0.1:1"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^obd2-mcp \d+\.\d+\.\d+/);
    assert.match(result.stdout, /--list-ports/);
    assert.match(result.stdout, /serial:<port>/);
    assert.match(result.stdout, /catalyst, healthy, misfire, lean/);
    assert.match(result.stdout, /--demo \[--scenario <name>\]/);
    assert.doesNotMatch(result.stderr, /obd2-mcp ready/);
  }
});

test("--version prints the package version", () => {
  const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  for (const flag of ["--version", "-v"]) {
    const result = run([flag]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), version);
  }
});

test("unknown arguments stop startup instead of silently using the mock vehicle", () => {
  const typo = run(["--list-port"]);
  assert.equal(typo.status, 1);
  assert.match(typo.stderr, /Unknown argument: --list-port\. Run obd2-mcp --help/);
  assert.doesNotMatch(typo.stderr, /obd2-mcp ready/);

  const equals = run(["--connection=serial:COM3"]);
  assert.equal(equals.status, 1);
  assert.match(equals.stderr, /Write the value after a space, e\.g\. --connection serial:COM3/);

  const positional = run(["serial:COM3", "extra"]);
  assert.equal(positional.status, 1);
  assert.match(positional.stderr, /Unknown arguments: serial:COM3 extra/);
});

/** Starts the server as an MCP client does. `lines` collects everything it writes to stdout. */
async function startServer(t, connection, nodeOptions = []) {
  const child = spawn(process.execPath, [...nodeOptions, entry], { env: { ...process.env, OBD2MCP_CONNECTION: connection } });
  t.after(() => child.kill("SIGKILL"));
  child.stdin.on("error", () => undefined); // the server may leave before it has read everything
  const lines = [];
  const waiting = new Map();
  createInterface({ input: child.stdout }).on("line", line => {
    lines.push(line);
    try {
      const { id } = JSON.parse(line);
      waiting.get(id)?.(line);
    } catch {
      // Not a message; the test looks at `lines`.
    }
  });
  let stderr = "";
  child.stderr.on("data", chunk => { stderr += chunk; });
  child.once("close", () => { for (const resolve of waiting.values()) resolve(); }); // no more answers
  let id = 0;
  const send = message => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  const request = (method, params) => {
    send({ id: ++id, method, params });
    return new Promise(resolve => waiting.set(id, resolve));
  };
  const call = (name, args = {}) => request("tools/call", { name, arguments: args });
  const soon = () => ({ signal: AbortSignal.timeout(10000) });
  const logged = async text => { while (!stderr.includes(text)) await once(child.stderr, "data", soon()); };
  const left = async () => (await once(child, "close", soon()))[0];
  const started = await request("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "cli-test", version: "0" } });
  assert.ok(started, `the server did not start: ${stderr}`);
  send({ method: "notifications/initialized" });
  return { child, lines, send, call, logged, left, stderr: () => stderr };
}

const bluetooth = ["--import", new URL("./ble-library.mjs", import.meta.url).href];

for (const [how, leave] of [
  ["closes stdin", ({ child }) => child.stdin.end()],
  ["dies", ({ child }) => { child.stdin.destroy(); child.stdout.destroy(); }],
  // Only an answer that cannot be written shows this one.
  ["stops reading", ({ child, send }) => { child.stdout.destroy(); send({ id: 99, method: "ping" }); }],
  // The SDK closes the connection itself. How long the machine takes to hand over 10 MB does not count (seconds on a Mac).
  ["sends more than the SDK accepts", ({ child }) => new Promise(resolve => child.stdin.write("x".repeat(10 * 1024 * 1024 + 1), resolve))],
]) {
  test(`when the client ${how} during a call, the server drops it, closes the adapter and leaves`, { timeout: 60000 }, async t => {
    const server = await startServer(t, "mock", bluetooth);
    void server.call("use_adapter", { connection: "ble:000000000002" }); // would wait 12 s for an answer
    await server.logged("fake 000000000002: connect\n");
    await leave(server);
    assert.equal(await server.left(), 0);
    assert.match(server.stderr(), /fake 000000000002: disconnect\n/);
  });
}

test("an open WiFi connection does not keep the server running without a client", async t => {
  const adapter = net.createServer(socket => socket.on("error", () => undefined)).listen(0, "127.0.0.1");
  t.after(() => adapter.close());
  await once(adapter, "listening");
  const server = await startServer(t, `tcp:127.0.0.1:${adapter.address().port}`);
  void server.call("connection_status"); // this adapter never answers either
  await once(adapter, "connection", { signal: AbortSignal.timeout(10000) });
  server.child.stdin.end();
  assert.equal(await server.left(), 0);
});

test("with the Bluetooth library, stdout carries MCP messages only, and the server closes the adapter and leaves", async t => {
  const server = await startServer(t, `ble:${ID}`, bluetooth);
  assert.match(await server.call("connection_status"), /ELM327 v2\.3/);
  // A client that keeps stdin open is served for as long as it likes.
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(server.child.exitCode, null);
  server.child.stdin.end();
  assert.equal(await server.left(), 0);
  assert.equal(server.lines.length, 2);
  for (const line of server.lines) assert.equal(JSON.parse(line).jsonrpc, "2.0", line);
  assert.match(server.stderr(), /noble warning: adapter state unauthorized/);
  assert.match(server.stderr(), new RegExp(`fake ${ID}: disconnect\n`));
});
