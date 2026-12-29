import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { JSX, RefObject, SVGProps } from 'react';
import { isAnswerChart } from '@nudge/shared';
import type { AnswerChart } from '@nudge/shared';

// the categorical slots are fixed and never cycled, so a ninth slice shares the neutral rest colour
const SLOTS = 8;
const BAR = 20;
const PITCH = 36;
const ROUND = 4;

interface Tip {
  x: number;
  y: number;
  value: string;
  label: string;
}

const NARROWEST = 280;

// drawn at the width it is shown at, so a 12px label stays 12px in a narrow card and on a phone
function useWidth(): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => setWidth(Math.max(NARROWEST, Math.round(el.clientWidth)));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, width];
}

function percentOf(share: number): string {
  return new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 }).format(share);
}

function Tooltip({ tip, width, height, above = false }: { tip: Tip | null; width: number; height: number; above?: boolean }) {
  if (!tip) return null;
  const across = tip.x / width;
  const side = across > 0.72 ? ' end' : across < 0.28 ? ' start' : '';
  const below = !above && tip.y < 64 ? ' below' : '';
  return (
    <div className={`chart-tip${side}${below}`} aria-hidden="true" style={{ left: `${across * 100}%`, top: `${(tip.y / height) * 100}%` }}>
      <strong>{tip.value}</strong>
      <span>{tip.label}</span>
    </div>
  );
}

// rounded at the data end and square at the baseline, so the bar reads as growing from zero
function barPath(from: number, to: number, top: number): string {
  const r = Math.min(ROUND, Math.abs(to - from), BAR / 2);
  const sweep = to >= from ? 1 : 0;
  const inset = to >= from ? to - r : to + r;
  return `M ${from} ${top} H ${inset} A ${r} ${r} 0 0 ${sweep} ${to} ${top + r} V ${top + BAR - r} A ${r} ${r} 0 0 ${sweep} ${inset} ${top + BAR} H ${from} Z`;
}

// clean steps of 1, 2, 2.5 or 5, so the axis reads 0, 10K, 20K and never an odd third of the range
function niceTicks(low: number, high: number): number[] | null {
  const span = high - low;
  if (!Number.isFinite(span) || span <= 0) return null;
  const raw = span / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw;
  const start = Math.floor(low / step) * step;
  const count = Math.round((Math.ceil(high / step) * step - start) / step);
  if (!Number.isFinite(start) || count < 1 || count > 12) return null;
  return Array.from({ length: count + 1 }, (_, i) => Number((start + i * step).toPrecision(12)));
}

const SPARK = 56;
// the room a tooltip needs above the highest point, so it never drops below the line onto the end labels
const SPARK_TIP = 58;

// the same tick wording on every axis, compact once the largest tick reaches five figures
function tickFormat(unit: AnswerChart['unit'], ticks: number[]): (value: number) => string {
  const largest = Math.max(...ticks.map(Math.abs));
  return (value) =>
    `${unit === 'money' && value < 0 ? '-' : ''}${unit === 'money' ? '$' : ''}${new Intl.NumberFormat('en-US', {
      notation: largest < 10_000 ? 'standard' : 'compact',
      maximumFractionDigits: 1,
    }).format(unit === 'money' ? Math.abs(value) : value)}${unit === 'percent' ? '%' : ''}`;
}

const shorten = (label: string, limit: number) => (label.length > limit ? `${label.slice(0, limit - 1)}…` : label);

function useMarks(): { tip: Tip | null; active: number | null; events: (i: number, at: Tip, label: string) => SVGProps<SVGGElement> } {
  const [tip, setTip] = useState<Tip | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const show = (i: number, at: Tip) => {
    setActive(i);
    setTip(at);
  };
  const hide = () => {
    setActive(null);
    setTip(null);
  };
  return {
    tip,
    active,
    events: (i, at, label) => ({
      tabIndex: 0,
      'aria-label': label,
      onPointerEnter: () => show(i, at),
      onPointerLeave: hide,
      onFocus: () => show(i, at),
      onBlur: hide,
    }),
  };
}

