import type { RealtimeReaderResponse } from '@nudge/shared';
import { createReader } from './realtime-api';
import { cancelSpeech, speak, speakable } from './speech';

// how long the reader may take to start speaking before it is tried once more
export const READER_START_MS = 8_000;

export const READ_ALOUD_FAILED = "Read aloud didn't come through this time. The answer is on screen.";

let current: { stop(): void } | null = null;

export function stopReading(): void {
  current?.stop();
  current = null;
  cancelSpeech();
}

// read out in the conversation's voice, tried twice, and never in the browser's own voice on a live server, since a customer hearing it reads as broken
export async function readAloud(
  user: string,
  text: string,
  mint: (user: string) => Promise<RealtimeReaderResponse> = createReader,
): Promise<'voice' | 'browser' | 'failed'> {
  stopReading();
  const said = speakable(text);
  if (!said) return 'failed';
  const mine = { stop: () => undefined as void };
  current = mine;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const reader = await mint(user);
      if (current !== mine) return 'voice';
      // a fake reader comes only from a server started offline on purpose, where the browser voice is the simulator's own
      if (reader.mode === 'fake') {
        current = null;
        speak(said);
        return 'browser';
      }
      if (reader.clientSecret && reader.realtimeUrl) {
        const handle = await read(reader.clientSecret, reader.realtimeUrl, said);
        if (current !== mine) {
          handle.stop();
          return 'voice';
        }
        current = handle;
        return 'voice';
      }
    } catch {
      // tried once more, then left on screen
    }
    if (current !== mine) return 'voice';
  }
  current = null;
  window.dispatchEvent(new CustomEvent('nudge:notice', { detail: READ_ALOUD_FAILED }));
  return 'failed';
}

// a receive-only line, since the reader listens to nothing, and the text goes down the event channel
async function read(secret: string, url: string, text: string): Promise<{ stop(): void }> {
  const pc = new RTCPeerConnection();
  const audio = document.createElement('audio');
  audio.autoplay = true;
  pc.ontrack = (e) => {
    audio.srcObject = e.streams[0];
  };
  pc.addTransceiver('audio', { direction: 'recvonly' });
  const channel = pc.createDataChannel('oai-events');
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    if (timer) clearTimeout(timer);
    channel.close();
    pc.close();
    audio.srcObject = null;
  };
  try {
    const started = new Promise<void>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('reader did not start')), READER_START_MS);
      channel.onmessage = (m: MessageEvent<string>) => {
        const e = JSON.parse(m.data) as { type?: string };
        if (e.type === 'output_audio_buffer.started') {
          if (timer) clearTimeout(timer);
          resolve();
        } else if (e.type === 'error') {
          if (timer) clearTimeout(timer);
          reject(new Error('reader error'));
        } else if (e.type === 'output_audio_buffer.stopped') stop();
      };
      channel.onopen = () => {
        channel.send(
          JSON.stringify({
            type: 'conversation.item.create',
            item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] },
          }),
        );
        channel.send(JSON.stringify({ type: 'response.create' }));
      };
    });
    // a connect that fails first leaves this to reject later with nobody waiting on it
    started.catch(() => undefined);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const res = await fetch(url, {
      method: 'POST',
      body: offer.sdp ?? '',
      headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/sdp' },
    });
    if (!res.ok) throw new Error(`reader connect ${res.status}`);
    await pc.setRemoteDescription({ type: 'answer', sdp: await res.text() });
    await started;
    return { stop };
  } catch (e) {
    stop();
    throw e;
  }
}
