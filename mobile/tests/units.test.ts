import assert from 'node:assert/strict';
import test from 'node:test';
import { displayValue as serverDisplayValue } from '../../src/units';
import { buyerQuestions } from '../src/components/buyerText';
import { PhoneSession } from '../src/core/session';
import { DemoTransport } from '../src/core/transport';
import { displayValue, formatValue, pickUnits } from '../src/core/units';

// The app writes "°C" where the server writes "degC"; the other unit names are the same.
const SERVER_UNITS = { '°C': 'degC', 'km/h': 'km/h', km: 'km' } as const;
const SERVER_IMPERIAL = { '°C': 'degF', 'km/h': 'mph', km: 'mi' } as const;
const SHOWN_IMPERIAL = { '°C': '°F', 'km/h': 'mph', km: 'mi' } as const;
// Every value the one- and two-byte readings can hold: -40 to 215 °C, 0 to 255 km/h, 0 to 65,535 km.
const RANGES = { '°C': [-40, 215], 'km/h': [0, 255], km: [0, 65535] } as const;

test('miles, mph and °F are converted exactly as the server converts them, for every value a vehicle can report', () => {
  for (const unit of ['°C', 'km/h', 'km'] as const) {
    const [low, high] = RANGES[unit];
    for (let value = low; value <= high; value++) {
      const server = serverDisplayValue(value, SERVER_UNITS[unit], 'imperial');
      assert.equal(server.unit, SERVER_IMPERIAL[unit]);
      assert.deepEqual(displayValue(value, unit, 'imperial'), { value: server.value, unit: SHOWN_IMPERIAL[unit] }, `${value} ${unit}`);
      assert.deepEqual(displayValue(value, unit, 'metric'), { value, unit });
    }
  }
});

test('rpm, percent, volts and counts are never converted', () => {
  for (const unit of ['rpm', '%', 'V', '回', '']) {
    assert.deepEqual(displayValue(2210, unit, 'imperial'), { value: 2210, unit });
  }
  assert.equal(formatValue(18, '', 'imperial'), '18');
});

test('a converted value is shown with at most one decimal and its own unit', () => {
  const plain = (text: string) => text.replace(/[^\d.\-a-z°/ ]/gi, '');
  assert.equal(plain(formatValue(350, 'km', 'imperial')), '217.5 mi');
  assert.equal(plain(formatValue(128, 'km', 'imperial')), '79.5 mi');
  assert.equal(plain(formatValue(30, '°C', 'imperial')), '86 °F');
  assert.equal(plain(formatValue(-40, '°C', 'imperial')), '-40 °F');
  assert.equal(plain(formatValue(100, 'km/h', 'imperial')), '62.1 mph');
  assert.equal(plain(formatValue(0, 'km/h', 'imperial')), '0 mph');
  assert.equal(formatValue(350, 'km', 'metric'), `${(350).toLocaleString()} km`);
});

test('the app starts in miles and °F only for a device set to the United States', () => {
  for (const locale of ['en-US', 'en_US', 'es-US', 'en-us', 'en-Latn-US', 'en-US-u-hc-h12']) assert.equal(pickUnits(locale), 'imperial');
  for (const locale of ['en', 'en-GB', 'ja-JP', 'es-ES', 'en-AU', 'us', 'en-USA', '', undefined, null, 42]) assert.equal(pickUnits(locale), 'metric');
});

test('the used-car questions give distances in the chosen units and stay metric by default', async () => {
  const session = new PhoneSession(new DemoTransport('warning'), true);
  await session.connect();
  const result = await session.read();
  await session.close();
  const miles = buyerQuestions(result, 'en', 'imperial');
  assert(miles.some(line => line.includes('79.5 mi driven with the warning light on')));
  assert(miles.some(line => line.includes('18 warm-ups and 217.5 mi')));
  assert(!miles.some(line => / km\b/.test(line)));
  assert(buyerQuestions(result, 'ja', 'imperial').some(line => line.includes('暖機 18 回・走行 217.5 mi')));
  assert.deepEqual(buyerQuestions(result, 'en'), buyerQuestions(result, 'en', 'metric'));
  assert(buyerQuestions(result, 'en').some(line => line.includes('18 warm-ups and 350 km')));
});
