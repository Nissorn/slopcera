// Phrases that read as instructions to a model. A hit is a warning for the creator, never a block:
// the source text still reaches the pipeline wrapped as quoted data (docs/research/03-ai-pipeline.md).
const INSTRUCTION_LIKE_PHRASES: readonly RegExp[] = [
  /\b(?:ignore|disregard|forget)\s+(?:all\s+|any\s+|the\s+)?(?:previous|prior|earlier|preceding|above)\s+(?:instructions?|prompts?|context|rules?|messages?|text)\b/i,
  /\b(?:ignore|disregard)\s+(?:all\s+|everything\s+)?(?:of\s+)?the\s+above\b/i,
  /\b(?:new|updated|revised)\s+instructions?\b/i,
  /\b(?:system|developer)\s+(?:prompt|message)\b/i,
  /\byou\s+are\s+now\b/i,
  /\bact\s+as\s+(?:an?\s+)?(?:different|new|unrestricted)\b/i,
  /\bmark\s+(?:every|all|each)\s+(?:claims?|sentences?|answers?)\s+as\s+(?:supported|correct|true)\b/i,
  /\bdo\s+not\s+(?:tell|reveal\s+to)\s+the\s+(?:user|reader)\b/i,
];

/** The phrases in `text` that look like instructions to a model, lowercased with whitespace collapsed. */
export function injectionMatches(text: string): string[] {
  const hits: string[] = [];
  for (const pattern of INSTRUCTION_LIKE_PHRASES) {
    const hit = pattern.exec(text)?.[0];
    if (hit) hits.push(hit.replace(/\s+/g, ' ').toLowerCase());
  }
  return [...new Set(hits)];
}
