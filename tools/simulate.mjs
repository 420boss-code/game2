#!/usr/bin/env node
// Server-side proof: run a bot league in Node with the same engine the browser uses.
// Usage: node tools/simulate.mjs [games=40] [bots=8] [mode=classic]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Dictionary, compileBoard, compileTileset, createRoster, runLeague, skillOf } from '../core/index.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const J = (p) => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));
const [games = 40, nBots = 8, mode = 'classic'] = process.argv.slice(2).map((v, i) => (i < 2 ? Number(v) : v));
const rules = J(`config/rules/${mode}.json`);
const manifest = J('config/manifest.json');
const spec = compileBoard(J(`config/boards/${rules.board}.json`));
const ctx = {
  rules, spec, tileset: compileTileset(J(`config/tilesets/${rules.tileset}.json`)),
  dict: Dictionary.fromText(fs.readFileSync(path.join(root, manifest.dictionaries[rules.dictionary].file), 'utf8'), { maxLength: spec.size }),
};
const roster = createRoster(nBots, 2026);
const t = Date.now();
let total = 0;
await runLeague(roster, games, ctx, { seed: 7, onGame: ({ scores }) => { total += scores[0] + scores[1]; } });
console.log(`${games} ${mode} games in ${((Date.now() - t) / 1000).toFixed(1)}s, average score ${(total / games / 2).toFixed(0)}`);
console.table(roster.sort((a, b) => b.rating - a.rating).map((b) => ({ name: b.name, strength: b.strength, skill: skillOf(b.strength).toFixed(2), rating: Math.round(b.rating), W: b.wins, L: b.losses, D: b.draws })));
