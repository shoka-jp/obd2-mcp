import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import net from "node:net";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { asLibrary, ID } from "./ble-fakes.mjs";

const entry = fileURLToPath(new URL("../dist/index.js", import.meta.url));

function run(args, connection) {
  const env = { ...process.env };
  delete env.OBD2MCP_CONNECTION;
  if (connection !== undefined) env.OBD2MCP_CONNECTION = connection;
  const result = spawnSync(process.execPath, [entry, ...args], {
    env,
    encoding: "utf8",
    timeout: 5000,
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
  let id = 0;
  const send = message => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
  const request = (method, params) => {
    send({ id: ++id, method, params });
    return new Promise(resolve => waiting.set(id, resolve));
  };
  const status = () => request("tools/call", { name: "connection_status", arguments: {} });
  const left = async () => (await once(child, "exit", { signal: AbortSignal.timeout(10000) }))[0];
  await request("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "cli-test", version: "0" } });
  send({ method: "notifications/initialized" });
  return { child, lines, send, status, left, stderr: () => stderr };
}

/** A WiFi adapter on localhost that takes a moment to report the voltage, or never answers at all. */
async function slowAdapter(t, { silent = false } = {}) {
  const adapter = { commands: 0, open: 0 };
  const listener = net.createServer(socket => {
    adapter.open++;
    socket.on("close", () => { adapter.open--; });
    socket.on("error", () => undefined);
    socket.on("data", data => {
      adapter.commands++;
      if (silent) return;
      const command = String(data).trim();
      const reply = command === "ATRV" ? "12.4V" : /^AT[ZI]$/.test(command) ? "ELM327 v1.5" : "OK";
      setTimeout(() => socket.write(`${reply}\r\r>`), command === "ATRV" ? 300 : 0);
    });
  });
  await new Promise(resolve => listener.listen(0, "127.0.0.1", resolve));
  t.after(() => listener.close());
  return Object.assign(adapter, { connection: `tcp:127.0.0.1:${listener.address().port}` });
}

test("when the client closes stdin, the server answers the running read, closes the adapter and leaves", async t => {
  const adapter = await slowAdapter(t);
  const server = await startServer(t, adapter.connection);
  void server.status();
  server.child.stdin.end(); // together with the request
  assert.equal(await server.left(), 0);
  assert.equal(server.lines.length, 2);
  assert.match(server.lines[1], /12\.4V/);
  assert.equal(adapter.open, 0);
});

test("a request the client cancelled does not keep the server running", async t => {
  const adapter = await slowAdapter(t, { silent: true });
  const server = await startServer(t, adapter.connection);
  void server.status();
  while (!adapter.commands) await new Promise(resolve => setTimeout(resolve, 5));
  server.send({ method: "notifications/cancelled", params: { requestId: 2 } });
  server.child.stdin.end();
  assert.equal(await server.left(), 0);
});

test("with the Bluetooth library, stdout carries MCP messages only and the server still leaves", async t => {
  const server = await startServer(t, `ble:${ID}`, asLibrary);
  assert.match(await server.status(), /ELM327 v2\.3/);
  // A client that keeps stdin open is served for as long as it likes.
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(server.child.exitCode, null);
  void server.status();
  server.child.stdin.end();
  assert.equal(await server.left(), 0);
  assert.equal(server.lines.length, 3);
  for (const line of server.lines) assert.equal(JSON.parse(line).jsonrpc, "2.0", line);
  assert.match(server.stderr(), /noble warning: adapter state unauthorized/);
  assert.match(server.stderr(), /fake adapter: link closed/);
});
