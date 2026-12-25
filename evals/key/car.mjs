// The simulated cars: what a control module answers to each request, in hex as the car sends it. The adapter in between, with its lines,
// addresses and headers, is the one of the tests.
import { carWith, codeBytes, hex, says } from '../../test/car-fakes.mjs';

/** A number in two bytes, for example a distance in km. */
export const two = n => hex([n >> 8, n & 255]);

/** Answers of a mode by request: the bytes, a function that gives them, or undefined: the car lists such a value, but gives no answer. */
const answers = (mode, by) => Object.fromEntries(Object.entries(by).filter(([, value]) => value)
  .map(([id, value]) => [`0${mode}${id}`, () => `4${mode}${id}${typeof value === 'function' ? value() : value}`]));
/** The lists of a mode (0100, 0120 ...): one bit for each request that the module knows, the last one for the next list. */
function lists(mode, ids) {
  const known = ids.map(id => parseInt(id, 16));
  const by = {};
  for (let from = 0; from < Math.max(...known); from += 32) {
    const isKnown = i => known.includes(from + i) || (i === 32 && Math.max(...known) > from + 32);
    const bits = Array.from({ length: 32 }, (_, i) => (isKnown(i + 1) ? 1 : 0)).join('');
    by[hex([from])] = parseInt(bits, 2).toString(16).toUpperCase().padStart(8, '0');
  }
  return answers(mode, by);
}

export const live = pids => answers(1, pids);
/** A control module. `pids`: live values. `freeze`: [code, values]. `tests`: its self-tests (Mode 06). `number`: a chassis number. `codes`: see `says`. */
export function controlModule({ pids, freeze: [code, values] = ['P0000', {}], tests = {}, number, ...codes }) {
  const module = { ...says(codes), ...lists(1, ['01', ...Object.keys(pids)]), ...live(pids), '020200': `420200${codeBytes([code])}` };
  for (const [pid, value] of Object.entries(values)) module[`02${pid}00`] = `42${pid}00${value}`;
  for (const [id, results] of Object.entries(tests)) module[`06${id}`] = `46${results.map(result => id + result).join('')}`;
  if (Object.keys(tests).length) Object.assign(module, lists(6, Object.keys(tests)));
  if (number) Object.assign(module, lists(9, ['02']), { '0902': `490201${Buffer.from(number).toString('hex').toUpperCase().padStart(34, '0')}` });
  return module;
}
/** The module confirms the clearing of its codes, and from then on answers like `after`. */
export const clears = (module, after) => Object.assign(module, { '04': () => { Object.assign(module, after); return '44'; } });

/** `modules` by address. `volts`: what the adapter measures at the plug. `off`: the car is switched off. `damage`: what gets lost on the way. */
export const car = (modules, more = {}) => ({ modules, volts: '14.0', off: false, ...more });
/** The adapter in the car, at one of the owner's ports. */
export function adapterAt(connection, vehicle) {
  const adapter = carWith(vehicle.modules, { damage: vehicle.damage });
  const { sendRaw } = adapter;
  return Object.assign(adapter, {
    describe: () => `${connection}@38400`,
    sendRaw: async command => {
      if (command === 'ATRV') return `${vehicle.volts}V\r`;
      return vehicle.off && !command.startsWith('AT') ? 'SEARCHING...\rUNABLE TO CONNECT\r\r' : sendRaw(command);
    },
  });
}
