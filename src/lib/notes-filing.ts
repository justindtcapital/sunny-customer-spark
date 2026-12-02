import { PORTDEV_OPS } from "./portco-import";

export const OPERATIONS_FOLDER = PORTDEV_OPS;

/** Only normalize filing destinations; never rewrite source notes or ownership. */
export function normalizeOperationsFiling(value: string): string {
  return /^(?:PortCo Operations|PortCo Ops|PortCoOps|Port Operations|PortDevOps|PortDev Operations|PortDev Ops)$/i.test(value.trim())
    ? OPERATIONS_FOLDER
    : value;
}