import { describe, it, expect } from 'vitest';
import { sqlConnection } from '../src/data/sql-connection';

// the server's certificate is checked only where the deployment says it can be, so a box whose server presents a self-signed one keeps connecting

const BASE = { NUDGE_SQL_SERVER: 'db.example', NUDGE_SQL_DATABASE: 'dw', NUDGE_SQL_USER: 'reader', NUDGE_SQL_PASSWORD: 'pw' };

describe('the SQL connection settings', () => {
  it('trusts the server certificate when nothing says otherwise, as before', () => {
    expect(sqlConnection(BASE)?.trustServerCertificate).toBe(true);
  });

  it('validates the certificate when NUDGE_SQL_TRUST_SERVER_CERT is false', () => {
    expect(sqlConnection({ ...BASE, NUDGE_SQL_TRUST_SERVER_CERT: 'false' })?.trustServerCertificate).toBe(false);
    expect(sqlConnection({ ...BASE, NUDGE_SQL_TRUST_SERVER_CERT: '0' })?.trustServerCertificate).toBe(false);
  });

  it('carries the four connection settings, and is null where any is missing', () => {
    expect(sqlConnection(BASE)).toMatchObject({ server: 'db.example', database: 'dw', user: 'reader', password: 'pw' });
    expect(sqlConnection({ ...BASE, NUDGE_SQL_PASSWORD: '' })).toBeNull();
  });
});
