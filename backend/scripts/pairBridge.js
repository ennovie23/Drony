import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { isIPv4 } from 'node:net';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const host = process.argv[2];
if (!isIPv4(host) || !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host))
  throw new Error('Supply the reserved private IPv4 address of the Drony computer.');
const root = fileURLToPath(new URL('../', import.meta.url));
const dest = path.join(root, '.dji');
if (existsSync(dest)) throw new Error('Pairing already exists in backend/.dji. Use its phone.json.');
const temp = mkdtempSync(path.join(root, '.dji-tmp-'));
const secret = () => randomBytes(24).toString('hex');
try {
  const gitOpenSSL = 'C:/Program Files/Git/usr/bin/openssl.exe';
  const openssl = process.env.OPENSSL_BIN || (existsSync(gitOpenSSL) ? gitOpenSSL : 'openssl');
  execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '365',
    '-subj', '/CN=Drony field station', '-addext', 'subjectAltName=IP:' + host,
    '-keyout', 'station.key', '-out', 'station.crt'], { cwd: temp, stdio: 'pipe' });
  const token = secret(), mediaPassword = secret();
  const save = (name, data) => writeFileSync(path.join(temp, name), data, { mode: 0o600 });
  save('station.json', JSON.stringify({ host, token }));
  save('phone.json', JSON.stringify({ host, token, mediaPassword,
    certificate: readFileSync(path.join(temp, 'station.crt'), 'utf8') }, null, 2));
  save('mediamtx.yml', [
    'rtmpAddress: ' + host + ':1935', 'rtspAddress: 127.0.0.1:8554', 'rtspTransports: [tcp]',
    'api: true', 'apiAddress: 127.0.0.1:9997', 'hls: false', 'webrtc: false', 'srt: false', 'authMethod: internal', 'authInternalUsers:',
    '  - user: phone', '    pass: ' + mediaPassword, '    permissions:',
    '      - action: publish', '        path: live/phantom4',
    '  - user: any', '    ips: [127.0.0.1]', '    permissions:',
    '      - action: api', '      - action: read', '        path: live/phantom4', 'paths:', '  live/phantom4:',
    '    overridePublisher: false', '',
  ].join('\n'));
  renameSync(temp, dest);
  console.log('Created backend/.dji. Transfer only phone.json privately to the phone.');
} finally {
  if (existsSync(temp)) rmSync(temp, { recursive: true });
}
