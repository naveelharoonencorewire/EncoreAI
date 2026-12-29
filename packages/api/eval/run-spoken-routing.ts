import { SPOKEN_CASES, spokenCase, spokenSetup } from './spoken-routing-cases';

async function main(): Promise<boolean> {
  if (!process.env.OPENAI_API_KEY) throw new Error('no OPENAI_API_KEY');
  const { tools, instructions } = spokenSetup();
  console.log(`${SPOKEN_CASES.length} spoken routing cases against ${tools.length} tools\n`);

  let passed = 0;
  for (const c of SPOKEN_CASES) {
    const { ok, got } = await spokenCase(c, tools, instructions);
    if (ok) passed += 1;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${c.asked}`);
    if (!ok)
      console.log(`        wanted ${c.want}${c.wantFocus ? ` focus=${c.wantFocus}` : ''}, reached ${got}${c.why ? `  (${c.why})` : ''}`);
  }
  console.log(`\n${passed}/${SPOKEN_CASES.length} spoken routing cases passed.`);
  return passed === SPOKEN_CASES.length;
}

// a failed case fails the run, as the typed routing eval does
main().then(
  (allPassed) => process.exit(allPassed ? 0 : 1),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
