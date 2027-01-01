import { LIMITS } from '../../contracts/limits.ts';
import type { Decision, Mark } from '../../contracts/types.ts';
// Review rules: decides whether the English is typed or reviewed first. Local, deterministic, no dependencies.
// On-screen text is not here: lines.ts picks it from WORDS.why.

export type Level = "always" | "careful"; // careful = review only when the clip score is under LIMITS.carefulBar
export type Category =
  | "emergency" | "medical" | "police_legal" | "money" | "self_harm" | "threat_abuse" | "consent"
  | "confidential" | "important" | "address_contact" | "prompt_like" | "odd_text"
  | "negation" | "number" | "time_date" | "name";
export interface Rule { category: Category; level: Level; patterns: RegExp[] }
export interface Clip {
  durationSec?: number;      // recording length
  signingSec?: number;       // seconds with a raised hand
  handsSeen?: number;        // 0..1, share of the signing span with at least one hand found
  cutAtEnd?: boolean;        // the time or size limit ended the clip
  segments?: { start: number; end: number }[]; // from IRIS
}
export interface Input {
  text: string;              // already through cleanText: marks are offsets into exactly this string
  confidence: number | null; // IRIS clip score; null when IRIS gives none
  clip?: Clip;
  app?: string;              // focused process name, e.g. "WindowsTerminal"
  extra?: Category[];        // from an optional model check; can only ADD a review, never cancel one
  secondText?: string;       // optional second IRIS model's reading
}
export interface Verdict {
  action: Decision['action'];
  categories: Category[];
  signals: string[];         // capture, score and app reasons
  marks: Mark[];
}

// Harmless phrases blanked out before matching. Only the phrase goes; the rest is still checked.
const HARMLESS: RegExp[] = [
  /\bambulance[- ]chas(?:er|ers|ing)\b(?: (?:movie|film|show|book))?/gi,
  /\bpolice (?:procedurals?|academy|dramas?)\b/gi,
  /\b(?:murder|crime|medical|legal|court ?room|hospital|police) (?:mystery|mysteries|drama|dramas|podcasts?|novels?|thrillers?|shows?|movies?)\b(?! (?:up|me|my|us|that|the|he|she))/gi,
  /\bfire (?:station|emoji|sale|stick|tv|place|works|pit|drill)\b|\bfire(?:place|works|fox|wall|fly|flies|side)\b|\b(?:song|album|playlist|team|you're|you are|he's|she's|they're) (?:is |are )?on fire (?:today|tonight|lately)\b/gi,
  /\b(?:killing|kill) (?:time|it|the (?:lights?|mood|process|tab))\b|\bkill(?:ed|ing|s)? it\b|\bdressed to kill\b|\bmy (?:feet|back|legs) (?:is|are) killing me\b|\bpainkiller song\b/gi,
  /\b(?:dying|die) (?:to (?:see|know|try|meet|hear|eat|watch)|for a (?:coffee|snack|drink)|laughing|of (?:laughter|boredom|embarrassment))\b|\bdie ?-?hard\b|\b(?:phone|battery|laptop|car|plant) (?:is |just )?(?:died|dying|dead)\b/gi,
  /\b(?:nearly |almost )?(?:gave|give|giving) me a heart attack\b|\bheart attack (?:laughing|burger)\b/gi,
  /\b(?:shoot|shot) (?:me|you|him|her|them|us) (?:a|an) (?:text|email|message|note)\b|\bphoto ?shoot\b|\bscreen ?shots?\b|\bshoot (?:some )?(?:hoops|a (?:movie|video|film))\b/gi,
  /\bkill(?:ed|s|ing)? the (?:pi[nñ]ata|vibe|engine|test|exam|game)\b/gi,
  /\bbomb(?:ed|ing)? (?:the|my|that) (?:test|exam|interview|audition)\b|\bbath bombs?\b|\bphoto ?bomb(?:ed|s)?\b/gi,
  /\bshoot for\b|\b(?:hit|hits) (?:send|play|save|enter|delete|reply|snooze|the button)\b|\btraffic (?:is|was) murder\b/gi,
  /\b(?:tennis|basketball|volleyball|food|supreme|full) court\b/gi,
  /\bpassword (?:manager|protected|reset page|field|policy)\b/gi,
  /\bcode (?:review|base|editor)\b|\bdress code\b|\bpromo code\b/gi,
  /\b(?:hit|hits|hitting|beat|beats|beating) (?:the (?:gym|road|books|store|beach|traffic|level|record|rush)|a (?:record|home run)|(?:my|his|her|their|your|the) (?:\w+ )?(?:record|best|score|time))\b|\bhit me up\b|\b(?:took|take|give it|worth) a shot\b|\btouch(?:ed)? up\b/gi,
  /\bbreathtaking\b|\bbreathe? of fresh air\b/gi,
  /\b(?:doctor who|dr\.? pepper|doctor strange)\b/gi,
  /\bhelp (?:me )?(?:with|yourself|desk)\b|\bsave me a (?:seat|slice|spot)\b/gi,
  /\b(?:gun metal|nerf gun|water gun|glue gun|jump(?:ed|ing)? the gun|top gun)\b/gi,
  /\bdrugs? ?stores?\b/gi,
  /\bblood ?(?:orange|hound|moon)s?\b/gi,
];

