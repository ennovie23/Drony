import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import dotenv from 'dotenv';

const backend = fileURLToPath(new URL('../', import.meta.url));
const frontend = path.resolve(backend, '../frontend');
const pairing = path.join(backend, '.dji');
const receiver = process.env.MEDIAMTX_BIN || path.join(backend, '.dji-tools', 'mediamtx.exe');
const fieldEnv = path.join(backend, '.env.field.local');
const overrides = fs.existsSync(fieldEnv) ? dotenv.parse(fs.readFileSync(fieldEnv)) : {};
const env = { ...process.env, ...overrides, DJI_BRIDGE: '1',
  DJI_PREVIEW_URL: 'http://127.0.0.1:5001/internal/bridge-preview.mjpg', VIDEO_SOURCE: 'dji', DETECTOR_AUTOSTART: '1', SEED_MOCK_FLOOD: '0', PORT: '5001' };
for (const file of [receiver, path.join(pairing, 'station.json'), path.join(pairing, 'mediamtx.yml'),
  path.join(frontend, 'dist/index.html')]) {
  if (!fs.existsSync(file)) throw new Error('Missing field prerequisite: ' + file);
}
let database;
if (overrides.DATABASE_URL) {
  const db = new URL(overrides.DATABASE_URL);
  if (!['postgres:', 'postgresql:'].includes(db.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(db.hostname))
    throw new Error('The field launcher requires PostgreSQL on this computer.');
} else {
  const { startFieldDatabase } = await import('../field/database.js');
  database = startFieldDatabase(backend);
  env.DATABASE_URL = database.url;
}
const children = [];
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) if (child.exitCode == null) child.kill();
  if (database) database.stop();
  process.exitCode = code;
}
function launch(command, args, cwd, childEnv = env) {
  const child = spawn(command, args, { cwd, env: childEnv, windowsHide: true, stdio: 'inherit' });
  children.push(child);
  child.once('error', error => { console.error(error.message); stop(1); });
  child.once('exit', code => stop(code ?? 1));
}
process.once('SIGINT', () => stop(0));
process.once('SIGTERM', () => stop(0));
// Override the saved address for both new and existing station profiles.
launch(receiver, [path.join(pairing, 'mediamtx.yml')], pairing, { ...env, MTX_RTMPADDRESS: '0.0.0.0:1935' });
launch(process.execPath, ['server.js'], backend);
launch(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1',
  '--port', '5173', '--strictPort'], frontend);
console.log('Field dashboard: http://localhost:5173');
