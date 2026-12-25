// Made-up devices for the browser interfaces Web Serial and Web Bluetooth, as strict as the browser: they refuse what it refuses, with its words.
// `answer(command)` gives the text of the adapter without its prompt, or null for silence. Without Node.js, so that a page can use them, too.
const wait = ms => new Promise(done => setTimeout(done, ms));
const problem = (name, message) => new DOMException(message, name);
const pieces = (text, size) => { const bytes = new TextEncoder().encode(`${text}\r>`); return Array.from({ length: Math.ceil(bytes.length / size) }, (_, i) => bytes.slice(i * size, (i + 1) * size)); };

/** What both kinds have in common: characters come in, commands are answered. */
class Adapter {
  sent = []; line = '';
  constructor({ answer, piece, ms = 0, loseAfter = Infinity, dropFirst = 0 }, say, lose) { Object.assign(this, { answer, piece, ms, loseAfter, dropFirst, say, lose }); }
  receive(text) {
    for (const character of text) {
      if (character !== '\r') { this.line += character; continue; }
      const command = this.line;
      this.line = '';
      this.sent.push(command);
      if (this.sent.length > this.loseAfter) { this.lose(); throw problem('NetworkError', 'The device has been lost.'); }
      if (this.dropFirst-- > 0) continue;
      void this.reply(command);
    }
  }
  async reply(command) {
    const text = await this.answer(command);
    if (text === null) return;
    for (const piece of pieces(text, this.piece)) {
      if (this.ms) await wait(this.ms);
      this.say(piece);
    }
  }
}

/** `hangs`: open() does not come back until let(). `wrongSpeed`: what the port hears when `baudRate` is not that of the adapter. */
export class FakeSerialPort {
  readable = null; writable = null; opened = []; closed = 0; state = 'closed';
  constructor({ baudRate, info = {}, wrongSpeed = 'silent', hangs = false, busy = false, ...adapter }) {
    Object.assign(this, { baud: baudRate, info, wrongSpeed, hangs, busy });
    this.adapter = new Adapter({ piece: 1000, ...adapter }, bytes => { if (this.state === 'open') this.out.enqueue(bytes); }, () => this.lose());
  }
  get sent() { return this.adapter.sent; }
  getInfo() { return this.info; }
  async open({ baudRate, bufferSize = 255 }) {
    if (this.state === 'opening') throw problem('InvalidStateError', 'A call to open() is already in progress.');
    if (this.state === 'open' || this.state === 'closing') throw problem('InvalidStateError', 'The port is already open.');
    this.opened.push(baudRate);
    if (this.busy || this.gone) throw problem('NetworkError', 'Failed to open serial port.');
    this.state = 'opening';
    if (this.hangs) await new Promise(done => { this.let = done; });
    Object.assign(this, { state: 'open', bufferSize });
    this.renew();
    this.writable = new WritableStream({ write: async bytes => {
      if (!(bytes instanceof Uint8Array)) throw new TypeError('The provided value is not of type BufferSource');
      if (this.baud === undefined || baudRate === this.baud) return this.adapter.receive(new TextDecoder('latin1').decode(bytes));
      if (this.wrongSpeed !== 'framing') return;
      const { out } = this;
      this.renew(); // the stream is over, the port is not
      out.error(problem('FramingError', 'A framing error was detected.'));
    } });
  }
  renew() { this.readable = new ReadableStream({ start: out => { this.out = out; } }, { highWaterMark: 0 }); }
  lose() {
    const { out } = this;
    Object.assign(this, { gone: true, readable: null, writable: null });
    out.error(problem('NetworkError', 'The device has been lost.'));
  }
  async close() {
    if (this.gone) { this.state = 'closed'; return; }
    if (this.state !== 'open') throw problem('InvalidStateError', this.state === 'closing' ? 'A call to close() is already in progress.' : 'The port is already closed.');
    if (this.readable.locked || this.writable.locked) throw new TypeError('Cannot cancel a locked stream');
    this.state = 'closing';
    for (let i = 0; i < 200; i++) await null; // it takes a moment
    Object.assign(this, { readable: null, writable: null, state: 'closed' });
    this.closed++;
  }
}

