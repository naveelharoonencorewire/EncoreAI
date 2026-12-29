import { useId } from 'react';
import type { JSX } from 'react';
import { BRIEF_QUESTIONS_NOTE, sectionCharts, TO_FIND_OUT_HEADING } from '@nudge/shared';
import type { VisitBrief } from '@nudge/shared';
import { AnswerVisualization } from './answer-visualization';

export const BRIEF_PARTIAL_NOTE = "Some of their data couldn't be read just now, so a part of this brief is missing.";

export function visitBriefAsk(account: string): string {
  return `Give me a visit brief for ${account}`;
}

export function BriefCard({ brief }: { brief: VisitBrief }): JSX.Element {
  const titleId = useId();
  const asked = brief.sections.some((s) => s.id === 'ask' && s.lines.length > 0);
  return (
    <section className="brief-card" aria-labelledby={titleId}>
      <header className="brief-head">
        <h3 id={titleId}>{brief.account}</h3>
        <span className="brief-kind">Visit brief</span>
        {(brief.header ?? []).map((line) => (
          <p key={line}>{line}</p>
        ))}
      </header>
      {brief.sections
        .filter((s) => s.lines.length > 0 || sectionCharts(s).length > 0)
        .map((s) => (
          <section key={s.id} className={`brief-section brief-${s.id}`} aria-label={s.title}>
            <h4>{s.title}</h4>
            {s.lines.length > 0 && (
              <ul>
                {s.lines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            )}
            {sectionCharts(s).map((chart) => (
              <AnswerVisualization key={`${chart.kind} ${chart.title}`} chart={chart} />
            ))}
          </section>
        ))}
      {brief.toFindOut.length > 0 && (
        <section className="brief-section brief-find-out" aria-label={TO_FIND_OUT_HEADING}>
          <h4>{TO_FIND_OUT_HEADING}</h4>
          <ul>
            {brief.toFindOut.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      )}
      {asked && <p className="brief-note">{BRIEF_QUESTIONS_NOTE}</p>}
      {brief.partial && <p className="brief-note">{BRIEF_PARTIAL_NOTE}</p>}
    </section>
  );
}
