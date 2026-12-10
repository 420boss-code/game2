// View or encode the chat blocklist in config/chat.json (stored ROT13 so slurs are not kept in plain text).
//   node tools/blocklist.mjs                 print every entry decoded
//   node tools/blocklist.mjs encode "text"   print text encoded, ready to paste into the config
//   node tools/blocklist.mjs test "message"  show whether a message would be blocked
import fs from 'node:fs';
import { rot13, compileFilter, checkMessage } from '../core/chatfilter.js';

const cfg = JSON.parse(fs.readFileSync(new URL('../config/chat.json', import.meta.url)));
const [cmd, arg] = process.argv.slice(2);
if (cmd === 'encode') console.log(rot13(arg ?? ''));
else if (cmd === 'test') console.log(checkMessage(arg ?? '', compileFilter(cfg)));
else for (const e of cfg.entries) {
  console.log(`${e.id}`);
  for (const k of ['word', 'phrase', 'squash']) if (e[k]) console.log(`  ${k}: ${rot13(e[k])}`);
  if (e.forms) console.log(`  forms: ${e.forms.map(rot13).join(', ')}`);
}
