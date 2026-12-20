'use strict';

// pm2 process file for production.
//   pm2 startOrReload ecosystem.config.cjs --update-env && pm2 save
const path = require('node:path');

module.exports = {
  apps: [{
    name: 'battleship',
    cwd: __dirname,
    script: 'server.js',
    // Who is connected is held in memory: exactly one process, never cluster mode.
    exec_mode: 'fork',
    instances: 1,
    autorestart: true,
    restart_delay: 2000,
    kill_timeout: 10000,
    max_memory_restart: '300M',
    time: true,
    env: {
      NODE_ENV: 'production',
      HOST: '127.0.0.1', // only nginx talks to it
      PORT: 3050, // must match deploy/nginx/battleship
      DATABASE_PATH: path.join(__dirname, 'data', 'battleship.db'),
    },
  }],
};
