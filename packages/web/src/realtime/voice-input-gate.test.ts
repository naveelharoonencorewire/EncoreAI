import { describe, it, expect, vi, afterEach } from 'vitest';
import { VoiceInputGate } from './voice-input-gate';
import { validateSpeech } from './speech-validation';

function setup(mode: 'hands-free' | 'push-to-talk' = 'hands-free') {
  const send = vi.fn(),
    microphone = vi.fn(),
    accepted = vi.fn(),
    rejected = vi.fn();
  const gate = new VoiceInputGate(mode, send, microphone, accepted, rejected);
  const event = (type: string, item_id = 'one', extra: Record<string, unknown> = {}) => gate.event({ type, item_id, ...extra });
  return { gate, send, microphone, accepted, rejected, event };
}
afterEach(() => vi.useRealTimers());
describe('speech validation', () => {
  it.each(['[cough]', '(throat clearing)', 'background noise', '...', '', '[inaudible]'])('discards non-speech %s', (transcript) => {
    expect(validateSpeech({ transcript })).toBe('noise');
  });
  it.each(['yes', 'no', 'one', 'option 1', 'EXACT SOLAR', 'stop'])('keeps short, clearly recognized answers: %s', (transcript) => {
    expect(validateSpeech({ transcript, durationMs: 200, logprobs: [{ logprob: -0.05 }] })).toBe('accept');
  });
  it('requests clarification for uncertain words rather than guessing', () => {
    expect(validateSpeech({ transcript: 'car', logprobs: [{ logprob: -2.2 }] })).toBe('unclear');
  });
  it('rejects a short impulse without strong transcription evidence', () => {
    expect(validateSpeech({ transcript: 'huh', durationMs: 70 })).toBe('noise');
  });
});
describe('validated audio turns', () => {
  it('does not accept or interrupt on a speech-start event; accepts once after transcription', () => {
    const s = setup();
    s.event('input_audio_buffer.speech_started', 'one', { audio_start_ms: 0 });
    s.event('input_audio_buffer.speech_stopped', 'one', { audio_end_ms: 1700 });
    s.event('input_audio_buffer.committed');
    expect(s.accepted).not.toHaveBeenCalled();
    s.event('conversation.item.input_audio_transcription.completed', 'one', { transcript: 'option one', logprobs: [{ logprob: -0.1 }] });
    s.event('conversation.item.input_audio_transcription.completed', 'one', { transcript: 'option one' });
    expect(s.accepted).toHaveBeenCalledExactlyOnceWith('option one');
    s.gate.close();
  });
  it('deletes rejected audio from model context and never accepts a delayed duplicate', () => {
    const s = setup();
    s.event('conversation.item.input_audio_transcription.completed', 'cough', { transcript: '[cough]' });
    s.event('conversation.item.input_audio_transcription.completed', 'cough', { transcript: 'hello' });
    expect(s.send).toHaveBeenCalledWith({ type: 'conversation.item.delete', item_id: 'cough' });
    expect(s.accepted).not.toHaveBeenCalled();
  });
  it('times out missing transcription without answering the previous question', () => {
    vi.useFakeTimers();
    const s = setup();
    s.event('input_audio_buffer.committed');
    vi.advanceTimersByTime(12001);
    expect(s.accepted).not.toHaveBeenCalled();
    expect(s.rejected).toHaveBeenCalledWith(true);
    s.event('conversation.item.input_audio_transcription.completed', 'one', { transcript: 'late' });
    expect(s.accepted).not.toHaveBeenCalled();
  });
  it('tracks overlapping inputs by their IDs instead of reusing the latest duration', () => {
    const s = setup();
    s.event('input_audio_buffer.speech_started', 'click', { audio_start_ms: 0 });
    s.event('input_audio_buffer.speech_started', 'speech', { audio_start_ms: 1100 });
    s.event('input_audio_buffer.speech_stopped', 'click', { audio_end_ms: 1000 });
    s.event('input_audio_buffer.speech_stopped', 'speech', { audio_end_ms: 3000 });
    s.event('conversation.item.input_audio_transcription.completed', 'speech', { transcript: 'yes' });
    s.event('conversation.item.input_audio_transcription.completed', 'click', { transcript: 'uh' });
    expect(s.accepted).toHaveBeenCalledExactlyOnceWith('yes');
    s.gate.close();
  });
});
describe('push-to-talk microphone lifetime', () => {
  it('transmits only during a hold, commits after release, and answers after validation', () => {
    vi.useFakeTimers();
    const s = setup('push-to-talk');
    expect(s.gate.begin()).toBe(true);
    expect(s.microphone).toHaveBeenLastCalledWith(true);
    vi.advanceTimersByTime(700);
    expect(s.send).not.toHaveBeenCalledWith({ type: 'input_audio_buffer.commit' });
    s.gate.end();
    expect(s.microphone).toHaveBeenLastCalledWith(false);
    expect(s.gate.begin()).toBe(false);
    vi.advanceTimersByTime(150);
    expect(s.send).toHaveBeenCalledWith({ type: 'input_audio_buffer.commit' });
    s.event('input_audio_buffer.committed');
    expect(s.accepted).not.toHaveBeenCalled();
    s.event('conversation.item.input_audio_transcription.completed', 'one', { transcript: 'yes' });
    expect(s.accepted).toHaveBeenCalledExactlyOnceWith('yes');
    expect(s.gate.begin()).toBe(true);
    s.gate.close();
  });
  it.each([true, false])('never commits a cancelled or accidental brief hold (%s)', (cancelled) => {
    vi.useFakeTimers();
    const s = setup('push-to-talk');
    s.gate.begin();
    vi.advanceTimersByTime(cancelled ? 500 : 60);
    s.gate.end(cancelled);
    vi.advanceTimersByTime(200);
    expect(s.microphone).toHaveBeenLastCalledWith(false);
    expect(s.send).not.toHaveBeenCalledWith({ type: 'input_audio_buffer.commit' });
    s.gate.close();
  });
  it('ignores transcripts that do not belong to a released hold', () => {
    const s = setup('push-to-talk');
    s.event('conversation.item.input_audio_transcription.completed', 'old', { transcript: 'wrong question' });
    expect(s.accepted).not.toHaveBeenCalled();
    s.gate.close();
  });
  it('closing during the release flush cancels commit and all later callbacks', () => {
    vi.useFakeTimers();
    const s = setup('push-to-talk');
    s.gate.begin();
    vi.advanceTimersByTime(800);
    s.gate.end();
    s.gate.close();
    vi.runAllTimers();
    expect(s.send).not.toHaveBeenCalledWith({ type: 'input_audio_buffer.commit' });
    expect(s.rejected).not.toHaveBeenCalled();
    expect(s.gate.begin()).toBe(false);
  });
});