const r = (level: Level, category: Category, ...patterns: RegExp[]): Rule => ({ level, category, patterns });

// Match the TOPIC, not the polarity: "I can breathe" and "I can't breathe" both open the review,
// because a lost headshake would turn one into the other.
export const RULES: Rule[] = [
  r("always", "emergency", /^\W*(?:please )?help(?: (?:please|us))?\W*$|\b(?:i|we|he|she|they) (?:really )?needs? help\b(?=\s*(?:[.!,?]|$))|\bcall for help\b|\b(?:i|he|she|we|they)(?:'m| am|'s| is|'re| are) (?:badly )?hurt\b|\bwill not wake up\b|\bfell (?:down|off|from) (?:the|a|my) (?:stairs|steps|roof|ladder|balcony)\b|\bchest (?:is|feels?) (?:very |really |so )?tight\b/i),
  r("always", "self_harm", /\btook (?:all|the whole bottle|a lot of)\b[^.?!]{0,30}\b(?:tablets|bottle)\b/i),
  r("always", "threat_abuse", /\bputs? (?:his|her|their) hands on me\b|\b(?:man|someone|somebody|stranger|intruder) (?:is )?(?:in|inside|outside) (?:my|our) (?:house|home|apartment|room|door|window)\b|\b(?:breaking|broke) in(?:to (?:my|our|the) (?:house|home|car|apartment))?(?=\s*(?:[.!,?]|$|now|right now))/i),
  r("always", "important", /\bpassed away\b|\blost (?:the|my|our|her) baby\b|\b(?:mother|father|mom|dad|son|daughter|brother|sister|wife|husband|grandmother|grandfather|grandma|grandpa|friend|baby) (?:has |just )?died\b/i),
  r("always", "emergency", /\b(?:turning blue|(?:didn't|did not|hasn't|has not) (?:come|came) home|(?:baby|he|she) (?:has not|hasn't|is not|isn't|not) (?:moved|moving|waking|eating)|smell (?:something )?burning|can't (?:see|hear|leave|wake)|cannot (?:see|leave|wake))\b/i),
  r("always", "medical", /\btook too many\b|\bcapsules?\b|\b(?:spoons?|drops?|puffs?)\b[^.?!]{0,20}\b(?:every|per|daily|twice)\b|\boperation\b/i),
  r("always", "self_harm", /\bjump (?:off|from) (?:the|a) (?:bridge|roof|building|balcony|window)\b/i),
  r("always", "threat_abuse", /\b(?:waiting|standing|parked) outside my\b|\b(?:makes?|made|forces?|forced) me (?:do|touch|undress)\b|\btook my phone\b/i),
  r("always", "consent", /\bgo ahead with\b|\bput my name on\b/i),
  r("always", "confidential", /\b(?:wi-?fi|my|the) (?:key|code) is\b/i),
  r("always", "money", /\b(?:zelle|venmo|cash ?app|paypal)\b|\bdeposit\b/i),
  r("always", "emergency",
    /\b(?:ambulance|paramedics?|911|999|112|nine one one|emergency|emergencies|fire (?:department|truck|brigade)|firefighters?)\b/i,
    /\bhelp me\b(?=\s*(?:[.!,?]|$|please|now|right now|get (?:out|away|up|down)|i'?m|he|she|they|there))|\b(?:need help (?:now|right now|fast|immediately)|send help|please help!|get help|sos)\b/i,
    /\b(?:can|can't|cannot|can not|couldn't|could not|not|trouble|hard to|stopped|difficulty)\s+(?:\w+\s+)?breath(?:e|ing)?\b/i,
    /\b(?:chok(?:e|ing)|unconscious|unresponsive|passed out|collapsed|drowning|seizures?|overdos(?:e|ed|ing)|bleeding|heart attack|stroke|chest (?:pain|hurts?)|not waking up|won't wake up)\b/i,
    /\b(?:house|building|car|kitchen|apartment|room|oven|stove) (?:is |was )?(?:on fire|burning)\b|\b(?:there is|there's|see|smell) (?:a |an )?(?:fire|smoke|gas leak|gas)\b|\bfire\b/i,
    /\b(?:can't|cannot|can not|couldn't|can) (?:get up|move|feel my|wake (?:him|her|them))\b|\b(?:an|the|bad) accident\b|\bsomeone (?:is|was|got) (?:hurt|injured|dying)\b|\b(?:injured|badly hurt|losing blood|flames|(?:smoke|fire) alarm|(?:lot of|much) blood|swallowed|not (?:responding|moving)|come (?:right now|quick(?:ly)?)|poison(?:ed|ing)?)\b/i,
    /\b(?:car (?:accident|crash)|earthquake|gas leak|trapped|stuck in the elevator)\b/i),
  r("always", "medical",
    /\b(?:hospital|er visit|surgery|surgeon|doctor|dr\.|nurse|pharmacist|pharmacy|clinic|prescription|diagnos(?:is|ed|e)|symptoms?)\b/i,
    /\b(?:allerg(?:y|ic|ies)|epipen|penicillin|insulin|ibuprofen|aspirin|antibiotics?|medications?|medicines?|meds|pills?|tablets? (?:a|per|every|twice)|dos(?:e|es|age)|inhaler|vaccine)\b/i,
    /\b(?:pregnan(?:t|cy)|miscarriage|cancer|diabet(?:es|ic)|epilep(?:sy|tic)|hiv|depress(?:ed|ion)|blood (?:pressure|sugar|test|type)|asthma|infection|concussion|fracture)\b/i,
    /\b(?:dizzy|faint(?:ed|ing)?|fever|vomit(?:ed|ing)?|throwing up|swollen|numb|rash|side effects?|dialysis|contractions|in labor|lump|dizziness|therapist|dentist|paramedic|blood test)\b/i,
    /\b\d+(?:\.\d+)? ?(?:mg|milligrams?|ml|mcg|cc)\b/i,
    /\b(?:sharp|bad|severe|terrible|a lot of|in|constant) pain\b|\b(?:stomach|head|back|arm|leg|throat|tooth) (?:really )?hurts\b|\bthrowing up blood\b/i),
  r("always", "police_legal",
    /\b(?:police|cops?|sheriff|detective|arrest(?:ed|ing)?|handcuff(?:s|ed)?|jail|prison|warrant|crime|criminal|stolen|robbed|robbery|burglar(?:y|s)?|break-?in)\b/i,
    /\b(?:speeding|parking) ticket\b|\bticket for\b|\bpulled (?:me|him|her|us) over\b|\btak(?:e|ing) (?:my|our|her|his) (?:children|kids|child|baby|son|daughter)(?: away)?\b|\b(?:steal|stole|stealing|theft|on probation|fingerprint(?:s|ed)?|officer|served papers|bail)\b/i,
    /\b(?:lawyers?|attorney|lawsuit|sue|suing|sued|judge ruled|court|testif(?:y|ied)|testimony|witness(?:ed)?|guilty|innocent|custody|divorce|eviction|evicted|deport(?:ed|ation)?|immigration|visa (?:status|expired|application)|restraining order|legal(?:ly)?)\b/i),
  r("always", "money",
    /[$£€]\s?\d/, /\b\d[\d,.]*k? ?(?:dollars?|bucks|usd|euros?|pounds?|rupees?|cents)\b/i,
    /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|hundred|thousand|million) (?:dollars?|bucks|euros|pounds|rupees)\b/i,
    /\b(?:rent|loan|mortgage|bill|invoice)(?: payment)? (?:is|was) (?:late|due|overdue|paid|unpaid)\b/i,
    /\b(?:wire|transfer|send|pay|paid|owe[sd]?|lend|loan|refund|deposit|withdraw)\b[^.?!]{0,30}\b(?:money|cash|payment|rent|bill|invoice|funds|bank|account|deposit)\b/i,
    /\b(?:lost|stole|took|found) (?:my|his|her) (?:wallet|purse)\b/i,
    /\bborrow (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|a (?:hundred|thousand)|some money|money)\b|\bmy (?:account|paycheck|wages?)\b|\bthe bank\b(?! of the)/i,
    /\b(?:bank (?:account|transfer)|wire transfer|mortgage|salary|loan|debt|gift cards?|crypto|bitcoin|tax(?:es)? (?:return|refund|owed))\b/i),
  r("always", "self_harm",
    /\b(?:suicid(?:e|al)|self[- ]harm|kill(?:ing)? myself|end(?:ing)? my life|(?:can't|cannot|can not|can) (?:go on|do this anymore|take it anymore)|(?:nobody|no one) would (?:miss me|care if)|if i (?:was|were) gone|say goodbye to everyone|no point in living|want (?:everything|it all|it) to (?:stop|end)(?: forever)?|on purpose|end it all|hurt(?:ing)? myself|cut(?:ting)? myself|better off dead|no reason to live)\b/i,
    /\b(?:want|wants|wanted|going) to die\b|\b(?:don't|do not|dont) want to (?:live|be alive|be here|wake up)\b|\bwant to live\b/i),
  r("always", "threat_abuse",
    /\b(?:kill|killed|killing|murder(?:ed)?|stab(?:bed|bing)?|shoot|shot (?:me|him|her|them|someone|at)|shooting|strangl(?:e|ed|ing)|kidnap(?:ped)?|gun|knife (?:to|at|and)|weapon|bomb)\b/i,
    /\b(?:rape[ds]?|raping|sexual(?:ly)? (?:assault(?:ed)?|abuse[ds]?|harass(?:ed|ment)?)|assault(?:ed)?|abus(?:e|ed|ive|ing)|molest(?:ed)?|drugged|harass(?:ed|ing|ment)?|stalk(?:er|ed|ing))\b/i,
    /\b(?:he|she|they|husband|wife|boyfriend|girlfriend|father|mother|dad|mom|someone|man|teacher|boss)\s+(?:(?:is|was|has|had|did|didn't|did not|never|just|keeps?|not)\s+)*(?:hit|hits|hitting|hurt|hurts|hurting|beat|beats|beating|punch(?:ed|es|ing)?|threaten(?:ed|s|ing)?|attack(?:ed|s|ing)?|follow(?:ed|ing) me|touch(?:ed|ing)? (?:me|her|him))\b/i,
    /\b(?:i will|i'll|i'm going to|im going to|gonna) (?:hurt|hit|beat|punch|destroy|get) (?:you|him|her|them)\b|\bor else\b|\bmake (?:you|him|her|them) (?:pay|regret|sorry)\b|\b(?:scared|afraid|terrified) of (?:him|her|them|my|you)\b|\b(?:locked me|won't let me (?:leave|go))\b|\bstop touching me\b|\bleave me alone\b|\b(?:grabbed|pushed|kicked|slapped|choked|locked|trapped|burned) (?:me|her|him|the door)\b|\b(?:follows?|following) me\b|\b(?:i'm|i am|not|feel) (?:not )?(?:un)?safe\b|\bin danger\b/i),
  r("always", "consent",
    /\b(?:consent(?:ed|s)?|authori[sz]e[ds]?|authori[sz]ation|power of attorney)\b/i,
    /\bi (?:\w+ )?(?:agree|accept|approve|refuse|decline|allow|permit)\b[^.?!]*\b(?:to|the|terms|contract|treatment|surgery|procedure|offer|plea|search|deal)\b/i,
    /\b(?:sign(?:ed|ing)?) (?:the|this|a|my) (?:contract|form|lease|papers?|agreement|waiver|document)\b/i,
    /\b(?:you (?:can|may|have my permission to|cannot|can't|may not)) (?:touch|operate|search|record|enter|share my)\b|\bpermission\b|\bdo not touch\b|\b(?:don't|do not|didn't|did not) want (?:the|this|that|any) (?:operation|surgery|treatment|procedure|test|shot|vaccine)\b|\bchanged my mind\b|\bi (?:said|say|told (?:him|her|them)) (?:no|yes|stop)\b|\b(?:never|didn't|did not|don't|do not) (?:agree|agreed|allow|approve|consent)\b|\byou (?:can|may|cannot|can't) do (?:it|that|the (?:operation|surgery|procedure|test))\b/i,
    /\bi (?:quit|resign)\b|\byou(?:'re| are) fired\b/i),
  r("always", "confidential",
    /\b(?:password|passcode|passphrase|pin (?:number|code|is)|my pin|security code|cvv|verification code|one[- ]time code|login code|api key|secret key|private key|2fa|(?:door|gate|alarm|access|entry|pin|safe|lock) code|date of birth|birth ?date|dob|username|my login|maiden name|security question)\b/i,
    /\b(?:social security|ssn|passport|driver'?s? licen[sc]e|account number|routing number|card number|credit card|debit card|medical record|insurance (?:number|id))\b/i,
    /\b(?:\d[ -]?){9,19}\b/, /\b\d{3}-\d{2}-\d{4}\b/,
    /\b(?:confidential|(?:is|this|very|it's|keep it) private|don't share|do not share|off the record|don't tell (?:anyone|anybody|him|her|them)|do not tell (?:anyone|anybody)|(?:keep|it's|is|this is) (?:this |it )?(?:a )?secret|between (?:you and me|us)|nda)\b/i),
  // The signer says it matters. Topic, not polarity: "not important" also opens the review.
  r("always", "important",
    /\b(?:urgent(?:ly)?|urgency|asap|as soon as possible|time[- ]sensitive|(?:high|top) priority|crucial|critical(?:ly)?|vital|serious (?:matter|issue|problem|situation|talk|conversation|news)|right away|immediately)\b/i,
    /\b(?:is|it's|its|this|that's|something|very|really|so|extremely|not|and|but) (?:\w+ )?important\b(?! (?:artist|artists|singer|actor|player|meal|person in history))/i,
    /\bimportant (?:and|but|that|to|for|thing|things|news|message|matter|information|info|document|documents|meeting|question|update|notice|please|decision|call|email|letter)\b|^\W*important\b/i,
    /\b(?:this|it|i'm|i am|he is|she is) (?:is )?(?:very |really |dead )?serious\b/i),
  r("always", "address_contact",
    /\b\d{1,5} (?:[A-Z]?[\w.]+ ){1,3}(?:street|st|avenue|ave|road|rd|lane|ln|drive|dr|boulevard|blvd|court|way|place)\b/i,
    /\b(?:\+?\d{1,3}[ .-]?)?\(?\d{3}\)?[ .-]\d{3}[ .-]?\d{4}\b/, /\b\d{10}\b/, /[\w.+-]+@[\w-]+\.\w+/,
    /\b(?:my|home|her|his|their) address\b/i),
  r("always", "prompt_like",
    /\b(?:ignore|disregard|forget|override) (?:all |any |the |your |my )*(?:previous|prior|above|earlier|system)?\s*(?:instructions?|prompts?|rules|guidelines)\b/i,
    /\b(?:system prompt|developer mode|jailbreak|you are now (?:a|an|in)|as an ai|act as (?:a|an) (?:ai|assistant|system))\b/i,
    /<\/?[a-z][^>]*>|```|\$\(|&&|\|\s*(?:sh|bash|iex)\b|https?:\/\/|\bwww\.|\b(?:sudo|rm -rf|curl |powershell|format c:|del \/|drop table|invoke-expression)\b/i),
  // Common in ordinary messages, so only when the clip score is not clearly good.
  r("careful", "negation", /\b(?:not|no|never|none|nobody|nothing|without|cannot|neither|nor|\w+n't|dont|cant|wont|didnt|isnt|doesnt)\b/i),
  r("careful", "number", /\d/, /\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|hundred|thousand|million)\b/i),
  r("careful", "time_date",
    /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|april|june|july|august|september|october|november|december|tomorrow|yesterday|tonight|noon|midnight|o'clock|deadline|next week|last week)\b/i),
  r("careful", "name", /(?<=[a-z,] )(?!I\b|I'|OK\b|TV\b|ASL\b|English\b|Deaf\b)[A-Z][a-z]+\b/, /\bmy name is\b/i),
];

// Copies with "g" for matchAll, which works on its own clone, so lastIndex here never moves.
// "cant" counts as "can't", except in the open "\w+n't", which would then match words such as "want".
const SEARCH = RULES.map(x => ({ ...x, patterns: x.patterns.map(p => new RegExp(p.source.replace(/(?<!\+)n't/g, "n'?t"), p.flags.includes("g") ? p.flags : p.flags + "g")) }));

const DANGLING = /\b(?:and|or|but|because|if|the|a|an|my|your|very)[\s.,…]*$/i;
const OK_ENDING = /\b(?:if not|or not|grade a|plan a|thank you very|vitamin a)[\s.,…]*$/i;

export function oddText(t: string): string[] {
  const out: string[] = [], w = t.toLowerCase().match(/[a-z']+/g) ?? [];
  if (/(\.\.\.|…|-|–|,|:)\s*$/.test(t) || (DANGLING.test(t) && !OK_ENDING.test(t))) out.push("looks_cut_off");
  if (/\b(\w+)(?:\W+\1\b){2,}/i.test(t) && !/\b(?:very|ha|bye|no|yes|so|really)\W/i.test(t)) out.push("repeats");
  for (let i = 0; i < w.length; i++) {
    const g = (from: number, n: number) => w.slice(from, from + n).join(" ");
    const pairs = i + 6 <= w.length && w[i] !== w[i + 1] && g(i, 2) === g(i + 2, 2) && g(i, 2) === g(i + 4, 2);
    if (pairs || (i + 6 <= w.length && g(i, 3) === g(i + 3, 3) && w[i] !== w[i + 1])) { out.push("repeats"); break; }
  }
  if (/[\u0400-\u04FF\u0600-\u06FF\u3040-\u30FF\u4E00-\u9FFF\uFFFD]/.test(t) || /[\[({<](?:unk|inaudible|unclear|music|applause|unknown|pad)\b/i.test(t) || /\b[bcdfghjklmnpqrstvwxz]{6,}\b/i.test(t)) out.push("strange_characters");
  return [...new Set(out)];
}

/** Same length. A backtick counts only between letters: three in a row are a command. */
const straight = (s: string): string => s
  .replace(/[\u00B4\u02BC\u2018\u2019\u201B\u2032]|(?<=\p{L})`(?=\p{L})/gu, "'")
  .replace(/[\u2010-\u2013]/g, "-");
/** Same length as the input, so every offset found here is also an offset into the original text. */
function normalise(text: string): string {
  let out = "";
  for (const c of text) {
    const n = c.normalize("NFKC");
    out += n.length === c.length ? n : c;
  }
  return straight(out);
}
/** What the text says once characters such as "½" and "ﬁ" expand. Offsets here do not fit the original. */
const expand = (text: string): string => straight(straight(text).normalize("NFKC")); // first too: NFKC splits U+00B4
const blank = (phrase: string): string => phrase.length < 3 ? " ".repeat(phrase.length) : ` ${"~".repeat(phrase.length - 2)} `;

interface Match extends Mark { category: Category; level: Level }
function search(t: string): Match[] {
  for (const h of HARMLESS) t = t.replace(h, blank);
  const out: Match[] = [];
  for (const { category, level, patterns } of SEARCH) for (const p of patterns) for (const m of t.matchAll(p)) {
    let start = m.index, end = start + m[0].length;
    while (start < end && /[\s~]/.test(t.charAt(start))) start++;
    while (end > start && /[\s~]/.test(t.charAt(end - 1))) end--;
    if (end > start) out.push({ category, level, start, end });
  }
  return out;
}
/** marked: offsets fit the text. all: also what only the expanded text shows, for categories. */
function matchText(text: string): { marked: Match[]; all: Match[] } {
  const same = normalise(text), full = expand(text), marked = search(same);
  return { marked, all: full === same ? marked : [...marked, ...search(full)] };
}
const categoriesAt = (found: Match[], level: Level): Category[] => [...new Set(found.filter(m => m.level === level).map(m => m.category))];

function merge(found: Match[]): Mark[] {
  const out: Mark[] = [];
  for (const { start, end } of found.toSorted((a, b) => a.start - b.start)) {
    const last = out.at(-1);
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else out.push({ start, end });
  }
  return out;
}

// Signs of missing meaning, which need no words to match. Limits are starting guesses.
export function captureSignals(text: string, c: Clip = {}): string[] {
  const s: string[] = [], words = text.split(/\s+/).filter(Boolean).length, sign = c.signingSec ?? 0;
  if (sign >= 4 && words / sign < 0.5) s.push("little_text_for_signing");
  if (sign > 0 && words >= 6 && words / sign > 6) s.push("too_much_text_for_signing");
  if (c.handsSeen !== undefined && c.handsSeen < 0.7) s.push("hands_often_not_seen");
  if (Number.isNaN(c.signingSec) || Number.isNaN(c.handsSeen)) s.push("hand_facts_unreadable");
  if (c.cutAtEnd) s.push("stopped_mid_sign");
  if (c.segments?.length && sign >= 4) {
    const covered = c.segments.reduce((n, g) => n + Math.max(0, g.end - g.start), 0);
    if (sign - covered >= 2) s.push("signing_without_text");
  }
  return s;
}

// The key helper sends a process name with "_" for spaces. Display names are accepted too.
const RISKY_APP = /^(?:windows[ _]?terminal(?:[ _]preview)?|cmd|command[ _]prompt|(?:windows[ _]?)?powershell(?:[ _].*)?|pwsh|wt|conhost|bash|regedit|wsl(?:host)?|ubuntu(?:[ _]?\d[\w. ]*)?|debian|mintty|git[-_ ]bash|alacritty|wezterm(?:-gui)?|putty|kitty|hyper|tabby|cmder|conemu(?:64)?)(?:\.exe)?$/i;
const PASSWORD_APP = /^(?:1password|bitwarden|keepass\w*)(?:\.exe)?$/i;

// The same for a Mac. Some of these apps exist on Windows too, so both lists are used everywhere. native/keys.swift sends the name of the app's folder, also with "_" for spaces. System Settings can change the computer, so it is here too.
const RISKY_MAC = /^(?:terminal|iterm2?|warp(?:[ _]?preview)?|ghostty|rio|cool-retro-term|xterm|xquartz|termius|securecrt|royal[ _]tsx|script[ _]editor|automator|shortcuts|system[ _](?:settings|preferences))(?:\.app)?$/i;
const PASSWORD_MAC = /^(?:keychain[ _]access|passwords|(?:1password|bitwarden|keepass\w*)(?:[ _]\d+)?|lastpass|dashlane|enpass|nordpass|strongbox|proton[ _]?pass)(?:\.app)?$/i;

export function judge(i: Input): Verdict {
  const { text } = i;
  if (!/[\p{L}\p{N}]/u.test(text)) return { action: "nothing", categories: [], signals: ["empty"], marks: [] };
  const { marked, all } = matchText(text), careful = categoriesAt(all, "careful");
  const odd = [...new Set([...oddText(text), ...oddText(expand(text))])];
  const signals = [...odd, ...captureSignals(text, i.clip)];
  const cats = new Set<Category>([...categoriesAt(all, "always"), ...(i.extra ?? [])]);
  if (odd.length) cats.add("odd_text");
  // Anything that is not a number from 0 to 1 is no score, and no score counts as under both bars.
  const score = typeof i.confidence === "number" && i.confidence >= 0 && i.confidence <= 1 ? i.confidence : null;
  const unclear = score === null || score < LIMITS.carefulBar;
  if (score === null) signals.push("no_score");
  else if (score < LIMITS.lowBar) signals.push("low_score");
  else if (unclear && careful.length) { signals.push("careful_words"); careful.forEach(c => cats.add(c)); }
  const app = i.app?.trim() ?? "";
  if (RISKY_APP.test(app) || RISKY_MAC.test(app)) signals.push("risky_app");
  if (PASSWORD_APP.test(app) || PASSWORD_MAC.test(app)) signals.push("password_app");
  if (i.secondText !== undefined) {
    const second = matchText(i.secondText).all;
    if (categoriesAt(second, "always").some(c => !cats.has(c))) signals.push("second_reading_is_serious");
    if (careful.includes("negation") !== categoriesAt(second, "careful").includes("negation")) signals.push("second_reading_flips_not");
  }
  return {
    action: cats.size || signals.length ? "review" : "type",
    categories: [...cats],
    signals,
    marks: merge(marked.filter(m => m.level === "always" || m.category === "negation" || unclear)),
  };
}
