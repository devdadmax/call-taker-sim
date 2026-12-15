/**
 * Keyword classifier for what a trainee is asking.
 *
 * It is shared by the scripted caller (to pick a reply) and by the scorecard
 * (to check, for example, that the first question was about location). Keeping
 * one classifier means the scorecard grades the same reading of a message that
 * the scripted caller reacted to.
 *
 * It is intentionally simple and predictable. It will miss unusual phrasings;
 * the README lists that as a known limitation rather than hiding it behind a
 * model call.
 */

export const INTENTS = [
  "location",
  "verifyLocation",
  "nature",
  "callback",
  "injuries",
  "breathing",
  "conscious",
  "weapons",
  "hazards",
  "people",
  "callerName",
  "description",
  "age",
  "reassurance",
  "greeting",
] as const;

export type Intent = (typeof INTENTS)[number];

export const SAFETY_INTENTS: readonly Intent[] = ["weapons", "hazards"];

const PATTERNS: Record<Intent, RegExp[]> = {
  location: [
    /\baddress\b/,
    /\blocation\b/,
    /\bwhere\b.*\b(are|is|r|were|was|did|does|do)\b/,
    /\bwhere('?s| at)\b/,
    /\b(what|which) (street|road|city|town|highway|county road)\b/,
    /\bstreet name\b/,
  ],
  verifyLocation: [
    /\bcross ?streets?\b/,
    /\bintersection\b/,
    /\blandmarks?\b/,
    /\bmile ?markers?\b/,
    /\b(street|road) signs?\b/,
    /\b(confirm|verify|repeat|read (that|it) back)\b/,
    /\bare you sure\b/,
    /\b(you'?re|you are|so you'?re) (on|at|in)\b/,
    /\bsay (that|it) again\b/,
    /\b(apartment|unit|lot|building|space) (number|#)\b/,
    /\bwhat (do|can) you see\b/,
    /\bnearby\b/,
    /\bnear (what|which|any)\b/,
  ],
  nature: [
    /\bwhat('?s| is) (going on|happening|wrong|the problem)\b/,
    /\bwhat('?s| is) (the|your) emergency\b/,
    /\bwhat happened\b/,
    /\btell me (exactly )?what\b/,
    /\bwhat('?s| is) the (nature|reason)\b/,
  ],
  callback: [
    /\bphone\b/,
    /\bcall ?back\b/,
    /\breach you\b/,
    /\bcell\b/,
    /\bcalling from\b/,
    /(?<!(house|apartment|unit|street|address|lot|building|room) )\bnumber\b/,
  ],
  injuries: [/\bhurt\b/, /\binjur/, /\bbleed/, /\bblood\b/, /\bpain\b/, /\bwounded?\b/],
  breathing: [/\bbreath(e|ing)?\b/],
  conscious: [
    /\bconscious\b/,
    /\bawake\b/,
    /\bresponsive\b/,
    /\brespond(ing)?\b/,
    /\bwake (him|her|them) up\b/,
    /\b(is|are) (he|she|they) moving\b/,
    /\balert\b/,
  ],
  weapons: [/\bweapons?\b/, /\bguns?\b/, /\bknife\b/, /\bknives\b/, /\bfirearms?\b/, /\barmed\b/],
  hazards: [
    /\bsafe(ty|ly)?\b/,
    /\bdanger(ous)?\b/,
    /\bhazards?\b/,
    /\bsmoke\b/,
    /\bleak(ing)?\b/,
    /\bgas\b/,
    /\bpropane\b/,
    /\bfuel\b/,
    /\btraffic\b/,
    /\bwires?\b/,
    /\b(still|anyone|anybody) (else )?inside\b/,
    /\b(dogs?|animals?)\b/,
    /\bspread(ing)?\b/,
  ],
  people: [
    /\bhow many\b/,
    /\b(anyone|anybody) else\b/,
    /\beveryone out\b/,
    /\bpassengers?\b/,
    /\boccupants?\b/,
    /\bwho else\b/,
  ],
  callerName: [
    /\byour name\b/,
    /\bwho am i (speaking|talking) (with|to)\b/,
    /\bwho is this\b/,
    /(?<!street )\bname\b/,
  ],
  description: [
    /\bdescribe\b/,
    /\bdescription\b/,
    /\bwhat (does|do|did) (he|she|they) look\b/,
    /\bwearing\b/,
    /\b(make|model|colou?r|plate)\b/,
    /\bwhat kind of (car|vehicle|truck)\b/,
  ],
  age: [/\bhow old\b/, /\bage\b/],
  reassurance: [
    /\bhelp is (on the way|coming)\b/,
    /\b(they'?re|units are|someone is|crews are) (on the way|coming|en route|responding)\b/,
    /\bstay (on the line|with me)\b/,
    /\bcalm\b/,
    /\bi('?m| am) (here|going to help|sending)\b/,
    /\bsending (help|someone|units)\b/,
  ],
  greeting: [/\b911\b/, /\bnine[- ]one[- ]one\b/, /\bemergency\b/],
};

export function normalizeForIntent(text: string): string {
  return text.toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, " ").trim();
}

/** All intents present in a trainee message, in INTENTS order. */
export function classify(text: string): Intent[] {
  const normalized = normalizeForIntent(text);
  const found = INTENTS.filter((intent) => PATTERNS[intent].some((re) => re.test(normalized)));
  // "Greeting" only counts when nothing more specific was asked.
  if (found.length > 1) return found.filter((i) => i !== "greeting");
  return found;
}

export function hasIntent(text: string, intent: Intent): boolean {
  return classify(text).includes(intent);
}

/**
 * True when every token appears in the text as whole words (case- and
 * punctuation-insensitive). A token may list alternatives with "|", for
 * example "county|cr" for "County Road 9" versus "CR 9".
 */
export function containsAllTokens(text: string, tokens: readonly string[]): boolean {
  const words = (v: string) =>
    v
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const haystack = ` ${words(text)} `;
  return tokens.every((token) =>
    token.split("|").some((alt) => {
      const needle = words(alt);
      return needle.length > 0 && haystack.includes(` ${needle} `);
    }),
  );
}
