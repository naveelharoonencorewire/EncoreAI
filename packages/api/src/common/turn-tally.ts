export interface TurnCounts {
  at: string;
  sessionId: string;
  heard: boolean;
  toolCalls: number;
  spoke: boolean;
}

export interface TurnTally {
  toolTurns: number;
  toolAnswers: number;
  // spoken turns with no tool call before them in the session, answered or asked back from the model's own context
  withoutTool: number;
  rate: number | null;
}

// read in order per session, since the words of a lookup can attach to the answer after it and only the order says which answer a tool served
export function tallyTurns(lines: readonly TurnCounts[]): TurnTally {
  const bySession = new Map<string, TurnCounts[]>();
  for (const l of lines) bySession.set(l.sessionId, [...(bySession.get(l.sessionId) ?? []), l]);
  let toolTurns = 0;
  let toolAnswers = 0;
  let withoutTool = 0;
  for (const turns of bySession.values()) {
    const ordered = [...turns].sort((a, b) => a.at.localeCompare(b.at));
    let afterTool = false;
    for (const t of ordered) {
      if (t.toolCalls > 0) {
        toolTurns += 1;
        afterTool = true;
        continue;
      }
      if (t.spoke && afterTool) toolAnswers += 1;
      else if (t.spoke) withoutTool += 1;
      afterTool = false;
    }
  }
  const requests = toolTurns + withoutTool;
  return { toolTurns, toolAnswers, withoutTool, rate: requests === 0 ? null : withoutTool / requests };
}
