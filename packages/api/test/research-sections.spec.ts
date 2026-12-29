import { describe, expect, it, vi } from 'vitest';
import type { ResearchFinding } from '@nudge/shared';
import { scopeFromToken } from '../src/auth/permission';
import { FakeLlmProvider } from '../src/llm/fake-llm.provider';
import { researchAnswer } from '../src/research/research-answer';
import type { ResearchProvider } from '../src/research/research.provider';
import { researchSections } from '../src/research/research-sections';
import { pipeline } from './support/pipeline';

const now = new Date();
const findings: ResearchFinding[] = [
  {
    claim: 'Alliance Machine offers repair services.',
    tier: 'trade_press',
    sourceName: 'Company site',
    url: 'https://example.com/services',
    publishedAt: null,
    fetchedAt: now.toISOString(),
  },
  {
    claim: 'Alliance Machine opened a new site.',
    tier: 'trade_press',
    sourceName: 'Local press',
    url: 'https://example.com/news',
    publishedAt: null,
    fetchedAt: now.toISOString(),
  },
];

describe('published research reports', () => {
  it('organizes the original findings while preserving both source links', () => {
    const sections = {
      sections: [
        { title: 'News and developments', findingIds: [1] },
        { title: 'Products and services', findingIds: [0] },
      ],
    };
    const answer = researchAnswer({ subject: 'Alliance Machine', needs: 'background', findings, now, sections });
    expect(answer.written).toContain('### News and developments\n- It opened a new site.');
    expect(answer.written).toContain('### Products and services\n- It offers repair services.');
    expect(answer.written).toContain('https://example.com/services');
    expect(answer.written).toContain('https://example.com/news');
    expect(answer.factualClaims).toHaveLength(2);
    expect(answer.factualClaims[0]).toContain('Alliance Machine');
  });

  it('uses the report title for context without changing sources or other companies', () => {
    const rows: ResearchFinding[] = [
      { ...findings[0], claim: '2 Live Wires describes itself as family-owned.', sourceName: '2 Live Wires' },
      { ...findings[1], claim: '2 Live Wires is classified as an electrical contractor.' },
      { ...findings[1], claim: '2 Live Wires’ office is in Slatington.' },
      { ...findings[1], claim: '2 Live Wires and Acme work together.' },
      { ...findings[1], claim: '2 Live Wires GLOBAL is a different company.' },
    ];
    const answer = researchAnswer({ subject: '2 LIVE WIRES LLC', needs: 'background', findings: rows, now });
    expect(answer.written).toContain('- It describes itself as family-owned. (2 Live Wires)');
    expect(answer.written).toContain('- It is classified as an electrical contractor.');
    expect(answer.written).toContain('- Its office is in Slatington.');
    expect(answer.written).toContain('- 2 Live Wires and Acme work together.');
    expect(answer.written).toContain('- 2 Live Wires GLOBAL is a different company.');
    expect(answer.spoken).toContain('2 Live Wires describes itself');
    expect(answer.spoken).toContain('It is classified');
    expect(answer.written).toContain('https://example.com/services');
  });

  it('matches company names literally when they contain regular-expression characters', () => {
    const rows: ResearchFinding[] = [
      { ...findings[0], claim: 'A+B Holdings offers repair services.' },
      { ...findings[1], claim: 'AAB Holdings opened a new site.' },
    ];
    const answer = researchAnswer({ subject: 'A+B Holdings', needs: 'background', findings: rows, now });
    expect(answer.written).toContain('- It offers repair services.');
    expect(answer.written).toContain('- AAB Holdings opened a new site.');
  });

  it('rejects missing, duplicated, invented and unsafe section plans', () => {
    expect(researchSections({ sections: [{ title: 'News and developments', findingIds: [0] }] }, 2)).toBeNull();
    expect(researchSections({ sections: [{ title: 'News and developments', findingIds: [0, 0] }] }, 2)).toBeNull();
    expect(researchSections({ sections: [{ title: 'News and developments', findingIds: [0, 3] }] }, 2)).toBeNull();
    expect(researchSections({ sections: [{ title: 'Made up heading', findingIds: [0, 1] }] }, 2)).toBeNull();
  });

  it('uses a safe grouped fallback and leaves focused answers short', () => {
    const broad = researchAnswer({ subject: 'Alliance Machine', needs: 'background', findings, now, sections: { sections: [] } });
    expect(broad.written).toContain('### Products and services');
    expect(broad.written).toContain('### News and developments');
    const focused = researchAnswer({ subject: 'Alliance Machine', needs: 'background', findings: [findings[0]], now, focused: true });
    expect(focused.written).not.toContain('### ');
  });

  it('calls the organizer for a broad web report and preserves a result if it fails', async () => {
    class Writer extends FakeLlmProvider {
      organizeResearch = vi.fn().mockRejectedValue(new Error('organizer unavailable'));
    }
    const writer = new Writer();
    const research: ResearchProvider = {
      look: vi.fn().mockResolvedValue({ findings, message: null }),
      explain: vi.fn().mockResolvedValue(null),
    };
    const result = await pipeline({ llm: writer, research }).run(
      'research-report',
      scopeFromToken('dana'),
      'Any news about Alliance Machine?',
      'test',
    );
    expect(writer.organizeResearch).toHaveBeenCalledOnce();
    expect(result.outcome).toBe('answered');
    expect(result.answer?.written).toContain('### ');
    expect(result.answer?.written).toContain('https://example.com/news');
    expect(result.spans.some((s) => s.stage === 'answer_gen' && s.status === 'fallback')).toBe(true);
  });

  it('uses the organizer for a broad research report', async () => {
    class Writer extends FakeLlmProvider {
      organizeResearch = vi.fn().mockResolvedValue({
        sections: [
          { title: 'News and developments', findingIds: [1] },
          { title: 'Products and services', findingIds: [0] },
        ],
      });
    }
    const writer = new Writer();
    const research: ResearchProvider = {
      look: vi.fn().mockResolvedValue({ findings, message: null }),
      explain: vi.fn().mockResolvedValue(null),
    };
    const result = await pipeline({ llm: writer, research }).run(
      'research-report-ok',
      scopeFromToken('dana'),
      'Any news about Alliance Machine?',
      'test',
    );
    expect(writer.organizeResearch).toHaveBeenCalledOnce();
    expect(result.answer?.written).toContain('### News and developments');
    expect(result.answer?.written).toContain('### Products and services');
    expect(result.answer?.written).toContain('https://example.com/services');
  });
});
