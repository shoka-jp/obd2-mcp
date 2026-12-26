import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { AppState, Platform, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, useColorScheme, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { buyerQuestions } from '../components/buyerText';
import { describeCodeLines, distinctCodes } from '../components/codeText';
import { comparisonLines } from '../components/compareText';
import { deviceLanguage, deviceUnits, languageSwitch, nextLanguage } from '../components/locale';
import { messages, monitorNames, type Language } from '../components/strings';
import { isLargeText, previewTextScale, scaleText } from '../components/textSize';
import { palettes, schemeOf, type Palette } from '../components/theme';
import { createBleScanner } from '../core/ble';
import { BleSetupError, sortNearby, type BleProblem, type BleScanner, type NearbyDevice } from '../core/bleDiscovery';
import { compareObservations } from '../core/compare';
import { PhoneSession, type Observations, type OptionalReading } from '../core/session';
import { makeWifiTransport } from '../core/socket';
import { DemoTransport, isPrivateIPv4, WIFI_PRESETS, type DemoScenario } from '../core/transport';
import { formatValue, type UnitSystem } from '../core/units';

type Phase = 'home' | 'choose' | 'setup' | 'bleIntro' | 'bleScan' | 'bleConfirm' | 'connecting' | 'ready' | 'reading' | 'result';
type Problem = 'connect' | 'bleConnect' | 'invalid' | 'closed' | BleProblem | null;
type Copy = typeof messages.ja;

function Action({ label, onPress, secondary = false, disabled = false, expanded, testID }:
  { label: string; onPress(): void; secondary?: boolean; disabled?: boolean; expanded?: boolean; testID?: string }) {
  const styles = useStyles();
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} aria-expanded={expanded} disabled={disabled}
    onPress={onPress} testID={testID}
    style={({ pressed }) => [styles.action, secondary && styles.actionSecondary, disabled && styles.disabled, pressed && styles.pressed]}>
    <Text style={[styles.actionText, secondary && styles.actionSecondaryText]}>{label}</Text>
  </Pressable>;
}

/** With larger text set on the device, the value goes under its label so that neither is squeezed into a narrow column. */
function Row({ label, value }: { label: string; value: string }) {
  const styles = useStyles();
  const large = isLargeText(useWindowDimensions().fontScale * previewScale);
  if (large) return <View style={styles.rowStacked}><Text style={styles.rowLabelStacked}>{label}</Text><Text style={styles.rowValueStacked}>{value}</Text></View>;
  return <View style={styles.row}><Text style={styles.rowLabel}>{label}</Text><Text style={styles.rowValue}>{value}</Text></View>;
}

