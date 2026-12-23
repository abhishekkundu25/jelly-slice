import type { MouldId } from "../core/types";
import type { GadgetId, ToolId } from "./index";

const icon = (body: string) =>
  `<svg viewBox="0 0 24 24" fill="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const toolIcons: Record<ToolId, string> = {
  hand: icon(
    `<path fill="none" stroke="currentColor" stroke-width="2.7" d="M8.6 12V5.4M11.7 11V3.4M14.8 11V4.2M17.8 12.5V7M8.4 16.8 4.5 12.6"/>
     <path d="M7.25 11h11.9v4.6c0 4-2.5 6.4-6 6.4-2.6 0-4.2-1.1-5.3-3.1L6.3 16z"/>`,
  ),
  poke: icon(
    `<path fill="none" stroke="currentColor" stroke-width="2.8" d="M8.8 9v8.2"/>
     <path d="M7.4 5.2C7.4 3 8.8 1.5 11 1.5h4.3c2.2 0 3.7 1.6 3.7 3.7v4.6a1.35 1.35 0 0 1-2.7 0v1a1.35 1.35 0 0 1-2.7 0v.6a1.35 1.35 0 0 1-2.7 0V9.5H7.4z"/>
     <path fill="none" stroke="currentColor" stroke-width="1.7" d="M2.2 18.2c2.9 0 3.4 3.8 6.6 3.8s3.7-3.8 6.6-3.8h6.4"/>`,
  ),
  slice: icon(
    `<path d="M11.6 5.4 5.8 20.6H4c-1.6 0-2.7-1.2-2.5-2.8l.9-6.6C3 7.5 6 5 9.7 5c.7 0 1.3.1 1.9.4z"/>
     <path d="M16.2 7.3c2.9 1 4.9 3.1 5.3 5.9l.7 4.6c.2 1.6-.9 2.8-2.5 2.8H11.1z"/>
     <path d="M17.9.6 14 12.4 7.2 23.6 11.1 11.7z"/>`,
  ),
  hammer: icon(
    `<g transform="rotate(40 12 12)"><rect x="4.2" y="1.2" width="15.6" height="7.6" rx="1.8"/>
     <rect x="10.5" y="9.8" width="3" height="13.7" rx="1.5"/></g>`,
  ),
  spatula: icon(
    `<g transform="rotate(45 12 12)"><path fill-rule="evenodd" d="M8.3-1.5h7.4c1 0 1.7.8 1.6 1.8l-.7 7.9c-.1 1.3-1.2 2.2-2.4 2.2H9.8c-1.2 0-2.3-.9-2.4-2.2L6.7.3c-.1-1 .6-1.8 1.6-1.8zM9 1.3l.3 5.8h1.3V1.3zm3.7 0v5.8H14l.3-5.8z" transform="translate(0 .5)"/>
     <rect x="10.7" y="9.5" width="2.6" height="15.5" rx="1.3"/></g>`,
  ),
  time: icon(
    `<circle class="jl-past" cx="12" cy="12" r="11.4" pathLength="100" fill="none" stroke="currentColor" stroke-width="1.9" transform="matrix(0 -1 -1 0 24 24)"/>
     <g class="jl-gem"><path d="M8.2 4.6h7.6L19 7.8v8.4l-3.2 3.2H8.2L5 16.2V7.8z"/>
     <path d="M8.2 4.6h7.6L19 7.8l-3.2 1.4-1.4-1.4H9.6L8.2 9.2 5 7.8zM8.2 13.2l4.8-5.4h1.4l1.4 1.4v.4l-5.9 6.6h-.3l-1.4-1.4z"/>
     <path d="M5 16.2l3.2-1.4 1.4 1.4h4.8l1.4-1.4 3.2 1.4-3.2 3.2H8.2z"/></g>`,
  ),
};

export const gadgetIcons: Record<GadgetId, string> = {
  hole: icon(
    `<circle cx="12" cy="12" r="4.6"/>
     <path fill="none" stroke="currentColor" stroke-width="2.5" d="M4.5 13.5C3.3 7.3 8.5 3.2 13.6 4.2c2.3.4 4.2 1.5 6.4 1M19.5 10.5c1.2 6.2-4 10.3-9.1 9.3-2.3-.4-4.2-1.5-6.4-1"/>`,
  ),
  grinder: icon(
    `<path d="M4 2.5h12c.8 0 1.2.8.8 1.5L14.3 8H5.7L3.2 4c-.4-.7 0-1.5.8-1.5zM5.5 9.5h9c.8 0 1.5.7 1.5 1.5v4c0 .8-.7 1.5-1.5 1.5h-2V20h2.3a1.2 1.2 0 0 1 0 2.4H5.2a1.2 1.2 0 0 1 0-2.4h2.3v-3.5h-2C4.7 16.5 4 15.8 4 15v-4c0-.8.7-1.5 1.5-1.5z"/>
     <path fill="none" stroke="currentColor" stroke-width="2.2" d="M17 13h3.5V7.5"/><circle cx="20.5" cy="6.3" r="2.1"/>`,
  ),
  float: icon(
    `<path transform="rotate(-16 12 9)" d="M8.7 2.5h6.6c.8 0 1.5.5 1.7 1.3l1.9 8c.3 1.1-.5 2.2-1.7 2.2H6.8c-1.2 0-2-1.1-1.7-2.2l1.9-8c.2-.8.9-1.3 1.7-1.3z"/>
     <path fill="none" stroke="currentColor" stroke-width="2.2" d="M7.5 20.8h9"/>`,
  ),
};

/** A jelly with a pocket. The pocket has the colour of what is in it. */
export const fillingIcon = icon(
  `<path d="M8 3.5h8c1 0 1.9.7 2.1 1.7l2.6 12.6c.3 1.4-.8 2.7-2.2 2.7h-13c-1.4 0-2.5-1.3-2.2-2.7L5.9 5.2C6.1 4.2 7 3.5 8 3.5z"/>
   <path class="jl-pocket" d="M12 7.2c2.6 2.9 3.9 4.9 3.9 6.6a3.9 3.9 0 0 1-7.8 0c0-1.7 1.3-3.7 3.9-6.6z"/>`,
);

export const mouldIcons: Record<MouldId, string> = {
  wedge: icon(
    `<path d="M12.6 3.2 20 15.3c-4.8 2.5-11.2 2.5-16 0L11.4 3.2c.3-.5.9-.5 1.2 0z"/><path fill="none" stroke="currentColor" stroke-width="2.2" d="M3 18.3c5.6 2.9 12.4 2.9 18 0"/>`,
  ),
  wheel: icon(
    `<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="9.7" fill="none" stroke="currentColor" stroke-width="1.8"/>`,
  ),
  pudding: icon(
    `<path d="M7.8 5h8.4c.8 0 1.5.5 1.7 1.3l.6 2.5c-1.1 1-2.2 1-3.3 0-1.1 1-2.1 1-3.2 0-1.1 1-2.1 1-3.2 0-1.1 1-2.2 1-3.3 0l.6-2.5C6.3 5.5 7 5 7.8 5z"/>
     <path d="M5.1 10.5c1.2.7 2.5.6 3.7-.1 1.1.8 2.1.8 3.2.1 1.1.7 2.1.7 3.2-.1 1.2.7 2.5.8 3.7.1l1.7 6.8c.2 1-.5 1.9-1.5 1.9H4.9c-1 0-1.7-.9-1.5-1.9z"/>`,
  ),
  burr: icon(`<path d="M12 2l2 5 5-2-2 5 5 2-5 2 2 5-5-2-2 5-2-5-5 2 2-5-5-2 5-2-2-5 5 2z"/>`),
  cube: icon(
    `<path stroke="currentColor" stroke-width="1.2" d="M12 3.2 19.2 7 12 10.8 4.8 7zM4 9.2l7 3.7v7.5L4 16.7zM20 9.2l-7 3.7v7.5l7-3.7z"/>`,
  ),
  ring: icon(
    `<path fill-rule="evenodd" d="M12 5c5.2 0 9.3 2.3 9.3 5.7v3C21.3 17 17.2 19.5 12 19.5S2.7 17 2.7 13.7v-3C2.7 7.3 6.8 5 12 5zm0 3.3c-2.3 0-4 .9-4 2.1s1.7 2.1 4 2.1 4-.9 4-2.1-1.7-2.1-4-2.1z"/>`,
  ),
  heart: icon(
    `<path d="M12 20.5C6.5 16.8 2.8 13.3 2.8 9.1 2.8 6.2 5 4 7.7 4c1.8 0 3.3.9 4.3 2.4C13 4.9 14.5 4 16.3 4 19 4 21.2 6.2 21.2 9.1c0 4.2-3.7 7.7-9.2 11.4z"/>`,
  ),
  star: icon(
    `<path stroke="currentColor" stroke-width="2.6" d="m12 4.2 2.3 5 5.4.6-4 3.7 1.1 5.4L12 16.2l-4.8 2.7 1.1-5.4-4-3.7 5.4-.6z"/>`,
  ),
  dome: icon(`<path d="M12 5.5c5.1 0 9 4 9 9.2v1.8c0 1.1-.8 2-2 2H5c-1.2 0-2-.9-2-2v-1.8c0-5.2 3.9-9.2 9-9.2z"/>`),
  bear: icon(
    `<circle cx="8.2" cy="3.7" r="2"/><circle cx="15.8" cy="3.7" r="2"/><ellipse cx="12" cy="6.7" rx="4.9" ry="4.5"/>
     <ellipse cx="12" cy="15.2" rx="5" ry="5.6"/>
     <path fill="none" stroke="currentColor" stroke-width="3.4" d="m8.5 12.6-2.8 1.5M15.5 12.6l2.8 1.5M8.7 19.3l-1.5 1.8M15.3 19.3l1.5 1.8"/>`,
  ),
  bunny: icon(
    `<path fill="none" stroke="currentColor" stroke-width="3.3" d="M10 7.5 8.9 2.7M14 7.5l1.1-4.8"/>
     <ellipse cx="12" cy="9.6" rx="4.3" ry="3.7"/><ellipse cx="12" cy="17.2" rx="5" ry="4.8"/>
     <path fill="none" stroke="currentColor" stroke-width="3" d="m8.6 20.6-1.6.2M15.4 20.6l1.6.2"/>`,
  ),
  duck: icon(
    `<path fill-rule="evenodd" d="M14.6 3.2a4.7 4.7 0 0 1 4.6 3.9l2.5.4c1 .2 1 1.6 0 1.9l-2.8.7c-.3.9-.8 1.6-1.4 2.3 1.6.9 2.4 2.3 2.4 4 0 3-2.7 4.9-6.6 4.9h-3C5.7 21.3 2.3 18 2.3 13.4v-2.1c0-.8.9-1.2 1.5-.7 1.7 1.4 3.7 1.9 6.9 1.6a4.7 4.7 0 0 1 3.9-9zM15.8 5.9a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2z"/>`,
  ),
  octopus: icon(
    `<path fill-rule="evenodd" d="M12 2.6c4 0 6.7 2.9 6.7 6.5 0 2.2-.8 3.7-1.7 5.2H7C6.1 12.8 5.3 11.3 5.3 9.1c0-3.6 2.7-6.5 6.7-6.5zM9.5 8.2a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6zm5 0a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z"/>
     <path fill="none" stroke="currentColor" stroke-width="2.7" d="M7.9 13.7c-.3 2.9-2.1 4.1-5 3.5M10.5 14.5c0 3-1 5.1-3.2 6.2M13.5 14.5c0 3 1 5.1 3.2 6.2M16.1 13.7c.3 2.9 2.1 4.1 5 3.5"/>`,
  ),
};

const line = (d: string) => `<path fill="none" stroke="currentColor" stroke-width="2" d="${d}"/>`;
const speaker = `<path d="M3 9.7c0-.6.4-1 1-1h3.3l4.3-3.8c.6-.5 1.4-.1 1.4.7v12.8c0 .8-.8 1.2-1.4.7l-4.3-3.8H4c-.6 0-1-.4-1-1z"/>`;

export const actionIcons = {
  settings: icon(
    `${line("M3.5 8h5M15.5 8h5M3.5 16h9M19.5 16h1")}<circle cx="12" cy="8" r="2.9"/><circle cx="16" cy="16" r="2.9"/>`,
  ),
  reset: icon(`${line("M5.3 8.2A7.7 7.7 0 1 1 4.3 12.8")}<path d="M3.5 3.7c0-.7.8-1 1.3-.6l5.1 4.6c.6.5.2 1.4-.5 1.4H4.3c-.4 0-.8-.3-.8-.8z"/>`),
  drop: icon(
    `${line("M18 2.5v7M14.5 6h7")}
     <path d="M6.6 8.5h5.6c.5 2 2.3 3.5 4.5 3.5h.2l1.8 7.1c.3 1.2-.5 2.3-1.7 2.3H4.4c-1.2 0-2-1.1-1.7-2.3L5 9.7c.2-.7.8-1.2 1.6-1.2z"/>`,
  ),
  slow: icon(
    `<path fill-rule="evenodd" d="M9.3 3.7a6.9 6.9 0 1 1 0 13.8 6.9 6.9 0 0 1 0-13.8zM9.3 14.6a4 4 0 1 0-4-4h1.9a2.1 2.1 0 1 1 2.1 2.1z"/>
     <path fill="none" stroke="currentColor" stroke-width="3" d="M3 19.3h11.2c3.3 0 4.8-1.7 4.8-4.6v-2.9"/>
     <path fill="none" stroke="currentColor" stroke-width="1.5" d="M18.4 10.8 17.6 6.5M20 10.8l1.7-3.9"/>`,
  ),
  sound: icon(`${speaker}${line("M16.2 9.3a4 4 0 0 1 0 5.4M18.8 6.7a7.6 7.6 0 0 1 0 10.6")}`),
  muted: icon(`${speaker}${line("m16.7 9.5 5 5M21.7 9.5l-5 5")}`),
};
