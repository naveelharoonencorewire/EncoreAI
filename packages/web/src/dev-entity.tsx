import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import type { DevEntity } from '@nudge/shared';
import { listEntities, setDevEntity } from './api';

interface Props {
  onSwitch: () => void;
}

export function DevEntitySwitch({ onSwitch }: Props): JSX.Element | null {
  const [entities, setEntities] = useState<DevEntity[]>([]);
  const [current, setCurrent] = useState<number>(0);

  useEffect(() => {
    let live = true;
    void listEntities().then((list) => {
      if (!live || !list.enabled) return;
      setEntities(list.entities);
      setCurrent(list.current);
      setDevEntity(list.current);
    });
    return () => {
      live = false;
    };
  }, []);

  if (entities.length < 2) return null;

  const change = (id: number): void => {
    setCurrent(id);
    setDevEntity(id);
    onSwitch();
  };

  const chosen = entities.find((e) => e.id === current);

  return (
    <div className="dev-entity" role="group" aria-label="Development dataset">
      <span className="dev-entity-tag">DEV ONLY</span>
      <label className="dev-entity-label" htmlFor="dev-entity-select">
        Dataset
      </label>
      <select id="dev-entity-select" className="dev-entity-select" value={current} onChange={(e) => change(Number(e.target.value))}>
        {entities.map((e) => (
          <option key={e.id} value={e.id}>
            {e.name} ({e.id})
          </option>
        ))}
      </select>
      {chosen && !chosen.hasTerritories && (
        <span
          className="dev-entity-note"
          title="Every login sees the whole company here, so this dataset does not demonstrate territory scoping"
        >
          no rep territories
        </span>
      )}
    </div>
  );
}
