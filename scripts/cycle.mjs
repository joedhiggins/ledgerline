/** Keyword lists Joseph asked for. The rightmost match wins, so "test readiness review" is planning. */
const CYCLE_KEYWORDS = [
  { cycle: 'planning', pattern: /\b(?:plans?|planning|eed|reviews?)\b/gi },
  { cycle: 'reporting', pattern: /\b(?:reports?|reporting|briefs?|briefing)\b/gi },
  { cycle: 'execution', pattern: /\b(?:tests?|testing|execution|events?)\b/gi },
];

export function inferCycle(name) {
  let best = null;
  for (const { cycle, pattern } of CYCLE_KEYWORDS) {
    pattern.lastIndex = 0;
    let match = pattern.exec(name);
    while (match) {
      if (!best || match.index >= best.index) best = { index: match.index, cycle };
      match = pattern.exec(name);
    }
  }
  return best?.cycle ?? 'other';
}
