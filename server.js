'use strict';

const os = require('node:os');
const path = require('node:path');
const { createServer } = require('./server/app');
const { GameStore } = require('./server/gameStore');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST; // unset means every network interface
const store = new GameStore(process.env.DATABASE_PATH || path.join(__dirname, 'data', 'battleship.db'));

const server = createServer(store);
server.listen(PORT, HOST, () => {
  const { port } = server.address();
  console.log(`Battleship is running at http://localhost:${port}`);
  if (HOST) return;
  for (const { family, internal, address } of Object.values(os.networkInterfaces()).flat()) {
    if (family === 'IPv4' && !internal) console.log(`On your phone (same Wi-Fi): http://${address}:${port}`);
  }
});

function shutDown() {
  server.stop(() => {
    store.close();
    process.exit(0);
  });
}
process.on('SIGINT', shutDown);
process.on('SIGTERM', shutDown);
