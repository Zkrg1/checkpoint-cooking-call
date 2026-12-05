# Checkpoint: a cooking phone call for Daniel

HW6 extra-credit prototype (CMU 17-332 / 05-332, "Accessibly Design with AI").

**Demo video (1 minute):** https://youtube.com/shorts/BR2hqNvzDks

**One sentence:** Checkpoint is a voice-only phone call that rings Daniel at his usual breakfast time, talks him through scrambled eggs and toast one step at a time, answers him when he forgets where he is, and calls back to make sure the stove is off.

**Who it is for:** Daniel Okafor, 41, who has a traumatic brain injury (memory problems, word-finding pauses, sensitivity to loud sounds, reduced sense of smell). Full persona and journey map are in the homework PDF.

## Run it

**Easiest, nothing to install:** double-click `checkpoint-standalone.html` (the whole app in one 37 KB file) and it opens in Chrome, Edge, or Safari. It uses the built-in rules, so no key or internet is needed. Rebuild it after editing the app with `node build-standalone.js`.

**With Node.js (needed for Claude mode):**

You need [Node.js](https://nodejs.org) 18 or newer. There is nothing to `npm install`.

```bash
cd checkpoint-app
node server.js
```

Open http://localhost:3000 in **Chrome, Edge, or Safari** and click **Ring Daniel**.

### Two modes

| Mode | How | What it does |
|---|---|---|
| **Claude mode** | Copy `.env.example` to `.env`, paste an `ANTHROPIC_API_KEY`, restart | Claude works out what Daniel meant, including open questions like "is the egg burning?" |
| **Script mode** | Do nothing | Built-in rules understand common phrases. Works with no key and no internet. |

If Claude is slow or fails, that turn quietly falls back to script mode, so the call never stalls. The demo-tools box on the page says which mode you are in.

Change the model with `CHECKPOINT_MODEL` in `.env` (default `claude-haiku-5-5`, chosen for speed).

## How the call goes

1. **7:30 am:** the phone rings with a soft two-note chime (no sharp beeps). "Are you cooking today?" then "How many minutes until you start?"
2. **Checkpoint calls back** at the time Daniel said.
3. **Ingredients**, one question at a time: eggs, bread, butter (butter is optional).
4. **Eight steps**, one at a time. Daniel says "next" when done. He can say "what's the next step?" or "I forgot what I was doing" and Checkpoint says where he is and what he has already done.
5. **Stove steps need a spoken yes.** The stove is only treated as on after he says "stove on", and off after he says "off". "Yes" or "next" never counts.
6. While the eggs cook, Checkpoint stays on the line, times two minutes, and answers questions. "Is the egg burning?" gets "look at the eggs" (Daniel cannot smell smoke), not a guess.
7. **"Are you all done with your eggs?"** then a reminder that the stove must stay off, and Daniel hangs up.
8. **Five minutes later** Checkpoint calls back: "Is the stove off?" If not, it walks him through turning it off.

### Safety rules in the code

- The recipe, the order of steps, and every stove check live in `public/app.js`. The AI only tells the app what Daniel *meant* (`lib/claude.js`), so it can never skip a stove step.
- If Daniel hangs up while the stove is on, Checkpoint rings straight back.
- Fire or heavy smoke: "Turn the stove off, step away, call nine one one if there is fire."
- Silence is not an error. After a pause Checkpoint says "Take your time. I'm still here," then repeats the question. It never says Daniel got something wrong.
- If nobody answers three rings, the end screen explains where a trusted-contact message (his sister Grace) could go **if Daniel agreed during setup**. This is still an open design decision and is not built.

## How it answers the research

| Challenge from the research | What the prototype does |
|---|---|
| Speech is misrecognised | Short, one-idea questions; "sorry, I missed that" and then a hint, never a failure message; typed fallback |
| Can't remember what to say | Every prompt ends with the words to say ("Say 'next' when you are done") |
| Interruptions and lost context | "Where am I?" recap; Checkpoint never moves on without a reply |
| Long or sudden responses, sound sensitivity | Short sentences, slightly slow voice, soft chime instead of beeps |
| Failures with no recovery | Nudges, repeats, callbacks, and the stove-off safety call |

## Files

```
server.js          tiny web server + /api/turn
lib/claude.js      asks Claude what Daniel meant (returns an intent only)
lib/script.js      rule-based fallback, used with no key or on error
public/app.js      the call: recipe, steps, safety checks, speech in and out
public/index.html  the screens
public/style.css
checkpoint-standalone.html   the whole app in one file, built by build-standalone.js
test/              unit tests for understanding + a mock-Claude server test
```

Run the tests with `npm test`.

## Demo tips (1-minute YouTube video)

Leave **Demo speed** on: the 20-minute wait becomes 12 seconds, the 2-minute egg timer becomes 10, and the 5-minute check-in becomes 12.

Suggested take (cut or speed up the waits when editing to get under a minute):

1. Click **Ring Daniel**, **Answer**. Say "Yes", then "Right now".
2. Say "Yes" to eggs, bread, and butter.
3. At the toaster step say **"I forgot what I was doing"**. Checkpoint recaps.
4. At the stove step say **"Stove on"**.
5. During the eggs say **"Is the egg burning?"**
6. Say **"Off"** when asked, then **"Yes"** to "all done?", and click **Hang up**.
7. Click **Skip ahead**, **Answer**, say **"Yes"** to "Is the stove off?"

Record the screen with sound on so the voice is heard.

## Limits of this prototype

- It plays the "phone call" in a browser. It does not dial a real phone number. A real call would use a service such as Twilio with the same call logic.
- Speech recognition is the browser's (Chrome and Edge send audio to the browser vendor's service). Firefox has no speech recognition, so use the typed box there.
- Tested with typed replies in a headless browser and with a mock of the Claude API. Live microphone use and a real API key should be tried once before the demo.
- The recipe is fixed (scrambled eggs and toast). Saving more recipes is a next step.
- This is a class prototype, not a safety-certified product. Do not rely on it to keep anyone safe around a stove.
