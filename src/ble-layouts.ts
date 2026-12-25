/**
 * Serial-over-BLE layouts used by common ELM327-compatible adapters. Only these
 * are written to; an unknown device is disconnected without sending anything.
 */
export const PROFILES = [
  { service: "18f0", notify: "2af0", write: "2af1" }, // for example Vgate adapters named IOS-Vlink
  { service: "fff0", notify: "fff1", write: "fff2" },
  { service: "ffe0", notify: "ffe1", write: "ffe1" },
  { service: "6e400001b5a3f393e0a9e50e24dcca9e", notify: "6e400003b5a3f393e0a9e50e24dcca9e", write: "6e400002b5a3f393e0a9e50e24dcca9e" }, // Nordic UART
] as const;

export function shortUuid(uuid: string): string {
  const value = uuid.toLowerCase().replace(/-/g, "");
  return /^0000([0-9a-f]{4})00001000800000805f9b34fb$/.exec(value)?.[1] ?? value;
}

/** What noble and Web Bluetooth have in common, once the properties are a list of names. */
export interface Described { uuid: string; properties: string[] }
export interface Link<C> { notify: C; write: C; withoutResponse: boolean }

export function selectBleLink<C extends Described>(services: Array<{ uuid: string; characteristics: C[] | null }>): Link<C> | undefined {
  for (const profile of PROFILES) {
    for (const service of services) {
      if (shortUuid(service.uuid) !== profile.service) continue;
      const find = (uuid: string) => service.characteristics?.find(c => shortUuid(c.uuid) === uuid);
      const notify = find(profile.notify);
      const write = find(profile.write);
      if (!notify || !write) continue;
      if (!notify.properties.includes("notify") && !notify.properties.includes("indicate")) continue;
      const withResponse = write.properties.includes("write");
      if (!withResponse && !write.properties.includes("writeWithoutResponse")) continue;
      return { notify, write, withoutResponse: !withResponse };
    }
  }
  return undefined;
}

/** The services of the layouts in full, as a page has to name them before it may see them. */
export const BLE_SERVICES = PROFILES.map(({ service }) => (service.length === 4 ? `0000${service}-0000-1000-8000-00805f9b34fb` : service.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5")));
