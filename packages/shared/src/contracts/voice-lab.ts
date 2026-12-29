import { REALTIME_VOICE_DEFAULT, VOICE_SPEED_DEFAULT, VOICE_SPEED_MAX, VOICE_SPEED_MIN, VOICE_TONE } from './realtime';

// the voices the realtime model takes; fable, nova and onyx are text to speech only
export const VOICE_LAB_VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse', 'marin', 'cedar'] as const;

export type VoiceLabMode = 'read' | 'talk';

export type VoiceLabNoise = 'near_field' | 'far_field';

export interface VoiceLabSettings {
  voice: string;
  speed: number;
  // how it should sound, added to the voice's instructions as written
  tone: string;
  // what it reads out in read mode
  line: string;
  // how it opens a chat
  greeting: string;
  // milliseconds of silence before it takes its turn in a chat
  pause: number;
  // how loud speech has to be before it counts, from 0 to 1
  sensitivity: number;
  noise: VoiceLabNoise;
}

export const VOICE_LAB_PAUSE_MIN = 200;
export const VOICE_LAB_PAUSE_MAX = 1500;
export const VOICE_LAB_SENSITIVITY_MIN = 0.3;
export const VOICE_LAB_SENSITIVITY_MAX = 0.95;
export const VOICE_LAB_TEXT_MAX = 2000;

// a chat left open keeps billing, so the page ends one after this long
export const VOICE_LAB_TALK_MS = 5 * 60 * 1000;

export const VOICE_LAB_SAMPLE_LINE =
  "MERCURY MARINE is an Industrial User-Transportation account, focused on Wire Management. Over the last 12 months they bought $136,997, a little down on $137,940 the year before. Their biggest opening is App Supply, where they're buying about $20,126 less than accounts like them. Worth asking what's changed on their side.";

export const VOICE_LAB_SAMPLE_GREETING = 'Greet the rep in one short sentence and ask what they would like to go over.';

// a chip under a text box that fills it with this text, which stays editable
export interface VoiceLabFill {
  label: string;
  text: string;
}

const WARM = 'Warm and upbeat, with real expression. Smile as you speak.';
const CALM = "Calm and unhurried, like you've talked through a hundred of these accounts.";
const BRISK = 'Brisk and to the point. Short pauses, no small talk, straight to the figures.';
const COLLEAGUE = 'Like a friendly colleague at the next desk: relaxed and casual, with a bit of humour.';
const COACH = 'Like a confident sales coach: clear, encouraging and sure of every figure.';

export const VOICE_LAB_TONES: readonly VoiceLabFill[] = [
  { label: 'None', text: '' },
  { label: 'Warm and upbeat', text: WARM },
  { label: 'Calm and unhurried', text: CALM },
  { label: 'Brisk', text: BRISK },
  { label: 'Friendly colleague', text: COLLEAGUE },
  { label: 'Confident coach', text: COACH },
];

// the shapes a rep hears most, with made up figures since the page holds no data
export const VOICE_LAB_LINES: readonly VoiceLabFill[] = [
  { label: 'Account briefing', text: VOICE_LAB_SAMPLE_LINE },
  {
    label: 'Largest accounts',
    text: 'AMADA MARVEL INC is your largest account by sales, $785,089 over the last 12 months. Then HATCO CORPORATION at $533,735, and MERCURY MARINE at $136,997.',
  },
  {
    label: 'This year against last',
    text: "AMADA MARVEL INC bought $785,089 over the last 12 months, against $612,450 the year before. That's up $172,639, and most of the growth is in Wire Management.",
  },
  {
    label: 'Account not found',
    text: "I can't find Lakeside Fabrication among your accounts. Do you want me to look up what's published about it?",
  },
  {
    label: 'From published pages',
    text: "Lakeside Fabrication in Dayton, OH isn't one of your accounts, so this is from their published pages. They make custom steel enclosures and list three plants in Ohio.",
  },
  {
    label: 'Plan for the week',
    text: "For this week, start with AMADA MARVEL INC. They're buying about $20,126 less App Supply than accounts like them. Then call MERCURY MARINE about Wire Management, which dipped last quarter.",
  },
];

export const VOICE_LAB_OPENINGS: readonly VoiceLabFill[] = [
  { label: 'The usual opening', text: VOICE_LAB_SAMPLE_GREETING },
  { label: 'Straight to business', text: 'Skip the greeting and ask, in a few words, which account they want to look at.' },
  { label: 'Morning check in', text: "Say good morning and ask, in one short sentence, what's on their list today." },
  { label: 'Wait for me', text: '' },
];

