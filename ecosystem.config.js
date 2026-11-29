// pm2 process file. Prefer the systemd unit from install-service.sh in production.
export const apps = [
  {
    name: 'controlcenter',
    script: './.output/server/index.mjs',
    exec_mode: 'fork',
    instances: 1,
    env: { PORT: '4382', HOST: '0.0.0.0', NODE_ENV: 'production' },
  },
]
