"use strict";
/* Checkpoint: a voice-only phone call that guides Daniel through cooking.
 *
 * The CALL FLOW, the RECIPE and every SAFETY CHECK live here, in plain code.
 * The server (Claude, or script mode) only works out what Daniel's words mean.
 * That keeps the stove checks from being skipped, whatever the AI says.
 */

const $ = (s) => document.querySelector(s);

// ---------------------------------------------------------------- recipe
const RECIPE = {
  name: "scrambled eggs and toast",
  ingredients: [
    { name: "eggs", need: true },
    { name: "bread", need: true },
    { name: "butter", need: false },
  ],
  steps: [
    { id: "pan", brief: "put the pan on the burner", say: "Put the pan on the front burner. Do not turn it on yet." },
    { id: "eggs", brief: "mix the eggs", say: "Crack two eggs into the bowl. Stir them with a fork." },
    { id: "toast", brief: "start the toast", say: "Put two slices of bread in the toaster. Push the lever down." },
    { id: "stoveon", brief: "turn the stove on", expect: "stove_on", say: "Now turn the stove on to medium. Say 'stove on' when it is on." },
    { id: "butter", brief: "add the butter", say: "Put a little butter in the pan." },
    { id: "pour", brief: "pour in the eggs", timer: 120, say: "Pour the eggs into the pan. Stir slowly." },
    { id: "stoveoff", brief: "turn the stove off", expect: "stove_off", say: "Turn the stove off now. Say 'off' when it is off." },
    { id: "plate", brief: "plate the eggs and toast", say: "Put the eggs on a plate. Take the toast out of the toaster and add it." },
  ],
};

// ---------------------------------------------------------------- settings
const params = new URLSearchParams(location.search);
const cfg = { fast: true, useMic: true, speak: params.get("mute") !== "1" };
let session; // per-run state
let call = null; // the call in progress
let gen = 0; // bumps on restart so old loops stop
class HangUp extends Error {}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const secs = (real, fast) => (cfg.fast ? fast : real) * 1000;

function freshSession() {
  return { stoveOn: false, skipButter: false, stepIndex: 0, log: [] };
}
function logEvent(text) {
  session.log.push(text);
}

// ---------------------------------------------------------------- views
function show(name) {
  for (const v of document.querySelectorAll(".view")) v.hidden = v.id !== "view-" + name;
}

// ---------------------------------------------------------------- soft ring (no sharp beeps)
let audioCtx = null;
let ringTimer = null;
function chime() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const t0 = audioCtx.currentTime;
    [[392, 0], [523.25, 0.32]].forEach(([f, d]) => {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.type = "sine";
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0 + d);
      g.gain.exponentialRampToValueAtTime(0.09, t0 + d + 0.08);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 1.1);
      o.connect(g).connect(audioCtx.destination);
      o.start(t0 + d);
      o.stop(t0 + d + 1.2);
    });
  } catch { /* sound is optional */ }
}
function startRinging() {
  stopRinging();
  if (cfg.speak) { chime(); ringTimer = setInterval(chime, 2800); }
}
function stopRinging() {
  clearInterval(ringTimer);
  ringTimer = null;
}

// ---------------------------------------------------------------- speech out
let voices = [];
let chosenVoice = null;
function loadVoices() {
  if (!("speechSynthesis" in window)) return;
  voices = speechSynthesis.getVoices().filter((v) => /^en/i.test(v.lang));
  const sel = $("#opt-voice-pick");
  sel.innerHTML = "";
  voices.forEach((v, i) => {
    const o = document.createElement("option");
    o.value = i;
    o.textContent = `${v.name} (${v.lang})`;
    sel.appendChild(o);
  });
  const prefer = /(Samantha|Aria|Jenny|Natural|Google US English|Karen|Moira|Serena)/i;
  const i = Math.max(0, voices.findIndex((v) => prefer.test(v.name)));
  if (voices.length) { sel.value = i; chosenVoice = voices[i]; }
}
if ("speechSynthesis" in window) {
  loadVoices();
  speechSynthesis.onvoiceschanged = loadVoices;
}
$("#opt-voice-pick").addEventListener("change", (e) => { chosenVoice = voices[Number(e.target.value)] || null; });

