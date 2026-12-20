# Battleship

Battleship for phones: solo against the computer, two players sharing a phone, or two phones
joined by a room code.
The client is plain JavaScript, HTML, CSS and web components with no build step. The server
is Express with SQLite (better-sqlite3) and WebSockets (ws).

## Run locally

```bash
npm install
npm start
```

Open `http://localhost:3000`, or the Wi-Fi address the server prints to play on a phone.
Offline play and the full Android install need HTTPS (or `localhost`).

The game is an installable PWA. The menu shows **Install** when the browser allows it: Android
uses the browser's own prompt, and iPhones get the Add to Home Screen steps. On iPhones the
installed game has its own storage, so saves made in Safari don't carry over.

`npm test` runs the server tests.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `HOST` | all interfaces | Address to listen on. Production uses `127.0.0.1`, behind nginx. |
| `DATABASE_PATH` | `data/battleship.db` | SQLite file. Must be on a writable, persistent disk. |

## Persistence

- Each game is one JSON document in the `games` table, saved after every shot. Extra columns
  hold what is needed to find it and total up results.
- There are no accounts. Each browser makes a random token and sees only its own games.
  Clearing the browser's site data loses access to them.
- The browser queues each save in `localStorage` until the server confirms it, so a game
  carries on through lost signal and uploads later.
- The server replays every save through the same rules as the browser (`public/js/engine.js`)
  and works out the winner itself.
- Each player has one unfinished game. Starting another marks the old one `abandoned`.
- Back up with `sqlite3 data/battleship.db ".backup backup.db"`. Copying the main file alone
  can miss recent writes.

## Two-phone games

- One player creates a room and shares its 4-letter code, or an invite link (`/?room=ABCD`).
  The share and copy buttons need HTTPS; over plain HTTP, give the code out loud.
- The server owns the game. It checks every move and never sends a player the position of an
  enemy ship that is still afloat.
- Moves are POSTs to `/api/rooms/...`. Updates arrive over a WebSocket at `/api/socket`, so a
  reverse proxy must pass WebSocket upgrades for `/api/`.
- Rooms live in the `rooms` table and survive dropped connections and server restarts.
  A player is in one room at a time; starting or joining another ends the last one.
  Rooms untouched for 7 days are deleted.
- A seat belongs to a browser, so two tabs of the same browser are the same player. Use a
  private window to test both sides on one computer.
- Run a single server process. Who is connected is held in memory.

## Deploy

Runs under pm2 on port 3050, behind nginx at `battleship.nervoussow.com`. Needs Node 22 or newer.

First time, once DNS for the subdomain points at the server:

```bash
cd /home/hosted-apps
git clone https://github.com/JasonVonKrueger/battleship.git && cd battleship
npm ci --omit=dev
pm2 startOrReload ecosystem.config.cjs --update-env && pm2 save
curl http://127.0.0.1:3050/health

# The certificate has to exist before the nginx site can load.
sudo certbot certonly --nginx -d battleship.nervoussow.com
sudo cp deploy/nginx/battleship /etc/nginx/sites-available/battleship
sudo ln -s /etc/nginx/sites-available/battleship /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

To update:

```bash
git pull && npm ci --omit=dev && pm2 startOrReload ecosystem.config.cjs --update-env
```

Games are in `data/battleship.db` inside the checkout, which git ignores. If the site returns
502, start with `pm2 logs battleship --lines 80 --nostream`.

## Project layout

```
server.js               entry point
server/
  app.js                static files and the /api routes
  gameRecord.js         checks games sent by browsers
  gameStore.js          SQLite
  rooms.js              rules for two-phone games
  roomSockets.js        live updates and who is connected
public/
  js/engine.js          game rules, shared with the server
  js/ai.js              computer player
  js/storage.js         saves and the offline queue
  js/online-game.js     one side of a two-phone game
  js/pwa.js             service worker and the Install button
  js/components/        the screens, as web components
  sw.js                 offline cache; raise CACHE when adding files
test/
ecosystem.config.cjs    pm2
deploy/nginx/battleship nginx site
```
