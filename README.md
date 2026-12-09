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
  game.js                    Serialisable game state machine (play / exchange / pass / end)
  bot.js                     Bots with randomised strength Elo; roster generator
  elo.js, simulate.js        Elo maths, bot-vs-bot games, league runner
config/
  manifest.json              Brand, default mode/theme, lists of available content
  rules/*.json               Game modes (rack size, bonus, turn limit, endgame rules)
  boards/*.json              Board layouts as character grids + legend
  tilesets/*.json            Letter counts and values
  themes/*.json              Colour tokens for the board and tiles (price field ready)
  monetization.json          Feature flags: ads, Pro, hints, power-ups, theme store
data/enable1.txt             ENABLE word list (public domain)
tools/simulate.mjs           Run a bot league in Node: node tools/simulate.mjs 100 8 classic
```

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

## Moving the engine to a server

`core/` imports nothing from the browser. A server can load the same JSON configs and word list, keep the game state (plain JSON), run `applyAction()` for each client move and `chooseBotAction()` for bots. `tools/simulate.mjs` already runs the engine in Node.
