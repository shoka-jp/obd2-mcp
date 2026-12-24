// Simulated cars at the level of the adapter's answers, for tests in which control modules, headers or damaged lines matter.
// evals/ uses them, too, and is not part of npm test: after a change here, run node evals/key/check.mjs.

export const hex = bytes => bytes.map(byte => byte.toString(16).toUpperCase().padStart(2, '0')).join('');
export const bytesOf = text => text.match(/../g).map(byte => parseInt(byte, 16));

/** One message as the adapter prints it: CAN addresses have three or eight digits, those of the older protocols two. */
export function printed(address, message, headers) {
  const bytes = bytesOf(message);
  if (address.length === 2) {
    const line = `486B${address}${message}`;
    return [headers ? line + hex([bytesOf(line).reduce((sum, byte) => (sum + byte) & 0xff)]) : message]; // three header bytes and a checksum byte
  }
  const frames = bytes.length <= 7 ? [[bytes.length, ...bytes]] : [[0x10, bytes.length, ...bytes.slice(0, 6)]];
  for (let i = 6; bytes.length > 7 && i < bytes.length; i += 7) frames.push([0x20 | frames.length, ...bytes.slice(i, i + 7)]);
  const full = frames.map(frame => [...frame, ...Array(8 - frame.length).fill(0xaa)]);
  if (headers) return full.map(frame => address + hex(frame));
  if (bytes.length <= 7) return [message];
  return [hex([bytes.length]).padStart(3, '0'), ...full.map((frame, i) => `${i}:${hex(frame.slice(i ? 1 : 2))}`)];
}

/**
 * An adapter on such a car. `modules` maps an address to its answers by request: the bytes of the message, or a list
 * of messages. A function gets the number of the read and can return null (silent) or { raw } (lines as they arrived).
 * `damage` gets every answer of the car and returns what arrives of it.
 */
export function carWith(modules, { ignoresHeaders = false, reversed = () => false, damage = text => text } = {}) {
  const car = {
    sent: [], headers: false, reads: {}, modules, waits: [], sleep: async ms => { car.waits.push(ms); },
    describe: () => 'tcp:192.168.0.10:35000', open: async () => {}, close: async () => {},
    sendRaw: async command => {
      car.sent.push(command);
      if (command === 'ATZ') { car.headers = false; return 'ELM327 v1.5\r'; }
      if (/^ATH[01]$/.test(command)) { car.headers = command === 'ATH1' && !ignoresHeaders; return 'OK\r'; }
      if (command === 'ATDPN') return `A${Object.keys(modules)[0].length === 2 ? 3 : Object.keys(modules)[0].length === 3 ? 6 : 7}\r`;
      if (command === 'ATI') return 'ELM327 v1.5\r';
      if (command.startsWith('AT')) return 'OK\r';
      const read = car.reads[command] = (car.reads[command] ?? 0) + 1;
      const rows = Object.entries(modules).map(([address, answers]) => {
        const answer = typeof answers[command] === 'function' ? answers[command](read, car.headers) : answers[command];
        return answer?.raw ?? [answer ?? []].flat().flatMap(message => printed(address, message, car.headers));
      });
      if (reversed(command, read)) rows.reverse();
      // Frames of several modules reach the adapter mixed.
      const lines = Array.from({ length: Math.max(...rows.map(row => row.length)) }, (_, i) => rows.flatMap(row => row[i] ?? [])).flat();
      return damage(`${lines.length ? lines.join('\r') : 'NO DATA'}\r\r`, command);
    },
  };
  return car;
}

export const codeBytes = codes => codes.map(code => hex([('PCBU'.indexOf(code[0]) << 6) | parseInt(code.slice(1, 3), 16), parseInt(code.slice(3), 16)])).join('');
/** What a module says about its codes. On CAN a list begins with its length; on the older protocols it is lines of three codes. */
export const listOf = (mode, codes, can) => can ? `${mode}${hex([codes.length])}${codeBytes(codes)}` : Array.from({ length: Math.ceil(codes.length / 3) || 1 }, (_, i) => `${mode}${codeBytes(codes.slice(i * 3, i * 3 + 3))}`.padEnd(14, '0'));
export const says = ({ stored = [], pending = [], permanent, light = stored.length > 0, monitors = '076504', can = true, ...more }) => ({
  '0101': `4101${hex([(light ? 0x80 : 0) | stored.length])}${monitors}`,
  '03': listOf('43', stored, can), '07': listOf('47', pending, can), ...(permanent ? { '0A': listOf('4A', permanent, can) } : {}), ...more,
});
export const ENGINE = { '0100': '4100981B8011', '010C': '410C0BB8', '0105': '41057B', '010D': '410D00', '0902': `490201${Buffer.from('1HGFC2F56GA000042').toString('hex').toUpperCase()}` }; // fictional VIN
export const GEARBOX = { '0100': '410008080000', '0105': '410550', '010D': '410D05' };
