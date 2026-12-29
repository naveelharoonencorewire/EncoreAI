import type { LiveSessionResponse, RealtimeSessionRequest } from '@nudge/shared';
import { VISUAL_OFFER } from '@nudge/shared';
import { createLiveSession, endSession, reportLiveUsage } from './realtime-api';
import { voiceHeaders } from '../api';

// what GPT-Live tells the page, each event already picked out of the data channel
export interface LiveHandlers {
  onStarted: () => void;
  onRemoteAudio?: (stream: MediaStream) => void;
  onHeard: (delta: string) => void;
  onSaid: (delta: string) => void;
  onDelegation: (id: string) => void;
  onClosed: (reason: string) => void;
  onError: (message: string) => void;
}

export interface LiveConnection {
  session: LiveSessionResponse;
  send: (event: Record<string, unknown>) => boolean;
  close: (reason?: string) => Promise<void>;
}

// ICE is gathered whole before the offer goes, since the server sends OpenAI one offer and gets one answer back
const ICE_WAIT_MS = 10_000;
export const LIVE_CLOSE_WAIT_MS = 3_000;

function iceGathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', changed);
      resolve();
    };
    const changed = (): void => {
      if (pc.iceGatheringState === 'complete') done();
    };
    const timer = setTimeout(done, ICE_WAIT_MS);
    pc.addEventListener('icegatheringstatechange', changed);
  });
}

// audio rides the media tracks both ways and the events ride the oai-events channel, which has to exist before the offer is made
export async function connectLive(
  token: string,
  stream: MediaStream,
  conversation: RealtimeSessionRequest,
  h: LiveHandlers,
): Promise<LiveConnection> {
  // final usage can arrive after the rep has switched distributors, and still belongs to the scope that opened the call
  const headers = voiceHeaders(token);
  const pc = new RTCPeerConnection();
  const audioEl = document.createElement('audio');
  audioEl.autoplay = true;
  pc.ontrack = (e) => {
    const remote = e.streams[0];
    audioEl.srcObject = remote;
    if (remote) h.onRemoteAudio?.(remote);
  };
  for (const track of stream.getAudioTracks()) pc.addTrack(track, stream);
  const channel = pc.createDataChannel('oai-events');
  let closed = false;
  let closing = false;
  let session: LiveSessionResponse | undefined;
  let seconds: number | null = null;
  let finalUsage = false;
  let usageWrite = Promise.resolve();
  let finishClosed!: () => void;
  const finalized = new Promise<void>((resolve) => {
    finishClosed = resolve;
  });
  let closePromise: Promise<void> | null = null;
  const close = (reason = 'user_stopped'): Promise<void> => {
    if (closePromise) return closePromise;
    closing = true;
    for (const track of stream.getAudioTracks()) track.stop();
    // stop playback now, but keep the event channel alive until the provider sends final usage
    audioEl.srcObject = null;
    closePromise = (async () => {
      try {
        if (!closed && channel.readyState === 'open') {
          channel.send(JSON.stringify({ type: 'session.close' }));
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, LIVE_CLOSE_WAIT_MS);
            void finalized.then(() => {
              clearTimeout(timer);
              resolve();
            });
          });
        }
        let writing: Promise<void>;
        do {
          writing = usageWrite;
          await writing;
        } while (writing !== usageWrite);
        if (!finalUsage && session) h.onError('GPT-Live final usage is incomplete');
      } catch {
        h.onError('GPT-Live final usage is incomplete');
      } finally {
        closed = true;
        finishClosed();
        channel.close();
        pc.close();
        if (session) endSession(token, session.sessionId, reason, headers);
      }
    })();
    return closePromise;
  };
  const usage = (raw: number | undefined, final: boolean): void => {
    if (!session || typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || raw > 7_200) return;
    if (raw < (seconds ?? 0)) return;
    seconds = raw;
    const report = { sessionId: session.sessionId, seconds, final };
    // Send snapshots in order, so closing waits for every pending upload, not just the last request started.
    usageWrite = usageWrite
      .then(() => reportLiveUsage(token, report, headers))
      .then(() => {
        if (final) finalUsage = true;
      })
      .catch(() => {
        h.onError('GPT-Live usage could not be recorded');
      });
  };
  channel.onmessage = (m: MessageEvent<string>) => {
    let event: {
      type?: string;
      delta?: string;
      delegation?: { id?: string; target?: string };
      reason?: string;
      error?: { message?: string };
      usage?: { seconds?: number };
    };
    try {
      event = JSON.parse(m.data) as typeof event;
    } catch {
      return;
    }
    switch (event.type) {
      case 'session.usage.updated':
        if (!closed) usage(event.usage?.seconds, false);
        break;
      case 'session.started':
        h.onStarted();
        break;
      case 'session.input_transcript.delta':
        if (event.delta) h.onHeard(event.delta);
        break;
      case 'session.output_transcript.delta':
        if (event.delta) h.onSaid(event.delta);
        break;
      case 'session.delegation.created':
        if (event.delegation?.id && event.delegation.target === 'client') h.onDelegation(event.delegation.id);
        break;
      case 'session.closed':
        usage(event.usage?.seconds, true);
        closed = true;
        finishClosed();
        if (!closing) {
          void close(`live_${event.reason ?? 'closed'}`);
          h.onClosed(event.reason ?? 'closed');
        }
        break;
      case 'error':
        h.onError(event.error?.message ?? 'GPT-Live reported an error');
        break;
      default:
        break;
    }
  };
  pc.onconnectionstatechange = () => {
    if (!closing && !closed && (pc.connectionState === 'failed' || pc.connectionState === 'disconnected')) {
      void close(`live_connection_${pc.connectionState}`);
      h.onClosed(`connection_${pc.connectionState}`);
    }
  };
  try {
    await pc.setLocalDescription(await pc.createOffer());
    await iceGathered(pc);
    const sdp = pc.localDescription?.sdp;
    if (!sdp) throw new Error('no local SDP offer');
    session = await createLiveSession(token, { sdp, ...conversation }, headers);
    await pc.setRemoteDescription({ type: 'answer', sdp: session.sdp });
    return {
      session,
      send: (event) => {
        if (closing || closed || channel.readyState !== 'open') return false;
        channel.send(JSON.stringify(event));
        return true;
      },
      close,
    };
  } catch (e) {
    await close('connection_failed');
    throw e;
  }
}

// an append carries at most 500 tokens, so a long answer is cut at the last sentence that fits and the rest stays on screen
export const LIVE_SAY_CHARS = 1800;

export function fitForLive(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= LIVE_SAY_CHARS) return flat;
  const offer = flat.endsWith(VISUAL_OFFER) ? ` ${VISUAL_OFFER}` : '';
  const ending = ` The rest is on screen.${offer}`;
  const cut = flat.slice(0, LIVE_SAY_CHARS - ending.length);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  return `${end > LIVE_SAY_CHARS / 2 ? cut.slice(0, end + 1) : cut.trimEnd()}${ending}`;
}
