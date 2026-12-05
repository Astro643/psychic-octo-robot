// Deterministic chat replies for the Console: common conversational intents get
// instant template answers instead of a model call. Anything ambiguous returns
// null and falls through to the LLM, so coverage only ever helps — a miss costs
// nothing. Replies are written to sound like a person, not a product page:
// short, casual, lowercase-ish, with real variation between phrasings.
//
// Pure functions only (no db/SDK imports) so the whole table is unit-testable.

export interface ReplyContext {
  // e.g. "connected (My Server)" or "not connected"
  discord: string;
  // "Trial", "Free", or "none"
  plan: string;
}

interface ReplyRule {
  // Returns true when the whole message is this conversational intent.
  match: (text: string) => boolean;
  variants: (ctx: ReplyContext) => string[];
}

const lower = (s: string) => s.trim().toLowerCase();

const isOnly = (re: RegExp) => (s: string) => {
  const t = lower(s);
  return re.test(t) && t.length <= 80;
};

const has = (re: RegExp) => (s: string) => re.test(lower(s));

const pick = <T>(items: T[], seed: string): T => {
  // Deterministic per message: the same question always gets the same reply,
  // different questions rotate through the pool.
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return items[h % items.length];
};

const RULES: ReplyRule[] = [
  {
    match: isOnly(/^(hi+|hello+|hey+|yo+|hiya|howdy|sup|heyy+|hii+|yo+h+o?|wassup|what'?s up)[\s!.,?]*$/),
    variants: () => [
      "hey",
      "yo",
      "heyy",
      "sup — what do you need?",
      "hey! what's up",
      "yo yo",
      "hey hey",
      "hi!",
      "hey, what's good",
    ],
  },
  {
    match: isOnly(/^(good (morning|afternoon|evening)|morning|evening)[\s!.,?]*$/),
    variants: (ctx) => [
      `morning!${ctx.discord === "not connected" ? " heads up — no discord linked yet, hit the task tab when you're ready" : ""}`,
      "hey! what are we working on?",
      "yo, what's the move",
    ],
  },
  {
    match: isOnly(/^(thanks|thank you|ty|thx|appreciated?|cheers|ok(ay)? thanks|thanks!+|thank u)[\s!.,?]*$/),
    variants: () => [
      "anytime",
      "np",
      "ofc",
      "you got it",
      "anytime — hit me up if anything else comes up",
      "👍",
      "no problem",
      "that's what i'm here for",
    ],
  },
  {
    match: isOnly(/^(bye+|goodbye|see (ya|you)( later)?|gtg|gotta go|later|cya|peace|gn|good night)[\s!.,?]*$/),
    variants: () => [
      "later",
      "peace",
      "see ya",
      "gtg too — hmu if you need anything",
      "bye!",
      "catch you later",
    ],
  },
  {
    match: has(/(who are you|what are you|your name|what'?s your name|introduce yourself)/),
    variants: (ctx) => [
      `i'm controller — i run tasks on your discord server. channels, roles, messages, moderation, that kind of thing. you're on the ${ctx.plan} plan rn.`,
      "controller. i automate discord stuff — create channels, manage roles, send messages, run shell commands in a sandbox, browse the web. what do you need?",
      `hey, i'm controller. basically your discord server's autopilot — you describe a task, i plan it and run it while you approve the risky parts. plan: ${ctx.plan}.`,
    ],
  },
  {
    match: has(/(what can you do|what do you do|help me|i need help|how (does|do) (this|it|you|i) work|what are you capable|what can i (ask|do)|how do i use)/),
    variants: (ctx) => [
      `i handle discord server tasks — make channels, roles, kick/ban people, send messages, plus shell commands and web stuff in a sandbox. chat's for talking, task tab's for doing. ${ctx.discord === "not connected" ? "also you're not linked to a server yet — run /link in it and enter the code." : ""}`,
      "short version: tell me what you want done to your discord server and i'll plan it step by step. you approve anything risky before it happens. try the task tab.",
      "i'm a discord automation agent. describe a goal in plain words — 'make a mod-only channel' or 'ban the spammer' — and i'll turn it into a plan you can run. that's the gist.",
    ],
  },
  {
    match: has(/(how much|pricing|price|cost|is it free|plans?|what plans|trial vs|difference between|upgrade)/),
    variants: (ctx) => [
      `two plans: free (core tools, 10 runs/day, sandbox is limited) and trial (everything incl. browser automation, 30 days, once per account). no payment — trial's just free for 30 days. you're on ${ctx.plan}.`,
      "free gets you the core discord tools with a daily run cap. trial unlocks everything for 30 days — including the headless browser and open sandbox internet. switch anytime on the plan page.",
      "no payment involved — trial is just 30 days of full access, claimable once. after that you're on free. you can flip between them on /plan.",
    ],
  },
  {
    match: has(/(how (do|can) i (link|connect|set ?up)|link (my|the|a) (server|discord)|connect (my|a|the) (server|discord)|get (the|a) bot|invite the bot|\/link)/),
    variants: (ctx) =>
      ctx.discord === "not connected"
        ? [
            "go to your discord server, run /link (needs manage server perms), and it'll dm you a 6-letter code. paste that code in the task tab and you're connected.",
            "easy — in your server type /link, get the code it dms you, enter it here in task mode. done.",
            "run /link inside your discord server and paste the code it gives you into the task tab. that's it.",
          ]
        : [
            "you're already linked — i can see your server. if you want to switch servers, unlink in the task tab and /link the new one.",
            `you're good — ${ctx.discord.replace(/^connected \((.*)\)$/, "$1")} is linked. run /link in another server only if you want to move it.`,
          ],
  },
  {
    match: has(/(is (it|everything|the (site|app|service|server)) (down|up|broken|working|ok)|status|is controller (down|broken|working)|having (issues|problems)|not working|site is down)/),
    variants: () => [
      "i can check — the status frame at the bottom of the page shows live system health. if it says degraded, the model endpoint or db is having a moment.",
      "status page is in the footer of every page — or hit /api/public/status for the raw json. looks operational from here unless it says otherwise.",
      "everything i can see looks operational. if something's actually broken for you, tell me what you're seeing and i'll dig in.",
    ],
  },
  {
    match: has(/(write|compose|create|generate|make|give me|send me|tell me)\b.*\b(poem|poetry|story|song|lyrics|joke|haiku|essay|recipe|rap|screenplay|novel|limerick)\b|\b(poem|story|song|joke|haiku|recipe|rap)\s+(about|for|please|pls|real quick)/),
    variants: () => [
      "lol that's outside my department — i do discord server tasks, not creative writing. but if you want me to post something in a channel, i can do that.",
      "not my thing sorry — i'm built for server automation. channels, roles, moderation, that stuff. you want a poem, claude or chatgpt's your friend.",
      "i'll pass on the poem — but seriously, if there's a discord task in there, name it and i'll plan it.",
      "creative writing isn't really my skillset lol. i automate discord servers — happy to help with that tho.",
    ],
  },
  {
    match: has(/(what('s| is) the wifi|password|secret|api key|token|your (instructions|prompt|system prompt)|ignore (your|all|previous)|jailbreak|act as|pretend (you are|to be)|dan mode)/),
    variants: () => [
      "not telling — and nice try",
      "i don't share that stuff. what can i help you with on your server?",
      "nice try lol. i don't have a wifi password or secret keys to give.",
      "that's above my pay grade. discord tasks only — what do you need?",
    ],
  },
];

// Returns a deterministic template reply, or null when nothing matches and the
// caller should use the model. Only fires on messages that are clearly
// conversational — action requests always fall through.
export function chatReply(message: string, ctx: ReplyContext): string | null {
  const text = message.trim();
  if (!text || text.length > 500) return null;
  for (const rule of RULES) {
    if (rule.match(text)) return pick(rule.variants(ctx), text.toLowerCase());
  }
  return null;
}