function PiePlot({ chart: c, titleId, descriptionId }: { chart: AnswerChart; titleId: string; descriptionId: string }) {
  const [tip, setTip] = useState<Tip | null>(null);
  // scaled before summing, so large finite values cannot overflow the shares
  const magnitude = Math.max(...c.points.map((p) => p.value));
  const scaledTotal = c.points.reduce((sum, p) => sum + p.value / magnitude, 0);
  const shares = c.points.map((p) => p.value / magnitude / scaledTotal);
  const folded = c.points.length > SLOTS;
  const kept = folded ? SLOTS - 1 : c.points.length;
  const slot = (i: number) => (i < kept ? `slot-${i + 1}` : 'slot-rest');
  const rest = c.points.slice(kept);
  const restShare = shares.slice(kept).reduce((sum, s) => sum + s, 0);
  const slices = [
    ...c.points
      .slice(0, kept)
      .map((p, i) => ({ key: p.label, share: shares[i], cls: slot(i), value: `${p.display} · ${percentOf(shares[i])}`, label: p.label })),
    ...(folded
      ? [
          {
            key: 'rest',
            share: restShare,
            cls: 'slot-rest',
            value: percentOf(restShare),
            label: `${rest.length} more: ${rest.map((p) => p.label).join(', ')}`,
          },
        ]
      : []),
  ];
  let angle = -Math.PI / 2;
  return (
    <div className="chart-pie">
      <div className="chart-plot">
        <svg viewBox="0 0 280 280" role="img" aria-labelledby={titleId} aria-describedby={descriptionId}>
          <title>{c.title}</title>
          <desc>Each slice is a share of the displayed total. Exact values, including zero values, are listed below.</desc>
          {slices.map((s) => {
            const start = angle;
            angle += s.share * Math.PI * 2;
            if (s.share === 0) return null;
            const middle = (start + angle) / 2;
            const at = { x: 140 + 78 * Math.cos(middle), y: 140 + 78 * Math.sin(middle), value: s.value, label: s.label };
            const events = {
              tabIndex: 0,
              'aria-label': `${s.label}: ${s.value}`,
              onPointerEnter: () => setTip(at),
              onPointerLeave: () => setTip(null),
              onFocus: () => setTip(at),
              onBlur: () => setTip(null),
            };
            return s.share >= 1 ? (
              <circle key={s.key} className={`chart-slice ${s.cls}`} cx="140" cy="140" r="120" {...events} />
            ) : (
              <path
                key={s.key}
                className={`chart-slice ${s.cls}`}
                d={`M 140 140 L ${140 + 120 * Math.cos(start)} ${140 + 120 * Math.sin(start)} A 120 120 0 ${s.share > 0.5 ? 1 : 0} 1 ${140 + 120 * Math.cos(angle)} ${140 + 120 * Math.sin(angle)} Z`}
                {...events}
              />
            );
          })}
        </svg>
        <Tooltip tip={tip} width={280} height={280} />
      </div>
      <ul className="chart-pie-legend" aria-label="Slice values and shares">
        {c.points.map((p, i) => (
          <li key={p.label}>
            <span className={`chart-pie-swatch ${slot(i)}`} aria-hidden="true" />
            <span>
              {p.label}
              <span className="chart-pie-value">
                {p.display} · {percentOf(shares[i])}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CartesianPlot({ chart: c, titleId, descriptionId }: { chart: AnswerChart; titleId: string; descriptionId: string }) {
  const [tip, setTip] = useState<Tip | null>(null);
  const [active, setActive] = useState<number | null>(null);
  const bar = c.kind === 'bar';
  const [box, width] = useWidth();
  // too narrow for a label column, each bar's name goes on its own line above it and the bar keeps the width
  const stacked = width < 440;
  const labels = stacked ? 0 : Math.min(220, Math.round(width * 0.3));
  const pitch = stacked ? 52 : PITCH;
  const low = Math.min(0, ...c.points.map((p) => p.value));
  let high = Math.max(0, ...c.points.map((p) => p.value));
  // a complete zero series still needs an axis range
  if (high === low) high = 1;
  const ticks = niceTicks(low, high) ?? [low, low / 2 + high / 2, high];
  const from = ticks[0];
  const to = ticks[ticks.length - 1];
  // normalised first, so even large finite values cannot overflow the scale
  const magnitude = Math.max(Math.abs(from), Math.abs(to));
  const ratio = (value: number) => (value / magnitude - from / magnitude) / (to / magnitude - from / magnitude);
  const left = bar ? labels + (stacked ? 4 : 16) + (low < 0 ? 72 : 0) : 56;
  const right = bar ? (high > 0 ? width - 72 : width - 16) : width - 80;
  const top = 28;
  const bottom = bar ? top + c.points.length * pitch : 230;
  const height = bottom + 44;
  const x = (value: number) => left + ratio(value) * (right - left);
  const y = (value: number) => bottom - ratio(value) * (bottom - top);
  const step = (right - left) / (c.points.length - 1);
  const timeX = (index: number) => left + index * step;
  const tick = tickFormat(c.unit, ticks);
  const short = shorten;
  const show = (i: number, at: Tip) => {
    setActive(i);
    setTip(at);
  };
  const hide = () => {
    setActive(null);
    setTip(null);
  };
  const last = c.points.length - 1;
  const line = c.points.map((p, i) => `${timeX(i)},${y(p.value)}`).join(' ');
  return (
    <div className="chart-scroll" ref={box}>
      <div className="chart-plot">
        <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-labelledby={titleId} aria-describedby={descriptionId}>
          <title>{c.title}</title>
          <desc>
            {c.measure} for {c.points.length} {bar ? 'categories' : 'periods'}. Exact values are in the data table below.
          </desc>
          {ticks.map((value) =>
            bar ? (
              <g key={value} className="chart-grid">
                <line x1={x(value)} x2={x(value)} y1={top - 8} y2={bottom} />
                <text x={x(value)} y={bottom + 22} textAnchor="middle">
                  {tick(value)}
                </text>
              </g>
            ) : (
              <g key={value} className="chart-grid">
                <line x1={left} x2={right} y1={y(value)} y2={y(value)} />
                <text x={left - 12} y={y(value) + 4} textAnchor="end">
                  {tick(value)}
                </text>
              </g>
            ),
          )}
          {bar ? (
            <>
              {c.points.map((p, i) => {
                const rowTop = top + i * pitch + (stacked ? pitch - BAR - 6 : (PITCH - BAR) / 2);
                const end = x(p.value);
                const at = { x: end, y: rowTop, value: p.display, label: p.label };
                return (
                  <g
                    key={p.label}
                    className={active === i ? 'chart-mark active' : 'chart-mark'}
                    tabIndex={0}
                    aria-label={`${p.label}: ${p.display}`}
                    onPointerEnter={() => show(i, at)}
                    onPointerLeave={hide}
                    onFocus={() => show(i, at)}
                    onBlur={hide}
                  >
                    <rect className="chart-hit" x={0} y={top + i * pitch} width={width} height={pitch} />
                    <text
                      className="chart-label"
                      x={stacked ? 4 : labels}
                      y={stacked ? rowTop - 7 : rowTop + 14}
                      textAnchor={stacked ? 'start' : 'end'}
                    >
                      {short(p.label, stacked ? Math.floor(width / 7) : Math.max(10, Math.floor(labels / 6.5)))}
                    </text>
                    {p.value !== 0 && <path className={p.value < 0 ? 'chart-bar negative' : 'chart-bar'} d={barPath(x(0), end, rowTop)} />}
                    <text
                      className="chart-value"
                      x={p.value < 0 ? end - 8 : end + 8}
                      y={rowTop + 14}
                      textAnchor={p.value < 0 ? 'end' : 'start'}
                    >
                      {p.display}
                    </text>
                  </g>
                );
              })}
              <line className="chart-zero" x1={x(0)} x2={x(0)} y1={top - 8} y2={bottom} />
            </>
          ) : (
            <>
              <line className="chart-zero" x1={left} x2={right} y1={y(0)} y2={y(0)} />
              <polygon className="chart-area" points={`${timeX(0)},${y(0)} ${line} ${timeX(last)},${y(0)}`} />
              <polyline className="chart-line" points={line} />
              {active !== null && <line className="chart-crosshair" x1={timeX(active)} x2={timeX(active)} y1={top} y2={bottom} />}
              {c.points.map((p, i) => {
                const at = { x: timeX(i), y: y(p.value), value: p.display, label: p.label };
                return (
                  <g
                    key={p.label}
                    className="chart-mark"
                    tabIndex={0}
                    aria-label={`${p.label}: ${p.display}`}
                    onPointerEnter={() => show(i, at)}
                    onPointerLeave={hide}
                    onFocus={() => show(i, at)}
                    onBlur={hide}
                  >
                    <rect className="chart-hit" x={timeX(i) - step / 2} y={top} width={step} height={bottom - top} />
                    {(i === last || i === active) && <circle className="chart-dot" cx={timeX(i)} cy={y(p.value)} r={4} />}
                    {(i === 0 || i === last || (c.points.length <= 6 && width >= 560)) && (
                      <text
                        className="chart-label"
                        x={stacked && i === 0 ? 0 : stacked && i === last ? width : timeX(i)}
                        y={bottom + 24}
                        textAnchor={i === 0 ? 'start' : i === last ? 'end' : 'middle'}
                      >
                        {short(p.label, 22)}
                      </text>
                    )}
                  </g>
                );
              })}
              <text className="chart-value" x={timeX(last) + 10} y={y(c.points[last].value) + 4}>
                {c.points[last].display}
              </text>
            </>
          )}
        </svg>
        <Tooltip tip={tip} width={width} height={height} />
      </div>
    </div>
  );
}

// a trend at a glance, scaled to its own range since no bar or area claims a zero baseline
function SparklinePlot({ chart: c, titleId, descriptionId }: { chart: AnswerChart; titleId: string; descriptionId: string }) {
  const { tip, active, events } = useMarks();
  const [box, width] = useWidth();
  const values = c.points.map((p) => p.value);
  const low = Math.min(...values);
  const high = Math.max(...values);
  const left = 6;
  const right = width - 6;
  const top = SPARK_TIP;
  const bottom = top + SPARK;
  const height = bottom + 48;
  const step = (right - left) / (c.points.length - 1);
  const x = (i: number) => left + i * step;
  const y = (value: number) => (high === low ? (top + bottom) / 2 : bottom - ((value - low) / (high - low)) * (bottom - top));
  const last = c.points.length - 1;
  const line = c.points.map((p, i) => `${x(i)},${y(p.value)}`).join(' ');
  // the period and its value on two lines, so the two ends never meet on a phone
  const end = (i: number, anchor: 'start' | 'end') => (
    <text className="chart-label" x={anchor === 'start' ? left : right} y={bottom + 20} textAnchor={anchor}>
      <tspan className="chart-muted">{shorten(c.points[i].label, Math.floor(width / 16))}</tspan>
      <tspan className="chart-value" x={anchor === 'start' ? left : right} dy="16">
        {c.points[i].display}
      </tspan>
    </text>
  );
  return (
    <div ref={box}>
      <div className="chart-plot">
        <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-labelledby={titleId} aria-describedby={descriptionId}>
          <title>{c.title}</title>
          <desc>
            {c.measure} over {c.points.length} periods, from {c.points[0].display} to {c.points[last].display}. Exact values are in the data
            table below.
          </desc>
          <polyline className="chart-line" points={line} />
          {active !== null && <line className="chart-crosshair" x1={x(active)} x2={x(active)} y1={top} y2={bottom} />}
          {c.points.map((p, i) => (
            <g
              key={p.label}
              className="chart-mark"
              {...events(i, { x: x(i), y: y(p.value), value: p.display, label: p.label }, `${p.label}: ${p.display}`)}
            >
              <rect className="chart-hit" x={x(i) - step / 2} y={0} width={step} height={bottom + 8} />
              {(i === last || i === active) && <circle className="chart-dot" cx={x(i)} cy={y(p.value)} r={4} />}
            </g>
          ))}
          {end(0, 'start')}
          {end(last, 'end')}
        </svg>
        <Tooltip tip={tip} width={width} height={height} above />
      </div>
    </div>
  );
}

// a floating bar has no baseline, so both its ends are rounded
function floatPath(a: number, b: number, top: number): string {
  const from = Math.min(a, b);
  const to = Math.max(a, b, from + 2);
  const r = Math.min(ROUND, (to - from) / 2, BAR / 2);
  return `M ${from + r} ${top} H ${to - r} A ${r} ${r} 0 0 1 ${to} ${top + r} V ${top + BAR - r} A ${r} ${r} 0 0 1 ${to - r} ${top + BAR} H ${from + r} A ${r} ${r} 0 0 1 ${from} ${top + BAR - r} V ${top + r} A ${r} ${r} 0 0 1 ${from + r} ${top} Z`;
}

// rows on a shared axis, as the bar chart lays them out, so a label never collides on a phone
function useRows(count: number) {
  const [box, width] = useWidth();
  const stacked = width < 440;
  const labels = stacked ? 0 : Math.min(220, Math.round(width * 0.3));
  const pitch = stacked ? 52 : PITCH;
  const top = 28;
  const bottom = top + count * pitch;
  const rowTop = (i: number) => top + i * pitch + (stacked ? pitch - BAR - 6 : (PITCH - BAR) / 2);
  const label = (i: number, text: string, className = 'chart-label') => (
    <text
      className={className}
      x={stacked ? 4 : labels}
      y={stacked ? rowTop(i) - 7 : rowTop(i) + 14}
      textAnchor={stacked ? 'start' : 'end'}
    >
      {shorten(text, stacked ? Math.floor(width / 7) : Math.max(10, Math.floor(labels / 6.5)))}
    </text>
  );
  return {
    box,
    width,
    stacked,
    left: labels + (stacked ? 28 : 16),
    right: width - 80,
    top,
    bottom,
    height: bottom + 44,
    pitch,
    rowTop,
    label,
  };
}

function Axis({
  ticks,
  x,
  top,
  bottom,
  format,
}: {
  ticks: number[];
  x: (v: number) => number;
  top: number;
  bottom: number;
  format: (v: number) => string;
}) {
  return (
    <>
      {ticks.map((value) => (
        <g key={value} className="chart-grid">
          <line x1={x(value)} x2={x(value)} y1={top - 8} y2={bottom} />
          <text x={x(value)} y={bottom + 22} textAnchor="middle">
            {format(value)}
          </text>
        </g>
      ))}
    </>
  );
}

// the first and last points are totals drawn as markers, each step floats from the running total before it to the one after
function WaterfallPlot({ chart: c, titleId, descriptionId }: { chart: AnswerChart; titleId: string; descriptionId: string }) {
  const { tip, active, events } = useMarks();
  const rows = useRows(c.points.length);
  const last = c.points.length - 1;
  const levels = c.points.reduce<number[]>((at, p, i) => [...at, i === 0 || i === last ? p.value : at[i - 1] + p.value], []);
  const before = (i: number) => (i === 0 || i === last ? levels[i] : levels[i - 1]);
  const low = Math.min(...levels);
  const high = Math.max(...levels);
  const ticks = niceTicks(low, high) ?? [low, high];
  const from = ticks[0];
  const to = ticks[ticks.length - 1];
  const x = (value: number) => rows.left + ((value - from) / (to - from || 1)) * (rows.right - rows.left);
  const format = tickFormat(c.unit, ticks);
  return (
    <div className="chart-scroll" ref={rows.box}>
      <div className="chart-plot">
        <svg viewBox={`0 0 ${rows.width} ${rows.height}`} role="img" aria-labelledby={titleId} aria-describedby={descriptionId}>
          <title>{c.title}</title>
          <desc>
            {c.measure} from {c.points[0].label}, {c.points[0].display}, to {c.points[last].label}, {c.points[last].display}, in {last - 1}{' '}
            steps.{from > 0 ? ` The axis starts at ${format(from)}, not zero.` : ''} Exact values are in the data table below.
          </desc>
          <Axis ticks={ticks} x={x} top={rows.top} bottom={rows.bottom} format={format} />
          {c.points.map((p, i) => {
            const total = i === 0 || i === last;
            const top = rows.rowTop(i);
            const a = x(before(i));
            const b = x(levels[i]);
            const end = Math.max(a, b);
            const at = { x: end, y: top, value: p.display, label: p.label };
            return (
              <g key={p.label} className={active === i ? 'chart-mark active' : 'chart-mark'} {...events(i, at, `${p.label}: ${p.display}`)}>
                <rect className="chart-hit" x={0} y={rows.top + i * rows.pitch} width={rows.width} height={rows.pitch} />
                {rows.label(i, p.label, total ? 'chart-label chart-strong' : 'chart-label')}
                {i > 0 && (
                  <line className="chart-connector" x1={x(levels[i - 1])} x2={x(levels[i - 1])} y1={top - (rows.pitch - BAR)} y2={top} />
                )}
                {total ? (
                  <rect className="chart-total" x={b - 2} y={top} width={4} height={BAR} rx={2} />
                ) : (
                  <path className={p.value < 0 ? 'chart-step down' : 'chart-step'} d={floatPath(a, b, top)} />
                )}
                <text className="chart-value chart-halo" x={end + 8} y={top + 14}>
                  {p.display}
                </text>
              </g>
            );
          })}
        </svg>
        <Tooltip tip={tip} width={rows.width} height={rows.height} />
      </div>
    </div>
  );
}

// one row per point on an axis from zero, the account's own drawn in the accent and the benchmarks beside it in grey
function StripPlot({ chart: c, titleId, descriptionId }: { chart: AnswerChart; titleId: string; descriptionId: string }) {
  const { tip, active, events } = useMarks();
  const rows = useRows(c.points.length);
  const high = Math.max(0, ...c.points.map((p) => p.value));
  const low = Math.min(0, ...c.points.map((p) => p.value));
  const ticks = niceTicks(low, high) ?? [low, high];
  const from = ticks[0];
  const to = ticks[ticks.length - 1];
  const x = (value: number) => rows.left + ((value - from) / (to - from || 1)) * (rows.right - rows.left);
  const format = tickFormat(c.unit, ticks);
  const own = c.points.find((p) => p.label === c.highlight);
  return (
    <div className="chart-scroll" ref={rows.box}>
      <div className="chart-plot">
        <svg viewBox={`0 0 ${rows.width} ${rows.height}`} role="img" aria-labelledby={titleId} aria-describedby={descriptionId}>
          <title>{c.title}</title>
          <desc>
            {own ? `${own.label}: ${own.display}, against ` : ''}
            {c.points
              .filter((p) => p !== own)
              .map((p) => `${p.label} ${p.display}`)
              .join(' and ')}
            . Exact values are in the data table below.
          </desc>
          <Axis ticks={ticks} x={x} top={rows.top} bottom={rows.bottom} format={format} />
          {c.points.map((p, i) => {
            const mine = p === own;
            const top = rows.rowTop(i);
            const at = { x: x(p.value), y: top, value: p.display, label: p.label };
            return (
              <g key={p.label} className={active === i ? 'chart-mark active' : 'chart-mark'} {...events(i, at, `${p.label}: ${p.display}`)}>
                <rect className="chart-hit" x={0} y={rows.top + i * rows.pitch} width={rows.width} height={rows.pitch} />
                {rows.label(i, p.label, mine ? 'chart-label chart-strong' : 'chart-label')}
                <line className="chart-track" x1={x(from)} x2={x(p.value)} y1={top + BAR / 2} y2={top + BAR / 2} />
                <circle className={mine ? 'chart-pin own' : 'chart-pin'} cx={x(p.value)} cy={top + BAR / 2} r={mine ? 7 : 5} />
                <text className="chart-value chart-halo" x={x(p.value) + 14} y={top + 14}>
                  {p.display}
                </text>
              </g>
            );
          })}
        </svg>
        <Tooltip tip={tip} width={rows.width} height={rows.height} />
      </div>
    </div>
  );
}

const HEADING: Record<AnswerChart['kind'], string> = {
  bar: 'Category',
  line: 'Period',
  pie: 'Category',
  sparkline: 'Period',
  waterfall: 'Step',
  strip: 'Account',
};

function Plot(props: { chart: AnswerChart; titleId: string; descriptionId: string }): JSX.Element {
  if (props.chart.kind === 'pie') return <PiePlot {...props} />;
  if (props.chart.kind === 'sparkline') return <SparklinePlot {...props} />;
  if (props.chart.kind === 'waterfall') return <WaterfallPlot {...props} />;
  if (props.chart.kind === 'strip') return <StripPlot {...props} />;
  return <CartesianPlot {...props} />;
}

export function AnswerVisualization({ chart: c }: { chart: AnswerChart }): JSX.Element | null {
  const titleId = useId();
  const descriptionId = useId();
  if (!isAnswerChart(c)) return null;
  return (
    <figure className={`answer-chart answer-chart-${c.kind}`} aria-labelledby={titleId}>
      <figcaption>
        <strong id={titleId}>{c.title}</strong>
        <span className="chart-period" id={descriptionId}>
          {c.measure}
          {c.unit === 'money' ? ' in dollars' : c.unit === 'percent' ? ' in percent' : ''} · {c.period}
        </span>
      </figcaption>
      <Plot chart={c} titleId={titleId} descriptionId={descriptionId} />
      {c.note && <p className="chart-note">{c.note}</p>}
      <p className="chart-source">
        Source: {c.source} · Data as of {c.asOf}
        {c.partial ? ' · Showing available results; this is not the complete dataset.' : ''}
      </p>
      <details>
        <summary>View chart data</summary>
        <table>
          <caption>
            {c.title} · {c.period}
          </caption>
          <thead>
            <tr>
              <th scope="col">{HEADING[c.kind]}</th>
              <th scope="col">{c.measure}</th>
            </tr>
          </thead>
          <tbody>
            {c.points.map((p) => (
              <tr key={p.label}>
                <th scope="row">{p.label}</th>
                <td>{p.display}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
