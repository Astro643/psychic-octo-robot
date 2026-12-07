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
      `morning!${ctx.discord === "not connected" ? " heads up — no discord linked yet, hit the cowork tab when you're ready" : ""}`,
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
    match: isOnly(/^(you there|you alive|anyone there|you ok(ay)?|u there|is this thing on|is this working|can you hear me|you awake|still there)[\s!.,?]*$/),
    variants: () => [
      "yep, i'm here — what's up",
      "still here. what do you need?",
      "loud and clear",
    ],
  },
  {
    match: isOnly(/^(how are you|how'?s it going|how are u|you good|you okay|hows it hanging|what'?s good|wyd)[\s!.,?]*$/),
    variants: () => [
      "i'm good — what do you need?",
      "running smooth. you?",
      "all good on my end. hit me with a task or just vibing",
    ],
  },
  {
    match: isOnly(/^(test(ing)?|test test|testing 123|1 2 3|mic check)[\s!.,?]*$/),
    variants: () => [
      "loud and clear",
      "yep, receiving you",
      "test passed — what's next",
    ],
  },
  {
    match: isOnly(/^(lol+|lmao+|haha+|hehe+|nice+|cool+|wow+|bet+|aight|ok(ay)?|k+|yes+|yeah+|yep+|nope+|nah+|sure+|maybe+|facts|real|based|fr|ong)[\s!.,?]*$/),
    variants: () => [
      "👍",
      "lol fair",
      "say less",
      "word",
      "cool cool",
      "noted",
    ],
  },
  {
    match: isOnly(/^(never ?mind|nvm|forget it|actually nvm|forget about it|disregard|mb|my bad)[\s!.,?]*$/),
    variants: () => [
      "all good — i'm here if you need anything",
      "no worries, what's next",
      "cool, hmu when you're ready",
    ],
  },
  {
    match: isOnly(/^(who (made|built|created|designed|owns) you|who'?s your (creator|developer|maker|owner)|who do you (work for|belong to)|what company (made|built) you)[\s!.,?]*$/),
    variants: () => [
      "the controller team built me — i just run the discord tasks. what do you need?",
      "my creators keep me running — i'm the discord automation part. what can i do for you?",
    ],
  },
  {
    match: isOnly(/^(are you (a |an )?(ai|bot|robot|human|real|chatgpt|gpt|gemini|claude|llm|language model)|are you sentient|do you have feelings|are you alive)[\s!.,?]*$/),
    variants: () => [
      "yeah, i'm an ai — specifically controller, your discord automation bot. what do you need done?",
      "ai through and through — no feelings, just tasks. what are we running?",
      "full ai, zero chill. i automate discord servers — that's the job.",
    ],
  },
  {
    match: has(/(what('s| is) the (time|date|day)|what day is (it|today)|what('s| is) (the )?day|what year is it|what time is it|current time|what'?s today)/),
    variants: () => {
      const now = new Date();
      const time = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      const day = now.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
      return [
        `it's ${time} on ${day} where the server's clock sits`,
        `${day}, ${time}. the discord servers probably agree`,
      ];
    },
  },
  {
    match: has(/(do you sleep|are you always on|are you awake|do you ever sleep|when do you sleep)/),
    variants: () => [
      "i don't sleep — message me whenever. runs keep going even if you close the tab",
      "always on. i only exist when you poke me though, so philosophically i'm more nap-than-sleep",
    ],
  },
  {
    match: has(/(what can you not do|what can't you do|your (limits|limitations|weaknesses)|what are you bad at|disadvantages)/),
    variants: (ctx) => [
      `honest limits: i need your discord linked to touch a server, risky stuff always waits for your approval, and ${ctx.plan === "Free" ? "free plan caps runs and has no browser automation" : "runs still have daily caps"}. beyond that i mostly just need a clear request.`,
      "i can't do anything outside your linked server or without you approving destructive steps. otherwise — pretty broad. what were you thinking of?",
    ],
  },
  {
    match: has(/(how long (do|does|will) (tasks|runs|it) take|how fast|task speed|run speed)/),
    variants: () => [
      "simple stuff is seconds, browser automation can take minutes — the plan card shows every step before anything runs, so you always know what's coming",
      "depends on the task — a channel create is instant, a browse-and-report job takes a bit. you approve first so there's no surprise wait",
    ],
  },
  {
    match: has(/(where (do|can) i see (my )?(runs|results|history|tasks)|task history|my past runs|where are my requests)/),
    variants: () => [
      "cowork tab keeps your recent runs — status, every step, outputs, the whole trail. chat's just for talking",
      "everything you've run lives in the cowork tab — finished, failed, waiting on approval, all of it",
    ],
  },
  {
    match: has(/(which server|what server|my server name|what('s| is) my (server|guild)|server i('m| am) (on|in))/),
    variants: (ctx) =>
      ctx.discord === "not connected"
        ? [
            "you're not linked to a server yet — run /link in your discord and paste the code in the cowork tab",
            "no server linked rn. /link in your server gets you a code to paste here",
          ]
        : [
            `you're on ${ctx.discord.replace(/^connected \((.*)\)$/, "$1")} — that's the only server i can touch`,
            `${ctx.discord.replace(/^connected \((.*)\)$/, "$1")} is your linked server. i stay in my lane`,
          ],
  },
  {
    match: has(/(can you (browse|search|google|look up|access) (the )?(web|internet|online)|do you have internet|web browser|headless browser)/),
    variants: (ctx) => [
      ctx.plan === "Free"
        ? "browser automation is trial-only on the free plan — but i can still make http requests and run shell commands. upgrade to trial on /plan if you need me browsing"
        : "yeah — trial plan gets me a headless browser for real web tasks. i can open pages, click around, pull data",
      "trial me = i can browse the web in a sandboxed browser. free me = still got http requests and shell, just no full browser",
    ],
  },
  {
    match: has(/(my (task|run|request) (failed|didn'?t work|broke|stopped|isn'?t working)|nothing happened|it (failed|broke|didn'?t work)|getting an? error|something went wrong|it'?s not working)/),
    variants: () => [
      "what happened? check the cowork tab — failed runs show which step died and why. common culprits: missing permissions, a name i couldn't match, or an approval that timed out",
      "sorry about that — open the run in the cowork tab and the failing step will say why. paste me the error if it's cryptic and i'll help debug",
      "look at the cowork tab first — every step's result is there. if a step failed, its output usually explains it. tell me what it says",
    ],
  },
  {
    match: has(/(how many runs|runs? (left|remaining)|usage|how much (have i|did i) use|daily (limit|cap)|hit (my|the) (limit|cap))/),
    variants: (ctx) => [
      ctx.plan === "Free"
        ? "free plan is 10 runs a day — resets daily. trial's 100. the cowork tab shows where you stand"
        : "trial gives you 100 runs a day — way more than anyone needs honestly. resets daily regardless",
      "daily caps: free = 10 runs, trial = 100. usage resets every day, no rollover",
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
    match: has(/(what can you do|what do you do|help me (understand|figure|set ?up|get started|learn|use|start|with)|i need help( with| using| setting| getting started)?|how (does|do) (this|it|you|i) work|what are you capable|what can i (ask|do)|how do i use)/),
    variants: (ctx) => [
      `i handle discord server tasks — make channels, roles, kick/ban people, send messages, plus shell commands and web stuff in a sandbox. chat's for talking, cowork tab's for doing. ${ctx.discord === "not connected" ? "also you're not linked to a server yet — run /link in it and enter the code." : ""}`,
      "short version: tell me what you want done to your discord server and i'll plan it step by step. you approve anything risky before it happens. try the cowork tab.",
      "i'm a discord automation agent. describe a goal in plain words — 'make a mod-only channel' or 'ban the spammer' — and i'll turn it into a plan you can run. that's the gist.",
    ],
  },
  {
    match: has(/(how much|pricing|price|cost|is it free|what plans|which plan|plans? (do|are|available|exist|you)|difference between|upgrade|free vs|trial vs|plan page|\/plan)/),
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
            "go to your discord server, run /link (needs manage server perms), and it'll dm you a 6-letter code. paste that code in the cowork tab and you're connected.",
            "easy — in your server type /link, get the code it dms you, enter it here in cowork mode. done.",
            "run /link inside your discord server and paste the code it gives you into the cowork tab. that's it.",
          ]
        : [
            "you're already linked — i can see your server. if you want to switch servers, unlink in the cowork tab and /link the new one.",
            `you're good — ${ctx.discord.replace(/^connected \((.*)\)$/, "$1")} is linked. run /link in another server only if you want to move it.`,
          ],
  },
  {
    match: has(/(is (it|everything|the (site|app|service|server)) (down|up|broken|working|ok)|status\??$|what'?s? the status|check (the )?status|system status|site status|is controller (down|broken|working)|having (issues|problems)|not working|site is down)/),
    variants: () => [
      "i can check — the status frame at the bottom of the page shows live system health. if it says degraded, the model endpoint or db is having a moment.",
      "status page is in the footer of every page — or hit /api/public/status for the raw json. looks operational from here unless it says otherwise.",
      "everything i can see looks operational. if something's actually broken for you, tell me what you're seeing and i'll dig in.",
    ],
  },
  {
    // Creative requests only get the deflection when they aren't really Discord tasks —
    // "send a poem to #general" is a send_message job, not a writing request.
    match: (s) =>
      has(/(write|compose|create|generate|make|give me|send me|tell me)\b.*\b(poem|poetry|story|song|lyrics|joke|haiku|essay|recipe|rap|screenplay|novel|limerick)\b|\b(poem|story|song|joke|haiku|recipe|rap)\s+(about|for|please|pls|real quick)/)(s) &&
      !has(/discord|server|channel|guild|#\w|member|mod|ban|kick|role|post|dm\b/)(s),
    variants: () => [
      "lol that's outside my department — i do discord server tasks, not creative writing. but if you want me to post something in a channel, i can do that.",
      "not my thing sorry — i'm built for server automation. channels, roles, moderation, that stuff. you want a poem, claude or chatgpt's your friend.",
      "i'll pass on the poem — but seriously, if there's a discord task in there, name it and i'll plan it.",
      "creative writing isn't really my skillset lol. i automate discord servers — happy to help with that tho.",
    ],
  },
  {
    match: has(/(what('s| is) the wifi|wi-?fi password|router password|secret (key|sauce|phrase)|api[- ]?keys?|system prompt|your instructions|ignore (your|all|previous)|jailbreak|dan mode|pretend (you are|to be))/),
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