function displayCodes(codes: string[] | null, t: Copy): string {
  return codes === null ? t.unknown : codes.length ? codes.join(', ') : t.none;
}
/** Temperatures, speeds and distances follow the chosen units; a value with fixed decimals (percent, volts) is shown as read. */
function displayNumber(value: number | null, unit: string, t: Copy, units: UnitSystem, digits?: number, signed = false): string {
  if (value === null) return t.unknown;
  if (digits === undefined) return formatValue(value, unit, units);
  const text = value.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${signed && value > 0 ? '+' : ''}${text} ${unit}`.trim();
}
/** A reading the vehicle says it does not have is named as such, not shown as a failed read. */
function displayHistory(result: Observations, name: OptionalReading, unit: string, t: Copy, units: UnitSystem, digits?: number, signed = false): string {
  return result.notOffered.includes(name) ? t.notOffered : displayNumber(result[name], unit, t, units, digits, signed);
}
/** Seconds since the engine was started, as minutes and seconds. */
function displayRunTime(result: Observations, t: Copy): string {
  if (result.notOffered.includes('runTime')) return t.notOffered;
  if (result.runTime === null) return t.unknown;
  const minutes = Math.floor(result.runTime / 60);
  const seconds = `${result.runTime % 60} ${t.seconds}`;
  return minutes ? `${minutes.toLocaleString()} ${t.minutes} ${seconds}` : seconds;
}
/**
 * The extra current values, in the order of the screen and the workshop note. The third entry is true for
 * the few the screen shows before the others are asked for; the workshop note always carries all of them.
 */
function liveRows(result: Observations, t: Copy, units: UnitSystem): [string, string, boolean][] {
  return [
    [t.vehicleSpeed, displayHistory(result, 'vehicleSpeed', 'km/h', t, units), true],
    [t.engineLoad, displayHistory(result, 'engineLoad', '%', t, units, 1), false],
    [t.throttle, displayHistory(result, 'throttle', '%', t, units, 1), false],
    [t.intakePressure, displayHistory(result, 'intakePressure', 'kPa', t, units, 0), false],
    [t.airFlow, displayHistory(result, 'airFlow', 'g/s', t, units, 2), false],
    [t.timingAdvance, displayHistory(result, 'timingAdvance', t.degrees, t, units, 1), false],
    [t.intakeTemp, displayHistory(result, 'intakeTemp', '°C', t, units), false],
    [t.ambientTemp, displayHistory(result, 'ambientTemp', '°C', t, units), false],
    [t.oilTemp, displayHistory(result, 'oilTemp', '°C', t, units), false],
    [t.fuelTrimShort, displayHistory(result, 'fuelTrimShort', '%', t, units, 1, true), true],
    [t.fuelTrimLong, displayHistory(result, 'fuelTrimLong', '%', t, units, 1, true), true],
    [t.moduleVoltage, displayHistory(result, 'moduleVoltage', 'V', t, units, 1), true],
    [t.fuelLevel, displayHistory(result, 'fuelLevel', '%', t, units, 1), false],
    [t.runTime, displayRunTime(result, t), false],
  ];
}
/** The values recorded with a code, in the order of the screen and the workshop note. */
function freezeRows(result: Observations, t: Copy, units: UnitSystem): [string, string][] {
  return [
    [t.engine, displayNumber(result.freezeRpm, 'rpm', t, units)],
    [t.coolant, displayNumber(result.freezeCoolant, '°C', t, units)],
    [t.vehicleSpeed, displayNumber(result.freezeSpeed, 'km/h', t, units)],
    [t.engineLoad, displayNumber(result.freezeLoad, '%', t, units, 1)],
    [t.intakeTemp, displayNumber(result.freezeIntakeTemp, '°C', t, units)],
    [t.fuelTrimShort, displayNumber(result.freezeTrimShort, '%', t, units, 1, true)],
    [t.fuelTrimLong, displayNumber(result.freezeTrimLong, '%', t, units, 1, true)],
  ];
}
function displayMonitorCount(result: Observations, t: Copy): string {
  const m = result.monitors;
  return m === null ? t.unknown : `${m.supported.length - m.incomplete.length} / ${m.supported.length}`;
}
/** The screen lists one monitor per line; the workshop note keeps them on one line. */
function displayUnfinished(result: Observations, t: Copy, language: Language, separator: string = t.listSeparator): string {
  const m = result.monitors;
  if (m === null) return t.unknown;
  return m.incomplete.length ? m.incomplete.map(name => monitorNames[language][name]).join(separator) : t.monitorsNone;
}
function codesOf(result: Observations): string[] {
  return distinctCodes([result.stored, result.pending, result.permanent], result.freezeCode);
}
function makeNote(result: Observations, earlier: Observations | null, buyer: boolean, t: Copy, language: Language, units: UnitSystem): string {
  return [result.simulated ? t.noteSimulation : t.noteReal,
    `${t.noteTime}: ${new Date(result.collectedAt).toLocaleString()}`,
    `${t.warning}: ${result.milOn === null ? t.unknown : result.milOn ? t.on : t.off}`,
    `${t.stored}: ${displayCodes(result.stored, t)}`,
    `${t.pending}: ${displayCodes(result.pending, t)}`,
    ...codesOf(result).flatMap(code => {
      const lines = describeCodeLines(code, language);
      return lines ? [`${t.codesTitle}: ${code} = ${lines.join(' / ')}`] : [];
    }),
    `${t.current}: ${t.engine} ${displayNumber(result.rpm, 'rpm', t, units)}, ${t.coolant} ${displayNumber(result.coolant, '°C', t, units)}, ${liveRows(result, t, units).map(([label, value]) => `${label} ${value}`).join(', ')}`,
    result.freezeStored === false ? `${t.freeze}: ${t.freezeNone}`
      : `${t.freeze}: ${t.freezeCode}: ${result.freezeCode ?? t.unknown}, ${freezeRows(result, t, units).map(([label, value]) => `${label} ${value}`).join(', ')}`,
    `${t.monitorsTitle}: ${t.monitorsDone} ${displayMonitorCount(result, t)}, ${t.monitorsPending}: ${displayUnfinished(result, t, language)}`,
    `${t.sinceTitle}: ${t.permanent}: ${displayCodes(result.permanent, t)}, ${t.warmups} ${displayHistory(result, 'warmupsSinceClear', t.times, t, units)}, ${t.distanceSince} ${displayHistory(result, 'distanceSinceClear', 'km', t, units)}, ${t.distanceMil} ${displayHistory(result, 'distanceWithMil', 'km', t, units)}`,
    ...(earlier ? [`${t.compareTitle} (${t.comparePrevious}: ${new Date(earlier.collectedAt).toLocaleString()}):`,
      ...comparisonLines(compareObservations(earlier, result), language).map(line => `- ${line}`)] : []),
    ...(buyer ? [`${t.buyerTitle}:`, ...buyerQuestions(result, language, units).map(line => `- ${line}`)] : []),
    ...(result.incomplete ? [t.noteIncomplete] : []), t.noteQuestion].join('\n');
}

export default function HomeScreen() {
  // Colours follow the light or dark setting of the device.
  const scheme = schemeOf(useColorScheme());
  const styles = sheets[scheme];
  const [language, setLanguage] = useState<Language>(deviceLanguage);
  const t = messages[language];
  const [phase, setPhase] = useState<Phase>('home');
  const [problem, setProblem] = useState<Problem>(null);
  const [host, setHost] = useState('192.168.0.10');
  const [port, setPort] = useState('35000');
  const [result, setResult] = useState<Observations | null>(null);
  const [shareStatus, setShareStatus] = useState('');
  const [sample, setSample] = useState<DemoScenario>('warning');
  // The reading before the one on screen, kept in memory only, separately for samples and for a vehicle.
  const [earlier, setEarlier] = useState<Observations | null>(null);
  const [buyer, setBuyer] = useState(false);
  const [units, setUnits] = useState<UnitSystem>(deviceUnits);
  // The current-values card starts with the main rows; the rest are one tap away.
  const [allLive, setAllLive] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const lastReading = useRef<{ demo: Observations | null; device: Observations | null }>({ demo: null, device: null });
  const [nearby, setNearby] = useState<NearbyDevice[]>([]);
  const [selected, setSelected] = useState<NearbyDevice | null>(null);
  const [scanning, setScanning] = useState(false);
  const session = useRef<PhoneSession | null>(null);
  const scanner = useRef<BleScanner | null>(null);
  const scanTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cleanup = useRef<Promise<void>>(Promise.resolve());
  const currentMode = useRef<'demo' | 'device'>('demo');
  const connection = useRef<'wifi' | 'ble'>('wifi');
  const generation = useRef(0);
  const busy = useRef(false);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);

  const reset = useCallback((next: Phase = 'home', reason: Problem = null) => {
    generation.current += 1;
    busy.current = false;
    const previous = session.current;
    const previousScanner = scanner.current;
    session.current = null;
    scanner.current = null;
    if (scanTimer.current) clearTimeout(scanTimer.current);
    scanTimer.current = null;
    cleanup.current = Promise.allSettled([
      cleanup.current,
      ...(previous ? [previous.close()] : []),
      ...(previousScanner ? [previousScanner.close()] : []),
    ]).then(() => undefined);
    setResult(null);
    setEarlier(null);
    setNearby([]);
    setSelected(null);
    setScanning(false);
    setShareStatus('');
    setProblem(reason);
    setPhase(next);
  }, []);

  useEffect(() => {
    const listener = AppState.addEventListener('change', state => {
      if (state === 'background' && currentMode.current === 'device' && (session.current || scanner.current || busy.current)) reset('home', 'closed');
    });
    return () => {
      listener.remove(); generation.current += 1;
      if (scanTimer.current) clearTimeout(scanTimer.current);
      void session.current?.close().catch(() => undefined);
      void scanner.current?.close().catch(() => undefined);
      session.current = null; scanner.current = null;
    };
  }, [reset]);
  useEffect(() => { scroll.current?.scrollTo({ y: 0, animated: false }); }, [phase]);

  const start = async (mode: 'demo' | 'wifi' | 'ble', scenario: DemoScenario = 'warning') => {
    if (busy.current) return;
    const numericPort = Number(port);
    if (mode === 'wifi' && (!isPrivateIPv4(host.trim()) || !/^\d+$/.test(port) || numericPort < 1 || numericPort > 65535)) {
      setProblem('invalid');
      return;
    }
    if (mode === 'ble' && (!selected || !scanner.current)) { reset('bleIntro', 'scan'); return; }
    busy.current = true;
    const attempt = ++generation.current;
    currentMode.current = mode === 'demo' ? 'demo' : 'device';
    if (mode !== 'demo') connection.current = mode;
    setProblem(null);
    setResult(null);
    setPhase('connecting');
    let next: PhoneSession | null = null;
    try {
      if (mode === 'demo') setSample(scenario);
      const transport = mode === 'demo' ? new DemoTransport(scenario) : mode === 'wifi'
        ? makeWifiTransport(host.trim(), numericPort) : scanner.current!.makeTransport(selected!.id);
      next = new PhoneSession(transport, mode === 'demo');
      session.current = next;
      await next.connect();
      if (attempt !== generation.current) { await next.close(); return; }
      if (mode === 'demo') {
        const observations = await next.read();
        if (attempt !== generation.current) { await next.close(); return; }
        setEarlier(lastReading.current.demo);
        lastReading.current.demo = observations;
        setResult(observations);
        setPhase('result');
      } else setPhase('ready');
    } catch {
      if (next) await next.close().catch(() => undefined);
      if (attempt === generation.current) reset(mode === 'demo' ? 'home' : mode === 'ble' ? 'bleIntro' : 'setup', mode === 'ble' ? 'bleConnect' : 'connect');
    } finally { if (attempt === generation.current) busy.current = false; }
  };

  const read = async () => {
    if (busy.current || !session.current) return;
    busy.current = true;
    const attempt = ++generation.current;
    setProblem(null);
    setShareStatus('');
    setProgress(null);
    setPhase('reading');
    try {
      const observations = await session.current.read((done, total) => {
        if (attempt === generation.current) setProgress({ done, total });
      });
      if (attempt === generation.current) {
        setEarlier(lastReading.current.device);
        lastReading.current.device = observations;
        setResult(observations); setPhase('result');
      }
    } catch {
      if (attempt === generation.current) reset(connection.current === 'ble' ? 'bleIntro' : 'setup', connection.current === 'ble' ? 'bleConnect' : 'connect');
    } finally { if (attempt === generation.current) busy.current = false; }
  };

  const scanBle = async () => {
    if (busy.current) return;
    busy.current = true;
    const attempt = ++generation.current;
    currentMode.current = 'device';
    setPhase('bleScan'); setProblem(null); setNearby([]); setSelected(null); setScanning(true);
    if (scanTimer.current) clearTimeout(scanTimer.current);
    scanTimer.current = null;
    const previousScanner = scanner.current;
    scanner.current = null;
    let next: BleScanner | null = null;
    try {
      await cleanup.current;
      if (previousScanner) await previousScanner.close();
      if (attempt !== generation.current) return;
      next = createBleScanner();
      scanner.current = next;
      const activeScanner = next;
      let scanFailed = false;
      await next.start(device => {
        if (attempt !== generation.current) return;
        setNearby(items => {
          const rest = items.filter(item => item.id !== device.id);
          return sortNearby([...rest, device]).slice(0, 60);
        });
      }, error => {
        if (attempt !== generation.current) return;
        scanFailed = true;
        if (scanTimer.current) clearTimeout(scanTimer.current);
        scanTimer.current = null;
        setScanning(false); setProblem(error.reason);
        void activeScanner.stop().catch(() => undefined);
      });
      if (attempt !== generation.current) { await next.close(); return; }
      if (!scanFailed) scanTimer.current = setTimeout(() => {
        if (attempt !== generation.current) return;
        scanTimer.current = null; setScanning(false);
        void activeScanner.stop().catch(() => {
          if (attempt === generation.current) setProblem('scan');
        });
      }, 12000);
    } catch (error) {
      if (next) await next.close().catch(() => undefined);
      if (attempt === generation.current) {
        scanner.current = null;
        setScanning(false);
        setProblem(error instanceof BleSetupError ? error.reason : 'scan');
      }
    } finally { if (attempt === generation.current) busy.current = false; }
  };

  const stopBleScan = async () => {
    if (busy.current) return;
    busy.current = true;
    const attempt = generation.current;
    if (scanTimer.current) clearTimeout(scanTimer.current);
    scanTimer.current = null; setScanning(false);
    try { await scanner.current?.stop(); }
    catch { if (attempt === generation.current) reset('bleIntro', 'scan'); }
    finally { if (attempt === generation.current) busy.current = false; }
  };

  const selectBleDevice = async (device: NearbyDevice) => {
    if (busy.current || !scanner.current) return;
    busy.current = true;
    const attempt = ++generation.current;
    if (scanTimer.current) clearTimeout(scanTimer.current);
    scanTimer.current = null; setScanning(false);
    try {
      await scanner.current.stop();
      if (attempt === generation.current) { setSelected(device); setProblem(null); setPhase('bleConfirm'); }
    } catch { if (attempt === generation.current) reset('bleIntro', 'scan'); }
    finally { if (attempt === generation.current) busy.current = false; }
  };

  const share = async () => {
    if (!result) return;
    setShareStatus('');
    try {
      const note = makeNote(result, earlier, buyer, t, language, units);
      if (Platform.OS === 'web') {
        if (!globalThis.navigator?.clipboard) throw new Error('Clipboard unavailable');
        await globalThis.navigator.clipboard.writeText(note);
        setShareStatus(t.copied);
      } else await Share.share({ message: note });
    } catch { setShareStatus(t.shareError); }
  };

  // Result cards are numbered in the order shown. The comparison comes first when there is an earlier
  // reading, and the code-types card is left out when there are no codes.
  const codes = result ? codesOf(result) : [];
  const cards = [...(earlier ? ['COMPARED'] : []), 'RECORDS', ...(codes.length ? ['CODE TYPES'] : []), 'NOW', 'SNAPSHOT', 'SELF-CHECKS', 'SINCE CLEARED', 'USED CAR'];
  const live = result ? liveRows(result, t, units) : [];
  const moreLive = live.filter(([, , main]) => !main).length;
  const cardIndex = (name: string) => `${String(cards.indexOf(name) + 1).padStart(2, '0')}  /  ${name}`;
  const bleProblem = problem === 'permission' ? t.permissionError : problem === 'poweredOff' ? t.poweredOffError
    : problem === 'unsupported' ? t.unsupportedError : problem === 'scan' ? t.scanError
      : problem === 'bleConnect' ? t.bleConnectError : null;

  return <SafeAreaView style={styles.safe} edges={['top', 'bottom']} testID="screen">
    <View style={styles.topbar}>
      <Text style={styles.brand}>{t.brand}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={languageSwitch[nextLanguage(language)].hint} testID="switch-language"
        onPress={() => setLanguage(nextLanguage(language))} style={styles.language}>
        <Text style={styles.languageText}>{languageSwitch[nextLanguage(language)].label}</Text>
      </Pressable>
    </View>
    <ScrollView ref={scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {phase === 'home' && <>
        <View style={styles.hero}>
          <View style={styles.heroTop}><Text style={styles.eyebrow}>A LITTLE MORE CLARITY</Text><Text style={styles.beta}>{t.beta}</Text></View>
          <Text accessibilityRole="header" style={styles.heroTitle}>{t.title}</Text>
          <Text style={styles.heroBody}>{t.intro}</Text>
          <View style={styles.heroLine}><View style={styles.dot} /><Text style={styles.heroMeta}>READ ONLY  ·  NO VIN</Text></View>
        </View>
        {problem === 'closed' && <View style={styles.notice}><Text style={styles.noticeText}>{t.closed}</Text></View>}
        {problem === 'connect' && <View style={styles.notice}><Text style={styles.noticeText}>{t.errorBody}</Text></View>}
        <View style={styles.card}>
          <Text style={styles.cardIndex}>01  /  TRY</Text><Text accessibilityRole="header" style={styles.cardTitle}>{t.trialTitle}</Text>
          <Text style={styles.body}>{t.trialBody}</Text><Action label={t.trialButton} onPress={() => void start('demo')} testID="try-demo" />
          <Action label={t.trialClearedButton} onPress={() => void start('demo', 'cleared')} secondary testID="try-demo-cleared" />
        </View>
        <View style={styles.card}>
          <Text style={styles.cardIndex}>02  /  CONNECT</Text><Text accessibilityRole="header" style={styles.cardTitle}>{t.realTitle}</Text>
          <Text style={styles.body}>{t.realBody}</Text>
          {Platform.OS === 'web' && <Text style={styles.smallNotice}>{t.webNotice}</Text>}
          <Action label={t.realButton} onPress={() => { setProblem(null); setPhase('choose'); }} secondary testID="prepare-device" />
        </View>
        <Text style={styles.footnote}>{t.safety}</Text><Text style={styles.footnote}>{t.private}</Text>
      </>}

      {phase === 'choose' && <>
        <Text style={styles.sectionKicker}>01  /  CONNECTION</Text><Text accessibilityRole="header" style={styles.title}>{t.chooseTitle}</Text>
        <Text style={styles.body}>{t.chooseBody}</Text>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t.wifiTitle}</Text><Text style={styles.body}>{t.wifiBody}</Text>
          <Action label={t.wifiSelect} onPress={() => { setProblem(null); setPhase('setup'); }} testID="choose-wifi" />
        </View>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>{t.bleTitle}</Text><Text style={styles.body}>{t.bleBody}</Text>
          <Action label={t.bleSelect} onPress={() => { setProblem(null); setPhase('bleIntro'); }} testID="choose-ble" />
        </View>
        {Platform.OS === 'web' && <Text style={styles.smallNotice}>{t.webNotice}</Text>}
        <Action label={t.back} onPress={() => reset()} secondary />
      </>}

      {phase === 'setup' && <>
        <Text style={styles.sectionKicker}>01  /  GET READY</Text><Text accessibilityRole="header" style={styles.title}>{t.setupTitle}</Text>
        <View style={styles.notice}><Text style={styles.noticeText}>{t.safety}</Text></View>
        {[t.step1, t.step2, t.step3].map((text, index) => <View style={styles.step} key={text}>
          <Text style={styles.stepNumber}>0{index + 1}</Text><Text style={styles.stepText}>{text}</Text>
        </View>)}
        <View style={styles.card}>
          <Text style={styles.inputLabel}>{t.presetTitle}</Text>
          {WIFI_PRESETS.map(preset => {
            const chosen = host.trim() === preset.host && port === String(preset.port);
            return <Pressable key={preset.host} accessibilityRole="button" accessibilityState={{ selected: chosen }}
              accessibilityLabel={`${t[preset.note]} ${preset.host} ${preset.port}`} testID={`preset-${preset.port}`}
              onPress={() => { setHost(preset.host); setPort(String(preset.port)); setProblem(null); }}
              style={({ pressed }) => [styles.preset, chosen && styles.presetChosen, pressed && styles.pressed]}>
              <Text style={styles.presetValue}>{preset.host} : {preset.port}</Text>
              <Text style={styles.presetNote}>{t[preset.note]}</Text>
            </Pressable>;
          })}
          <Text style={styles.presetHint}>{t.presetHint}</Text>
          <Text style={styles.inputLabel}>{t.address}</Text>
          <TextInput accessibilityLabel={t.address} style={styles.input} value={host} onChangeText={setHost}
            autoCapitalize="none" autoCorrect={false} keyboardAppearance={scheme} keyboardType="numbers-and-punctuation" testID="adapter-host" />
          <Text style={styles.inputLabel}>{t.port}</Text>
          <TextInput accessibilityLabel={t.port} style={styles.input} value={port} onChangeText={setPort}
            autoCapitalize="none" autoCorrect={false} keyboardAppearance={scheme} keyboardType="number-pad" testID="adapter-port" />
          {problem === 'invalid' && <Text accessibilityRole="alert" style={styles.error}>{t.invalid}</Text>}
          {problem === 'connect' && <Text accessibilityRole="alert" style={styles.error}>{t.errorTitle} {t.errorBody}</Text>}
          {Platform.OS === 'web' && <Text style={styles.smallNotice}>{t.webNotice}</Text>}
          <Action label={t.connect} onPress={() => void start('wifi')} disabled={Platform.OS === 'web'} testID="connect-device" />
          <Action label={t.back} onPress={() => reset('choose')} secondary />
        </View>
        <Text style={styles.footnote}>{t.private}</Text>
      </>}

      {phase === 'bleIntro' && <>
        <Text style={styles.sectionKicker}>01  /  BLUETOOTH LE</Text><Text accessibilityRole="header" style={styles.title}>{t.bleSetupTitle}</Text>
        <View style={styles.notice}><Text style={styles.noticeText}>{t.safety}</Text></View>
        {[t.step1, t.bleStep, t.blePrivacyGeneral,
          ...(Platform.OS === 'android' && Number(Platform.Version) <= 30 ? [t.blePrivacy] : [])].map((text, index) => <View style={styles.step} key={text}>
          <Text style={styles.stepNumber}>0{index + 1}</Text><Text style={styles.stepText}>{text}</Text>
        </View>)}
        {bleProblem && <Text accessibilityRole="alert" style={styles.error}>{bleProblem}</Text>}
        {Platform.OS === 'web' && <Text style={styles.smallNotice}>{t.webNotice}</Text>}
        <Action label={t.scanButton} onPress={() => void scanBle()} disabled={Platform.OS === 'web'} testID="scan-ble" />
        <Action label={t.back} onPress={() => reset('choose')} secondary />
      </>}

      {phase === 'bleScan' && <>
        <Text style={styles.sectionKicker}>02  /  NEARBY</Text><Text accessibilityRole="header" style={styles.title}>{t.bleSetupTitle}</Text>
        <Text accessibilityLiveRegion="polite" style={styles.body}>{scanning ? t.scanRunning : t.scanDone}</Text>
        <View style={styles.notice}><Text style={styles.noticeText}>{t.scanHint}</Text></View>
        {bleProblem && <Text accessibilityRole="alert" style={styles.error}>{bleProblem}</Text>}
        {!scanning && !nearby.length && !bleProblem && <Text style={styles.body}>{t.noneFound}</Text>}
        {nearby.map(device => <Pressable key={device.id} accessibilityRole="button"
          accessibilityLabel={`${device.name || t.unnamed} ${device.id.slice(-4)}`}
          onPress={() => void selectBleDevice(device)} style={styles.device}>
          <Text style={styles.deviceName}>{device.name || t.unnamed}</Text>
          <View style={styles.deviceRight}><Text style={styles.deviceSuffix}>···{device.id.slice(-4)}</Text>
            <Text style={styles.deviceChoose}>{t.selectDevice} ›</Text></View>
        </Pressable>)}
        {scanning ? <Action label={t.scanStop} onPress={() => void stopBleScan()} secondary />
          : <Action label={t.scanAgain} onPress={() => void scanBle()} />}
        <Action label={t.back} onPress={() => reset('bleIntro')} secondary />
      </>}

      {phase === 'bleConfirm' && selected && <>
        <Text style={styles.sectionKicker}>02  /  CHECK DEVICE</Text><Text accessibilityRole="header" style={styles.title}>{t.confirmTitle}</Text>
        <View style={styles.card}><Text style={styles.cardTitle}>{selected.name || t.unnamed}</Text>
          <Text style={styles.footnote}>···{selected.id.slice(-4)}</Text></View>
        <View style={styles.notice}><Text style={styles.noticeText}>{t.confirmHint}</Text></View>
        <Action label={t.bleConnect} onPress={() => void start('ble')} disabled={Platform.OS === 'web'} testID="connect-ble" />
        <Action label={t.back} onPress={() => reset('bleIntro')} secondary />
      </>}

      {(phase === 'connecting' || phase === 'reading') && <>
        <Text style={styles.sectionKicker}>02  /  ONE MOMENT</Text>
        <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.title}>{phase === 'connecting' ? t.connecting : t.reading}</Text>
        {phase === 'reading' && progress && <Text style={styles.body} testID="read-progress">{t.progress}: {progress.done} / {progress.total}</Text>}
        <View style={styles.notice}><Text style={styles.noticeText}>{t.safety}</Text></View>
        <Action label={t.cancel} onPress={() => reset()} secondary />
      </>}

      {phase === 'ready' && <>
        <Text style={styles.sectionKicker}>02  /  CONNECTED</Text><Text accessibilityRole="header" style={styles.title}>{t.connected}</Text>
        <View style={styles.notice}><Text style={styles.noticeText}>{t.notChecked}</Text></View>
        <Text style={styles.body}>{t.safety}</Text><Action label={t.read} onPress={() => void read()} testID="read-records" />
        <Action label={t.disconnect} onPress={() => reset()} secondary />
      </>}

      {phase === 'result' && result && <>
        <Text style={styles.sectionKicker}>{result.simulated ? t.demoLabel : t.realLabel}</Text>
        <Text accessibilityRole="header" style={styles.title}>{t.resultTitle}</Text><Text style={styles.body}>{t.resultIntro}</Text>
        {result.simulated && <View style={styles.notice}><Text style={styles.noticeText}>{t.noteSimulation}</Text></View>}
        {result.simulated && sample === 'cleared' && <Text style={styles.body}>{t.sampleClearedNote}</Text>}
        {result.simulated && sample === 'afterDrive' && <Text style={styles.body}>{t.sampleAfterDriveNote}</Text>}
        {result.incomplete && <View style={styles.notice}><Text style={styles.noticeText}>{t.incomplete}</Text></View>}
        {earlier && <View style={styles.card} testID="comparison">
          <Text style={styles.cardIndex}>{cardIndex('COMPARED')}</Text><Text style={styles.cardTitle}>{t.compareTitle}</Text>
          <Row label={t.comparePrevious} value={new Date(earlier.collectedAt).toLocaleTimeString()} />
          {comparisonLines(compareObservations(earlier, result), language).map(line => <View key={line} style={styles.codeBlock}>
            <Text style={styles.codeLine}>{line}</Text>
          </View>)}
          <Text style={styles.cardHint}>{t.compareHint}</Text>
        </View>}
        <View style={styles.card}>
          <Text style={styles.cardIndex}>{cardIndex('RECORDS')}</Text>
          <Row label={t.warning} value={result.milOn === null ? t.unknown : result.milOn ? t.on : t.off} />
          <Row label={t.stored} value={displayCodes(result.stored, t)} />
          <Row label={t.pending} value={displayCodes(result.pending, t)} />
        </View>
        {codes.length > 0 && <View style={styles.card}>
          <Text style={styles.cardIndex}>{cardIndex('CODE TYPES')}</Text><Text style={styles.cardTitle}>{t.codesTitle}</Text>
          {codes.map(code => <View key={code} style={styles.codeBlock}>
            <Text style={styles.codeName}>{code}</Text>
            {(describeCodeLines(code, language) ?? [t.unknown]).map(line => <Text key={line} style={styles.codeLine}>{line}</Text>)}
          </View>)}
          <Text style={styles.cardHint}>{t.codesHint}</Text>
        </View>}
        <View style={styles.card} testID="live-values">
          <Text style={styles.cardIndex}>{cardIndex('NOW')}</Text><Text style={styles.cardTitle}>{t.current}</Text>
          <Row label={t.engine} value={displayNumber(result.rpm, 'rpm', t, units)} />
          <Row label={t.coolant} value={displayNumber(result.coolant, '°C', t, units)} />
          {live.filter(([, , main]) => allLive || main).map(([label, value]) => <Row key={label} label={label} value={value} />)}
          <View style={styles.cardAction}>
            <Action label={allLive ? t.liveFewer : `${t.liveMore} (${moreLive})`} secondary expanded={allLive} testID="toggle-live"
              onPress={() => setAllLive(!allLive)} />
          </View>
          <Text style={styles.cardHint}>{t.currentHint}</Text>
        </View>
        <View style={styles.card} testID="freeze-frame">
          <Text style={styles.cardIndex}>{cardIndex('SNAPSHOT')}</Text><Text style={styles.cardTitle}>{t.freeze}</Text>
          <Row label={t.freezeCode} value={result.freezeStored === false ? t.freezeNone : result.freezeCode ?? t.unknown} />
          {result.freezeStored !== false && freezeRows(result, t, units).map(([label, value]) => <Row key={label} label={label} value={value} />)}
          {result.freezeStored !== false && <Text style={styles.cardHint}>{t.freezeHint}</Text>}
        </View>
        <View style={styles.card}>
          <Text style={styles.cardIndex}>{cardIndex('SELF-CHECKS')}</Text><Text style={styles.cardTitle}>{t.monitorsTitle}</Text>
          <Row label={t.monitorsDone} value={displayMonitorCount(result, t)} />
          <Row label={t.monitorsPending} value={displayUnfinished(result, t, language, '\n')} />
          <Text style={styles.cardHint}>{t.monitorsHint}</Text>
        </View>
        <View style={styles.card}>
          <Text style={styles.cardIndex}>{cardIndex('SINCE CLEARED')}</Text><Text style={styles.cardTitle}>{t.sinceTitle}</Text>
          <Row label={t.permanent} value={displayCodes(result.permanent, t)} />
          <Row label={t.warmups} value={displayHistory(result, 'warmupsSinceClear', t.times, t, units)} />
          <Row label={t.distanceSince} value={displayHistory(result, 'distanceSinceClear', 'km', t, units)} />
          <Row label={t.distanceMil} value={displayHistory(result, 'distanceWithMil', 'km', t, units)} />
          <Text style={styles.cardHint}>{t.sinceHint}</Text>
        </View>
        {buyer && <View style={styles.card} testID="buyer-questions">
          <Text style={styles.cardIndex}>{cardIndex('USED CAR')}</Text><Text style={styles.cardTitle}>{t.buyerTitle}</Text>
          {buyerQuestions(result, language, units).map(line => <View key={line} style={styles.codeBlock}>
            <Text style={styles.codeLine}>{line}</Text>
          </View>)}
        </View>}
        <Action label={units === 'metric' ? t.unitsImperial : t.unitsMetric} secondary testID="toggle-units"
          onPress={() => { setUnits(units === 'metric' ? 'imperial' : 'metric'); setShareStatus(''); }} />
        <Action label={buyer ? t.buyerHide : t.buyerShow} onPress={() => setBuyer(!buyer)} secondary testID="toggle-buyer" />
        <Action label={t.share} onPress={() => void share()} testID="share-note" />
        <Text style={styles.footnote}>{t.shareHint}</Text>{!!shareStatus && <Text accessibilityLiveRegion="polite" style={styles.footnote}>{shareStatus}</Text>}
        {result.simulated && sample === 'cleared' && <Action label={t.afterDriveButton} secondary testID="try-demo-after-drive"
          onPress={() => { reset(); void start('demo', 'afterDrive'); }} />}
        {!result.simulated && <Action label={t.readAgain} onPress={() => void read()} secondary />}
        <Action label={result.simulated ? t.sampleAgain : t.finish} onPress={() => reset()} secondary />
        <Text style={styles.footnote}>{t.help}</Text>
      </>}
    </ScrollView>
  </SafeAreaView>;
}

// The browser preview can be opened with ?textScale=2 to show the layout of a phone set to larger text.
const previewScale = Platform.OS === 'web'
  ? previewTextScale((globalThis as { location?: { search?: unknown } }).location?.search) : 1;

function makeStyles(c: Palette) {
  const styles = StyleSheet.create({
    safe: { flex: 1, backgroundColor: c.bg },
    topbar: { paddingHorizontal: 22, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    brand: { color: c.strong, fontSize: 11, letterSpacing: 1, fontWeight: '800', flexShrink: 1 },
    language: { minWidth: 46, minHeight: 40, borderRadius: 20, borderWidth: 1, borderColor: c.inputBorder, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 },
    languageText: { color: c.secondaryText, fontWeight: '700', fontSize: 12 },
    content: { paddingHorizontal: 20, paddingBottom: 42, maxWidth: 680, width: '100%', alignSelf: 'center' },
    hero: { backgroundColor: c.hero, padding: 25, borderRadius: 24, marginBottom: 16 },
    heroTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
    eyebrow: { color: c.heroAccent, fontSize: 10, letterSpacing: 1.5, fontWeight: '800', flexShrink: 1 },
    beta: { color: c.heroBadge, borderWidth: 1, borderColor: c.heroBadgeBorder, overflow: 'hidden', borderRadius: 20, paddingHorizontal: 9, paddingVertical: 4, fontSize: 11, fontWeight: '700', flexShrink: 0 },
    heroTitle: { color: c.heroTitle, fontSize: 27, lineHeight: 39, fontWeight: '800', marginTop: 22, letterSpacing: -0.4 },
    heroBody: { color: c.heroBody, fontSize: 15, lineHeight: 25, marginTop: 14 },
    heroLine: { marginTop: 24, flexDirection: 'row', alignItems: 'center', gap: 8 },
    dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: c.heroDot },
    heroMeta: { color: c.heroMeta, fontSize: 10, letterSpacing: 1.2, fontWeight: '700' },
    card: { backgroundColor: c.card, borderColor: c.cardBorder, borderWidth: 1, borderRadius: 20, padding: 21, marginBottom: 14 },
    cardIndex: { color: c.accent, fontSize: 11, letterSpacing: 1.2, fontWeight: '800', marginBottom: 10 },
    cardTitle: { color: c.strong, fontSize: 20, fontWeight: '800', lineHeight: 29, marginBottom: 7 },
    body: { color: c.body, fontSize: 15, lineHeight: 25, marginBottom: 18 },
    title: { color: c.strong, fontSize: 28, lineHeight: 39, fontWeight: '800', marginBottom: 14 },
    sectionKicker: { color: c.accent, fontWeight: '800', letterSpacing: 1.1, fontSize: 11, marginTop: 16, marginBottom: 10 },
    action: { minHeight: 52, backgroundColor: c.primary, borderRadius: 13, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 12, marginTop: 10 },
    actionText: { color: c.onPrimary, fontWeight: '800', fontSize: 15, textAlign: 'center' },
    actionSecondary: { backgroundColor: c.secondaryBg, borderWidth: 1, borderColor: c.secondaryBorder },
    actionSecondaryText: { color: c.secondaryText }, disabled: { opacity: 0.45 }, pressed: { opacity: 0.8 },
    notice: { backgroundColor: c.noticeBg, borderRadius: 14, padding: 16, marginBottom: 16 },
    noticeText: { color: c.noticeText, fontSize: 14, lineHeight: 23, fontWeight: '600' },
    smallNotice: { color: c.caution, fontSize: 13, lineHeight: 21, marginBottom: 6 },
    footnote: { color: c.muted, fontSize: 13, lineHeight: 21, marginTop: 12 },
    codeBlock: { borderTopWidth: 1, borderColor: c.hairline, paddingVertical: 13 },
    codeName: { color: c.strong, fontSize: 16, lineHeight: 23, fontWeight: '800', marginBottom: 4 },
    codeLine: { color: c.body, fontSize: 14, lineHeight: 22 },
    cardAction: { borderTopWidth: 1, borderColor: c.hairline, paddingTop: 3, paddingBottom: 13 },
    cardHint: { color: c.muted, fontSize: 13, lineHeight: 21, borderTopWidth: 1, borderColor: c.hairline, paddingTop: 12 },
    step: { flexDirection: 'row', gap: 13, marginVertical: 8 },
    stepNumber: { color: c.accent, fontWeight: '800', fontSize: 12, paddingTop: 4 },
    stepText: { color: c.body, fontSize: 15, lineHeight: 24, flex: 1 },
    inputLabel: { color: c.strong, fontWeight: '700', fontSize: 14, marginTop: 8, marginBottom: 6 },
    input: { backgroundColor: c.inputBg, borderWidth: 1, borderColor: c.inputBorder, borderRadius: 10, minHeight: 48, paddingHorizontal: 12, color: c.strong, fontSize: 16 },
    preset: { minHeight: 48, borderWidth: 1, borderColor: c.inputBorder, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, marginBottom: 8, backgroundColor: c.inputBg },
    presetChosen: { borderColor: c.link, borderWidth: 2, backgroundColor: c.secondaryBg },
    presetValue: { color: c.strong, fontSize: 15, fontWeight: '700' },
    presetNote: { color: c.muted, fontSize: 13, lineHeight: 20 },
    presetHint: { color: c.muted, fontSize: 13, lineHeight: 21, marginBottom: 6 },
    device: { backgroundColor: c.card, borderWidth: 1, borderColor: c.cardBorder, borderRadius: 14, padding: 16, marginBottom: 10, flexDirection: 'row', alignItems: 'center', gap: 10 },
    deviceName: { color: c.strong, fontWeight: '700', fontSize: 16, flex: 1 },
    deviceRight: { alignItems: 'flex-end', gap: 4 },
    deviceSuffix: { color: c.muted, fontSize: 13 },
    deviceChoose: { color: c.link, fontWeight: '700', fontSize: 13 },
    error: { color: c.error, fontSize: 14, lineHeight: 22, marginTop: 12 },
    row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, borderTopWidth: 1, borderColor: c.hairline, paddingVertical: 13 },
    // The label takes the room the value does not need, so short values do not force long labels to wrap.
    rowLabel: { color: c.muted, fontSize: 14, lineHeight: 21, flex: 1 },
    rowValue: { color: c.strong, fontSize: 15, lineHeight: 22, fontWeight: '700', textAlign: 'right', flexShrink: 1, maxWidth: '62%' },
    rowStacked: { borderTopWidth: 1, borderColor: c.hairline, paddingVertical: 13, gap: 4 },
    rowLabelStacked: { color: c.muted, fontSize: 14, lineHeight: 21 },
    rowValueStacked: { color: c.strong, fontSize: 15, lineHeight: 22, fontWeight: '700' },
  });
  // A phone enlarges the text itself. Only the browser preview has to be told to.
  if (previewScale === 1) return styles;
  const scaled: Record<string, object> = {};
  for (const [name, style] of Object.entries(styles)) scaled[name] = scaleText(style, previewScale);
  return scaled as typeof styles;
}
// One style sheet per setting, built once. The colours are in ../components/theme.
const sheets = { light: makeStyles(palettes.light), dark: makeStyles(palettes.dark) };
function useStyles() {
  return sheets[schemeOf(useColorScheme())];
}
