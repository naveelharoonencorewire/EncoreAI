import { RESEARCH_TOOL } from './realtime';

export type HeadsUpKind = 'research' | 'account';

// said aloud in Nudge's own voice while a lookup runs, since a long silence on a voice call reads as Nudge having stopped working
// a web search is always slow, so it is said as soon as one starts and kept up through the long wait; an account lookup is usually
// quick, so it gets a heads-up only once it outlasts the quick answers
export const HEADS_UP_SCHEDULE: Record<HeadsUpKind, readonly number[]> = {
  research: [0, 10_000, 25_000],
  account: [2_000, 12_000],
};
// the line is still busy for a moment after a lookup is asked for, so the first heads-up tries again for a while rather than being lost
export const HEADS_UP_RETRY_MS = 250;
export const HEADS_UP_RETRIES = 12;

// one group per heads-up in the schedule, a few lines in each so a rep who searches twice in a row does not hear the same sentence twice
const LINES: Record<HeadsUpKind, readonly (readonly string[])[]> = {
  research: [
    [
      'Let me search the web for that. It may take a moment.',
      "I'm searching the web for that. Give me a moment.",
      "I'm looking that up online. This can take a moment.",
    ],
    ['Still searching, a few more seconds.', 'Still looking, this one takes a little longer.', 'Still on it, give me a few more seconds.'],
    ['Almost there, pulling the results together.', 'Nearly done, just wrapping up the search.', 'Still searching, almost there.'],
  ],
  account: [
    ['Pulling that up now.', 'Getting that for you now.', 'One moment while I pull that up.'],
    ['Still pulling that together.', 'Nearly there.', 'Still working on it.'],
  ],
};

// a web search is the slow one, so a turn that runs one is spoken of as a search even beside a quick lookup
export function headsUpKind(tools: readonly string[]): HeadsUpKind {
  return tools.includes(RESEARCH_TOOL) ? 'research' : 'account';
}

// which: the heads-up's place in the schedule; turn counts the lookups that have had a heads-up, so the wording rotates
export function headsUpLine(kind: HeadsUpKind, which: number, turn: number): string {
  const groups = LINES[kind];
  const options = groups[Math.min(Math.max(which, 0), groups.length - 1)];
  return options[((turn % options.length) + options.length) % options.length];
}
