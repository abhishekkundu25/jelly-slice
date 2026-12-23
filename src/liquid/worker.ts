import { Keeper } from "./keeper";
import { HELLO, type Mail } from "./messages";

const page = globalThis as unknown as {
  postMessage(message: unknown, transfer?: ArrayBuffer[]): void;
  onmessage: ((event: MessageEvent) => void) | null;
};

/** What nobody waits for is done in small parts with a look at the mail in between. */
const { port1, port2 } = new MessageChannel();
let busy = false;
page.onmessage = ({ data: { names, isTouched } }: MessageEvent<{ names: readonly string[]; isTouched: boolean }>) => {
  const keeper = new Keeper(names, isTouched, (answer, transfer) => page.postMessage(answer, transfer));
  port1.onmessage = () => {
    busy = keeper.idle();
    if (busy) port2.postMessage(null);
  };
  page.onmessage = ({ data }: MessageEvent<Mail>) => {
    keeper.take(data);
    if (busy) return;
    busy = true;
    port2.postMessage(null);
  };
  page.postMessage(HELLO);
};