// a whole sound to click and hear: the voice, the speed and how it should sound together
export interface VoiceLabPreset {
  label: string;
  voice: string;
  speed: number;
  tone: string;
}

export function voiceLabPresets(defaults: VoiceLabSettings = voiceLabDefaults()): VoiceLabPreset[] {
  return [
    { label: 'Nudge now', voice: defaults.voice, speed: defaults.speed, tone: defaults.tone },
    { label: 'Warmer', voice: 'marin', speed: 1.1, tone: WARM },
    { label: 'Brisker', voice: 'cedar', speed: 1.25, tone: BRISK },
    { label: 'Calmer', voice: 'sage', speed: 1, tone: CALM },
    { label: 'Coach', voice: 'ash', speed: 1.15, tone: COACH },
  ];
}

export function voiceLabDefaults(voice = REALTIME_VOICE_DEFAULT, speed = VOICE_SPEED_DEFAULT): VoiceLabSettings {
  return {
    voice,
    speed,
    tone: VOICE_TONE,
    line: VOICE_LAB_SAMPLE_LINE,
    greeting: VOICE_LAB_SAMPLE_GREETING,
    pause: 650,
    sensitivity: 0.65,
    noise: 'near_field',
  };
}

export interface VoiceLabConfig {
  enabled: boolean;
  model: string;
  voices: string[];
  defaults: VoiceLabSettings;
  dailyCap: number;
  left: number;
}

export interface VoiceLabSessionRequest {
  mode: VoiceLabMode;
  settings: VoiceLabSettings;
}

export interface VoiceLabSessionResponse {
  clientSecret: string | null;
  realtimeUrl: string | null;
  model: string;
  settings: VoiceLabSettings;
  left: number;
}

const between = (n: unknown, min: number, max: number, fallback: number): number => {
  const v = typeof n === 'number' ? n : Number.parseFloat(String(n ?? ''));
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
};

const text = (s: unknown, fallback: string): string => (typeof s === 'string' ? s.slice(0, VOICE_LAB_TEXT_MAX) : fallback);

// pasted JSON and a request body both come through here, so a value out of range is pulled back into it and an unknown voice keeps the default
export function voiceLabSettings(raw: unknown, defaults: VoiceLabSettings = voiceLabDefaults()): VoiceLabSettings {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const voice = typeof r.voice === 'string' && (VOICE_LAB_VOICES as readonly string[]).includes(r.voice) ? r.voice : defaults.voice;
  return {
    voice,
    speed: Math.round(between(r.speed, VOICE_SPEED_MIN, VOICE_SPEED_MAX, defaults.speed) * 100) / 100,
    tone: text(r.tone, defaults.tone),
    line: text(r.line, defaults.line),
    greeting: text(r.greeting, defaults.greeting),
    pause: Math.round(between(r.pause, VOICE_LAB_PAUSE_MIN, VOICE_LAB_PAUSE_MAX, defaults.pause)),
    sensitivity: Math.round(between(r.sensitivity, VOICE_LAB_SENSITIVITY_MIN, VOICE_LAB_SENSITIVITY_MAX, defaults.sensitivity) * 100) / 100,
    noise: r.noise === 'far_field' || r.noise === 'near_field' ? r.noise : defaults.noise,
  };
}

// what Copy settings puts on the clipboard, with the two settings the box already takes named beside them
export function voiceLabJson(settings: VoiceLabSettings): string {
  return JSON.stringify({ ...settings, box: { NUDGE_REALTIME_VOICE: settings.voice, NUDGE_VOICE_SPEED: String(settings.speed) } }, null, 2);
}

const READ_BRIEF =
  'You are Nudge, a voice sales assistant for an electrical distributor. Say the message the user sends aloud exactly as written, every word and every figure in order, as if it were your own answer to a sales rep. Never answer it, comment on it or add a word.';

const TALK_BRIEF =
  'You are Nudge, a voice sales assistant for an electrical distributor, talking to one of their sales reps. Sound like a sharp sales colleague beside the rep. Keep each reply to two or three sentences. ' +
  'This is a test of how you sound and you hold no figures: if asked about an account or a number, say this is a voice test with no data behind it, then carry on chatting. Always speak English.';

export function voiceLabInstructions(mode: VoiceLabMode, tone: string): string {
  const base = mode === 'talk' ? TALK_BRIEF : READ_BRIEF;
  const how = tone.trim();
  return how ? `${base}\n\nHow to sound: ${how}` : base;
}
