import { renderToStaticMarkup } from 'react-dom/server';
import type { AnswerChart } from '@nudge/shared';
import { AnswerVisualization } from './answer-visualization';

// Export the same SVG geometry as the conversation, with self-contained print colors.
export function chartSvg(chart: AnswerChart): { svg: string; width: number; height: number } {
  const markup = renderToStaticMarkup(<AnswerVisualization chart={chart} />);
  const body = new DOMParser().parseFromString(markup, 'text/html');
  const svg = body.querySelector('svg');
  if (!svg) throw new Error('This chart could not be exported.');
  const [, , width, height] = svg.getAttribute('viewBox')!.split(' ').map(Number);
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
  style.textContent =
    'text{fill:#163041;font:12px Arial,sans-serif}.chart-grid line{stroke:#ccd5dd}.chart-zero{stroke:#80909c}.chart-bar,.chart-dot{fill:#007f8b}.chart-bar.negative{fill:#b95137}.chart-line{fill:none;stroke:#007f8b;stroke-width:3;stroke-linejoin:round}';
  svg.prepend(style);
  // Pie labels live beside the SVG on screen; carry their existing values and colors into its image.
  let imageWidth = width;
  let imageHeight = height;
  if (chart.kind === 'pie') {
    imageWidth = 720;
    imageHeight = Math.max(height, chart.points.length * 28 + 20);
    svg.setAttribute('viewBox', `0 0 ${imageWidth} ${imageHeight}`);
    svg.setAttribute('width', String(imageWidth));
    svg.setAttribute('height', String(imageHeight));
    for (const [i, row] of [...body.querySelectorAll('.chart-pie-legend li')].entries()) {
      const swatch = document.createElementNS(svg.namespaceURI, 'rect');
      swatch.setAttribute('x', '300');
      swatch.setAttribute('y', String(12 + i * 28));
      swatch.setAttribute('width', '12');
      swatch.setAttribute('height', '12');
      swatch.setAttribute('fill', (row.querySelector('.chart-pie-swatch') as HTMLElement).style.backgroundColor);
      const text = document.createElementNS(svg.namespaceURI, 'text');
      text.setAttribute('x', '322');
      text.setAttribute('y', String(23 + i * 28));
      const label = chart.points[i].label;
      text.textContent = `${label.length > 32 ? label.slice(0, 31) + '…' : label}: ${row.querySelector('.chart-pie-value')!.textContent}`;
      svg.append(swatch, text);
    }
  }
  return { svg: svg.outerHTML, width: imageWidth, height: imageHeight };
}

export async function chartImage(chart: AnswerChart): Promise<{ data: Uint8Array; width: number; height: number }> {
  const { svg, width, height } = chartSvg(chart);
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('The chart image could not be saved. Please try again.'));
      image.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = width * 2;
    canvas.height = height * 2;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('The chart image could not be saved on this device.');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((result) => (result ? resolve(result) : reject(new Error('The chart image could not be saved.'))), 'image/png'),
    );
    return { data: new Uint8Array(await blob.arrayBuffer()), width, height };
  } finally {
    URL.revokeObjectURL(url);
  }
}
