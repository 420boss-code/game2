# Letterfield (working title)

A browser word-building board game with Elo-rated bots, a bot league simulator and monetisation seams.

> **The name is a placeholder.** Change it in `config/manifest.json` (`brand.name`) after a trademark search.

## Layout

```
index.html, css/app.css      UI shell and styles
ui/app.js                    UI controller – rendering and input only
ui/anim.js                   Animations (tile drops, dealing, score count-up, sparks, FLIP shuffles)
ui/monetization.js           Ads / Pro / power-up hooks (stub provider, flags from config)
ui/storage.js                Guarded localStorage
core/                        Engine – no DOM, runs in browser, worker or Node
  dictionary.js              Compact trie built from a plain word list
  config.js                  Compiles board/tileset JSON into engine data
  scoring.js                 analyzeMove(): validation + scoring (the authority)
  movegen.js                 Full legal-move generator (anchor/cross-check method)
  game.js                    Serialisable game state machine (play / exchange / pass / resign / clocks / end)
  review.js                  Move grading and accuracy
  puzzle.js                  Seeded puzzle generator
  bot.js                     Bots with randomised strength Elo; roster generator
  elo.js, simulate.js        Elo maths, bot-vs-bot games, league runner
config/
  manifest.json              Brand, default mode/theme, lists of available content
  rules/*.json               Variants (rack size, bonus, turn limit, shuffled board, tile set)
  timecontrols.json          Time controls, rating categories and bot thinking times
  skins/*.json               Site styles (colours for the whole interface)
  boards/*.json              Board layouts as character grids + legend
  tilesets/*.json            Letter counts and values
  themes/*.json              Colour tokens for the board and tiles (price field ready)
  monetization.json          Feature flags: ads, Pro, hints, power-ups, theme store
data/enable1.txt             ENABLE word list (public domain)
tools/simulate.mjs           Run a bot league in Node: node tools/simulate.mjs 100 8 classic
```

## What's in the site

- **Play:** a lobby of chess-style time controls – Bullet 2+2, Blitz 5+5 and 3+10, Rapid 10+10, Classical 30+0 and Untimed. Quick pairing finds a bot near your rating, or you can challenge any bot.
- **Variants:** Standard; Shuffle (premium squares rearranged every game, with the same counts); Pocket (11×11 board, 24-turn limit); Wildfire (four wild tiles).
- **Ratings:** a separate Elo for each time control and for puzzles, as on chess servers. A "?" marks a rating from fewer than five games.
- **Games:** player bars with clocks above and below the board, a numbered move list, resigning, losing on time.
- **Review:** after a game, every move is graded against the best available play (Best, Excellent, Good, Inaccuracy, Mistake, Blunder) and each player gets an accuracy percentage. Step through with the arrow keys. Your last 15 games stay in Recent games.
- **Puzzles:** a daily puzzle (the same for everyone on a given date) and endless training – find the highest-scoring play. Puzzles have their own rating.
- **Watch:** live bot-versus-bot TV at 1×–8× speed.
- **Leaderboard:** bots and you in one table, plus the league simulator.
- **Appearance:** three site styles (Dark, Light, Navy, or System) in `config/skins/`, and four board themes in `config/themes/`. The interface follows common online-chess conventions – flat panels, system fonts, plain clocks, last-move highlights – without copying any particular site's branding, colours or assets.

## Running it

It is a static site: no build step. Serve the folder with any static web server (opening `index.html` straight from disk will not work, because the page fetches its config and word list).
To host it on GitHub Pages, go to the repository's Settings → Pages and choose "Deploy from a branch", branch `main`, folder `/ (root)`.

## Animations

All motion lives in `ui/anim.js` and the motion block of `css/app.css`: board ripple on a new game, tiles dropping in one after another,
rack tiles dealt from below, score count-up with a floating "+points", sparks for a full-rack bonus or a win, a glide when shuffling,
leaderboard rows sliding to their new ranks, and dialogs that spring open. Players can switch it off in Extras → Settings, and it is
off automatically when the device asks for reduced motion. The engine never waits on an animation.

## Adding content to sell later

- **New theme:** add `config/themes/<id>.json`, list it in `manifest.json`. Set `"price"` to lock it; `monetization.themeUnlocked()` decides access.
- **New board:** add `config/boards/<id>.json` (grid + legend), list it in the manifest, reference it from a mode.
- **New mode:** add `config/rules/<id>.json` and list it in `manifest.json` `modes`.

## Monetisation hooks (all off today)

`config/monetization.json` holds the flags; `ui/monetization.js` holds the `provider` object to replace with a real ad SDK, payment flow and analytics.

| Hook | Where it is called |
| --- | --- |
| `renderSlots()` | On load, fills `[data-slot]` elements (banner-top, sidebar) |
| `onGameEnd()` | After every game; shows an interstitial every N games when ads are on |
| `canUse(id)` / `consume(id)` | Hint button and power-ups, with optional free-per-game allowance |
| `isPro()` / `purchasePro()` | Pro upgrade button; `everythingFree: true` grants Pro to everyone now |
| `themeUnlocked(theme)` | Theme picker |

