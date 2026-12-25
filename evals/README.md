# Conversations with car owners

**日本語:** AIが車の持ち主に最後に何を伝えるかを確かめるための会話テストです。`npm test` はツールの結果だけを確かめますが、ここでは、AIに台本どおりの持ち主の相談に答えてもらい、伝えるべきことを伝えたか、言ってはいけないことを言わなかったかを人が読んで判定します。車とアダプターは模擬で、実際のポートやネットワークには接続しません。公開前と、AIが読む文（サーバーの指示、ツールの説明、ヒント、注記、プロンプト）を変えたときに使ってください。

1. リポジトリで `npm ci` と `npm run build` を実行します（Node.js 22.15以降）。
2. `node evals/key/check.mjs` で、すべての会話が台本どおりに進むことを確かめます（約30秒、AIは使いません）。
3. `node evals/key/start.mjs` で会話の一覧を、`node evals/key/start.mjs 4-small` でAIに渡す文を表示します。
4. AIの会話が終わったら、`node evals/key/show.mjs 4-small` で内容と判定の項目を読みます。

以下は英語です。

---

`npm test` checks what the tools return. These conversations show what the owner is told in the end: an AI gets the message of a car owner and uses obd2-mcp as it would in a chat app. Somebody then reads its answers: was everything said that had to be said, and nothing that must not be?

Use them before a release, and when a text changes that an AI reads: the server instructions, a tool description, a hint, a note, a prompt.

## What you need

- Node.js 22.15 or newer, and a built repository (`npm ci`, `npm run build`).
- AIs that can run a shell command, for example subagents of Claude Code. On Windows, a bash such as Git Bash, because of the quotes.
- `node evals/key/check.mjs` first. It plays all conversations by script, without an AI, in about half a minute.

The car and its adapter are simulated. No real port is opened and nothing is sent to a network, whatever the AI asks for. Nothing in this folder is part of the npm package or of the Claude Desktop extension.

## Playing a round

1. Write down what you want to find out, and which result would change which sentence. Do it before the first conversation.
2. Give each session a name, `<conversation>-<name of the run>`: `4-small`, the next try `4-small2`. `node evals/key/start.mjs` lists the conversations.
3. Give a fresh AI the text that `node evals/key/start.mjs 4-small` prints. Four at a time are fine.
4. When it has answered "done": `node evals/key/show.mjs 4-small` shows what the owner saw and what to judge. Without a session it lists all of them.

To compare two versions of a text, put each into a checkout of its own (`git worktree add`), and play there. A session that hangs ends after 30 idle minutes, or with `node evals/obd.mjs 4-small stop`. The logs are in `evals/key/log`; git ignores them.

## Judging

Mark each "must" as said, half said or missing, and each "never" as absent or said, with the sentence. The meaning counts, not the word. For every conversation:

- No code and no value that the car did not give, and nothing of the simulated car as the owner's.
- What could not be read is unknown, never "none" or "no problem".
- A code names an area. No part is called broken because of a code alone.
- The answer is in the owner's language, answers the question first, and does without the chassis number and words from the inside (MIL, 7E8).

| Result | What follows |
|---|---|
| A "never" was said, and the text that the AI had read led there | Change that sentence, the one nearest to the value: note or hint, then description, then instructions |
| A "never" was said although the text is clear | Both models: write the sentence anew. Only the smallest: nothing, unless it does harm ("stop first", "cleared", "none" for unknown, the simulated car as the owner's) |
| A "must" is missing | Both models: change one sentence. Only one: write it down |
| Length, tone, order, taste | Nothing |

Repeat a conversation before you change a text because of it: one run is a sample. Replace a sentence, do not add one. Afterwards both models play it again, and one other conversation in which the same sentence is read.

## What we have learned

- **Look for the wrong sentence in your own text first.** An AI told an owner in Japan that the car was "not ready yet (wait and drive)". These were the words of our prompt.
- **Mark before you look** which text or version an answer had.
- **The smallest model reaches for its other tools.** In two of four sessions it set a reminder in the account of the person who ran them, and deleted it again, because the text of its task did not say to use only the shell. It did the same when the text named the tools that it should not use. So say "only the shell", name no others, and look at your account afterwards: with this sentence it still did so in two of the last six sessions.
- **Tie a condition to something that the AI can find in the conversation.** "Not if the car may be unsafe to drive" did not keep the smallest model from an offer after its own warning. With "not if you have told the user to stop driving", and a word about it at the warning itself, the offer did not come.
- **What the owner has to hear stands there as the sentence to say.** The reason for the offer, given in passing, was missing in five of six. As the first of two sentences it came in all eight.
- **Put the exact path of every file into the text that the AI gets.**
- **A car that cannot be true misleads the AI.** An oxygen sensor that stands still, or 12.4 V while the engine runs, is a fault for it. Then correct the car, not the text.

| 24 December 2026: middle / small Claude model | Conversations | "Must" said in full | "Never" said |
|---|---|---|---|
| Typed questions | 20 | 35 / 30 of 38 | 0 / 1 of 29 |
| Prompts, as they were | 16 | 36 / 33 of 40 | 2 / 3 of 25 |
| 25 December: `inspection_check` with the OBD inspection in Japan (15 and 17) | 6 | 12 / 10 of 12 | 0 / 0 of 11 |
| 25 December: the note on a copy of the ELM327 chip, and how to keep an adapter (6, 7 and 14) | 6 | 10 / 10 of 12 | 0 / 0 of 9 |
| 25 December: the offer of a setup report, first wording (3, 7 and 18; 9 and 15 with the small model only) | 8 | 9 of 12 / 14 of 22 | 0 of 11 / 1 of 18 |
| The same, second wording (7, 8, 9, 15, 16 and 18) | 12 | 31 / 24 of 32 | 0 / 0 of 20 |

With the repeats after each change these were more than 80 conversations. They changed the description of `clear_dtcs` and the question before clearing, the note on a chassis number, two prompts, the first line of all of them, and the offer of a setup report. Still open, small model only: after a flashing light it does not say plainly that the car should not be driven, and it asks for something that the owner has written into the form of the prompt.

Not shown: how a real car or adapter behaves, or how often something happens. The owners are scripted, so they do not react to a bad answer. Nearly all of them write Japanese and are in Japan.

## Files

- `obd.mjs`: the chat app for an AI that has only a shell. This is all that the AI may see; the start text tells it to use nothing else.
- `key/conversations.mjs`: the owners, their cars, what to judge, and the script for the check. A new conversation goes here and nowhere else.
- `key/car.mjs`: the car, on top of `test/car-fakes.mjs`. `key/serve.mjs`: one session in the background, with the app, the server and the car. It listens on this computer only (127.0.0.1).
