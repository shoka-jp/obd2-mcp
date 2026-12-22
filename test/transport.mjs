import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import net from "node:net";
import test, { mock } from "node:test";
import { Elm327, NoDataError } from "../dist/elm327.js";
import { SerialTransport, TcpTransport, serialOpenError } from "../dist/transport.js";

/** A socket that never connects, standing in for an unreachable WiFi adapter. */
function silentSocket() {
  const socket = new EventEmitter();
  socket.destroyed = false;
  socket.setEncoding = () => socket;
  socket.write = () => true;
  socket.destroy = () => {
    socket.destroyed = true;
    queueMicrotask(() => socket.emit("close"));
    return socket;
  };
  return socket;
}

test("an unreachable tcp adapter times out instead of waiting for the OS", async t => {
  const socket = silentSocket();
  t.after(() => mock.restoreAll());
  mock.method(net, "createConnection", () => socket);
  const transport = new TcpTransport("192.168.0.10", 35000, 20);
  await assert.rejects(transport.open(), /Timed out after 20 ms connecting to the adapter at tcp:192\.168\.0\.10:35000/);
  assert.equal(socket.destroyed, true);
  // The socket "close" that follows must not hide the original cause.
  await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(transport.sendRaw("ATI"), /unusable.*Timed out/);
});

test("a refused tcp connection still fails immediately with the socket error", async () => {
  const listener = net.createServer();
  await new Promise(resolve => listener.listen(0, "127.0.0.1", resolve));
  const { port } = listener.address();
  await new Promise(resolve => listener.close(resolve));
  const transport = new TcpTransport("127.0.0.1", port, 5000);
  const started = Date.now();
  await assert.rejects(transport.open(), /ECONNREFUSED/);
  assert.ok(Date.now() - started < 5000, "refusal is reported before the connect timeout");
  await transport.close();
});

test("a connected tcp adapter is not affected by the connect timeout", async () => {
  const listener = net.createServer(socket => socket.on("data", () => socket.write("ELM327 v1.5\r\r>")));
  await new Promise(resolve => listener.listen(0, "127.0.0.1", resolve));
  const transport = new TcpTransport("127.0.0.1", listener.address().port, 30);
  try {
    await transport.open();
    await new Promise(resolve => setTimeout(resolve, 60));
    assert.match(await transport.sendRaw("ATI"), /ELM327/);
  } finally {
    await transport.close();
    await new Promise(resolve => listener.close(resolve));
  }
});

/** A fake serialport module whose constructor fails like the real one does. */
function failingSerialPort(message) {
  return async () => ({
    SerialPort: class {
      constructor(_options, callback) {
        queueMicrotask(() => callback(new Error(message)));
      }
      setEncoding() {}
      on() {}
    },
  });
}

test("serial open errors keep the original text and add a next step", async () => {
  const cases = [
    ["Error: Permission denied, cannot open /dev/ttyUSB0", /dialout/],
    ["Opening COM3: Access denied", /Another program may be using the port/],
    ["Error: Resource busy, cannot open /dev/ttyUSB0", /Another program may be using the port/],
    ["Error: No such file or directory, cannot open /dev/tty.nope", /--list-ports/],
  ];
  for (const [message, hint] of cases) {
    const transport = new SerialTransport("/dev/ttyUSB0", 38400, failingSerialPort(message));
    await assert.rejects(transport.open(), error => {
      assert.match(error.message, /^Could not open serial:\/dev\/ttyUSB0: /);
      assert.ok(error.message.includes(message), "original error text is kept");
      assert.match(error.message, hint);
      assert.match(error.message, /docs\/troubleshooting\.md/);
      return true;
    });
  }
  assert.match(serialOpenError("COM9", new Error("File not found")).message, /--list-ports/);
});

test("a missing serialport package is still reported clearly", async () => {
  const transport = new SerialTransport("COM3", 38400, async () => { throw new Error("Cannot find package 'serialport'"); });
  await assert.rejects(transport.open(), /"serialport" package is not installed/);
});

/**
 * An adapter behind the real TCP transport, on a fake clock. `replies` lists, in order, what the vehicle requests
 * return and after how many milliseconds; adapter commands are answered with OK at once.
 */
function slowAdapter(t, replies) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(net, "createConnection", () => {
    const socket = silentSocket();
    socket.write = data => {
      const reply = text => socket.emit("data", `${text}\r\r>`);
      if (data.startsWith("AT")) queueMicrotask(() => reply("OK"));
      else {
        const [text, ms] = replies.shift();
        setTimeout(() => reply(text), ms);
      }
      return true;
    };
    queueMicrotask(() => socket.emit("connect"));
    return socket;
  });
  const elm = new Elm327(new TcpTransport("192.168.0.10", 35000));
  /** Send a request, let everything that needs no waiting happen, then let `ms` pass. */
  const after = async (ms, cmd, prefix) => {
    const outcome = elm.obd(cmd, prefix).then(value => ({ value }), error => ({ error }));
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(ms);
    return outcome;
  };
  return { elm, after };
}

const ENGINE = "SEARCHING...\r41 00 BE 3E B8 11";

test("the first vehicle request may take as long as a slow protocol search, a later one may not", async t => {
  const { elm, after } = slowAdapter(t, [[ENGINE, 20000], ["41 0C 1A F8", 20000], [ENGINE, 20000]]);
  assert.deepEqual((await after(20000, "0100", "4100")).value, [0xbe, 0x3e, 0xb8, 0x11]);
  assert.match((await after(8000, "010C", "410C")).error.message, /Timeout waiting for adapter response to "010C" \(8000 ms\)/);
  // Reconnecting resets the adapter, so it has to search for the protocol again.
  await elm.reconnect();
  assert.deepEqual((await after(20000, "0100", "4100")).value, [0xbe, 0x3e, 0xb8, 0x11]);
});

test("a first request that is never answered still ends well before an MCP client gives up", async t => {
  const { after } = slowAdapter(t, [[ENGINE, 60000]]);
  assert.match((await after(30000, "0100", "4100")).error.message, /Timeout waiting for adapter response to "0100" \(30000 ms\)/);
});

test("the longer limit lasts until the vehicle has answered: no data or a failed search is not an answer", async t => {
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  const { after } = slowAdapter(t, [["SEARCHING...\rNO DATA", 10000], ["SEARCHING...\rUNABLE TO CONNECT", 10000], [ENGINE, 20000], ["BUS INIT: ...ERROR", 5000], [ENGINE, 20000]]);
  assert.ok((await after(10000, "0A", "4A")).error instanceof NoDataError);
  assert.match((await after(10000, "0101", "4101")).error.message, /UNABLE TO CONNECT$/);
  clock += 1000;
  assert.equal((await after(20000, "0100", "4100")).value.length, 4);
  // The vehicle was lost later, for example with the ignition off: the next request may search again.
  assert.match((await after(5000, "0100", "4100")).error.message, /BUS INIT: \.\.\.ERROR$/);
  clock += 1000;
  assert.equal((await after(20000, "0100", "4100")).value.length, 4);
});
