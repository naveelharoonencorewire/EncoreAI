function normalize(s: string): string {
  return (
    s
      .toLowerCase()
      // apostrophes are dropped, with no split on them, so "that's" becomes "thats"
      .replace(/['‘’]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

function tokens(s: string): string[] {
  return normalize(s).split(' ').filter(Boolean);
}

function core(text: string): string {
  return normalize(text)
    .replace(/^(hey |ok |okay |alright |no |nudge )+/g, '')
    .replace(/( please| now| nudge)+$/g, '')
    .trim();
}

const STOP_PHRASES = new Set([
  'stop',
  'stop it',
  'stop talking',
  'stop stop',
  'wait',
  'wait a minute',
  'wait a second',
  'hold on',
  'hold up',
  'enough',
  'thats enough',
  'that is enough',
  'cancel',
  'pause',
  'quiet',
  'be quiet',
  'shush',
  'shut up',
  'skip',
  'skip it',
  'moving on',
]);

// kept tight because a loose list swallows real questions
export function isStopCommand(text: string): boolean {
  return STOP_PHRASES.has(core(text));
}

// compared on words, recognition writes numbers out long-hand so an exact match never survives
export function looksLikeEcho(heard: string, spoken: string | null | undefined): boolean {
  if (!spoken) return false;
  const heardTokens = tokens(heard);
  if (heardTokens.length === 0) return false;
  // a single word is too short to attribute, so a barked "stop" is never mistaken for an echo
  if (heardTokens.length < 2) return false;
  const spokenTokens = new Set(tokens(spoken));
  if (spokenTokens.size === 0) return false;
  const hits = heardTokens.filter((t) => spokenTokens.has(t)).length;
  return hits / heardTokens.length >= 0.6;
}
