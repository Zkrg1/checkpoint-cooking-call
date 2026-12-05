"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { classify, parseMinutes } = require("../lib/script");

const i = (t, e) => classify(t, e).intent;

test("minutes are understood in digits, words, and phrases", () => {
  assert.strictEqual(parseMinutes("in 20 minutes"), 20);
  assert.strictEqual(parseMinutes("about twenty minutes"), 20);
  assert.strictEqual(parseMinutes("twenty five"), 25);
  assert.strictEqual(parseMinutes("half an hour"), 30);
  assert.strictEqual(parseMinutes("an hour"), 60);
  assert.strictEqual(parseMinutes("a few minutes"), 5);
  assert.strictEqual(parseMinutes("right now"), 0);
  assert.strictEqual(parseMinutes("purple"), null);
  assert.deepStrictEqual(classify("in about 15 minutes", "minutes"), { intent: "minutes", minutes: 15 });
});

test("yes, no and unsure", () => {
  assert.strictEqual(i("yes I do", "yes_no"), "yes");
  assert.strictEqual(i("yeah", "yes_no"), "yes");
  assert.strictEqual(i("no", "yes_no"), "no");
  assert.strictEqual(i("not yet", "yes_no"), "no");
  assert.strictEqual(i("I don't know", "yes_no"), "unsure");
  assert.strictEqual(i("I'm not sure", "yes_no"), "unsure");
});

test("Daniel can ask where he is without being misread as 'next'", () => {
  for (const t of ["what's the next step?", "I forgot what I was doing", "can you repeat that", "I'm lost"]) {
    assert.strictEqual(i(t, "next"), "repeat", t);
  }
  assert.strictEqual(i("next", "next"), "next");
  assert.strictEqual(i("okay I'm done", "next"), "next");
  assert.strictEqual(i("not yet", "next"), "not_yet");
});

test("stove words only count when they are clear", () => {
  assert.strictEqual(i("stove on", "stove_on"), "stove_on");
  assert.strictEqual(i("okay it's on", "stove_on"), "stove_on");
  assert.notStrictEqual(i("yes", "stove_on"), "stove_on");
  assert.notStrictEqual(i("it's not on", "stove_on"), "stove_on");
  assert.strictEqual(i("off", "stove_off"), "stove_off");
  assert.strictEqual(i("I turned it off", "stove_off"), "stove_off");
  assert.notStrictEqual(i("yes", "stove_off"), "stove_off");
  assert.notStrictEqual(i("it's still on", "stove_off"), "stove_off");
  assert.notStrictEqual(i("is the stove off?", "stove_off"), "stove_off");
});

test("'is the egg burning?' is a question and gets a look-at-it answer, not an alarm", () => {
  const r = classify("is the egg burning?", "next");
  assert.strictEqual(r.intent, "question");
  assert.match(r.answer, /dark brown|black|smoking/);
  assert.match(r.answer, /turn the stove off/);
});

test("real emergencies are caught", () => {
  assert.strictEqual(i("there's a fire", "next"), "emergency");
  assert.strictEqual(i("the pan is on fire", "next"), "emergency");
  assert.strictEqual(i("I see smoke", "next"), "emergency");
});

test("hanging up and unclear speech", () => {
  assert.strictEqual(i("ok bye", "next"), "hangup");
  assert.strictEqual(i("goodbye", "yes_no"), "hangup");
  assert.strictEqual(i("", "next"), "unclear");
  assert.strictEqual(i("blorp", "next"), "unclear");
});
