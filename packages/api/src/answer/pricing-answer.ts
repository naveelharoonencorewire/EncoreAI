import { periodPhrase } from '@nudge/shared';
import type { GeneratedAnswer, PriceMethodMix, PricingRisk } from '@nudge/shared';
import { frame } from './framing';
import { insertBeforeTail, compose } from './answer-layout';
import { factsAnswer } from './figures-answer';
import { shownItem, spokenItems } from './speakable';

// an empty answer for a login without the feed would sound like an account with nothing to show
function withoutPricing(subject: string, cannot: string): GeneratedAnswer {
  const msg = `${subject} sits in the Pricing feed, which your login doesn't have, so I can't ${cannot}.`;
  return { spoken: msg, written: msg, factualClaims: [], suggestedTalkingPoints: [] };
}

export function priceMethodAnswer(mix: PriceMethodMix, offAgreementFirst = false): GeneratedAnswer {
  if (mix.withheld) return withoutPricing('How their prices are set', `say how ${mix.customer.name} is priced`);
  const base = factsAnswer(
    mix.customer.name,
    mix.facts,
    'pricing figures',
    'Pricing',
    'price_method',
    false,
    periodPhrase(mix.window),
    mix.covers,
  );
  if (mix.candidates.length === 0 || mix.facts.length === 0) return base;
  // named as candidates on purpose, since what SHOULD be on an agreement is a rule nobody has written
  const list = [
    'Bought over the last year with no agreement price against them:',
    ...mix.candidates.map((c) => `- ${c.name} - ${c.facts.map((f) => `${f.label} ${f.display}`).join(', ')}`),
  ];
  const claims = [
    ...base.factualClaims,
    ...mix.candidates.flatMap((c) => [`Item: ${c.name}`, ...c.facts.map((f) => `${c.name} ${f.label}: ${f.display}`)]),
  ];
  const items = spokenItems(mix.candidates.map((c) => shownItem(c.name)));
  if (!offAgreementFirst) {
    return {
      ...base,
      written: insertBeforeTail(base.written, ['', ...list].join('\n'), base.framing),
      factualClaims: claims,
      spokenItems: items,
    };
  }
  const [head, ...rest] = base.written.split('\n');
  const group = mix.candidates[0].name.replace(/\s*\(.*$/, '');
  const spoken = `${mix.customer.name}: the items they bought most over the last year with no agreement price against them are on your screen, the largest in ${group}. ${base.spoken}`;
  return { ...base, spoken, written: [head, ...list, '', ...rest].join('\n'), factualClaims: claims, spokenItems: items };
}

export function pricingRiskAnswer(risk: PricingRisk, peersFirst = false): GeneratedAnswer {
  const name = risk.customer.name;
  if (risk.withheld) return withoutPricing('Where the price is short', `say where ${name} is priced too low`);
  if (risk.facts.length === 0 && risk.gaps.length === 0 && risk.peerItems.length === 0) {
    const msg = `I don't have anything priced below trigger for ${name}.`;
    return { spoken: msg, written: msg, factualClaims: [], suggestedTalkingPoints: [] };
  }
  const claims = risk.facts.map((f) => `${f.label}: ${f.display}`);
  const row = (g: PricingRisk['gaps'][number]): string => `${g.name} - ${g.facts.map((f) => `${f.label} ${f.display}`).join(', ')}`;
  // the peer figure is an average across accounts of the same type and never names one of them
  const peers =
    risk.peerItems.length === 0 ? [] : ['Items where accounts like them typically earn more:', ...risk.peerItems.map((g) => `- ${row(g)}`)];
  const short = [...claims.map((c) => `- ${c}`), ...risk.gaps.map((g) => `- ${row(g)}`)];
  const leadPeers = peersFirst && peers.length > 0;
  const written = (
    leadPeers
      ? [`## ${name} - what accounts like them earn on the same items`, ...peers, '', 'Where the price is short:', ...short]
      : [`## ${name} - where the price is short`, ...short, ...(peers.length === 0 ? [] : ['', ...peers])]
  ).join('\n');
  const top = risk.gaps[0];
  const shortfall = top?.facts.find((f) => f.key === 'gap_shortfall')?.display;
  const peer = risk.peerItems[0];
  const yours = peer?.facts.find((f) => f.key === 'item_margin')?.display;
  const typical = peer?.facts.find((f) => f.key === 'peer_margin')?.display;
  const spoken = leadPeers
    ? `${name}. On the items where accounts like them earn more, the largest gap is in ${peer.name.replace(/\s*\(.*$/, '')}${yours && typical ? `, ${yours} against ${typical} typical` : ''}. The rest is on your screen.`
    : `${name}. ` +
      (risk.facts[0] ? `${risk.facts[0].label} ${risk.facts[0].display}. ` : '') +
      (top && shortfall ? `The biggest gap is ${top.name}, ${shortfall} behind their model price.` : '');
  const base: GeneratedAnswer = {
    spoken: spoken.trim(),
    written,
    factualClaims: [
      ...claims,
      ...[...risk.gaps, ...risk.peerItems].flatMap((g) => [
        `Product group: ${g.name}`,
        ...g.facts.map((f) => `${g.name} ${f.label}: ${f.display}`),
      ]),
    ],
    suggestedTalkingPoints: [],
    spokenItems: spokenItems(risk.peerItems.map((g) => shownItem(g.name))),
  };
  return compose(
    base,
    frame({ category: 'Pricing', topic: 'pricing_risk', source: 'their own transaction data', hasFacts: true, incomplete: risk.partial }),
  );
}

// the lines the objection writer reads, one a group or item, so each step can rest on a line the rep sees beside it
export function objectionFacts(risk: PricingRisk): string[] {
  return [...risk.gaps, ...risk.peerItems].map((g) => `${g.name} - ${g.facts.map((f) => `${f.label} ${f.display}`).join(', ')}`);
}

// the steps lead because the rep asked how to answer the customer, and the pricing lines follow so every figure on screen is one their data served
export function priceObjectionAnswer(
  base: GeneratedAnswer,
  name: string,
  steps: readonly string[],
  questions: readonly string[],
  note: string,
): GeneratedAnswer {
  if (steps.length === 0) return base;
  const [, ...figures] = base.written.split('\n');
  const ask = questions[0]?.replace(/^"|"$/g, '');
  const written = [
    `## ${name} - answering "your prices are too high"`,
    '### What to do',
    ...steps.map((s) => `- ${s}`),
    '',
    '### From their data',
    ...figures,
    '',
    ...(ask ? [`Ask them: "${ask}"`, ''] : []),
    note,
  ].join('\n');
  return {
    ...base,
    spoken: `For ${name}, here's how to answer it: ${steps.join(' ')}${ask ? ` Ask them: ${ask}` : ''}`,
    written,
    suggestedTalkingPoints: [...steps, ...questions],
  };
}
