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

test("a connected tcp adapter is not affected by the connect timeout", async t => {
  const listener = net.createServer(socket => socket.on("data", () => socket.write("ELM327 v1.5\r\r>")));
  await new Promise(resolve => listener.listen(0, "127.0.0.1", resolve));
  // The clock stands still until the machine has connected to itself: a busy one can need any time for that.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const transport = new TcpTransport("127.0.0.1", listener.address().port, 1000);
  try {
    await transport.open();
    t.mock.timers.tick(1100);
    assert.match(await transport.sendRaw("ATI"), /ELM327/);
  } finally {
    await transport.close();
    await new Promise(resolve => listener.close(resolve));
  }
});

test("NUL bytes are left out, over WiFi and serial", async t => {
  const answer = "\0OK\r\0\r>";
  const listener = net.createServer(socket => socket.on("data", () => socket.write(Buffer.from(answer, "latin1"))));
  await new Promise(resolve => listener.listen(0, "127.0.0.1", resolve));
  t.after(() => listener.close());
  const load = async () => ({
    SerialPort: class extends EventEmitter {
      constructor(_options, callback) { super(); queueMicrotask(() => callback(null)); }
      setEncoding() {}
      write() { setImmediate(() => this.emit("data", answer)); }
      close(callback) { callback(null); }
    },
  });
  for (const transport of [new TcpTransport("127.0.0.1", listener.address().port), new SerialTransport("COM3", 38400, load)]) {
    await transport.open();
    assert.equal(await transport.sendRaw("ATI"), "OK\r\r", transport.describe());
    await transport.close();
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
 * return and after how many milliseconds, and what part of it comes at once; adapter commands are answered at once.
 * `left` is what the adapter still has to say from an earlier session when a connection opens.
 */
function slowAdapter(t, replies, left = "") {
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(net, "createConnection", () => {
    const socket = silentSocket();
    socket.write = data => {
      const reply = text => socket.emit("data", `${text}\r\r>`);
      if (data.startsWith("AT")) queueMicrotask(() => reply(data === "ATZ\r" ? "ELM327 v1.5" : "OK"));
      else {
        const [text, ms, first] = replies.shift();
        if (first) queueMicrotask(() => socket.emit("data", first));
        setTimeout(() => reply(text), ms);
      }
      return true;
    };
    queueMicrotask(() => {
      socket.emit("connect");
      if (left) socket.emit("data", left);
      setImmediate(() => pass(250)); // a start first waits for leftovers of an earlier session
    });
    return socket;
  });
  const elm = new Elm327(new TcpTransport("192.168.0.10", 35000));
  const pass = ms => {
    clock += ms;
    t.mock.timers.tick(ms);
  };
  /** Send a request and let time pass: by default as long as the next reply takes. */
  const ask = async (cmd, wait = replies[0]?.[1] ?? 0) => {
    const left = replies.length;
    const prefix = (parseInt(cmd.slice(0, 2), 16) + 0x40).toString(16).toUpperCase() + cmd.slice(2);
    const outcome = elm.obd(cmd, prefix).then(value => ({ value }), error => ({ error, message: error.message }));
    for (let i = 0; i < 2; i++) await new Promise(resolve => setImmediate(resolve));
    const sent = replies.length < left;
    if (sent) pass(wait);
    return { ...(await outcome), sent };
  };
  return { elm, ask, pass };
}

const FOUND = "SEARCHING...\r41 00 BE 3E B8 11";
const RPM = "41 0C 1A F8";
const FAILURES = ["UNABLE TO CONNECT", "BUS INIT: ...ERROR", "CAN ERROR", "BUS ERROR", "BUS BUSY", "FB ERROR", "STOPPED", "DATA ERROR"];

test("the first vehicle request may take as long as a slow protocol search, a later one may not", async t => {
  const { elm, ask } = slowAdapter(t, [[FOUND, 20000], [RPM, 20000], [FOUND, 20000]]);
  assert.deepEqual((await ask("0100")).value, [0xbe, 0x3e, 0xb8, 0x11]);
  assert.match((await ask("010C", 8000)).message, /Timeout waiting for adapter response to "010C" \(8000 ms\)/);
  // Reconnecting resets the adapter, so it has to search for the protocol again.
  await elm.reconnect();
  assert.deepEqual((await ask("0100")).value, [0xbe, 0x3e, 0xb8, 0x11]);
});

test("a first request that is never answered still ends well before an MCP client gives up", async t => {
  const { ask } = slowAdapter(t, [[FOUND, 60000]]);
  assert.match((await ask("0100", 30000)).message, /Timeout waiting for adapter response to "0100" \(30000 ms\)/);
});

test("an adapter that looks for the car again, as after the ignition was switched off, has not stopped answering", async t => {
  for (const [first, text] of [["SEARCHING...\r", "UNABLE TO CONNECT"], ["BUS INIT: ", "...ERROR"], ["SEARCHING...BUS INIT: ", "...ERROR"]]) {
    await t.test(first, async t => {
      const { ask, pass } = slowAdapter(t, [[RPM, 100], [text, 12000, first], [FOUND, 3000]]);
      assert.equal((await ask("010C")).value?.length, 2);
      assert.match((await ask("0105")).message, /^Adapter error for "0105": (?:UNABLE TO CONNECT|BUS INIT: \.\.\.ERROR)$/);
      assert.equal((await ask("010D")).sent, false, "the other values of the same call do not search again");
      // The ignition is on again: the next request is answered, without a reconnect.
      pass(1000);
      assert.equal((await ask("0100")).value?.length, 4);
    });
  }
  await t.test("not for longer than 20 seconds, and not for one that says nothing", async t => {
    const { elm, ask, pass } = slowAdapter(t, [[RPM, 100], [FOUND, 60000, "SEARCHING...\r"], [FOUND, 3000], [RPM, 60000]], "SEARCHING...\r");
    await ask("010C");
    const late = ask("0105", 8000);
    for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve));
    pass(12000);
    assert.match((await late).message, /Timeout waiting for adapter response to "0105" \(20000 ms\)/);
    // What an earlier search left behind does not hold up the new start.
    await elm.reconnect();
    assert.equal((await ask("0100")).value?.length, 4);
    assert.match((await ask("010C", 8000)).message, /Timeout waiting for adapter response to "010C" \(8000 ms\)/);
  });
});

test("the longer limit comes back when the vehicle is lost, but not after no data for an unsupported request", async t => {
  const { ask } = slowAdapter(t, [
    ["SEARCHING...\rNO DATA", 5000], [FOUND, 20000],
    ...FAILURES.flatMap(text => [[text, 500], [FOUND, 20000]]),
    ["NO DATA", 200], [FOUND, 20000],
    ["SEARCHING...\rNO DATA", 500], [FOUND, 20000],
    ["NO DATA", 200], [RPM, 20000],
  ]);
  assert.ok((await ask("0A")).error instanceof NoDataError);
  assert.equal((await ask("0100")).value?.length, 4, "no data is not the vehicle's first answer");
  for (const text of FAILURES) {
    assert.ok((await ask("010C")).message.endsWith(`: ${text}`));
    assert.equal((await ask("0100")).value?.length, 4, text);
  }
  // Every OBD-II vehicle answers 0101, so no data there means that it is gone.
  assert.ok((await ask("0101")).error instanceof NoDataError);
  assert.equal((await ask("0100")).value?.length, 4);
  // The adapter says that it is searching again.
  assert.ok((await ask("015C")).error instanceof NoDataError);
  assert.equal((await ask("0100")).value?.length, 4);
  assert.ok((await ask("015C")).error instanceof NoDataError);
  assert.match((await ask("010C", 8000)).message, /\(8000 ms\)/);
});

test("a search in vain is not repeated for the next requests, whatever the adapter calls the failure", async t => {
  for (const text of FAILURES) {
    await t.test(text, async t => {
      const { ask, pass } = slowAdapter(t, [[`SEARCHING...\r${text}`, 12000], [FOUND, 12000]]);
      assert.ok((await ask("010C")).message.endsWith(`: ${text}`));
      const refused = await ask("0105");
      assert.equal(refused.sent, false);
      assert.equal(refused.message, `Adapter error for "0105": ${text} (not sent: the adapter has just searched for the vehicle)`);
      pass(999);
      assert.equal((await ask("0105")).sent, false);
      pass(1);
      assert.equal((await ask("0100")).value?.length, 4);
    });
  }
});

test("a quick failure costs only its own value; failures that add up to more than one normal request stop the rest", async t => {
  const failed = ["UNABLE TO CONNECT", 3000];
  const { ask, pass } = slowAdapter(t, [failed, [RPM, 100], failed, failed, [RPM, 100], failed, failed, failed, failed, [RPM, 100]]);
  assert.match((await ask("0101")).message, /UNABLE TO CONNECT$/);
  assert.equal((await ask("010C")).value?.length, 2);
  for (let i = 0; i < 2; i++) assert.match((await ask("0101")).message, /UNABLE TO CONNECT$/);
  assert.equal((await ask("010C")).value?.length, 2, "an answer starts the count again");
  for (let i = 0; i < 3; i++) assert.match((await ask("0101")).message, /UNABLE TO CONNECT$/);
  assert.equal((await ask("010C")).sent, false);
  pass(1000);
  assert.match((await ask("0101")).message, /UNABLE TO CONNECT$/);
  assert.equal((await ask("010C")).value?.length, 2, "the pause starts the count again");
});

test("a search with 0100 in vain is not repeated for the next request, however short it was; another failure says less", async t => {
  const { ask, pass } = slowAdapter(t, [["SEARCHING...\rUNABLE TO CONNECT", 2600], ["CAN ERROR", 100], [RPM, 100]]);
  assert.match((await ask("0100")).message, /UNABLE TO CONNECT$/);
  assert.equal((await ask("0A")).sent, false);
  pass(1000);
  assert.match((await ask("0100")).message, /CAN ERROR$/);
  assert.equal((await ask("010C")).value?.length, 2);
});

test("a K-line that does not start the first time often starts the next time; after more than 8 seconds of that, the rest is not sent", async t => {
  const start = ["BUS INIT: ...ERROR", 2500];
  await t.test("the second time", async t => {
    const { ask } = slowAdapter(t, [start, [RPM, 100]]);
    assert.match((await ask("0100")).message, /BUS INIT: \.\.\.ERROR$/);
    assert.equal((await ask("010C")).value?.length, 2);
  });
  await t.test("not at all", async t => {
    const { ask } = slowAdapter(t, [start, start, start, start]);
    for (const cmd of ["0100", "0104", "0105", "0106"]) assert.equal((await ask(cmd)).sent, true, cmd);
    assert.equal((await ask("010C")).sent, false);
  });
});

test("a quick failure long after a search in vain costs only its own value", async t => {
  for (const [seconds, sent] of [[300, true], [6, true], [4, false]]) {
    await t.test(`${seconds} s later`, async t => {
      const { ask, pass } = slowAdapter(t, [["UNABLE TO CONNECT", 7000], ["BUS INIT: ...ERROR", 2000], [RPM, 100]]);
      await ask("0101");
      pass(seconds * 1000);
      assert.match((await ask("0101")).message, /BUS INIT: \.\.\.ERROR$/);
      assert.equal((await ask("010C")).sent, sent);
    });
  }
});

test("no data after one search may be an unsupported request; after a second search the rest is not sent", async t => {
  await t.test("the car was found", async t => {
    const { ask } = slowAdapter(t, [["SEARCHING...\rNO DATA", 12000], ["NO DATA", 200], [RPM, 100]]);
    for (const cmd of ["0A", "0902"]) assert.ok((await ask(cmd)).error instanceof NoDataError, cmd);
    assert.equal((await ask("010C")).value?.length, 2);
  });
  // Without "SEARCHING...", only the time shows that the adapter was searching.
  for (const text of ["SEARCHING...\rNO DATA", "SEARCHING...\r?", "SEARCHING...\rERROR", "NO DATA"]) {
    await t.test(JSON.stringify(text), async t => {
      const { ask } = slowAdapter(t, [[text, 12000], [text, 12000], [RPM, 100]]);
      assert.equal((await ask("010C")).sent, true);
      assert.equal((await ask("0105")).sent, true);
      assert.equal((await ask("010D")).sent, false);
    });
  }
  await t.test("short searches add up", async t => {
    const { ask } = slowAdapter(t, [["SEARCHING...\rNO DATA", 5000], ["searching...\rNO DATA", 5000], ["SEARCHING:\rNO DATA", 5000], [RPM, 100]]);
    for (const cmd of ["010C", "0105", "010D"]) assert.equal((await ask(cmd)).sent, true, cmd);
    assert.equal((await ask("0104")).sent, false);
  });
  await t.test("0101 needs no second search", async t => {
    const { ask } = slowAdapter(t, [["SEARCHING...\rNO DATA", 12000], [RPM, 100]]);
    assert.ok((await ask("0101")).error instanceof NoDataError);
    assert.equal((await ask("010C")).sent, false);
  });
});

test("reconnecting or initializing the adapter again ends the pause after a failed search", async t => {
  for (const again of ["reconnect", "close"]) {
    await t.test(again, async t => {
      const { elm, ask } = slowAdapter(t, [["UNABLE TO CONNECT", 12000], [FOUND, 12000]]);
      await ask("0101");
      assert.equal((await ask("0100")).sent, false);
      await elm[again]();
      assert.equal((await ask("0100")).value?.length, 4);
    });
  }
  await t.test("the time spent before does not count any more", async t => {
    const { elm, ask } = slowAdapter(t, [["UNABLE TO CONNECT", 6000], ["UNABLE TO CONNECT", 6000], [FOUND, 6000]]);
    await ask("0101");
    await elm.reconnect();
    await ask("0101");
    assert.equal((await ask("0100")).value?.length, 4);
  });
});

test("closing a serial transport after a failed open does not close the unopened port", async () => {
  let closeCalls = 0;
  const loader = async () => ({
    SerialPort: class {
      constructor(_options, callback) {
        queueMicrotask(() => callback(new Error("File not found")));
      }
      setEncoding() {}
      on() {}
      close(cb) {
        closeCalls++;
        cb?.();
      }
    },
  });
  const transport = new SerialTransport("COM9", 38400, loader);
  await assert.rejects(transport.open(), /Could not open serial:COM9/);
  await transport.close();
  assert.equal(closeCalls, 0);

  const withoutClose = new SerialTransport("/dev/ttyUSB0", 38400, failingSerialPort("No such file"));
  await assert.rejects(withoutClose.open(), /Could not open serial:\/dev\/ttyUSB0/);
  await withoutClose.close();
});

test("closing a serial transport while open is pending rejects open and closes a late-opened port", async () => {
  let openCallback;
  let closeCalls = 0;
  const loader = async () => ({
    SerialPort: class {
      constructor(_options, callback) {
        openCallback = callback;
      }
      setEncoding() {}
      on() {}
      close(cb) {
        closeCalls++;
        cb?.();
      }
    },
  });
  const transport = new SerialTransport("COM3", 38400, loader);
  const opening = transport.open();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(typeof openCallback, "function");

  await transport.close();
  assert.equal(closeCalls, 0);

  openCallback(null);
  await assert.rejects(opening, /closed/i);
  assert.equal(closeCalls, 1);
});
