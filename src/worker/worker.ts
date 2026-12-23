import { FIRST } from "../core/first.ts";
import { Helper } from "./helper.ts";
import type { Order, Report } from "./messages.ts";

const page = globalThis as unknown as {
  postMessage(message: unknown, transfer: ArrayBuffer[]): void;
  onmessage: ((event: MessageEvent<Order>) => void) | null;
};
const helper = new Helper((report, transfer) => page.postMessage(report, transfer));

/** Work goes in small parts with a look at the mail in between, so that a cut never waits for more than one step. */
const { port1, port2 } = new MessageChannel();
let busy = false;
port1.onmessage = () => {
  busy = helper.work();
  if (busy) port2.postMessage(null);
};
page.onmessage = ({ data }) => {
  helper.take(data);
  if (busy) return;
  busy = true;
  port2.postMessage(null);
};
page.postMessage({ kind: "awake" } satisfies Report, []);
// The page waits for this one. An order for it would only come when the page is idle, at least in Chrome.
helper.take({ kind: "mould", mould: FIRST.mould });
helper.work();
helper.warmUp();
