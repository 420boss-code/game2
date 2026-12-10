// node tools/chatfilter.test.mjs — every `block` case must be blocked and every `allow` case must pass.
// Block cases are ROT13-encoded in chatfilter-cases.json, like the list itself.
import fs from 'node:fs';
import { rot13, compileFilter, checkMessage } from '../core/chatfilter.js';

const f = compileFilter(JSON.parse(fs.readFileSync(new URL('../config/chat.json', import.meta.url))));
const cases = JSON.parse(fs.readFileSync(new URL('./chatfilter-cases.json', import.meta.url)));
let bad = 0;
cases.block.forEach((enc, i) => { const r = checkMessage(rot13(enc), f); if (r.ok) { bad++; console.log(`NOT BLOCKED: block case #${i} (${enc})`); } });
for (const msg of cases.allow) { const r = checkMessage(msg, f); if (!r.ok) { bad++; console.log(`WRONGLY BLOCKED: "${msg}" (${r.id})`); } }
console.log(`${cases.block.length} block cases, ${cases.allow.length} allow cases, ${bad} failures`);
process.exitCode = bad ? 1 : 0;
