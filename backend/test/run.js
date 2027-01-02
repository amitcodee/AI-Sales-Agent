// Starts one throwaway PostgreSQL and runs the test files against it in parallel.
// Set TEST_POSTGRES_PORT, TEST_POSTGRES_USER and TEST_POSTGRES_PASSWORD to use a running server instead.
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const freePort = () => new Promise((resolve) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

// stdio is not piped: on Windows the server would inherit the pipe and keep it open.
const exec = (file, args) => {
  const { status, error } = spawnSync(file, args, { stdio: 'ignore', windowsHide: true });
  if (error || status !== 0) throw new Error(`${path.basename(file)} failed: ${error?.message || `exit code ${status}`}`);
};

const startPostgres = async () => {
  const platform = process.platform === 'win32' ? 'windows' : process.platform;
  const { initdb, pg_ctl: pgCtl } = await import(`@embedded-postgres/${platform}-${process.arch}`);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sales-agent-pg-'));
  const data = path.join(root, 'data');
  const passwordFile = path.join(root, 'pw');
  fs.writeFileSync(passwordFile, 'test\n');
  const port = await freePort();
  exec(initdb, ['-D', data, '-U', 'postgres', '-A', 'password', `--pwfile=${passwordFile}`, '-E', 'UTF8', '--locale=C', '--no-sync']);
  exec(pgCtl, ['start', '-w', '-D', data, '-l', path.join(root, 'log'), '-o', `-p ${port} -c fsync=off -c listen_addresses=127.0.0.1`]);
  return {
    env: { TEST_POSTGRES_PORT: String(port), TEST_POSTGRES_USER: 'postgres', TEST_POSTGRES_PASSWORD: 'test' },
    stop: () => {
      exec(pgCtl, ['stop', '-w', '-m', 'immediate', '-D', data]);
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
  };
};

(async () => {
  const postgres = process.env.TEST_POSTGRES_PORT ? null : await startPostgres();
  try {
    const files = process.argv.length > 2 ? process.argv.slice(2)
      : fs.readdirSync(__dirname).filter((f) => f.endsWith('.test.js')).map((f) => path.join(__dirname, f));
    const child = spawn(process.execPath, ['--test', ...files], { env: { ...process.env, ...postgres?.env }, stdio: 'inherit' });
    process.exitCode = await new Promise((resolve) => child.on('exit', (code) => resolve(code ?? 1)));
  } finally {
    postgres?.stop();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