function speakAloud(text) {
  return new Promise((resolve) => {
    if (!cfg.speak || !("speechSynthesis" in window)) return setTimeout(resolve, 450);
    let done = false;
    const finish = () => { if (!done) { done = true; clearTimeout(watchdog); resolve(); } };
    const watchdog = setTimeout(finish, 2500 + text.length * 90); // some browsers never fire onend
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      if (chosenVoice) u.voice = chosenVoice;
      u.rate = 0.92; // a little slower than normal speech
      u.onend = finish;
      u.onerror = finish;
      speechSynthesis.speak(u);
    } catch { finish(); }
  });
}

// ---------------------------------------------------------------- captions and mic status
function setThem(text) { $("#cap-them").textContent = text; $("#cap-you").textContent = ""; }
function setYou(text) { $("#cap-you").textContent = text ? `You said: "${text}"` : ""; }
function setMic(state) {
  const labels = { speaking: "Checkpoint is talking", listening: "Listening. Take your time.", blocked: "Microphone is off. Type below instead.", idle: "" };
  $("#mic").dataset.state = state;
  $("#mic-text").textContent = labels[state] ?? "";
}

function ensureActive() {
  if (!call || !call.active) throw new HangUp();
}
async function say(text) {
  ensureActive();
  setThem(text);
  setMic("speaking");
  await speakAloud(text);
  ensureActive();
}

// ---------------------------------------------------------------- listening (mic, typed box, chips)
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let pending = null;
let rec = null;
let wantListen = false;

function startListening() {
  setMic("listening");
  if (!cfg.useMic || !SR) return;
  wantListen = true;
  startRec();
}
function startRec() {
  if (!wantListen) return;
  try {
    rec = new SR();
    rec.lang = "en-US";
    rec.interimResults = false;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      const t = (e.results[0] && e.results[0][0] ? e.results[0][0].transcript : "").trim();
      if (t) deliver(t);
    };
    rec.onend = () => { if (wantListen && pending) setTimeout(startRec, 150); };
    rec.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") { wantListen = false; setMic("blocked"); }
    };
    rec.start();
  } catch { /* already started */ }
}
function stopListening() {
  wantListen = false;
  try { rec && rec.abort(); } catch { /* ignore */ }
}
function deliver(text) {
  if (!pending) return;
  const p = pending;
  pending = null;
  setYou(text);
  p.resolve(text);
}
function waitInput(ms) {
  return new Promise((resolve, reject) => {
    if (!call || !call.active) return reject(new HangUp());
    const done = () => { clearTimeout(timer); stopListening(); };
    const timer = setTimeout(() => { pending = null; done(); resolve(null); }, ms);
    pending = { resolve: (x) => { done(); resolve(x); }, reject: (e) => { done(); reject(e); } };
    startListening();
  });
}

// typed input and quick replies (demo tools)
$("#type-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const el = $("#type-input");
  const text = el.value.trim();
  el.value = "";
  if (text) deliver(text);
});
function setChips(list) {
  const box = $("#chips");
  box.innerHTML = "";
  list.forEach((t) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "chip";
    b.textContent = t;
    b.addEventListener("click", () => deliver(t));
    box.appendChild(b);
  });
}
const CHIPS = {
  yes_no: ["yes", "no", "I'm not sure"],
  minutes: ["20 minutes", "now", "I don't know"],
  next: ["next", "what's the next step?", "I forgot what I was doing", "is the egg burning?", "not yet"],
  stove_on: ["stove on", "what's the next step?"],
  stove_off: ["off", "next"],
  none: [],
};

// ---------------------------------------------------------------- understanding (server)
async function understand(utterance, expecting, stepText) {
  // The single-file version ships the rule-based understanding inside the page (no server needed).
  if (window.CheckpointLocal) return { ...window.CheckpointLocal.classify(utterance, expecting), source: "script" };
  try {
    const r = await fetch("/api/turn", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ utterance, expecting, stepText, recipe: RECIPE.name }),
    });
    return await r.json();
  } catch {
    return { intent: "unclear", source: "offline" };
  }
}

