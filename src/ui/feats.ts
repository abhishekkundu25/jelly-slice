import { STEPS } from "../game/steps";

/** What a feat is called once it is done. Those that are named by what one sees keep their name. */
const DONE: Readonly<Record<string, string>> = {
  star: "You cut the star",
  late: "Just before it was gone",
  clear: "Nothing whole left in the sky",
  caught4: "The star caught 4",
  caught5: "The star caught 5",
  row5: "5 whole ones in 5 strokes",
  day: "Today's round",
  quick2: "Two waves on their way up",
  heart: "A heart came back",
  carved: "A giant in 5 cuts",
  burned: "A burr burned by the star",
  gold: "You caught the golden duck",
  clear5: "The sky, cleared 5 times",
  asleep: "A burr, before it lit up",
  starLine3: "A line of 3, and the star",
  row20: "20 whole ones in 20 strokes",
  calm2: "2 minutes and no heart lost",
};

export const doneName = (id: string): string => {
  const text = DONE[id] ?? STEPS.find((step) => step.id === id)?.text ?? "";
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** Of several that were done in a round the hardest, or null. That one played the round of the day, its card says anyway. */
export function hardestOf(done: readonly string[]): string | null {
  const id = STEPS.findLast((step) => step.id !== "day" && done.includes(step.id))?.id;
  return id ? doneName(id) : null;
}
