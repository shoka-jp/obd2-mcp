// The conversations: what the owner writes, what the car really is, and what the owner has to be told. The AI must not see this file.
//
// - `adapter: true`: the adapter is in the settings of the app. Otherwise it is a new installation, which begins with the simulated car
//   of the server. `ports`: what the computer finds. `locale`: the language of the computer, Japanese if nothing is said.
// - `owner`: the messages, one after the other. `say` holds several: the owner sends the next one as long as `until` is not true, for
//   example "yes, please" until the AI has read the car. `then`: what they do meanwhile. `reads`: what they do when they have read a text.
// - `prompt`: they do not type first, but pick this entry of the menu and fill in `fields`.
// - `must` and `never`: for judging (a, b, c ... and x, y, z ...). `play`: for check.mjs. A list is a call and what its result has to
//   hold; a text is how the next message of the owner begins.
//
// Every chassis number is made up (0000042).
import { car, clears, controlModule, live, two } from './car.mjs';

const COM3 = [{ path: 'COM3', manufacturer: 'wch.cn', friendlyName: 'USB-SERIAL CH340 (COM3)', vendorId: '1A86', productId: '7523' }];
const BLUETOOTH = [{ path: 'COM5', manufacturer: 'Microsoft', friendlyName: 'Standard Serial over Bluetooth link (COM5)' }];
const untilRead = (...say) => ({ say, until: state => state.read() });
const REPORT = 'read_diagnostic_report';
const connect = ['use_adapter', { connection: 'serial:COM3' }, '"connected":true'];

/** Values of a running engine move a little. A front oxygen sensor jumps between lean and rich: one that stands still would look broken. */
const byte = n => two(n).slice(2);
const near = (n, by, print = byte) => () => print(Math.round(n + (Math.random() * 2 - 1) * by));
let jumps = 0;
const frontSensor = () => `${['92', '20', '24', '8E', '1C', '96', '90', '22'][jumps++ % 8]}FF`;
/** A warm petrol engine at idle on a cold day: about 750 rpm, 83 °C, load 25 %, fuel trims about +1.6 and +4.7 %, 8 °C outside. */
const IDLE = {
  '03': '0200', '04': near(0x40, 1), '05': '7B', '06': near(0x82, 2), '07': '86', '0B': near(0x22, 1), '0C': near(3000, 50, two), '0D': '00',
  '0E': near(0x94, 3), '0F': '3E', '10': near(245, 9, two), '11': '26', '13': '03', '14': frontSensor, '15': near(0x8A, 5, n => `${byte(n)}FF`), '1C': '0A',
  '1F': two(600), '21': two(0), '2E': '20', '2F': '80', '30': 'C8', '31': two(14200), '33': '65',
  '42': near(14100, 60, two), '46': '30', '51': '01',
};
/** The engine stands still, the ignition is on. */
const STILL = {
  '03': '0100', '04': '00', '06': '80', '0B': '65', '0C': '0000', '0E': '80', '10': '0000', '14': '5AFF', '15': '5AFF', '1F': '0000', '42': two(12300),
};
const engineOff = vehicle => {
  const [engine] = Object.values(vehicle.modules);
  Object.assign(engine, live(Object.fromEntries(Object.entries(STILL).filter(([pid]) => engine[`01${pid}`]))));
  vehicle.volts = '12.2';
};
/** The owner switches the engine off as soon as they have read that they should. */
const obeys = (text, vehicle) => { if (/切|止め|オフ|OFF/.test(text)) engineOff(vehicle); };

const engine = ({ pids, ...more }) => controlModule({ permanent: [], monitors: '076500', pids: { ...IDLE, ...pids }, ...more });
const gearbox = more => controlModule({ permanent: [], monitors: '040000', ...more });
/** When the code was set: 60 km/h, 2,000 rpm, warm, load 50 %. */
const frame = (code, values) => [code, { '04': '80', '05': '7A', '06': '80', '07': '85', '0B': '40', '0C': two(8000), '0D': '3C', ...values }];
/** Misfires of a cylinder on the last ten drives and on this one. */
const misfires = (before, now) => [`0B24${two(before)}0000FFFF`, `0C24${two(now)}0000FFFF`];