const HINTS = {
  yes_no: "You can just say yes or no.",
  minutes: "You can say a number of minutes, like twenty.",
  next: "You can say next when you are done, or ask me to repeat.",
  stove_on: "Say 'stove on' when the stove is on.",
  stove_off: "Say 'off' when the stove is off.",
};
const ACCEPT = {
  yes_no: ["yes", "no", "unsure"],
  minutes: ["minutes"],
  next: ["next"],
  stove_on: ["stove_on"],
  stove_off: ["stove_off"],
};

/**
 * Say a prompt, then wait for something the call can use.
 * Handles the things that can happen at any moment: silence, "repeat", questions, "not yet",
 * unclear speech, hanging up. Returns the intent object, or {intent:"emergency"|"timer"|"silence"}.
 */
async function ask(prompt, expecting, opts = {}) {
  const accept = opts.accept || ACCEPT[expecting];
  const reprompt = opts.reprompt || prompt || "";
  let nudges = 0;
  let unclear = 0;
  setChips(CHIPS[expecting] || CHIPS.none);
  if (prompt) await say(prompt);

  for (;;) {
    let wait = opts.nudgeMs || secs(15, 7);
    if (opts.until) {
      wait = opts.until - Date.now();
      if (wait <= 0) return { intent: "timer" };
    }
    const text = await waitInput(wait);
    ensureActive();

    if (text === null) { // silence
      if (opts.until) return { intent: "timer" };
      nudges += 1;
      if (opts.maxNudges && nudges > opts.maxNudges) return { intent: "silence" };
      await say(nudges % 2 === 1 ? "Take your time. I'm still here." : "I'm still here. " + reprompt);
      continue;
    }

    const r = await understand(text, expecting, opts.stepText || prompt || "");
    ensureActive();
    nudges = 0;
    session.source = r.source;

    if (r.intent === "hangup") { await goodbyeForHangup(); throw new HangUp(); }
    if (r.intent === "emergency" && expecting !== "stove_off") return r;
    if (accept.includes(r.intent)) return r;

    switch (r.intent) {
      case "repeat":
        await say(opts.recap ? opts.recap() : reprompt);
        break;
      case "question":
        await say((r.answer || "I'm not sure about that one. If anything looks unsafe, turn the stove off.") + (opts.afterAnswer ? " " + opts.afterAnswer : ""));
        break;
      case "not_yet":
        await say("Okay. Take your time. I'll wait.");
        break;
      case "emergency": // while already waiting for stove off
        await say("Please turn the stove off now. Say 'off' when it is off.");
        break;
      case "unclear":
        unclear += 1;
        await say(unclear >= 2 ? "That's okay. " + (HINTS[expecting] || "") : "Sorry, I missed that. " + reprompt);
        break;
      default: // understood, but not what this moment needs
        await say(opts.wrongIntent || "Okay. " + reprompt);
    }
  }
}

async function goodbyeForHangup() {
  if (session.stoveOn) await say("Okay. The stove may still be on, so I'll call you right back to check.");
  else await say("Okay. Goodbye, Daniel.");
}

// ---------------------------------------------------------------- the call flows
function recap(i) {
  const active = RECIPE.steps.filter((s) => !(s.id === "butter" && session.skipButter));
  const idx = active.indexOf(RECIPE.steps[i]);
  const done = active.slice(0, idx).map((s) => s.brief).slice(-2);
  return `You are on step ${idx + 1} of ${active.length}. ` +
    (done.length ? `So far you have: ${done.join(", then ")}. ` : "") +
    `Now: ${RECIPE.steps[i].say}`;
}

async function emergency() {
  await ask("Turn the stove off now, and step away from it. If there is a fire, leave and call nine one one. Say 'off' when the stove is off.", "stove_off", {});
  session.stoveOn = false;
  logEvent("Daniel reported fire or smoke. Checkpoint told him to turn off the stove and call 911 if needed.");
  await say("Okay. If anything is still burning, call nine one one. I'll call you back in a minute.");
  call.next = { kind: "verify", afterSec: 60 };
}

