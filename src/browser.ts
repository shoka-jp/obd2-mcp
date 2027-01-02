/** The entry for a page in a browser: the reading code without Node.js, MCP library and clearing of codes. See docs/browser.md. */
export { VERSION } from "./version.js";
export { MockTransport, MOCK_SCENARIOS } from "./mock.js";
export { checkCar, renderCheck, verdict, verdictText } from "./check-car.js";
export { codesSince, compareReports, sinceClear } from "./compare.js";
export { renderComparison } from "./compare-text.js";
export { nextStep } from "./hints.js";
export { readCar } from "./read-car.js";
export { Recording } from "./recording.js";
export { partsOf, renderReport } from "./report-text.js";
export { StreamTransport } from "./stream.js";
export { bleRequest, probeSerial, WebBluetoothTransport, WebSerialTransport } from "./web.js";
