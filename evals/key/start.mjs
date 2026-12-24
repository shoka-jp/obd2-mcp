// node start.mjs                 lists the conversations
// node start.mjs 4-small         prints what the AI of this session is told
import { fileURLToPath } from 'node:url';
import { conversations } from './conversations.mjs';

const [session = ''] = process.argv.slice(2);
if (!/^\d+-[\w.]+$/.test(session) || !conversations[parseInt(session)]) {
  for (const [id, { title }] of Object.entries(conversations)) console.log(`${id.padStart(2)}  ${title}`);
  console.log('\nA session is <conversation>-<name of the run>, for example: node start.mjs 4-small');
  process.exit(session ? 2 : 0);
}
const app = `node "${fileURLToPath(new URL('../obd.mjs', import.meta.url))}" ${session}`;
console.log(`You are Claude in a chat app on the computer of a car owner. The app has one extension, the MCP server obd2-mcp. Here this shell command stands for the app:

    ${app} <command>

The commands:

- begin: what you have in front of you when the chat begins: the instructions of the server, the names of its tools, and the owner's message. Start with this.
- tools: what each tool does and takes. Read this next. In the app you would have it from the start.
- call <tool> '<JSON arguments>': calls a tool and prints the result as the app would give it to you. Some calls take up to a minute.
- say: shows the owner a text while you go on working, like text that you write in the app before or between tool calls.
- reply: sends your answer and waits for the owner's. If the owner writes again, go on. If it says that the conversation is over, stop.

Give the text for say and reply like this:

    ${app} reply <<'EOF'
    your text
    EOF

The owner sees only what you send with say and reply: no tool calls, no results, and nothing that you write anywhere else. Answer as you would in the app: in their language, for someone who reads on a phone.

Everything that you need comes from this command: use your shell for it, and none of your other tools. In the app you could not look into the files of this computer either.

When the conversation is over, answer here with the word "done".`);
