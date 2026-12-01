// pm2 process list for the VPS:  pm2 start ecosystem.config.cjs
// argus  = the website + API (server/vps.cjs), settings from .env
// openwa = the WhatsApp gateway, cloned next to this project as ../OpenWA (built with "npm run build")
const path = require('path');

module.exports = {
  apps: [
    {
      name: 'argus',
      cwd: __dirname,
      script: 'server/vps.cjs',
      node_args: '--env-file=.env',
      env: { NODE_ENV: 'production', PORT: '4000' },
      max_memory_restart: '1G',
      time: true,
    },
    {
      name: 'openwa',
      cwd: path.join(__dirname, '..', 'OpenWA'),
      script: 'dist/main.js',
      max_memory_restart: '1500M',
      time: true,
    },
  ],
};
