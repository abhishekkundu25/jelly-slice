import { makeBank } from "./tuning";

self.onmessage = ({ data }: MessageEvent<number>) => {
  const bank = makeBank(data);
  self.postMessage(bank, { transfer: Object.values(bank).flat().map(s => s.buffer) });
};