const full = uuid => (uuid.length === 4 ? `0000${uuid}-0000-1000-8000-00805f9b34fb` : uuid);

/** `fails`: so many attempts to connect end with an error. `drops`: so many connections are lost as soon as they are there. `hangs`: they do not end. `layout`: service, notify, write; null for a device without any service that the page may see. */
export class FakeBluetoothDevice extends EventTarget {
  name = 'IOS-Vlink'; connects = 0; longest = 0; hidden = 0;
  constructor({ fails = 0, drops = 0, hangs = false, layout = ['18f0', '2af0', '2af1'], withoutResponse = false, ...adapter }) {
    super();
    Object.assign(this, { fails, drops, hangs, layout, withoutResponse });
    this.adapter = new Adapter({ piece: 20, ...adapter }, bytes => this.notify(bytes), () => this.drop());
    this.gatt = { connected: false, connect: () => this.connect(), disconnect: () => { this.cancel?.(problem('AbortError', 'Connection already in progress')); this.gatt.connected = false; } };
  }
  get sent() { return this.adapter.sent; }
  /** One operation at a time, and only while connected. */
  async operation(work = () => undefined) {
    if (!this.gatt.connected) throw problem('NetworkError', 'GATT Server is disconnected. Cannot perform GATT operations. (Re)connect first with `device.gatt.connect`.');
    if (this.occupied) throw problem('NetworkError', 'GATT operation already in progress.');
    this.occupied = true;
    try {
      await wait(0);
      if (!this.gatt.connected) throw problem('NetworkError', 'GATT operation failed for unknown reason.');
      return work();
    } finally { this.occupied = false; }
  }
  async connect() {
    this.connects++;
    if (this.hangs) await new Promise((_, stop) => { this.cancel = stop; });
    await wait(0);
    if (this.connects <= this.fails) throw problem('NetworkError', 'Connection attempt failed.');
    this.gatt.connected = true;
    this.ours = this.layout ? this.characteristics() : []; // new ones with every connection
    return { getPrimaryServices: () => this.operation(() => {
      if (!this.layout) throw problem('NotFoundError', 'No Services found in device.');
      return [{ uuid: full(this.layout[0]), getCharacteristics: () => this.operation(() => this.ours) }];
    }) };
  }
  characteristics() {
    const [, notify, write] = this.layout;
    const of = (uuid, properties) => Object.assign(new EventTarget(), {
      uuid: full(uuid), properties: { notify: false, write: false, writeWithoutResponse: false, ...properties }, value: null,
      startNotifications: () => this.operation(() => { this.told = this.ours[0]; if (this.drops-- > 0) this.drop(); }),
      writeValueWithResponse: bytes => this.write(bytes, 'write', properties), writeValueWithoutResponse: bytes => this.write(bytes, 'writeWithoutResponse', properties),
    });
    const writes = this.withoutResponse ? { writeWithoutResponse: true } : { write: true };
    return notify === write ? [of(notify, { notify: true, ...writes })] : [of(notify, { notify: true }), of(write, writes)];
  }
  write(bytes, how, properties) {
    this.longest = Math.max(this.longest, bytes.length);
    return this.operation(() => {
      if (!properties[how]) throw problem('NotSupportedError', 'GATT operation not permitted.');
      this.adapter.receive(new TextDecoder('latin1').decode(bytes));
    });
  }
  notify(bytes) {
    if (!this.gatt.connected || !this.told) return;
    this.told.value = new DataView(bytes.buffer);
    this.told.dispatchEvent(new Event('characteristicvaluechanged'));
  }
  /** The link breaks: the ignition of a car that cuts the power of the socket, or somebody who walks away with the phone. */
  drop() {
    this.gatt.connected = false;
    this.dispatchEvent(new Event('gattserverdisconnected'));
  }
}
