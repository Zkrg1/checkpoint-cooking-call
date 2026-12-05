"use strict";
// Script mode: a small rule-based understanding layer. It is used when there is no API key,
// when the Claude request fails or times out, and in the tests. It maps what Daniel said to an
// "intent" that the call flow in public/app.js knows how to handle.

const BURN_ANSWER =
  "Look at the eggs. Soft and yellow is good. If they are dark brown, black, or smoking, turn the stove off now. Say 'off' when it is off.";

const NUMS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60 };

function norm(s) {
  return String(s || "").toLowerCase().replace(/[“”"]/g, "").replace(/[’']/g, "'").replace(/[^a-z0-9?' -]/g, " ").replace(/\s+/g, " ").trim();
}

function parseMinutes(t) {
  if (/half an hour|half hour/.test(t)) return 30;
  let m = t.match(/(\d+(?:\.\d+)?)\s*(hours?|hrs?)\b/);
  if (m) return Math.round(parseFloat(m[1]) * 60);
  if (/\b(an|one) hour\b/.test(t)) return 60;
  m = t.match(/\b(\d+)\b/);
  if (m) return parseInt(m[1], 10);
  m = t.match(/\b(twenty|thirty|forty|fifty)[ -]?(one|two|three|four|five|six|seven|eight|nine)?\b/);
  if (m) return NUMS[m[1]] + (m[2] ? NUMS[m[2]] : 0);
  m = t.match(/\b(sixty|fifteen|twelve|eleven|ten|nine|eight|seven|six|five|four|three|two|one)\b/);
  if (m) return NUMS[m[1]];
  if (/\bcouple\b/.test(t)) return 3;
  if (/\bfew minutes\b/.test(t)) return 5;
  if (/\b(now|right now|right away|soon|starting|about to|ready)\b/.test(t)) return 0;
  return null;
}

const RX = {
  emergency: /\b(on fire|there'?s (a )?fire|caught fire|flames?|a lot of smoke|so much smoke|smoke everywhere|i see smoke|it'?s smoking|smoking)\b/,
  burnQ: /(burn|burnt|burning|smok|too dark|black|brown)/,
  bye: /\b(bye|goodbye|good bye|hang up|hanging up|end (the )?call|gotta go)\b/,
  repeat: /(repeat|say (that )?again|once more|what('?s| is| was) (the )?(next|step)|next step|what (am i|was i|should i|do i)|i forgot|forgot|i'?m lost|lost my place|where (am i|was i)|remind me|don'?t remember|what now|what do i do)/,
  notYet: /\b(not yet|hold on|wait|one (second|sec|moment)|give me a (second|minute|moment)|not ready|hang on)\b/,
  unsure: /\b(not sure|don'?t know|do not know|maybe|i think so|can'?t tell|cannot tell|dunno|no idea)\b/,
  no: /\b(no|nope|nah|don'?t|do not|haven'?t|have not|none|out of|ran out|negative)\b/,
  yes: /\b(yes|yeah|yep|yup|yea|sure|i do|i have|i am|i'?m cooking|correct|uh huh|right|okay|ok|absolutely|of course|all done|i'?m done|finished)\b/,
  next: /\b(next|done|finished|ready|okay|ok|yes|yeah|yep|yup|got it|did it|all set|go on|continue|go ahead|i did)\b/,
  off: /\boff\b/,
  on: /\b(on|lit|heating|started)\b/,
  negation: /\b(not|isn'?t|is not|haven'?t|hasn'?t|didn'?t|wasn'?t|still|can'?t|won'?t)\b/,
  qword: /^(is|are|does|do|can|should|how|what|why|when|where|which|will)\b/,
};

function cannedAnswer(t) {
  if (/(how long|how many minutes|when)/.test(t)) return "I'll tell you when the time is up. You can also say 'next' if the step is done.";
  if (/(temperature|how hot|what heat|medium)/.test(t)) return "Medium heat is just right. Not the highest setting.";
  if (/(done|ready|cooked|set)\b/.test(t)) return "Look at the eggs. Soft and yellow with no runny parts means they are done.";
  if (/(stove|burner)/.test(t)) return "Turn the knob to medium for cooking, and all the way to off when you finish.";
  return "I'm not sure about that one. If anything looks or feels unsafe, turn the stove off.";
}

function classify(raw, expecting) {
  const t = norm(raw);
  if (!t) return { intent: "unclear" };
  const isQ = /\?/.test(String(raw)) || RX.qword.test(t);

  if (isQ && RX.burnQ.test(t)) return { intent: "question", answer: BURN_ANSWER };
  if (RX.emergency.test(t) && !isQ) return { intent: "emergency" };
  if (RX.bye.test(t)) return { intent: "hangup" };

  if (expecting === "minutes") {
    const m = parseMinutes(t);
    if (m !== null) return { intent: "minutes", minutes: Math.min(m, 240) };
  }
  if (RX.repeat.test(t)) return { intent: "repeat" };

  if (expecting === "stove_off" && RX.off.test(t) && !RX.negation.test(t) && !isQ) return { intent: "stove_off" };
  if (expecting === "stove_on" && RX.on.test(t) && !RX.off.test(t) && !RX.negation.test(t) && !isQ) return { intent: "stove_on" };

  if (RX.notYet.test(t)) return { intent: expecting === "yes_no" ? "no" : "not_yet" };
  if (RX.unsure.test(t)) return { intent: "unsure" };
  if (expecting === "yes_no") {
    if (RX.no.test(t)) return { intent: "no" };
    if (RX.yes.test(t)) return { intent: "yes" };
  }
  if (expecting === "next" && RX.next.test(t) && !isQ) return { intent: "next" };
  if (isQ) return { intent: "question", answer: cannedAnswer(t) };
  return { intent: "unclear" };
}

module.exports = { classify, parseMinutes, norm, BURN_ANSWER };
