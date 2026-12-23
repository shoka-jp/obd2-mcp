// The Bluetooth library of a server that a test starts with: node --import <this file> dist/index.js
import { registerHooks } from 'node:module';
import { Device, Radio } from './ble-fakes.mjs';

registerHooks({ resolve: (name, context, next) => (name === '@stoprocent/noble' ? { url: import.meta.url, shortCircuit: true } : next(name, context)) });

const library = new Radio([new Device(), new Device({ id: '000000000002', name: 'OBDII', answer: () => null })]); // the second never answers
library.waitForPoweredOnAsync = async () => {
  library.running ??= setInterval(() => undefined, 1000); // the real one keeps the process running, too
  console.log('noble warning: adapter state unauthorized, please run as root or with sudo');
};
for (const device of library.devices) for (const event of ['connect', 'disconnect']) device.on(event, () => console.log(`fake ${device.id}: ${event}`));
export default library;
