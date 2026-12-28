module.exports = {
  apps: [
    {
      name: 'ramyam-playloop',
      script: 'npm',
      args: 'start',
      cwd: __dirname,
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '1500M',
      restart_delay: 5000,
      env: {
        NODE_ENV: 'production',
        HOST: '0.0.0.0',
        PORT: '3000',
        DATA_DIR: '/var/lib/ramyam-playloop',
      },
    },
  ],
};
