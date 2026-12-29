// chat completions streams as server-sent events, and a frame or a character can split across any two chunks
export async function readCompletion(
  body: ReadableStream<Uint8Array>,
  onContent: (text: string) => void,
): Promise<{
  content: string;
  usage:
    | {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
        prompt_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number };
      }
    | undefined;
}> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let pending = '';
  let content = '';
  let usage:
    | {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
        prompt_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number };
      }
    | undefined;
  let done = false;
  const line = (raw: string): void => {
    if (!raw.startsWith('data:')) return;
    const data = raw.slice(5).trim();
    if (data === '[DONE]') {
      done = true;
      return;
    }
    if (!data) return;
    const event = JSON.parse(data) as { error?: unknown; choices?: { delta?: { content?: string } }[]; usage?: typeof usage };
    if (event.error) throw new Error('The model stream failed');
    if (event.usage) usage = event.usage;
    const delta = event.choices?.[0]?.delta?.content;
    if (delta) {
      content += delta;
      onContent(content);
    }
  };
  try {
    while (true) {
      const next = await reader.read();
      pending += decoder.decode(next.value, { stream: !next.done });
      let end;
      while ((end = pending.indexOf('\n')) >= 0) {
        line(pending.slice(0, end).replace(/\r$/, ''));
        pending = pending.slice(end + 1);
      }
      if (next.done) break;
    }
    if (pending) line(pending);
    if (!done) throw new Error('The model stream ended before completion');
    return { content, usage };
  } finally {
    reader.releaseLock();
  }
}
