import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { initdb, pg_ctl } from '@embedded-postgres/windows-x64';

// The portable cluster belongs only to this checkout. Its default "postgres"
// database holds Drony's normal Prisma schema, including offline History.
export function startFieldDatabase(backend) {
  const root = path.join(backend, '.field-data');
  const data = path.join(root, 'postgres');
  const passwordFile = path.join(root, 'database.password');
  const port = 55432;
  fs.mkdirSync(root, { recursive: true });
  if (!fs.existsSync(passwordFile)) {
    if (fs.existsSync(data)) throw new Error('Existing field database is missing its password file.');
    fs.writeFileSync(passwordFile, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
  }
  const password = fs.readFileSync(passwordFile, 'utf8').trim();
  const run = (bin, args) => execFileSync(bin, args, { cwd: root, windowsHide: true, stdio: 'inherit' });
  if (!fs.existsSync(path.join(data, 'PG_VERSION'))) {
    run(initdb, ['-D', data, '-U', 'drony', '-A', 'scram-sha-256', '--encoding=UTF8',
      '--locale=C', '--pwfile', passwordFile]);
  }
  run(pg_ctl, ['-D', data, '-l', path.join(root, 'postgres.log'), '-w', '-o',
    '-h 127.0.0.1 -p ' + port, 'start']);
  const stop = () => run(pg_ctl, ['-D', data, '-w', '-m', 'fast', 'stop']);
  const url = 'postgresql://drony:' + password + '@127.0.0.1:' + port + '/postgres';
  try {
    execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy',
      '--config=database/prisma7.config.ts'], {
      cwd: backend, stdio: 'inherit', windowsHide: true,
      env: { ...process.env, DATABASE_URL: url, DATABASE_URL_UNPOOLED: url,
        CHECKPOINT_DISABLE: '1', PRISMA_HIDE_UPDATE_MESSAGE: '1' },
    });
    return { url, stop };
  } catch (error) {
    stop();
    throw error;
  }
}
