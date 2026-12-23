import type { MouldId } from "../core/types";
import { cast } from "./moulds";

onmessage = ({ data }: MessageEvent<readonly MouldId[]>) => {
  for (const mould of data) postMessage(cast(mould));
};
