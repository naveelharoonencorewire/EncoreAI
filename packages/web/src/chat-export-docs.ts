import { Document, HeadingLevel, ImageRun, Packer, Paragraph, TextRun } from 'docx';
import { jsPDF } from 'jspdf';
import type { ExportDoc } from './chat-export';
import { chartText } from './chat-export';
import { chartImage } from './chart-export';

// loaded only when a rep asks for Word or a PDF, since both libraries outweigh the rest of the app

export async function wordBlob(d: ExportDoc): Promise<Blob> {
  const children: Paragraph[] = [
    new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(d.title)] }),
    ...d.subtitle.map((s) => new Paragraph({ children: [new TextRun({ text: s, color: '666666' })] })),
  ];
  for (const t of d.turns) {
    children.push(new Paragraph({ heading: HeadingLevel.HEADING_3, spacing: { before: 240 }, children: [new TextRun(t.speaker)] }));
    for (const line of t.lines) {
      const bullet = /^[-*]\s+/.test(line);
      children.push(new Paragraph({ ...(bullet ? { bullet: { level: 0 } } : {}), children: [new TextRun(line.replace(/^[-*]\s+/, ''))] }));
    }
    if (t.chart) {
      const image = await chartImage(t.chart);
      const scale = Math.min(600 / image.width, 450 / image.height);
      children.push(
        new Paragraph({
          children: [
            new ImageRun({
              type: 'png',
              data: image.data,
              transformation: { width: image.width * scale, height: image.height * scale },
              altText: { title: t.chart.title, description: `${t.chart.measure}; ${t.chart.period}`, name: 'Chart' },
            }),
          ],
        }),
      );
      for (const line of chartText(t.chart)) children.push(new Paragraph({ children: [new TextRun(line)] }));
    }
    for (const m of t.meta) children.push(new Paragraph({ children: [new TextRun({ text: m, italics: true, color: '666666' })] }));
    if (t.sources.length > 0) {
      children.push(new Paragraph({ children: [new TextRun({ text: 'Sources', bold: true })] }));
      for (const s of t.sources) children.push(new Paragraph({ bullet: { level: 0 }, children: [new TextRun(`${s.name}: ${s.url}`)] }));
    }
  }
  return Packer.toBlob(new Document({ creator: 'Nudge', title: d.title, sections: [{ children }] }));
}

// points on an A4 page
const PAGE = { margin: 50, line: 15 };

export async function pdfBlob(d: ExportDoc): Promise<Blob> {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const width = doc.internal.pageSize.getWidth() - PAGE.margin * 2;
  const bottom = doc.internal.pageSize.getHeight() - PAGE.margin;
  let y = PAGE.margin;
  const write = (text: string, style: 'normal' | 'bold' | 'italic', size = 10.5, indent = 0): void => {
    doc.setFont('helvetica', style);
    doc.setFontSize(size);
    for (const row of doc.splitTextToSize(text, width - indent) as string[]) {
      if (y > bottom) {
        doc.addPage();
        y = PAGE.margin;
      }
      doc.text(row, PAGE.margin + indent, y);
      y += size * 1.4;
    }
  };
  write(d.title, 'bold', 16);
  for (const s of d.subtitle) write(s, 'normal', 10);
  for (const t of d.turns) {
    y += PAGE.line / 2;
    write(t.speaker, 'bold', 11);
    for (const line of t.lines) write(line.replace(/^[-*]\s+/, '• '), 'normal', 10.5, /^[-*]\s+/.test(line) ? 10 : 0);
    if (t.chart) {
      const image = await chartImage(t.chart);
      const scale = Math.min(width / image.width, 340 / image.height);
      const height = image.height * scale;
      if (y + height > bottom) {
        doc.addPage();
        y = PAGE.margin;
      }
      doc.addImage(image.data, 'PNG', PAGE.margin, y, image.width * scale, height);
      y += height + PAGE.line;
      for (const line of chartText(t.chart)) write(line, 'normal');
    }
    for (const m of t.meta) write(m, 'italic', 9.5);
    if (t.sources.length > 0) {
      write('Sources', 'bold', 9.5);
      for (const s of t.sources) write(`${s.name}: ${s.url}`, 'normal', 9, 10);
    }
  }
  return doc.output('blob');
}
