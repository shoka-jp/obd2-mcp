// Simulated Bluetooth devices that behave like the library, @stoprocent/noble (lib/noble.js and
// lib/peripheral.js): the whole process shares one scan and one object per device. They do not show
// that a real adapter works.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';

export const ID = 'd2e2f3010203';

export class Characteristic extends EventEmitter {
  constructor(uuid, properties, device) { super(); Object.assign(this, { uuid, properties, device, writes: [], busy: false }); }
  subscribeAsync() {
    return this.device.whileConnected(async () => { if (!this.device.link) throw new Error('Not connected'); });
  }
  writeAsync(data, withoutResponse) {
    assert.equal(this.busy, false, 'writes never overlap');
    this.busy = true;
    return this.device.whileConnected(async () => {
      await new Promise(resolve => setImmediate(resolve));
      this.busy = false;
      if (!this.device.link || this.device.refuseWrites) throw new Error(this.device.refuseWrites ?? 'Not connected');
      this.writes.push({ text: data.toString('latin1'), withoutResponse });
      this.onWrite?.(data.toString('latin1'));
    });
  }
}

/**
 * An adapter that answers like an ELM327, splitting answers into small notifications.
 * `state` is what the library reports, `link` is the radio link itself. Behavior options:
 * - advertiseMs, connectMs, disconnectMs: how long each takes
 * - hang: connecting never ends; refuse: connecting fails with this text
 * - late: a cancelled attempt is completed all the same after connectMs (Windows)
 * - bluez: listed while connected, and the library trusts the state it saw in the last scan
 * - dropsOnDiscovery: the link breaks while the services are read
 */
export class Device extends EventEmitter {
  constructor({ id = ID, name = 'IOS-Vlink', service = '18f0', notify = '2af0', write = '2af1', notifyProperties = ['notify'], writeProperties = ['write'], serviceUuids = [], answer, ...behavior } = {}) {
    super();
    Object.assign(this, { id, advertisement: { localName: name, serviceUuids }, state: 'disconnected', link: false, calls: [], advertiseMs: 0, connectMs: 1, disconnectMs: 1 }, behavior);
    this.notifier = new Characteristic(notify, notify === write ? [...notifyProperties, ...writeProperties] : notifyProperties, this);
    this.writer = notify === write ? this.notifier : new Characteristic(write, writeProperties, this);
    this.services = [{ uuid: '180a', characteristics: [new Characteristic('2a29', ['read'], this)] }, { uuid: service, characteristics: [...new Set([this.notifier, this.writer])] }];
    let pending = '';
    this.writer.onWrite = text => {
      pending += text;
      if (!pending.endsWith('\r')) return;
      const command = pending.slice(0, -1);
      pending = '';
      const reply = (answer ?? (c => (c === 'ATZ' ? '\r\rELM327 v2.3\r\r>' : c === 'ATI' ? 'ELM327 v2.3\r\r>' : 'OK\r\r>')))(command);
      if (reply === null) return;
      for (let i = 0; i < reply.length; i += 5) this.notifier.emit('data', Buffer.from(reply.slice(i, i + 5), 'latin1'), true);
    };
  }
  connectAsync() {
    this.calls.push('connect');
    if (this.state === 'connected') return Promise.reject(new Error('Peripheral already connected'));
    return new Promise((resolve, reject) => {
      this.answered = error => (error ? reject(error) : resolve());
      if (this.state === 'connecting') return;
      this.state = 'connecting';
      if (this.hang) return;
      if (this.trusted) return this.finish('connected');
      this.attempt = setTimeout(() => {
        if (this.refuse) return this.finish('error', new Error(this.refuse));
        this.link = true;
        this.finish('connected');
      }, this.connectMs);
    });
  }
  /** The end of a connection attempt, also when nobody waits for it any more. */
  finish(state, error) {
    const answered = this.answered;
    this.answered = null;
    this.state = state;
    this.emit('connect', error);
    answered?.(error);
  }
  cancelConnect() {
    if (this.state !== 'connecting') return;
    this.calls.push('cancel');
    if (!this.late) clearTimeout(this.attempt);
    this.finish('disconnected', new Error('connection canceled!'));
  }
  /** As in the library, a second call takes the place of the first, which then never resolves. */
  disconnectAsync() {
    this.calls.push('disconnect');
    this.state = 'disconnecting';
    return new Promise(resolve => {
      this.disconnected = resolve;
      setTimeout(() => this.drop(), this.disconnectMs);
    });
  }
  /** The radio link ends. */
  drop() {
    if (!this.link) return;
    this.link = false;
    this.state = 'disconnected';
    this.emit('disconnect', 'unknown');
    this.emit('gone');
    this.disconnected?.();
  }
  /** A call that needs the link fails when it ends first. */
  whileConnected(operation) {
    return new Promise((resolve, reject) => {
      const gone = () => reject(new Error('Disconnected unknown'));
      this.once('gone', gone);
      operation().then(resolve, reject).finally(() => this.removeListener('gone', gone));
    });
  }
  discoverAllServicesAndCharacteristicsAsync() {
    return this.whileConnected(async () => {
      if (this.dropsOnDiscovery) { this.drop(); await new Promise(() => undefined); }
      return { services: this.services };
    });
  }
}

/** The library: one scan for everybody. A second start begins it again, and a stop ends it for all. */
export class Radio extends EventEmitter {
  constructor(devices = [], options = {}) {
    super();
    Object.assign(this, { devices, calls: [], state: 'poweredOn', scanning: null, startMs: 0 }, options);
  }
  async waitForPoweredOnAsync() {}
  startScanningAsync() {
    this.calls.push('start');
    return new Promise(resolve => setTimeout(() => {
      clearInterval(this.scanning);
      const reported = new Set();
      const begun = Date.now();
      this.scanning = setInterval(() => {
        for (const device of this.devices) {
          if (reported.has(device) || Date.now() - begun < device.advertiseMs || (device.link && !device.bluez && !device.advertisesWhileConnected)) continue;
          reported.add(device);
          device.trusted = device.bluez && device.link;
          this.emit('discover', device);
        }
      }, 5).unref();
      resolve();
    }, this.startMs));
  }
  /** Without effect while the scan is still starting, as with BlueZ. */
  async stopScanningAsync() {
    this.calls.push('stop');
    clearInterval(this.scanning);
    this.scanning = null;
  }
}

/** Node.js options that make this file the Bluetooth library of a server started by a test. */
export const asLibrary = ['--import', `data:text/javascript,${encodeURIComponent(
  `import { registerHooks } from 'node:module'; registerHooks({ resolve: (name, context, next) => name === '@stoprocent/noble' ? { url: ${JSON.stringify(import.meta.url)}, shortCircuit: true } : next(name, context) });`
)}`];
const library = new Radio([new Device()]);
library.waitForPoweredOnAsync = async () => {
  library.running ??= setInterval(() => undefined, 1000); // the real one keeps the process running, too
  console.log('noble warning: adapter state unauthorized, please run as root or with sudo');
};
library.devices[0].on('disconnect', () => console.log('fake adapter: link closed'));
export default library;
