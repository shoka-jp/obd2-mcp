import os from "node:os";
import { checkCar, renderCheck, type CheckTarget } from "./check-car.js";
import { VERSION } from "./version.js";

export * from "./check-car.js";

/** The program and the computer it runs on, without the name of either the computer or its user. */
export const PROGRAM = `obd2-mcp ${VERSION} · Node ${process.versions.node} · ${os.type()} ${os.release()} (${process.platform}/${process.arch})`;

/** `obd2-mcp --check` */
export const runCheck = async (target: CheckTarget, now?: () => number): Promise<string> => renderCheck(await checkCar(target, { now }), { program: PROGRAM, advice: true });
