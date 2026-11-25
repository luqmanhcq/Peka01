module.exports = {
  apps: [{
    name: 'api',
    script: 'dist/main.js',
    cwd: __dirname,
    instances: 1,
    env: { NODE_ENV: 'production', PORT: 3000 },
    error_file: './logs/err.log',
    out_file: './logs/out.log',
    log_date_format: 'YYYY-MM-DD HH:mm:ss',
    max_restarts: 5,
    restart_delay: 3000
  }]
};
