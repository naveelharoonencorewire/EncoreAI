import { describe, expect, it, vi } from 'vitest';
import { wordBlob, pdfBlob } from './chat-export-docs';
import { chartImage } from './chart-export';
import type { ExportDoc } from './chat-export';

vi.mock('./chart-export', () => ({
  chartImage: vi.fn(async () => ({
    data: new Uint8Array(
      Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC', 'base64'),
    ),
    width: 720,
    height: 300,
  })),
}));

const doc: ExportDoc = {
  title: 'Nudge conversation',
  subtitle: [],
  turns: [
    {
      speaker: 'Nudge',
      lines: ['Here is the chart.'],
      meta: [],
      sources: [],
      chart: {
        kind: 'line',
        title: 'Account A sales',
        measure: 'Sales',
        unit: 'money',
        period: 'July to August 2026',
        source: 'Ledger',
        asOf: 'September 2026',
        partial: true,
        points: [
          { label: 'July', value: 100, display: '$100' },
          { label: 'August', value: 200, display: '$200' },
        ],
      },
    },
  ],
};

describe('chart-inclusive document downloads', () => {
  it('embeds an actual image in Word and PDF and retains the exact chart data', async () => {
    const word = Buffer.from(await (await wordBlob(doc)).arrayBuffer());
    expect(word.toString('latin1')).toContain('word/media/');
    const pdf = Buffer.from(await (await pdfBlob(doc)).arrayBuffer()).toString('latin1');
    expect(pdf).toContain('/Subtype /Image');
    for (const value of ['Account A sales', 'August: $200', 'Ledger', 'September 2026', 'not the complete dataset'])
      expect(pdf).toContain(value);
    expect(chartImage).toHaveBeenCalledWith(doc.turns[0].chart);
  });

  it('reports an image failure instead of silently exporting without the chart', async () => {
    vi.mocked(chartImage).mockRejectedValueOnce(new Error('Image failed'));
    await expect(wordBlob(doc)).rejects.toThrow('Image failed');
  });
});