async function flowCheckin() {
  const r = await ask("Hi Daniel, it's Checkpoint. It's breakfast time. Are you cooking today?", "yes_no", { maxNudges: 3 });
  if (r.intent !== "yes") {
    await say("No problem. Have a good morning, Daniel. Goodbye.");
    logEvent("Daniel was not cooking, so Checkpoint ended the call.");
    return;
  }
  const m = await ask("Great. How many minutes until you start cooking?", "minutes", { maxNudges: 3 });
  if (m.intent === "silence") { await say("That's okay. I'll call you back soon. Goodbye for now."); call.next = { kind: "cooking", afterSec: 600 }; return; }
  if (m.minutes <= 2) {
    await say("Perfect. Let's start.");
    logEvent("Daniel was ready to cook right away.");
    await flowCooking(true);
    return;
  }
  await say(`Okay. I'll call you back in ${m.minutes} minutes. Goodbye for now, Daniel.`);
  logEvent(`Daniel said he would start in about ${m.minutes} minutes. Checkpoint will call back.`);
  call.next = { kind: "cooking", afterSec: m.minutes * 60 };
}

async function flowCooking(sameCall = false) {
  if (!sameCall) {
    const r = await ask(`Hi Daniel, it's Checkpoint. Are you ready to make ${RECIPE.name}?`, "yes_no", { maxNudges: 3 });
    if (r.intent !== "yes") {
      await say("No problem. I'll call you back in ten minutes. Goodbye for now.");
      call.next = { kind: "cooking", afterSec: 600 };
      return;
    }
  }

  // ingredients, one question at a time
  for (const ing of RECIPE.ingredients) {
    for (;;) {
      const q = ing.need ? `Do you have ${ing.name}?` : `Do you have ${ing.name}? It's okay if you don't.`;
      const r = await ask(q, "yes_no", { maxNudges: 3 });
      if (r.intent === "yes") break;
      if (r.intent === "unsure") { await say("Go and have a look. I'll wait here."); await sleep(secs(8, 3)); continue; }
      if (ing.need) {
        await say(`That's okay. You need ${ing.name} for this meal. I'll call you back in an hour.`);
        logEvent(`Daniel had no ${ing.name}, so the meal was put off.`);
        call.next = { kind: "cooking", afterSec: 3600 };
        return;
      }
      if (ing.name === "butter") session.skipButter = true;
      await say(`That's fine. We'll go without ${ing.name}.`);
      break;
    }
  }
  logEvent("Checkpoint checked eggs, bread, and butter.");
  await say("Great. You have everything. Let's cook. I'll tell you one step at a time.");

  // the steps
  for (let i = 0; i < RECIPE.steps.length; i++) {
    const s = RECIPE.steps[i];
    if (s.id === "butter" && session.skipButter) continue;
    session.stepIndex = i;
    const common = { stepText: s.say, recap: () => recap(i) };
    let r;

    if (s.expect === "stove_on") {
      r = await ask(s.say, "stove_on", { ...common, reprompt: "Say 'stove on' when the stove is on.", wrongIntent: "Let's turn the stove on first. Say 'stove on' when it is on." });
      if (r.intent === "emergency") return emergency();
      session.stoveOn = true;
      logEvent("Daniel turned the stove on and said so.");
      await say("Good. The stove is on. I will keep an eye on the time.");
    } else if (s.expect === "stove_off") {
      r = await ask(s.say, "stove_off", { ...common, reprompt: "Please turn the stove off. Say 'off' when it is off.", wrongIntent: "Let's turn the stove off first. Say 'off' when it is off." });
      session.stoveOn = false;
      logEvent("Daniel turned the stove off and said so.");
      await say("Thank you. The stove is off. That is safe.");
    } else if (s.timer) {
      await say(s.say + " I'll tell you when two minutes are up.");
      let seconds = s.timer;
      for (let round = 0; ; round++) {
        r = await ask(null, "next", { ...common, until: Date.now() + secs(seconds, 10), accept: ["next"], afterAnswer: "Keep stirring slowly." });
        if (r.intent === "emergency") return emergency();
        if (r.intent === "next") break; // Daniel says the eggs are done
        const check = await ask(round === 0 ? "Two minutes are up. Do the eggs look soft, with no runny parts?" : "Time is up. Do the eggs look soft, with no runny parts?", "yes_no", { ...common, maxNudges: 2 });
        if (check.intent === "emergency") return emergency();
        if (check.intent === "yes" || check.intent === "silence") break;
        if (round >= 1) { await say("They may be a little soft, and that's okay. Let's turn the stove off."); break; }
        seconds = 30;
        await say("Okay. Keep stirring slowly for thirty more seconds.");
      }
    } else {
      r = await ask(s.say + " Say 'next' when you are done.", "next", { ...common, reprompt: s.say + " Say 'next' when you are done." });
      if (r.intent === "emergency") return emergency();
    }
  }

  // closing
  logEvent("All eight steps finished, with the stove off.");
  let finished = false;
  for (let tries = 0; tries < 3 && !finished; tries++) {
    const r = await ask("That's everything. Are you all done with your eggs?", "yes_no", { maxNudges: 2 });
    if (r.intent === "yes" || r.intent === "silence") finished = true;
    else await say("Take your time and enjoy them. I'll wait.");
    if (!finished) await sleep(secs(10, 3));
  }
  call.next = { kind: "verify", afterSec: 300 };
  await say("Wonderful. Remember, the stove needs to stay off. I'll call you back in five minutes to check. You can hang up now.");
  logEvent("Daniel finished eating. Checkpoint will call back in 5 minutes to check the stove.");
  setChips(["bye"]);
  setMic("listening");
  try { await waitInput(secs(12, 6)); } catch (e) { if (!(e instanceof HangUp)) throw e; return; }
  await say("Goodbye, Daniel.");
}

