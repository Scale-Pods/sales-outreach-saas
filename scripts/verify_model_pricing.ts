import fs from 'node:fs';
import path from 'node:path';
import { MODEL_PRICING_USD_PER_1M, getModelPricing } from '../lib/ai/core/pricing';

const TARGET_FILES = [
  'lib/email/reply-classifier.ts',
  'lib/email/reply-agent-engine.ts',
  'lib/email/decision-engine.ts',
  'app/api/email/unibox/triage/route.ts',
  'app/api/email/unibox/polish/route.ts',
  'app/api/email/unibox/threads/route.ts',
  'app/api/email/unibox/threads/[threadKey]/route.ts',
];

const MODEL_LITERAL_RE = /['"`]((?:google\/)?(?:gemini|gpt|claude)-[a-z0-9][a-z0-9._-]*)['"`]/gi;

function main() {
  const root = process.cwd();
  const discovered = new Map<string, Set<string>>();

  for (const relPath of TARGET_FILES) {
    const absPath = path.join(root, relPath);
    if (!fs.existsSync(absPath)) continue;
    const content = fs.readFileSync(absPath, 'utf8');
    let match: RegExpExecArray | null;
    MODEL_LITERAL_RE.lastIndex = 0;
    while ((match = MODEL_LITERAL_RE.exec(content)) !== null) {
      const modelId = match[1].trim().toLowerCase();
      // Skip substring checks like `'gpt-6'` or `'gemini-decision'`
      if (modelId === 'gpt-6' || modelId === 'gemini-decision') continue;
      if (!discovered.has(modelId)) {
        discovered.set(modelId, new Set());
      }
      discovered.get(modelId)!.add(relPath);
    }
  }

  const missing: string[] = [];
  const zeroCost: string[] = [];

  console.log('=== Model Pricing Verification ===');
  for (const [modelId, files] of Array.from(discovered.entries()).sort()) {
    const entry = MODEL_PRICING_USD_PER_1M[modelId];
    if (!entry) {
      missing.push(modelId);
      console.error(`FAIL: ${modelId} (referenced in ${Array.from(files).join(', ')}) -> MISSING from MODEL_PRICING_USD_PER_1M`);
      continue;
    }
    const resolved = getModelPricing(modelId);
    // Gemini Decisions bills input only (it returns no output tokens), so $0 output is correct there.
    const inputOnly = /gemini-decision-/.test(modelId);
    if (resolved.input <= 0 || (resolved.output <= 0 && !inputOnly)) {
      zeroCost.push(modelId);
      console.error(`FAIL: ${modelId} has $0 rate in MODEL_PRICING_USD_PER_1M`);
      continue;
    }
    const tag = entry.priceUnconfirmed ? ' [PRICE_UNCONFIRMED fallback]' : ' [confirmed]';
    console.log(
      `PASS: ${modelId}${tag} -> in=$${entry.input}/1M, out=$${entry.output}/1M (used in ${Array.from(files).join(', ')})`
    );
  }

  if (discovered.size === 0) {
    console.error('FAIL: No model IDs discovered in target files');
    process.exit(1);
  }
  if (missing.length > 0 || zeroCost.length > 0) {
    console.error(`\nFAILED: missing=${missing.length}, zeroCost=${zeroCost.length}`);
    process.exit(1);
  }
  console.log(`\nALL ${discovered.size} REFERENCED MODELS VERIFIED IN PRICING TABLE.`);
}

main();
