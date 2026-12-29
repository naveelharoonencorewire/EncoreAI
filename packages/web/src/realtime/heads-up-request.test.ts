import { describe, expect, it } from 'vitest';
import { headsUpRequest } from './openai-transport';

describe('the heads-up request sent while Nudge looks something up', () => {
  it('sends no tools, so the session tool definitions are not billed on every heads-up', () => {
    const request = headsUpRequest('Let me look that up.') as { type: string; response: Record<string, unknown> };
    expect(request.type).toBe('response.create');
    expect(request.response.tools).toEqual([]);
    expect(request.response.tool_choice).toBe('none');
  });

  it('still says only the given sentence, out of band and in audio', () => {
    const { response } = headsUpRequest('Let me look that up.') as { response: Record<string, unknown> };
    expect(response).toMatchObject({ conversation: 'none', output_modalities: ['audio'], input: [] });
    expect(response.instructions).toContain('"Let me look that up."');
  });
});
