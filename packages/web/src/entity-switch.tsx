import { useState } from 'react';
import type { JSX } from 'react';
import { switchEntity } from './auth';
import type { Session } from './auth';

interface Props {
  session: Session;
  // the caller clears the conversation, because answers about one distributor's accounts mean nothing beside another's
  onSwitched: (session: Session, from: string, keep: () => Promise<void>) => void;
}

export function EntitySwitch({ session, onSwitched }: Props): JSX.Element | null {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const user = session.user;

  if (!user.maySwitchEntity || !user.entity) return null;

  const here = user.entity;
  const all = [here, ...user.otherEntities].sort((a, b) => a.name.localeCompare(b.name));

  const change = (id: number): void => {
    if (id === here.id || busy) return;
    setBusy(true);
    setFailed(false);
    void switchEntity(session.token, id)
      .then(({ session: next, keep }) => onSwitched(next, session.token, keep))
      .catch(() => setFailed(true))
      .finally(() => setBusy(false));
  };

  return (
    <div className="entity-switch" role="group" aria-label="Distributor">
      <label className="entity-switch-label" htmlFor="entity-select">
        Distributor
      </label>
      <select
        id="entity-select"
        className="entity-switch-select"
        value={here.id}
        disabled={busy}
        onChange={(e) => change(Number(e.target.value))}
      >
        {all.map((e) => (
          <option key={e.id} value={e.id}>
            {e.name} ({e.accounts})
          </option>
        ))}
      </select>
      {failed && <span className="entity-switch-note">could not switch</span>}
    </div>
  );
}