async function flowVerify(urgent = false) {
  const q = urgent
    ? "Hi Daniel, it's Checkpoint. Our last call ended while the stove might be on. Is the stove off?"
    : "Hi Daniel, it's Checkpoint, just checking in. Is the stove off?";
  const r = await ask(q, "yes_no", { maxNudges: 3 });
  if (r.intent === "yes") {
    session.stoveOn = false;
    logEvent("Check-in call: Daniel confirmed the stove is off.");
    await say("Great. Thank you, Daniel. Enjoy the rest of your day. Goodbye.");
    return;
  }
  if (r.intent === "silence") {
    logEvent("Check-in call: no clear answer. Checkpoint will call again.");
    await say("I'll call you back in a minute to make sure.");
    call.next = { kind: "verify", afterSec: 60 };
    return;
  }
  const o = await ask("Okay. Please go to the stove and turn it off. Say 'off' when it is off.", "stove_off", {});
  if (o.intent === "emergency") return emergency();
  session.stoveOn = false;
  logEvent("Check-in call: the stove was on. Daniel turned it off when asked.");
  await say("Thank you. That is much safer. Goodbye, Daniel.");
}

// ---------------------------------------------------------------- running a call
const CALL_LABEL = { checkin: "Checkpoint is calling: breakfast time", cooking: "Checkpoint is calling back", verify: "Checkpoint is calling to check the stove" };