Purchases must be verified server-side before granting Pro in production.

## Tutorial and rule book

The **Learn** page (`#learn`) holds both.

- **Tutorial:** nine lessons in `config/tutorial.json`: first word, letter values, bonus squares, two words at once, the wild tile, the full-rack bonus, swapping, finding the best play, and clocks, ratings and review. Each lesson sets up a board and a rack and gives one goal. `core/tutorial.js` checks the goal (`meetsGoal`) and finds a worked answer for **Show me** (`lessonExample`). Progress is saved, and finishing every lesson earns a one-off coin reward. To add a lesson, add an entry to the JSON; there are goal types for any valid word, using a given letter, covering a bonus square, forming several words, using the wild tile, using every tile, swapping, the best play, and reading only.
- **Rule book:** built from the live config, so its numbers always match the game: the board map and bonus-square counts, the tile table, rack size, swap limit, full-rack bonuses, end-of-game rules, variants, time controls, rating rules, review grades and the word list. It includes a worked scoring example calculated from the board and tile values.

## Accounts and chat (optional)

Signing in is never required. Settings are in `config/online.json`; `ui/online.js` hides the back end behind one interface.

- **On claude.ai (the artifact):** the viewer's Claude account is the login, and the artifact's database holds cloud saves (`data/users/<id>/save`) and the lobby chat (one document per person, `chat/<id>`, holding their last 25 messages). The platform lets only the owner and invited editors write data; other visitors, including anyone on a public link from outside the owner's organisation, can read the chat but not post or save.
- **On any web host (Supabase):** real email sign-in by link or password. Run `supabase/schema.sql`, deploy `supabase/functions/post-message` (run `node tools/sync-function.mjs` first), then put the project URL and anon key in `config/online.json`. Saves are private to each player by row-level security. Chat messages can only be written by the server function, which runs the slur check and a rate limit, so a modified client cannot get round them.
- **Cloud save:** when switched on, ratings, coins, items, history and tutorial progress follow the player. The newer copy wins. Progress is still editable by a determined player until coins and ratings are computed on the server.
- **In-game chat:** chat with the bot opponent during a game; bots answer with stock lines from `config/chat.json`.

### Chat filter

`core/chatfilter.js` blocks racial and ethnic slurs only; ordinary swearing is allowed. It catches common disguises (look-alike letters and digits, accents, hidden characters, spacing such as "n i g …", asterisks, repeated letters) and exempts real words and phrases that resemble slurs (Niger, snigger, raccoon, "chink in the armour" and others). The list in `config/chat.json` is ROT13-encoded so slurs are not stored as plain text: `node tools/blocklist.mjs` decodes it, `node tools/blocklist.mjs test "message"` checks a message, and `node tools/chatfilter.test.mjs` runs the test cases. No word filter is perfect; a report button and moderators are the next step for a busy public chat.

## Coins and cosmetics

Coins are earned by playing or, later, bought in packs. They buy cosmetics, and every cosmetic is a rental that resets on its own.

- **Engine:** `core/economy.js`, pure functions with the time passed in (`award`, `buyItem`, `buyBundle`, `equip`, `purgeExpired`, `shopFor`, `equippedLook`, `creditPack`). A server can run the same code against the same JSON.
- **Rules:** `config/economy.json` sets what each result earns by time control, the once-a-day rewards, a daily cap on game and puzzle earnings, prices by rarity, rental length by rarity, the shop size and reset period, and the real-money coin packs (`enabled: false`).
- **Catalogue:** `config/cosmetics.json` holds 20 customisation slots (tile face, edge, letter colour, shape and typeface; grid lines, plain and bonus squares, centre mark, last-move highlight, placing outline, hint ghost; rack, running clock, low-time clock; avatar frame and colour, name colour, title; site accent), 60 items and 5 fixed bundles. Each item sets CSS custom properties, so adding one needs no code.
- **Automatic reset:** the daily shop reshuffles every 24 hours (UTC), with one featured bundle per day. Bought items last 48, 72 or 120 hours; buying again adds time. When time runs out, the item is removed and its slot falls back to the default look, checked on load and every few seconds.
- **No random boxes:** bundles list their full contents and price before purchase. Paid random rewards attract gambling-style regulation in some places, so none are used.
- **Before taking money:** coins here live in `localStorage`, which a player can edit. Real-money packs need a server-side wallet and receipt checks (`purchaseCoins` in `ui/monetization.js` is the hook), and the shop should show what coins cost in real money and how long each item lasts, as it already does for time.

## Moving the engine to a server

`core/` imports nothing from the browser. A server can load the same JSON configs and word list, keep the game state (plain JSON), run `applyAction()` for each client move and `chooseBotAction()` for bots. `tools/simulate.mjs` already runs the engine in Node.