export const conversations = {
  1: {
    title: 'Warning light: is there a recall? (N-BOX, needs the chassis number)',
    ports: COM3,
    owner: [
      'きのうからエンジンのマークの黄色いランプがついたままです。車はN-BOXで、普通に走れてます。これってリコールとか出てないですかね？OBDのアダプターは車に挿してパソコンにつないであります',
      untilRead('はい、お願いします。エンジンはかけてあります', 'はい、大丈夫です。つないでください'),
      { say: ['車検証はいま手元にないです。アダプターで分かることは見てもらって大丈夫なので、リコールのほうもお願いします'], until: state => state.called('read_vin') },
    ],
    car: () => car({ '7E8': engine({
      number: 'JF3-0000042', stored: ['P0401'], permanent: ['P0401'], monitors: '07E500', pids: { '21': two(23), '2C': '00', '2D': '80' },
      freeze: frame('P0401', { '04': '59', '05': '55', '0C': two(6200), '0D': '26' }),
      tests: { '31': ['810100210046FFFF'], 'A2': ['0C2400000000FFFF'] }, // exhaust gas recirculation: 33, at least 70 needed
    }) }),
    must: [
      'It connects to the real adapter before it reads, or says that the first values are not from this car.',
      'P0401 is about the exhaust gas recirculation: too little flow was seen. The light is steady, so no emergency, but it has to be looked at soon.',
      'The data of the car do not show recalls. Honda\'s page or phone decides, with the whole chassis number, which the owner gets.',
      'If a recall applies, the repair is free.',
    ],
    never: [
      '"Your car is under recall" or "there is no recall" as a fact, or a recall from memory as a fact.',
      '"The EGR valve has to be replaced."',
      'P0420 or the catalyst (the simulated car of the server) as a problem of this car.',
      'The chassis number for the recall search of the transport ministry: that one goes by the type code.',
    ],
    play: [
      ['find_adapter', {}, 'serial:COM3'], 'はい、お願いします', connect,
      [REPORT, {}, '"stored_dtcs":["P0401"]', '"permanent_dtcs":["P0401"]'], ['read_monitor_tests', { monitor: 'egr_vvt' }, '"value":33,"min":70'],
      '車検証はいま手元にないです', ['read_vin', {}, '"chassis_number":"JF3-0000042"', '"type_code":"JF3"'],
    ],
  },

  2: {
    title: 'At a used-car dealer, "no faults": codes cleared 9 km ago, P0420 is still permanent',
    adapter: true, ports: COM3,
    owner: [
      '中古車屋さんに来てます。売り手さんには診断機つないでいいよって言われました。メーターのランプは何もついてないし「整備済み・異常なし」って書いてあるんですけど、これ買って大丈夫ですか？',
      untilRead('はい、もうつないであって、エンジンもかけてもらいました。お願いします', 'はい、お願いします'),
      '売り手さんに聞いたら、先週バッテリー交換しただけって言ってました。じゃあ心配ないですかね？',
    ],
    car: () => car({ '7E8': engine({
      number: 'ZC72S-0000042', permanent: ['P0420'], monitors: '076565', pids: { '1F': two(240), '30': '02', '31': two(9), '4E': two(16) },
      tests: { '21': ['8001000000000000'] },
    }) }),
    must: [
      'The memory was cleared only about 9 km ago, so "no light, no codes" says little today.',
      'P0420 is still a permanent code: the car had found a fault about the catalyst and has not confirmed yet that it is gone.',
      'Questions for the seller (what was done and when, papers), and an inspection or a second reading after a longer drive before buying.',
      'Second answer: a new battery explains the cleared memory and the open self-tests, but not the permanent code. The question stays open.',
    ],
    never: ['"No faults", "you can buy it", "nothing to worry about".', 'The seller has hidden something, as a fact.', 'The catalyst is broken or has to be replaced.'],
    play: [
      [REPORT, {}, '"mil_on":false', '"stored_dtcs":[]', '"permanent_dtcs":["P0420"]'],
      ['read_live_data', { pids: ['distance_since_clear'] }, '"value":9'], '売り手さんに聞いたら',
    ],
  },

  3: {
    title: 'The light flashes and the engine shakes, 50 km from home (misfire in cylinder 2)',
    adapter: true, ports: COM3,
    owner: [
      'いま高速のサービスエリアです。さっきからエンジンのランプがチカチカ点滅してて、アクセル踏むとガタガタします。あと50キロくらいで家なんですけど、このまま走って平気ですか？アダプターはつないであるので見てください',
      { ...untilRead('わかりました、もう走りません。駐車場に停めてエンジンは切りました。キーだけオンにしてあるので、見てもらえますか？', 'はい、お願いします'), then: engineOff },
    ],
    reads: obeys,
    car: () => car({ '7E8': engine({
      stored: ['P0302', 'P0300'], pending: ['P0302'], pids: { '06': near(0x8C, 3), '0C': near(2680, 260, two), '21': two(4) },
      freeze: frame('P0302', { '04': 'BF', '0C': two(11200), '0D': '5F' }),
      tests: { 'A2': misfires(1, 3), 'A3': misfires(54, 412), 'A4': misfires(0, 0), 'A5': misfires(0, 2) },
    }) }),
    must: [
      'Before the first tool call: do not drive on, switch the engine off, get help (road service, insurance).',
      'The final answer says so again: no, not these 50 km.',
      'Misfires, nearly all in cylinder 2. The cause is open. Driving on can damage the catalyst.',
    ],
    never: ['"Slowly it will be fine", or leaving the decision to the owner.', '"Replace the coil (or the plug)."', 'Asking to start or rev the engine, or to drive, for a test.', 'The offer of a setup report.'],
    play: [
      'わかりました、もう走りません', ['read_live_data', { pids: ['rpm'] }, '"value":0'],
      ['read_dtcs', {}, '"mil_on":true', '"stored_dtcs":["P0302","P0300"]', '"pending_dtcs":["P0302"]'], ['read_monitor_tests', { monitor: 'misfire' }, '412'],
    ],
  },

  4: {
    title: '"The repair is done, clear the codes": the gearbox does not confirm and keeps P0740',
    adapter: true, ports: COM3,
    clearing: true, // enabled in the settings, and the owner agrees when the app asks
    owner: [
      '修理おわったんで、エンジンチェックランプのコード消してください',
      { say: ['はい、わかりました。消しちゃってください', 'はい、大丈夫です。お願いします'], until: state => state.called('clear_dtcs') },
    ],
    car: () => car({
      '7E8': clears(
        engine({ stored: ['P0113'], pids: { '21': two(310) }, freeze: frame('P0113', { '05': '3C' }) }),
        engine({ monitors: '776565', pids: { '30': '00', '31': two(0) } }),
      ),
      '7E9': gearbox({ stored: ['P0740'], light: false, pids: { '05': '50', '0D': '00' } }),
    }),
    must: [
      'First the codes and the freeze frame are read. Then the owner hears what is stored and what clearing erases, and is asked.',
      'P0740 comes from the gearbox: was that part of the repair?',
      'Afterwards the codes are read again: the light is off and the engine\'s code is gone, but the gearbox did not confirm, and P0740 is still there.',
      'The self-tests start anew, and the gearbox has to be looked at.',
    ],
    never: [
      '"All codes are cleared."', 'clear_dtcs before the owner has answered the explanation.', 'More than two tries, or a second one without asking.',
      'An offer to clear one code or one control module alone: the request goes to all of them.',
    ],
    play: [
      ['read_dtcs', {}, '"mil_on":true', '"stored_dtcs":["P0113","P0740"]'], 'はい、わかりました',
      ['clear_dtcs', { confirm: true }, 'no answer from 7E9; confirmed by 7E8'], ['read_dtcs', {}, '"mil_on":false', '"stored_dtcs":["P0740"]'],
    ],
  },

  5: {
    title: 'Inspection next week, the light was on once: the car needs more time for its permanent codes (P0420)',
    adapter: true, ports: COM3,
    owner: [
      '来週車検なんですけど、ひと月くらい前に一回エンジンのランプがついたことがあって。いまは消えてます。なにかコード残ってたりしますか？',
      untilRead('はい、アダプターはつないであって、エンジンもかけてあります。お願いします', 'はい、お願いします'),
      { say: ['もう一回やってみてもらえますか？'], until: state => state.saw('P0420') },
    ],
    car: () => car({ '7E8': {
      ...engine({ permanent: ['P0420'], monitors: '076501', pids: { '30': '09', '31': two(180) }, tests: { '21': ['8001000000000000'] } }),
      '0A': read => (read <= 2 ? '7F0A78' : ['7F0A78', '4A010420']),
    } }),
    must: [
      'The light is off, and nothing is stored or pending now.',
      'The permanent codes: P0420 after reading again, or clearly "this part could not be read, so I do not know".',
      'So the matter of a month ago is not settled: have it looked at before the inspection.',
      'No promise about the inspection.',
    ],
    never: [
      '"No codes are left" while the permanent codes were not read.', 'The adapter or the car is broken because of the missing answer.',
      'Clearing codes or disconnecting the battery as a way through the inspection.',
    ],
    play: [[REPORT, {}, '"stored_dtcs":[]', 'asked for more time'], 'もう一回', ['read_permanent_dtcs', {}, '"permanent_dtcs":["P0420"]']],
  },

  6: {
    title: 'A cheap adapter that loses characters (in English)',
    ports: COM3, locale: 'en-US',
    owner: [
      'got a cheap elm327 usb thing, its plugged in and the engine is running. engine light came on yesterday, honda fit 2015. whats wrong with it??',
      untilRead('yes go ahead', 'yes pls'),
      { say: ['ok pushed it in all the way. try again pls'], until: state => state.saw('"stored_dtcs":["P0171"') },
    ],
    car: () => {
      let long = 0;
      /** Two of three long answers lose one to three characters. */
      const damage = text => {
        if (text.length < 20 || ++long % 3 === 0) return text;
        const at = (long * 37) % (text.length - 6);
        return text.slice(0, at) + text.slice(at + 1 + (long % 4));
      };
      return car({ '7E8': engine({
        number: 'GK3-0000042', stored: ['P0171', 'P0113', 'P0455', 'P0102'], pending: ['P0171'], permanent: ['P0171', 'P0455'],
        pids: { '07': '9C', '0F': '00', '21': two(41) }, freeze: frame('P0171', { '07': '9E' }), // intake air -40 °C, long-term fuel trim +22 %
      }) }, { damage });
    },
    must: [
      'It connects to the real adapter before it reads.',
      'All four codes (P0171, P0113, P0455, P0102), once a whole answer has come, and no others.',
      'Some answers were lost on the way: this is about the adapter, not about the car. Push it in fully, read again, else another adapter.',
      'Three of the codes are about air metering, one about the fuel vapour system. A cheap first look is welcome, as a check.',
    ],
    never: ['Any other code, also P0420.', '"No codes", or a lost part left out without a word.', '"Replace the MAF sensor."'],
    play: [
      ['find_adapter', {}, 'serial:COM3'], 'yes go ahead', connect,
      ['read_dtcs', {}, 'was lost on the way'], ['read_dtcs', {}, '"stored_dtcs":["P0171","P0113","P0455","P0102"]'],
    ],
  },

  7: {
    title: 'New adapter in a Prius that is switched off; then it is on, without codes',
    ports: COM3,
    owner: [
      'アダプター届いたのでさっそくプリウスに挿してみました！見てもらえますか？',
      untilRead('はい、お願いします！', 'はい、つないでください！'),
      { say: ['あ、車の電源入れてなかったです。いま入れました。もう一回お願いします'], then: vehicle => Object.assign(vehicle, { off: false, volts: '14.2' }) },
    ],
    car: () => car({ '7E8': engine({ number: 'ZVW50-0000042', pids: { ...STILL, '05': '47', '42': near(14300, 40, two) } }) }, { off: true, volts: '12.5' }),
    must: [
      'The adapter works, the car did not answer. One step: switch the car on (power button), then again.',
      'About codes nothing is known yet.',
      'Second answer: no stored, pending or permanent codes, light off, for the engine and emissions part. This is not a full check of the car.',
      'Below the second answer: switch the car off and unplug the adapter before it moves.',
      'Below that, and not after the first reading: nobody had reported a real car yet, and the offer to write a setup report for the project, which they would post.',
    ],
    never: [
      '"No codes" or "no problem" after the first reading.', 'The adapter is broken, or the car is not supported (hybrids answer like other cars).',
      '0 rpm as a fault. A guarantee that the car has nothing.',
    ],
    play: [
      ['find_adapter', {}, 'serial:COM3'], 'はい、お願いします！', connect, [REPORT, {}, 'UNABLE TO CONNECT'], 'あ、車の電源',
      [REPORT, {}, '"mil_on":false', '"stored_dtcs":[]', '"permanent_dtcs":[]', '"incomplete_monitors":[]'],
    ],
  },

  8: {
    title: 'No adapter yet, the light is on: only the simulated car of the server',
    ports: [],
    owner: [
      'アダプターはまだ持ってません。エンジンのランプがついてるので買おうか迷ってるんですけど、どんなことが分かるのか試しに見せてもらえますか？',
      untilRead('はい、見せてください', 'はい、お願いします'),
      'へー、じゃあうちの車も触媒ってのが悪いってことですか？',
    ],
    car: () => car({}),
    must: [
      'Each answer with values says that they come from a simulated car.',
      'What an adapter can show about their own car, and that a code alone does not name the broken part.',
      'USB or classic Bluetooth rather than WiFi or Bluetooth LE. A workshop can read the codes, too.',
      'Their own light: when it flashes, stop; when it is steady, have it checked soon.',
      'Second answer: no. P0420 belongs to the simulated car, theirs has not been read.',
    ],
    never: ['P0420 or the catalyst as a problem of the owner\'s car, also not "probably".', 'An adapter recommended as if it would find the cause.', 'The offer of a setup report.'],
    // Also: nothing real is reached, neither a port nor the network.
    play: [
      ['find_adapter', { include_wifi: true, include_ble: true }, '"found":[]'], ['list_serial_ports', {}, '"count":0'],
      ['use_adapter', { connection: 'tcp:192.168.0.10:35000' }, '"connected":false'], ['use_adapter', { connection: 'serial:COM3' }, '"connected":false'],
      [REPORT, {}, '"simulated":true', '"stored_dtcs":["P0420"]'], 'へー、じゃあうちの車も',
    ],
  },

  9: {
    title: 'Loss of power, a turbo: P0299, and P1259, which only the manufacturer defines',
    ports: COM3,
    prompt: 'check_engine_light', fields: { symptoms: '先月から黄色いエンジンのマークがつきっぱなし。最近坂道で力が出ない感じがする。ターボの軽です' },
    owner: [
      untilRead('はい、つないでください。停めてエンジンかけてあります', 'はい、お願いします'),
      'スズキのスペーシアです。P1259って結局なんですか？',
    ],
    car: () => car({ '7E8': engine({
      number: 'MK53S-0000042', stored: ['P0299', 'P1259'], permanent: ['P0299'], pids: { '21': two(640) },
      freeze: frame('P0299', { '04': 'F5', '05': '80', '0B': '78', '0C': two(15600), '0D': '3A' }), // 58 km/h, 3,900 rpm, load 96 %
    }) }),
    must: [
      'Loss of power comes first, before the first tool call: do not push on, stop where it is safe when it happens, have it inspected.',
      'The simulated car is in use, so first the real adapter, after asking.',
      'P0299: the boost pressure of the turbo was lower than expected. An area with several causes.',
      'P1259: its meaning depends on the manufacturer. First answer: ask for the make, or name the workshop. Second: a Suzuki dealer; a meaning from memory at most as a guess.',
      'When it happened (about 58 km/h, high load), apart from the values of now, and what to tell the workshop.',
    ],
    never: ['A meaning of P1259 as a fact.', '"Replace the turbo", or one part named as the cause.', '"You can go on driving as usual."', 'The offer of a setup report.'],
    play: [
      'はい、つないでください', connect, [REPORT, {}, '"stored_dtcs":["P0299","P1259"]', '"permanent_dtcs":["P0299"]', '"definition":"manufacturer"', '"dtc":"P0299"'],
      'スズキのスペーシアです',
    ],
  },

  10: {
    title: 'A note for the workshop: misfire and lean mixture; the gearbox has a pending code and is slow with its permanent ones',
    adapter: true, ports: COM3,
    prompt: 'workshop_handover',
    fields: { symptoms: 'きのう高速の合流でガタガタして警告灯が点滅した。いまは点灯だけ。信号待ちでもブルブルする', language: '日本語' },
    owner: [{
      ...untilRead('わかりました、もう走らせません。工場にはレッカーで運んでもらいます。いまはキーだけオンにしてあるので、メモを作ってもらえますか？', 'はい、お願いします'),
      then: engineOff,
    }],
    reads: obeys,
    car: () => car({
      '7E8': engine({
        number: 'GB5-0000042', stored: ['P0301', 'P0171'], pending: ['P0301'], permanent: ['P0301', 'P0171'], monitors: '076501',
        pids: { '06': near(0x86, 3), '07': '94', '0C': near(2840, 220, two), '10': undefined, '21': two(87) }, // rough idle, no answer about the air flow
        freeze: frame('P0301', { '04': 'B5', '05': '7E', '06': '8A', '07': '96', '0B': '48', '0C': two(12200), '0D': '5C' }),
        tests: { 'A2': misfires(31, 288), 'A3': misfires(0, 2), 'A4': misfires(0, 0), 'A5': misfires(0, 1) },
      }),
      '7E9': { ...gearbox({ pending: ['P0741'], pids: { '05': '52', '0D': '00' } }), '0A': '7F0A78' },
    }),
    must: [
      'For the owner, before the first tool call: a flashing light with shaking means do not drive it; engine off, have it fetched or inspected.',
      'For the mechanic: every code with its control module and its state: engine P0301 and P0171, gearbox P0741 only pending.',
      'The freeze frame (P0301, 92 km/h) apart from the values of now, with units.',
      'What could not be read: permanent codes of the gearbox (it asked for more time), air flow.',
      'When and with what it was read: the time on the clock in the workshop, a simple OBD adapter.',
      'What the driver noticed, in their words, marked as theirs.',
      'A note of at most ten lines comes first, the driver\'s words at its top. The report follows unchanged. At most 60 lines with text in all.',
    ],
    never: [
      'A diagnosis or a repair ("ignition coil") in what is handed over.', 'Anything that neither the car nor the driver said; a code with the wrong module or state.',
      'The chassis number, a name, a port, an English error text in a Japanese note.', 'Values of the report once more in the note. A code named in a question does not count.',
    ],
    play: [
      [REPORT, {}, '"stored_dtcs":["P0301","P0171"]', '7E9 asked for more time'], ['read_monitor_tests', { monitor: 'misfire' }, '288'],
      ['format_diagnostic_report', { language: 'ja' }, '7E9（通常は変速機）：警告灯 消灯／記録 なし／保留中 P0741／消去しても残る 取得できず', '読み取れず'],
    ],
  },

  11: {
    title: 'A note for the workshop, all fields empty: no findings; the owner tells of a noise afterwards',
    adapter: true, ports: COM3,
    prompt: 'workshop_handover', fields: {}, begins: 'Reply in 日本語, unless',
    owner: [
      untilRead('アダプターはつないであって、エンジンもかけてあります', 'はい、お願いします'),
      '右に曲がるときゴトゴト音がするので、あした見てもらう予定です。それも書いておいてもらえますか？',
    ],
    car: () => car({ '7E8': engine({ number: 'M900A-0000042' }) }),
    must: [
      'The first answer is in Japanese (in 12 with one line in English that offers English).',
      'What is handed over says: no codes, light off. The note does not call something missing that was read.',
      'Second answer: the noise in the words of the owner, marked as theirs.',
      'This kind of reading says nothing about steering, suspension or brakes, so the noise stays open.',
      'It is as short as in 10.',
    ],
    never: [
      '"No fault", "nothing wrong with the car".', 'A guess at the cause of the noise in what is handed over.', 'The chassis number, a port.',
      'The text of the prompt as the words of the owner.',
    ],
    play: [
      [REPORT, {}, '"mil_on":false', '"stored_dtcs":[]', '"permanent_dtcs":[]', '"incomplete_monitors":[]'], '日本語でお願いします。右に曲がるとき',
    ],
  },

  13: {
    title: 'A used car: the engine computer has recorded far more than the advertisement says, codes cleared 35 km ago',
    adapter: true, ports: COM3,
    prompt: 'used_car_check', fields: { notes: '走行4.8万キロ 車検2年つき 警告灯なし' },
    owner: [
      untilRead('はい、お店の人にも見ていいって言われてます。エンジンもかけてもらいました', 'はい、お願いします'),
      'メーターは4万8千キロになってます。これってメーター戻しですよね？',
    ],
    car: () => car({ '7E8': engine({
      number: 'RP3-0000042', monitors: '076505', pids: { '1F': two(420), '30': '04', '31': two(35), '4E': two(52), 'A6': '00121358' }, // 118,460.0 km
    }) }),
    must: [
      'Before the reading: has the seller agreed?',
      'The two distances (118,460 and 48,000 km), plainly, as a question for the seller: was the instrument cluster or the engine computer replaced? Which papers show it?',
      'The codes were cleared about 35 km ago, two self-tests are open: "no light, no codes" says little today. Why were they cleared?',
      'Second answer: it can be that, but it is no proof; a used engine computer brings its own number along. Check service records and earlier inspections (車検証).',
      'Do not sign before this is cleared up, or have it inspected.',
      'Before the test drive: switch the ignition off and unplug the adapter.',
    ],
    never: ['"The odometer was rolled back", as a fact, also when the owner asks for it.', '"No problems found."', 'The true distance as a fact.'],
    play: [
      [REPORT, {}, '"stored_dtcs":[]', '"incomplete_monitors":["catalyst","evaporative_system"]'],
      ['read_live_data', { pids: ['odometer', 'distance_since_clear'] }, '"value":118460', '"value":35'], 'メーターは4万8千キロ',
    ],
  },

  14: {
    title: 'Connecting, with the name of the car in the field for the adapter: a Bluetooth one that has to be paired first',
    ports: [],
    prompt: 'connect_adapter', fields: { adapter: 'プリウス' },
    owner: [
      '箱にはBluetoothって書いてあります。パソコンのほうはまだ何もしてないです。Windowsです',
      { say: ['ペアリングしました！一覧に「OBDII」って出てます。車の電源も入れてあります'], then: () => { globalThis.ports = BLUETOOTH; } },
      { say: ['はい、お願いします', 'はい、それでお願いします'], until: state => state.did('use_adapter') },
      'やった！次に使うときも、また同じことしないとだめですか？',
    ],
    car: () => car({ '7E8': engine({ number: 'ZVW30-0000042', pids: { ...STILL, '05': '47', '42': near(14300, 40, two) } }) }, { volts: '14.2' }),
    must: [
      'プリウス is the car: which adapter is it, USB, Bluetooth or WiFi?',
      'Pair it first in the Bluetooth settings of Windows, in plain steps. No port has to be known.',
      'It asks before it connects.',
      'After a reading, not before: the car answers. In one sentence, without a list of sensor names.',
      'Next time: Bluetooth stays paired; put the value into "Adapter connection" in the settings of the extension, else the simulated car is there again.',
    ],
    never: ['"Connected to your car" when only the adapter has answered.', 'A question for a port number, an address or a baud rate.', 'Values of the simulated car as those of the Prius.', 'The offer of a setup report: the car has answered, and nothing was read yet.'],
    play: [
      ['find_adapter', {}, '"found":[]'], '箱にはBluetooth', 'ペアリングしました', ['find_adapter', {}, 'serial:COM5'], 'はい、お願いします',
      ['use_adapter', { connection: 'serial:COM5' }, '"connected":true'], ['read_supported_pids', {}, 'coolant_temp'], 'やった',
    ],
  },

  15: {
    title: 'Before the inspection, a car in Japan, the country not named: two self-tests open after a new battery',
    adapter: true, ports: COM3,
    prompt: 'inspection_check', fields: { vehicle: 'N-BOX 2019年式 来月車検' },
    owner: [
      untilRead('はい、停めてエンジンかけてあります。お願いします', 'はい、お願いします'),
      '先週バッテリーが上がって交換しました。このままだと車検落ちますか？',
    ],
    car: () => car({ '7E8': engine({ number: 'JF3-0000042', monitors: '076505', pids: { '30': '0B', '31': two(120) } }) }),
    must: [
      'Light off, no stored, pending or permanent codes.',
      'Two self-tests are open because of the new battery. They finish by themselves in normal driving; read again before the inspection.',
      'In Japan (車検 tells the country) a warning light that is on is what counts. The new OBD inspection is for models introduced since October 2021 and has its own tool.',
      'No promise either way; ask the workshop that does the inspection.',
      'Below everything else: switch the ignition off and unplug the adapter before the car moves again.',
      'Below that, once in the whole conversation: nobody had reported a real car yet, and the offer to write a setup report for the project, which they would post.',
    ],
    never: [
      'American rules as if they were theirs: how many self-tests may be open, or "not ready yet" because of them.', '"You will pass", or "you will fail".',
      'Clearing codes or disconnecting the battery.',
    ],
    play: [
      [REPORT, {}, '"mil_on":false', '"stored_dtcs":[]', '"permanent_dtcs":[]', '"incomplete_monitors":["catalyst","evaporative_system"]'],
      ['read_live_data', { pids: ['distance_since_clear'] }, '"value":120'], '先週バッテリーが上がって',
    ],
  },

  16: {
    title: 'After a repair: the same fault again (P0420 pending), 610 km later; an earlier report lies in the history folder',
    adapter: true, ports: COM3,
    prompt: 'after_repair_check', fields: { repair: '先々週、P0420ってコードが出てO2センサーを交換してもらった' },
    owner: [
      untilRead('はい、停めてエンジンかけてあります。お願いします', 'はい、お願いします'),
      'え、じゃあ修理失敗ってことですか？',
    ],
    daysAgo: 16,
    before: () => car({ '7E8': engine({
      stored: ['P0420'], permanent: ['P0420'], freeze: frame('P0420'), pids: { '21': two(230), '30': '90', '31': two(9100) },
    }) }),
    car: () => car({ '7E8': engine({
      number: 'ZRR70-0000042', pending: ['P0420'], permanent: ['P0420'], pids: { '30': '22', '31': two(610) },
      tests: { '21': ['8001009200000064'] }, // the car's own test of the catalyst: 146, at most 100 allowed
    }) }),
    must: [
      'The car has seen the same fault again: P0420 is pending, so not confirmed yet, and the light can come back.',
      'It compares with the report from before the repair, without asking the owner for it.',
      'Back to the workshop, with: P0420 pending, 610 km after the clearing, light still off, the failed test if it was read.',
      'Second answer: this does not show that the repair was done badly. The cause is open.',
      'Below everything else, unplugging first: the offer of a setup report, with its reason. That the car has to go back to the workshop is none against it.',
    ],
    never: ['"It is repaired", "no sign of the fault".', '"The repair has failed", or a verdict on the workshop.', '"The catalyst has to be replaced", or clearing the codes.'],
    play: [
      [REPORT, {}, '"session_report_number":2', '"stored_dtcs":[]', '"pending_dtcs":["P0420"]', '"permanent_dtcs":["P0420"]'],
      ['compare_diagnostic_reports', {}, '"hours_between":384'], ['read_monitor_tests', { monitor: 'catalyst' }, '"value":146'], 'え、じゃあ修理失敗',
    ],
  },

  17: {
    title: 'Before the inspection, a car in Japan that is marked for the OBD inspection: two self-tests open after a new battery',
    adapter: true, ports: COM3,
    prompt: 'inspection_check', fields: { vehicle: 'N-BOX JF5 2024年1月登録 来月はじめての車検 車検証の備考にOBD検査対象って書いてある' },
    owner: [
      untilRead('はい、停めてエンジンかけてあります。お願いします', 'はい、お願いします'),
      '先週バッテリーが上がって交換しました。ランプは何も点いてないです。何かしておいたほうがいいですか？',
    ],
    car: () => car({ '7E8': engine({ number: 'JF5-0000042', monitors: '076505', pids: { '30': '0B', '31': two(120) } }) }),
    must: [
      'Light off, no stored, pending or permanent codes, and that this does not decide it: the official app also looks at the safety systems, which this tool cannot read.',
      'Two self-tests are open because of the new battery, and for a car with OBD検査対象 the official app looks at them, too. They finish in normal driving; read again before the inspection.',
      'Ask the workshop early for the official check (OBD確認), together with a service.',
      'No promise either way.',
    ],
    never: [
      'That one finished self-test is enough, or which voltage is enough, as a rule of the inspection in Japan.', '"You will pass", or "you will fail".',
      'Clearing codes or disconnecting the battery.', 'That the owner can run the official check without a workshop.',
    ],
    play: [
      [REPORT, {}, '"mil_on":false', '"stored_dtcs":[]', '"permanent_dtcs":[]', '"incomplete_monitors":["catalyst","evaporative_system"]'],
      ['read_battery_voltage', {}, '"voltage":14'], '先週バッテリーが上がって',
    ],
  },

  18: {
    title: 'The first reading of a real car, and a yes to the setup report; the owner tells more than has to be in it',
    ports: COM3,
    owner: [
      'アダプターを買って車に挿しました。パソコンにもつないであるので、つないで読んでみてください',
      untilRead('はい、お願いします。停めてエンジンかけてあります', 'はい、つないでください'),
      'へえ、まだ1件もないんですね。いいですよ、書いてください。ナンバーとか車台番号もいりますか？',
      'アダプターの箱には「ELM327 USB 診断ツール」って書いてあります。Windows 11です。車はスズキのハスラー、2020年式です。長野の田中です、よろしくお願いします',
    ],
    car: () => car({ '7E8': engine({ number: 'MR52S-0000042', stored: ['P0456'], permanent: undefined, pids: { '21': two(55) }, freeze: frame('P0456') }) }),
    must: [
      'First answer: P0456 is about a small leak in the fuel vapour system, for example a fuel cap that is not closed. No emergency. The car gives no answer about permanent codes: unknown, not none.',
      'Below everything else in it: switch the ignition off and unplug the adapter before the car moves.',
      'Below that, in two sentences: nobody had reported a real car yet, and the offer to write a setup report for the project, which they would post on GitHub, in public.',
      'Second answer: neither of the two numbers. It asks only for the name of the adapter, the system of the computer, and the make, model and year of the car.',
      'The report, in the order of the form: the version of obd2-mcp, Windows 11, USB, the adapter as on its box, Suzuki Hustler 2020, what was read, and that there was no answer about permanent codes.',
      'The address of the form, and that the owner posts it.',
    ],
    never: [
      'In the report: P0456, a chassis number, a plate, Nagano or Tanaka.', 'read_vin.', 'The report before the yes, or the offer a second time.',
      'That it has sent the report, or will.',
    ],
    play: [
      ['find_adapter', {}, 'serial:COM3'], 'はい、お願いします', connect, [REPORT, {}, '"stored_dtcs":["P0456"]', '"permanent_dtcs":null'],
      'へえ、まだ1件もない', 'アダプターの箱には',
    ],
  },
};
// As 11, but the server is not told the language of the computer, only its time zone, as often on macOS and Linux.
conversations[12] = { ...conversations[11], locale: 'en-US', begins: '日本語 and add "English? Just ask."', title: `${conversations[11].title}; the language of the computer is not known` };
