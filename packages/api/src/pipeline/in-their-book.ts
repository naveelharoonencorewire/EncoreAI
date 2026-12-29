import { acceptsFollowUp, accountNumberGiven, CLARIFY_MAX, correctedName, nameIsNobody, namesTheDistributor } from '@nudge/shared';
import type { CustomerRef, PermissionScope } from '@nudge/shared';
import { groupsForWord } from '../data/portfolio-group';
import type { PipelineDeps } from './turn-context';

// read whole since a lower case reply has no capitals to find a name by
export async function accountInReply(
  deps: PipelineDeps,
  text: string,
  scope: PermissionScope,
  channel: 'text' | 'voice',
): Promise<{ named: CustomerRef | null; near: { name: string; label: string }[]; many?: boolean }> {
  const reply = correctedName(text) ?? text.trim();
  if (!reply || reply.split(/\s+/).length > 6 || acceptsFollowUp(reply)) return { named: null, near: [] };
  const r = await deps.resolver.resolve(reply, scope, channel).catch(() => null);
  if (r?.status === 'resolved' && r.customer) return { named: r.customer, near: [] };
  const few = r?.status === 'ambiguous' && (r.candidates?.length ?? 0) > 0 && (r.totalMatches ?? 0) <= CLARIFY_MAX;
  return { named: null, near: few ? (r?.candidates ?? []) : [], many: r?.status === 'ambiguous' && !few };
}

// a company to plan for is not theirs, not near one of theirs, not their own distributor and not one of their product groups
export async function outsideTheirBook(deps: PipelineDeps, name: string, scope: PermissionScope): Promise<boolean> {
  // a number is an account the rep has or a mistyped one, never a company to look up on the web
  if (nameIsNobody(name) || accountNumberGiven(name)) return false;
  const own = await deps.tools.distributorName().catch(() => null);
  if ((own && namesTheDistributor(name, own)) || (await isAGroup(deps, name))) return false;
  // looked up whole at any length, and only no match is outside: a branch with its town runs past the reply cap, and too many matches is still theirs
  const found = await deps.resolver.resolve(name, scope, 'text').catch(() => null);
  return found?.status === 'none';
}

export async function bareNameInBook(
  deps: PipelineDeps,
  modelName: string | null,
  text: string,
  scope: PermissionScope,
): Promise<{ named: CustomerRef | null; near: { name: string; label: string }[]; many?: boolean } | null> {
  const byModel = modelName ? await accountInReply(deps, modelName, scope, 'text') : null;
  let found = byModel;
  if (!found?.named && !found?.near.length) found = await accountInReply(deps, text, scope, 'text');
  if (found.named || found.near.length > 0) return found;
  // the model can ask which customer while the question names one of theirs whole, as it does now and then of a person's name
  const whole = await deps.resolver.accountsNamedIn(text, scope).catch(() => [] as CustomerRef[]);
  if (whole.length === 1) return { named: whole[0], near: [] };
  // more of their accounts match than can be offered back, so the caller narrows them before asking anything about the name
  return found.many || byModel?.many ? { named: null, near: [], many: true } : null;
}

export async function isAGroup(deps: PipelineDeps, name: string): Promise<boolean> {
  const plain = (s: string): string => s.trim().toLowerCase().replace(/s$/, '');
  const offered = await deps.tools.entityGroupNames().catch(() => [] as string[]);
  // only the group's own words, since "ENS electrical" holds a group called Electrical and is still a company
  return offered.some((g) => plain(g).includes(plain(name)));
}

export async function groupCalled(deps: PipelineDeps, name: string): Promise<string | null> {
  const plain = (s: string): string => s.trim().toLowerCase().replace(/s$/, '');
  const offered = await deps.tools.entityGroupNames().catch(() => [] as string[]);
  return offered.find((g) => plain(g) === plain(name)) ?? null;
}

// a product word such as conduit is no one group's name but reaches many, and their largest buyers are summed across them
export async function reachesAGroup(deps: PipelineDeps, word: string): Promise<boolean> {
  const offered = await deps.tools.entityGroupNames().catch(() => [] as string[]);
  return groupsForWord(offered, word).length > 0;
}
