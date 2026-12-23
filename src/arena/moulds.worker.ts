import type { MouldId } from "../core/types";
import { shapeOf, type Made } from "./moulds";

const page = globalThis as unknown as { postMessage(message: Made): void; onmessage: ((event: MessageEvent<readonly MouldId[]>) => void) | null };
page.onmessage = ({ data }) => {
  for (const mould of data) page.postMessage({ mould, shape: shapeOf(mould, false) });
};
