import { beforeAll, describe, it, expect } from 'vitest';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { SignedInUser } from '@nudge/shared';

// an exported conversation holds every question, every answer, its date and where it came from

// loaded at run time like the other web modules here, since this package's compiler has no dom and no jsx to build a browser file with
const EXPORT = pathToFileURL(resolve(__dirname, '../../web/src/chat-export.ts')).href;

interface DisplayMessage {
  role: 'user' | 'assistant';
  text: string;
  asOf?: string | null;
  outcome?: string;
  via?: 'voice';
  unspoken?: true;
}

interface ChatExport {
  asksToExport: (text: string) => boolean;
  conversationText: (messages: readonly DisplayMessage[], user: SignedInUser | null, now?: Date) => string;
  conversationFileName: (now?: Date) => string;
}

const user: SignedInUser = {
  displayName: 'Dana Reyes',
  accounts: 3,
  assigned: 3,
  categories: [],
  entity: { id: 1004, name: 'United Electric Supply' },
  otherEntities: [],
  maySwitchEntity: false,
} as unknown as SignedInUser;

const messages: DisplayMessage[] = [
  { role: 'user', text: 'What is Siemens Q120?' },
  {
    role: 'assistant',
    text: '## Siemens Q120\n- A 20 A single pole QP breaker (Siemens)\n\nSources:\n- Siemens: https://example.com/q120.pdf',
    outcome: 'answered',
  },
  { role: 'user', text: 'what were their sales last month', via: 'voice' },
  { role: 'assistant', text: 'Sales in March 2026: $1,230,546', asOf: 'March 2026', via: 'voice' },
  { role: 'assistant', text: 'Lead with the application.\n\nBasis: General industry knowledge' },
];

describe('a conversation saved as a file', () => {
  let text = '';
  let fileName = '';
  beforeAll(async () => {
    const saved = (await import(EXPORT)) as ChatExport;
    text = saved.conversationText(messages, user, new Date(2026, 8, 30, 16, 42));
    fileName = saved.conversationFileName(new Date(2026, 8, 30, 16, 42));
  });

  it('says whose it is and when it was saved', () => {
    expect(text).toContain('Nudge conversation\nDana Reyes, United Electric Supply\nSaved 30 September 2026, 16:42');
  });

  it('keeps every question and answer in order, marking what was spoken', () => {
    expect(text.indexOf('You: What is Siemens Q120?')).toBeLessThan(text.indexOf('You (spoken): what were their sales last month'));
    expect(text).toContain('Nudge (spoken):\nSales in March 2026: $1,230,546\nData as of March 2026');
  });

  it('writes a heading as a plain line rather than its markdown', () => {
    expect(text).toContain('Nudge:\nSiemens Q120\n- A 20 A single pole QP breaker (Siemens)');
    expect(text).not.toContain('##');
  });

  it('writes the sources and the basis as plain lines rather than the markers the screen lifts out', () => {
    expect(text).toContain('Sources:\n- Siemens: https://example.com/q120.pdf');
    expect(text).toContain('Lead with the application.\nBasis: General industry knowledge');
  });

  it('names the file for when it was saved', () => {
    expect(fileName).toBe('nudge-conversation-2026-09-30-1642.txt');
  });
});

// "export chat", or anything along those lines, gives the full transcript for download
describe('asking for the conversation in words', () => {
  let asks: (text: string) => boolean = () => false;
  beforeAll(async () => {
    asks = ((await import(EXPORT)) as ChatExport).asksToExport;
  });

  it('is read as a request for the file however it is put', () => {
    for (const said of [
      'export chat',
      'Export this chat please',
      'can you download the conversation',
      'save this conversation',
      'send me the transcript',
      'transcript please',
      'email me a copy of this chat',
    ]) {
      expect(asks(said), said).toBe(true);
    }
  });

  it('leaves questions that only mention a conversation alone', () => {
    for (const said of [
      'give me a conversation starter for Williams Collective',
      'what did they buy last month',
      'save me time on the Hidalgo call',
      'what should I say in the conversation with them',
    ]) {
      expect(asks(said), said).toBe(false);
    }
  });
});

// Word and PDF output load from their own browser module, apart from the text export
const DOCS = pathToFileURL(resolve(__dirname, '../../web/src/chat-export-docs.ts')).href;

interface Formats {
  formatAsked: (text: string) => 'text' | 'word' | 'pdf';
  exported: (format: 'text' | 'word' | 'pdf') => string;
  answerText: (m: DisplayMessage) => string;
  conversationDoc: (messages: readonly DisplayMessage[], user: SignedInUser | null, now?: Date) => unknown;
  conversationFileName: (now?: Date, format?: 'text' | 'word' | 'pdf') => string;
}

interface Docs {
  wordBlob: (d: unknown) => Promise<Blob>;
  pdfBlob: (d: unknown) => Promise<Blob>;
}

describe('the conversation as Word or a PDF, and one answer copied', () => {
  let f: Formats;
  let docs: Docs;
  beforeAll(async () => {
    f = (await import(EXPORT)) as Formats;
    docs = (await import(DOCS)) as Docs;
  });

  it('reads the format asked for, and gives the text file where none is named', () => {
    expect(f.formatAsked('export this chat as a PDF')).toBe('pdf');
    expect(f.formatAsked('save the conversation to Word')).toBe('word');
    expect(f.formatAsked('export chat')).toBe('text');
    expect(f.exported('pdf')).toContain('as a PDF');
    expect(f.conversationFileName(new Date(2026, 9, 6, 9, 5), 'word')).toBe('nudge-conversation-2026-10-06-0905.docx');
  });

  it('does not mark as spoken an answer that was only shown', () => {
    const shown: DisplayMessage[] = [
      { role: 'user', text: 'brief me on them', via: 'voice' },
      { role: 'assistant', text: 'They are steady.', via: 'voice', unspoken: true },
    ];
    const d = f.conversationDoc(shown, user, new Date(2026, 8, 30, 16, 42)) as { turns: { speaker: string }[] };
    expect(d.turns.map((t) => t.speaker)).toEqual(['You (spoken)', 'Nudge']);
  });

  it('copies an answer with its date and sources and without the speaker line', () => {
    const copied = f.answerText({ role: 'assistant', text: 'Sales in March 2026: $1,230,546', asOf: 'March 2026' });
    expect(copied).toBe('Sales in March 2026: $1,230,546\nData as of March 2026');
  });

  it('writes a real Word file and a real PDF from the same turns', async () => {
    const d = f.conversationDoc(messages, user, new Date(2026, 8, 30, 16, 42)) as { subtitle: string[]; turns: { speaker: string }[] };
    expect(d.subtitle).toEqual(['Dana Reyes, United Electric Supply', 'Saved 30 September 2026, 16:42']);
    expect(d.turns.map((t) => t.speaker)).toEqual(['You', 'Nudge', 'You (spoken)', 'Nudge (spoken)', 'Nudge']);
    const word = new Uint8Array(await (await docs.wordBlob(d)).arrayBuffer());
    expect(String.fromCharCode(word[0], word[1])).toBe('PK');
    const pdf = new Uint8Array(await (await docs.pdfBlob(d)).arrayBuffer());
    expect(String.fromCharCode(...pdf.slice(0, 5))).toBe('%PDF-');
    expect(Buffer.from(pdf).toString('latin1')).toContain('Sales in March 2026');
  });
});
