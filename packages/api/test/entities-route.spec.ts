import { describe, it, expect } from 'vitest';
import { ConversationController } from '../src/conversation/conversation.controller';
import { ThreadStore } from '../src/conversation/thread.store';
import { EntityContext } from '../src/data/entity-context.service';
import { InMemoryThreadRepository } from '../src/conversation/thread.repository';
import { MockDataProvider } from '../src/data/mock-data.provider';
import type { TelemetryService } from '../src/common/telemetry.service';
import type { TranscriptLog } from '../src/common/transcript.log';
import { pipeline } from './support/pipeline';

// the route is public, so with switching off it says nothing about which distributor this server reads

function controller(entities: EntityContext): ConversationController {
  const data = new MockDataProvider();
  return new ConversationController(
    pipeline({ data }),
    new ThreadStore(new InMemoryThreadRepository()),
    { record: () => undefined } as unknown as TelemetryService,
    { append: () => undefined } as unknown as TranscriptLog,
    data,
    entities,
  );
}

describe('the public list of distributors to switch between', () => {
  it('names no distributor when switching is off', () => {
    expect(controller(new EntityContext(1022)).entities()).toEqual({ entities: [], current: 0, enabled: false });
    expect(
      JSON.stringify(controller(new EntityContext(1022, [{ id: 1022, name: 'Only one', hasTerritories: false }])).entities()),
    ).not.toContain('1022');
  });

  it('lists them, and the one in use, when switching is on', () => {
    const r = controller(
      new EntityContext(1022, [
        { id: 1022, name: 'First', hasTerritories: false },
        { id: 1004, name: 'Second', hasTerritories: false },
      ]),
    ).entities();
    expect(r.enabled).toBe(true);
    expect(r.current).toBe(1022);
    expect(r.entities.map((e) => e.id)).toEqual([1022, 1004]);
  });
});
