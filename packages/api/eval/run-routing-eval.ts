import 'reflect-metadata';
import { OpenAiLlmProvider } from '../src/llm/openai-llm.provider';
import { ROUTING } from './routing-cases';
import { routeCase } from './routing-check';

async function main(): Promise<void> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY is required, this harness exists to test the real model');

  const llm = new OpenAiLlmProvider({
    apiKey,
    fastModel: process.env.NUDGE_FAST_MODEL ?? 'gpt-5.4-mini',
    smartModel: process.env.NUDGE_SMART_MODEL ?? 'gpt-5.4-mini',
  });

  const failures: string[] = [];
  let passed = 0;

  for (const c of ROUTING) {
    const { got, errs } = await routeCase(llm, c);
    if (errs.length === 0) {
      passed += 1;
      console.log(`  PASS  ${c.id}  [${got.intent}]`);
    } else {
      failures.push(`${c.id}: ${errs.join('; ')}`);
      console.log(`  FAIL  ${c.id}: ${errs.join('; ')}`);
    }
  }

  console.log(`\n${passed}/${ROUTING.length} routing cases passed.`);
  if (failures.length > 0) process.exit(1);
}

void main().then(
  () => process.exit(0),
  (e: unknown) => {
    console.error(e);
    process.exit(1);
  },
);
