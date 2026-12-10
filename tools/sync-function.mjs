// Copy the chat filter and its word list into the Supabase function, so the server checks exactly what the game checks.
// Run after any change to core/chatfilter.js or config/chat.json, then redeploy: supabase functions deploy post-message
import fs from 'node:fs';
const dir = new URL('../supabase/functions/post-message/', import.meta.url);
fs.copyFileSync(new URL('../core/chatfilter.js', import.meta.url), new URL('chatfilter.js', dir));
fs.copyFileSync(new URL('../config/chat.json', import.meta.url), new URL('chat.json', dir));
console.log('Copied chatfilter.js and chat.json into supabase/functions/post-message/');
