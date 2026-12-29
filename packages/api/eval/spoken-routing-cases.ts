// which tool the spoken path reaches for, checked without a microphone, since the routing eval covers only the typed classifier
import { buildRealtimeToolSchemas, buildRealtimeInstructions } from '../src/realtime/realtime.tools';

export interface SpokenCase {
  asked: string;
  want: string;
  // the catch-all is right too, since the pipeline behind it asks which customer
  orAsk?: boolean;
  // tools the server answers as the wanted one whichever was called, proved for each case by spoken-largest-groups.spec.ts
  orServed?: string[];
  wantFocus?: string;
  why?: string;
}

export const SPOKEN_CASES: SpokenCase[] = [
  { asked: "I'm seeing Graybar Naperville tomorrow", want: 'PrepareVisitBrief' },
  { asked: 'prep me for my visit to Williams Collective', want: 'PrepareVisitBrief' },
  { asked: 'brief me on Williams Collective before my call', want: 'PrepareVisitBrief' },
  { asked: 'brief me on Williams Collective before my meeting', want: 'PrepareVisitBrief' },
  { asked: 'what should I talk to Williams Collective about', want: 'GetCustomerBriefing' },
  {
    asked: "Williams Collective is doing a $60,000 LED retrofit and spends $25,000 a year on lighting, what's the payback on that",
    want: 'WorkOutPayback',
  },
  { asked: 'how do I position us against Eaton at Williams Collective', want: 'CompareWithIncumbent' },
  { asked: 'how do we compete with Eaton at Williams Collective', want: 'CompareWithIncumbent' },
  { asked: 'Can you visualize those sales for me?', want: 'AskNudge' },
  { asked: 'But give it to me in visual.', want: 'AskNudge' },
  {
    asked: 'Show monthly sales for Williams Collective over the last twelve months as a chart',
    want: 'AskNudge',
    orServed: ['GetPeriodSales'],
  },
  { asked: 'Can you show me a visual of that?', want: 'AskNudge' },
  { asked: 'Give me all the accounts with the word Williams in it.', want: 'AskNudge' },
  { asked: "I don't see any options on my screen. Give them to me.", want: 'AskNudge' },
  { asked: 'More choices', want: 'AskNudge' },
  { asked: 'Can you visualize that?', want: 'AskNudge' },
  { asked: 'Visualize that for me', want: 'AskNudge' },
  { asked: 'Turn this into a pie chart', want: 'AskNudge' },
  { asked: 'Visualize the continuous process plants as a process flow', want: 'AskNudge' },
  { asked: 'what are their sales year to date', want: 'GetPeriodSales', why: 'can be answered with the annual total', orAsk: true },
  { asked: 'what were Amada Marvel sales year to date', want: 'GetPeriodSales' },
  { asked: 'what were their sales in May', want: 'GetPeriodSales', orAsk: true },
  { asked: 'what did they buy from April to June', want: 'GetPeriodSales', orAsk: true },
  { asked: 'what were their sales in the first quarter', want: 'GetPeriodSales', orAsk: true },
  { asked: 'give me the last nine months', want: 'GetPeriodSales', orAsk: true },
  { asked: 'what were their sales last week', want: 'GetPeriodSales', orAsk: true },
  { asked: 'how many returns have they had in the last two months', want: 'GetCustomerReturns', orAsk: true },
  { asked: 'what were their sales last year', want: 'GetRevenueSummary', why: 'a whole year stays on the annual tool', orAsk: true },
  { asked: 'what is their gross margin', want: 'GetRevenueSummary', wantFocus: 'margin' },
  {
    asked: 'what is their net profit',
    want: 'GetRevenueSummary',
    wantFocus: 'profitability',
    orAsk: true,
    why: 'can be refused as held nowhere',
  },
  { asked: 'what does it cost us to serve them', want: 'GetRevenueSummary', wantFocus: 'profitability', orAsk: true },
  { asked: 'what is their bottom line', want: 'GetRevenueSummary', wantFocus: 'profitability', orAsk: true },
  {
    asked: 'how many orders have they placed',
    want: 'GetRevenueSummary',
    orAsk: true,
    why: 'went to the catch-all once nothing named the account, which answers it through the typed pipeline',
  },
  {
    asked: 'what sort of installation time would be required for a Vive system',
    want: 'LookUpPublished',
    why: 'can go to the trade regime',
  },
  { asked: 'do Lutron make an energy management system', want: 'LookUpPublished' },
  {
    asked: 'what is the difference between Rockwell CompactLogix and ControlLogix',
    want: 'LookUpPublished',
    why: 'can be answered off a trade search',
  },
  { asked: 'when should I use a Siemens S7-1200 instead of an S7-1500', want: 'LookUpPublished' },
  { asked: 'how much does a Lutron Vive hub cost', want: 'LookUpPublished' },
  { asked: 'what is the typical payback on lighting controls', want: 'AskAboutTheTrade', orServed: ['LookUpPublished'] },
  {
    asked: "what's a typical payback on upgrading to LED high bays in a warehouse",
    want: 'AskAboutTheTrade',
    orServed: ['LookUpPublished'],
    why: 'can be refused off the published route',
  },
  {
    asked: "what's the typical payback on a Lutron lighting control system",
    want: 'AskAboutTheTrade',
    orServed: ['LookUpPublished'],
    why: 'can refuse to give a range',
  },
  { asked: 'what problems do tire manufacturers face', want: 'AskAboutTheTrade' },
  {
    asked: 'what are their largest product groups',
    want: 'GetProductGroupPerformance',
    orAsk: true,
    orServed: ['GetCustomerProductGroups', 'GetCustomerBriefing'],
  },
  {
    asked: 'what are Amada Marvel largest product groups',
    want: 'GetProductGroupPerformance',
    orServed: ['GetCustomerProductGroups', 'GetCustomerBriefing'],
    why: 'the same question with the account named, which is how a rep says it',
  },
  {
    asked: 'how much have lighting and electronics dropped at Bach Industries',
    want: 'GetProductGroupPerformance',
    why: 'went to the briefing, which holds no change per group, and was answered "I don\'t have the drop figures"',
  },
  {
    asked: 'how much has their lighting dropped',
    want: 'GetProductGroupPerformance',
    orAsk: true,
    why: 'the same with the account in play and not named',
  },
  {
    asked: 'what types of products do they sell',
    want: 'GetCustomerProductGroups',
    orAsk: true,
    why: 'typed it read as who they are and went to the briefing',
  },
  { asked: 'what accounts do I have', want: 'GetPortfolio' },
  { asked: 'is my business growing or shrinking', want: 'GetPortfolio', why: 'asked which account with no tool called' },
  {
    asked: 'compare Varco Mac to JE Richards on sales and margin',
    want: 'GetAccountScorecard',
    why: 'can ask for a third name and then refuse',
  },
  {
    asked: 'how much did their sales grow on last year',
    want: 'GetCustomerTrend',
    why: 'went to the comparison tool once it existed',
    orAsk: true,
  },
  {
    asked: 'my customer buys fixtures and occupancy sensors, what are they missing and what should I suggest',
    want: 'AskAboutTheTrade',
    why: 'can ask which account with no tool called',
  },
  { asked: 'customer buys fixtures and occupancy sensors', want: 'AskAboutTheTrade', why: 'can be declined as chit-chat' },
  {
    asked: 'a contractor I work with buys a lot of wire and conduit but no fittings, what should I suggest',
    want: 'AskAboutTheTrade',
    why: 'can ask which account with no tool called',
  },
  { asked: 'what is a Siemens Q120', want: 'LookUpPublished' },
  { asked: 'show me the installation instructions for the Siemens Q120', want: 'LookUpPublished' },
  { asked: 'what is Data Whispers', want: 'AskNudge', why: "can be described from the model's own knowledge, where the FAQ answers it" },
  { asked: 'is our data secure', want: 'AskNudge', why: 'can be declined, where the FAQ answers it' },
  { asked: 'how much THHN12BLK have I sold them', want: 'GetInvoiceOrSkuHistory', orAsk: true },
  { asked: 'how much thh have I sold them', want: 'GetInvoiceOrSkuHistory', orAsk: true },
  { asked: 'how much copper wire have I sold them', want: 'GetInvoiceOrSkuHistory', orAsk: true },
  { asked: 'how much THHN12BLK have I sold CONTRACTOR/LIGHTING 04418200', want: 'GetInvoiceOrSkuHistory' },
  { asked: 'how much does Data Whispers cost', want: 'AskNudge' },
  {
    asked: 'sales went from 120,000 to 150,000, what is the dollar change and the percent change',
    want: 'AskNudge',
    why: 'can be declined as general maths, where typed works it out in code',
  },
];

