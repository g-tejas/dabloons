/**
 * Every connector the server knows. One that is not configured (its keys are
 * not in the environment) stays off. To add a source, write a `Connector`
 * (see connector.ts) and add it here.
 */
import type { Connector } from "./connector.ts";
import { fastmail } from "./fastmail.ts";
import { ibkr } from "./ibkr.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const CONNECTORS: Connector<any, any, any>[] = [fastmail, ibkr];