let clockTimer = null;
function startClock() {
  const t0 = Date.now();
  clearInterval(clockTimer);
  const tick = () => {
    const s = Math.floor((Date.now() - t0) / 1000);
    $("#clock").textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  tick();
  clockTimer = setInterval(tick, 1000);
}

async function runCall(kind, urgent = false) {
  call = { active: true, kind, next: null, urgent };
  show("call");
  setThem("");
  setYou("");
  startClock();
  try {
    if (kind === "checkin") await flowCheckin();
    else if (kind === "cooking") await flowCooking(false);
    else await flowVerify(call.urgent);
  } catch (e) {
    if (!(e instanceof HangUp)) { console.error(e); logEvent("Something went wrong: " + e.message); }
    // hanging up while the stove is on never ends the safety net
    if (session.stoveOn && !(call.next && call.next.kind === "verify")) {
      call.next = { kind: "verify", afterSec: 60, urgent: true };
      logEvent("Daniel hung up while the stove was on, so Checkpoint will call right back.");
    }
  }
  call.active = false;
  clearInterval(clockTimer);
  stopListening();
  try { speechSynthesis.cancel(); } catch { /* ignore */ }
  setChips([]);
  return call.next;
}

function hangUp() {
  if (!call || !call.active) return;
  call.active = false;
  try { speechSynthesis.cancel(); } catch { /* ignore */ }
  if (pending) { const p = pending; pending = null; p.reject(new HangUp()); }
}

// ---------------------------------------------------------------- ringing, waiting, chaining calls
function waitAnswer(ms) {
  return new Promise((resolve) => {
    const a = $("#btn-answer"), d = $("#btn-decline");
    const t = setTimeout(() => finish(false), ms);
    function finish(v) { clearTimeout(t); a.onclick = d.onclick = null; resolve(v); }
    a.onclick = () => finish(true);
    d.onclick = () => finish(false);
  });
}

function countdown(sec, title, text) {
  return new Promise((resolve) => {
    show("between");
    $("#between-title").textContent = title;
    $("#between-text").textContent = text;
    let left = sec;
    const draw = () => { $("#between-count").textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`; };
    draw();
    const timer = setInterval(() => { left -= 1; draw(); if (left <= 0) finish(); }, 1000);
    function finish() { clearInterval(timer); $("#btn-skip").onclick = null; resolve(); }
    $("#btn-skip").onclick = finish;
  });
}

async function ringFlow(kind, urgent) {
  const myGen = gen;
  for (let attempt = 1; attempt <= 3; attempt++) {
    show("ring");
    $("#ring-label").textContent = CALL_LABEL[kind];
    setChips([]);
    startRinging();
    const answered = await waitAnswer(secs(25, 12));
    stopRinging();
    if (myGen !== gen) return null;
    if (answered) {
      const next = await runCall(kind, urgent).catch(() => null);
      return { next };
    }
    logEvent("Daniel did not answer a call.");
    if (attempt < 3) await countdown(secs(60, 6) / 1000, "Missed call", "Checkpoint will ring again.");
  }
  return { next: null, missed: true };
}

async function chain(firstKind) {
  const myGen = gen;
  let step = { kind: firstKind, afterSec: 0, urgent: false };
  while (step) {
    if (step.afterSec > 0) {
      const real = step.afterSec;
      const shown = cfg.fast ? Math.min(real, 12) : real;
      const mins = Math.round(real / 60);
      const label = step.kind === "verify" ? "check the stove" : "start cooking";
      await countdown(shown, "Waiting", `Checkpoint will call back in ${mins === 1 ? "1 minute" : mins + " minutes"} to ${label}.${cfg.fast ? " (Demo speed.)" : ""}`);
      if (myGen !== gen) return;
    }
    const res = await ringFlow(step.kind, step.urgent);
    if (myGen !== gen) return;
    if (res && res.missed) { finishRun(step.kind, true); return; }
    step = res && res.next ? res.next : null;
  }
  finishRun(firstKind, false);
}

function finishRun(kind, missed) {
  show("end");
  stopRinging();
  $("#end-title").textContent = missed ? "No answer" : "Meal finished";
  $("#end-text").textContent = missed
    ? "Daniel did not answer after three tries. In the full app, this is where Checkpoint could text a trusted person like his sister Grace, but only if Daniel agreed to that during setup."
    : "The stove was checked and the call is complete.";
  const ol = $("#log");
  ol.innerHTML = "";
  session.log.forEach((t) => { const li = document.createElement("li"); li.textContent = t; ol.appendChild(li); });
}

// ---------------------------------------------------------------- wiring
$("#btn-start").addEventListener("click", () => {
  session = freshSession();
  gen += 1;
  chain("checkin");
});
$("#btn-hangup").addEventListener("click", hangUp);
$("#btn-restart").addEventListener("click", () => location.reload());
$("#opt-fast").addEventListener("change", (e) => { cfg.fast = e.target.checked; });
$("#opt-mic").addEventListener("change", (e) => { cfg.useMic = e.target.checked; });
$("#opt-voice").addEventListener("change", (e) => { cfg.speak = e.target.checked; if (!cfg.speak) { try { speechSynthesis.cancel(); } catch { /* ignore */ } } });
$("#opt-voice").checked = cfg.speak;
if (!SR) { $("#opt-mic").checked = false; cfg.useMic = false; $("#opt-mic").disabled = true; }

if (window.CheckpointLocal) {
  $("#ai-status").textContent = "Single-file mode: built-in rules understand Daniel. No install or internet needed.";
} else fetch("/api/status").then((r) => r.json()).then((s) => {
  $("#ai-status").textContent = s.ai === "claude" ? `AI: Claude (${s.model}) understands Daniel.` : "AI: script mode (no API key). Built-in rules understand Daniel.";
}).catch(() => { $("#ai-status").textContent = "Server not reachable."; });
