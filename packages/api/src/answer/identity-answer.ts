import { identityLine, shownCustomerType, spokenIdentity } from '@nudge/shared';
import type { GeneratedAnswer, WhisperBundle } from '@nudge/shared';

export function withIdentity(answer: GeneratedAnswer, bundle: WhisperBundle): GeneratedAnswer {
  const line = identityLine(bundle.identity);
  const heard = spokenIdentity(bundle.identity);
  if (line === null) return answer;
  const rows = answer.written.split('\n');
  const name = bundle.customer.name;
  // the account is named before its number, under a title or a first line naming it, or else at the front of the line itself
  const named = rows[0]?.startsWith('## ') || (rows[0] ?? '').toLowerCase().startsWith(name.toLowerCase());
  const at = named ? 1 : 0;
  const shown = named ? line : `${name}, ${line.replace(/^Account /, 'account ')}`;
  const opened = answer.spoken.startsWith(`${name}. `) ? answer.spoken.slice(name.length + 2) : answer.spoken;
  return {
    ...answer,
    spoken: heard ? `${name}, ${heard} ${opened}`.trim() : answer.spoken,
    written: [...rows.slice(0, at), shown, ...rows.slice(at)].join('\n'),
    // the account number carries digits, so it has to be a served fact or the validator reads it as an invented figure
    factualClaims: [...answer.factualClaims, shown],
    identity: { name, written: line, spoken: heard, customerType: shownCustomerType(bundle.identity?.customerType) },
  };
}

export function accountTypeAnswer(identity: NonNullable<GeneratedAnswer['identity']>): GeneratedAnswer {
  const type = identity.customerType ?? '';
  const article = /^[aeiou]/i.test(type) ? 'an' : 'a';
  return {
    spoken: identity.spoken ? `${identity.name} is ${article} ${identity.spoken}` : `${identity.name} is ${article} ${type} account.`,
    written: [`## ${identity.name}`, identity.written].join('\n'),
    factualClaims: [identity.written],
    suggestedTalkingPoints: [],
  };
}