interface Item {
  type?: string;
  name?: string;
  arguments?: string;
}

export function spokenSetup(): { tools: unknown[]; instructions: string } {
  const tools = buildRealtimeToolSchemas().map((s) => ({
    type: 'function',
    name: s.name,
    description: s.description,
    parameters: s.parameters,
  }));
  return { tools, instructions: buildRealtimeInstructions('en') };
}

async function pick(question: string, tools: unknown[], instructions: string): Promise<{ name: string; focus: string | null }> {
  const res = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: process.env.NUDGE_ROUTING_MODEL ?? 'gpt-5.4-mini',
      instructions,
      input: question,
      tools,
      tool_choice: 'required',
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) return { name: `HTTP ${res.status} ${(await res.text()).slice(0, 160)}`, focus: null };
  const json = (await res.json()) as { output?: Item[] };
  const call = (json.output ?? []).find((i) => i.type === 'function_call');
  let focus: string | null;
  try {
    focus = (JSON.parse(call?.arguments ?? '{}') as { focus?: string }).focus ?? null;
  } catch {
    focus = null;
  }
  return { name: call?.name ?? 'none', focus };
}

export async function spokenCase(c: SpokenCase, tools: unknown[], instructions: string): Promise<{ ok: boolean; got: string }> {
  const hit = await pick(c.asked, tools, instructions);
  const got = c.wantFocus ? `${hit.name} focus=${hit.focus ?? 'none'}` : hit.name;
  const ok =
    (hit.name === c.want && (!c.wantFocus || hit.focus === c.wantFocus)) ||
    (c.orAsk === true && hit.name === 'AskNudge') ||
    (c.orServed ?? []).includes(hit.name);
  return { ok, got };
}
