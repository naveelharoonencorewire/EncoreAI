import { Capacitor } from '@capacitor/core';

let cached: SpeechSynthesisVoice | null = null;
let resumeTimer: number | null = null;
let startTimer: number | null = null;
let generation = 0;
let nativeStop: Promise<void> = Promise.resolve();
const nativeSpeech = () => import('@capacitor-community/text-to-speech').then((module) => module.TextToSpeech);

// the API exposes no gender, which is why this matches on name
const MALE_VOICES = [
  'male',
  'david',
  'mark',
  'guy',
  'ryan',
  'brian',
  'christopher',
  'eric',
  'george',
  'james',
  'daniel',
  'alex',
  'tom',
  'fred',
  'aaron',
  'arthur',
  'oliver',
  'liam',
  'steffan',
  'roger',
  'thomas',
  'william',
];

function isMale(name: string): boolean {
  return MALE_VOICES.some((m) => new RegExp(`\\b${m}\\b`).test(name));
}

function score(v: SpeechSynthesisVoice): number {
  const n = v.name.toLowerCase();
  let s = 0;
  if (n.includes('natural') || n.includes('neural')) s += 100;
  if (isMale(n)) s += 70;
  if (n.includes('female')) s -= 40;
  if (n.includes('google')) s += 60;
  if (n.includes('premium') || n.includes('enhanced')) s += 50;
  if (n.includes('online')) s += 40;
  if (!v.localService) s += 20;
  if (n.includes('desktop') || n.includes('espeak')) s -= 60;
  if (v.default) s += 5;
  return s;
}

export function bestVoice(): SpeechSynthesisVoice | null {
  if (cached) return cached;
  const all = window.speechSynthesis?.getVoices() ?? [];
  if (all.length === 0) return null; // not loaded yet, voiceschanged will fire
  const en = all.filter((v) => v.lang.toLowerCase().startsWith('en'));
  const pool = en.length > 0 ? en : all;
  cached = [...pool].sort((a, b) => score(b) - score(a))[0] ?? null;
  return cached;
}

if (typeof window !== 'undefined' && window.speechSynthesis) {
  window.speechSynthesis.addEventListener('voiceschanged', () => {
    cached = null;
    bestVoice();
  });
  bestVoice();
}

export function speakable(text: string): string {
  return text
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^\s*[-*]\s+/gm, '')
    .replace(/[*_`>#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cancelSpeech(): void {
  generation += 1;
  if (startTimer !== null) {
    window.clearTimeout(startTimer);
    startTimer = null;
  }
  if (Capacitor.isNativePlatform()) {
    nativeStop = nativeStop
      .then(async () => {
        const speech = await nativeSpeech();
        await speech.stop();
      })
      .catch(() => undefined);
  }
  try {
    if (resumeTimer !== null) {
      window.clearInterval(resumeTimer);
      resumeTimer = null;
    }
    window.speechSynthesis?.cancel();
  } catch {
    // no TTS available
  }
}

export function speak(text: string, onEnd?: () => void): boolean {
  if (Capacitor.isNativePlatform()) {
    cancelSpeech();
    const current = generation;
    void nativeStop
      .then(async () => {
        if (generation !== current) return;
        const speech = await nativeSpeech();
        if (generation !== current) return;
        await speech.speak({ text: speakable(text), lang: 'en-US', rate: 1.02, pitch: 1, volume: 1, category: 'ambient' });
        if (generation === current) onEnd?.();
      })
      .catch(() => {
        if (generation !== current) return;
        window.dispatchEvent(
          new CustomEvent('nudge:notice', {
            detail: 'Read aloud is not available on this device. Please check the installed speech voices.',
          }),
        );
        onEnd?.();
      });
    return true;
  }
  const synth = window.speechSynthesis;
  if (!synth) return false;
  try {
    cancelSpeech();
    const current = generation;
    const utter = new SpeechSynthesisUtterance(speakable(text));
    const voice = bestVoice();
    if (voice) {
      utter.voice = voice;
      utter.lang = voice.lang;
    }
    utter.rate = 1.02;
    utter.pitch = 1;
    utter.volume = 1;
    const finish = (): void => {
      if (generation !== current) return;
      cancelSpeech();
      onEnd?.();
    };
    utter.onend = finish;
    utter.onerror = finish;

    // Chrome gives up partway through a long utterance unless poked
    resumeTimer = window.setInterval(() => {
      if (!synth.speaking) {
        cancelSpeech();
        return;
      }
      synth.pause();
      synth.resume();
    }, 10_000);

    // a beat after cancel() stops Chrome clipping the first word
    startTimer = window.setTimeout(() => {
      startTimer = null;
      if (generation === current) synth.speak(utter);
    }, 60);
    return true;
  } catch {
    cancelSpeech();
    return false;
  }
}
