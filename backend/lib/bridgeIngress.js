import express from 'express';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import dgram from 'node:dgram';
import { createHash, timingSafeEqual } from 'node:crypto';

// Serve only fresh camera frames to the local detector. Slow readers skip frames.
export function createPreviewRelay() {
  const clients = new Set();
  let latest, lastAt = 0;
  function send(res, jpeg) {
    if (res.destroyed || res.writableLength > 0) return;
    res.write(Buffer.from('--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ' + jpeg.length + '\r\n\r\n'));
    res.write(jpeg);
    res.write('\r\n');
  }
  return {
    fresh() { return Boolean(latest) && Date.now() - lastAt < 2000; },
    receive(jpeg) {
      if (!Buffer.isBuffer(jpeg) || jpeg.length < 4 || jpeg.readUInt16BE(0) !== 0xffd8 ||
          jpeg.readUInt16BE(jpeg.length - 2) !== 0xffd9) return 400;
      latest = jpeg;
      lastAt = Date.now();
      for (const client of clients) send(client, jpeg);
      return 204;
    },
    stream(req, res) {
      if (!latest || Date.now() - lastAt >= 2000) return res.sendStatus(503);
      res.set({ 'Content-Type': 'multipart/x-mixed-replace; boundary=frame', 'Cache-Control': 'no-store' });
      clients.add(res);
      const expiry = setInterval(() => {
        if (Date.now() - lastAt >= 2000) res.end();
      }, 500);
      res.once('close', () => { clients.delete(res); clearInterval(expiry); });
      send(res, latest);
    },
  };
}

// Each authenticated upload contains a sequence of length-prefixed JPEGs.
export async function ingestPreview(req, res, preview) {
  let pending = Buffer.alloc(0);
  try {
    req.setTimeout(5000, () => req.destroy());
    for await (const chunk of req) {
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      while (pending.length >= 4) {
        const length = pending.readUInt32BE();
        if (length < 4 || length > 512 * 1024) return res.sendStatus(400);
        if (pending.length < length + 4) break;
        if (preview.receive(pending.subarray(4, length + 4)) !== 204) return res.sendStatus(400);
        pending = pending.subarray(length + 4);
      }
    }
    res.sendStatus(pending.length ? 400 : 204);
  } catch {
    if (!res.destroyed) res.destroy();
  }
}

export function startBridgeIngress(dir, telemetry, preview) {
  const config = JSON.parse(fs.readFileSync(path.join(dir, 'station.json'), 'utf8'));
  const expected = Buffer.from('Bearer ' + config.token);
  const app = express();
  let lastBytes = 0, lastVideoAt = 0;
  const probe = setInterval(async () => {
    try {
      const response = await fetch('http://127.0.0.1:9997/v3/paths/get/live/phantom4', {
        signal: AbortSignal.timeout(800),
      });
      if (!response.ok) { lastVideoAt = 0; lastBytes = 0; return; }
      const state = await response.json();
      const bytes = state.bytesReceived ?? state.inboundBytes;
      if (state.ready && bytes > lastBytes) lastVideoAt = Date.now();
      lastBytes = bytes ?? 0;
    } catch { lastVideoAt = 0; }
  }, 1000);
  probe.unref();
  app.use(['/telemetry', '/preview'], (req, res, next) => {
    const auth = Buffer.from(req.get('authorization') || '');
    if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) return res.sendStatus(401);
    next();
  });
  app.post('/preview/stream', (req, res) => ingestPreview(req, res, preview));
  app.post('/preview', express.raw({ type: 'image/jpeg', limit: '512kb' }),
    (req, res) => res.sendStatus(preview.receive(req.body)));
  app.post('/telemetry', express.json({ limit: '4kb' }), (req, res) => res.set('X-Video-Ready', String(preview.fresh() || Date.now() - lastVideoAt < 3000)).sendStatus(telemetry.receive(req.body)));
  const server = https.createServer({
    cert: fs.readFileSync(path.join(dir, 'station.crt')),
    key: fs.readFileSync(path.join(dir, 'station.key')),
  }, app);
  // Only a public pairing identifier travels over UDP. The phone authenticates
  // the resulting IP over pinned TLS before sending telemetry or starting RTMP.
  const query = Buffer.from('DRONY/1 ' + createHash('sha256').update(config.token).digest('hex'));
  const discovery = dgram.createSocket('udp4');
  discovery.on('message', (message, peer) => {
    if (message.equals(query)) discovery.send(query, peer.port, peer.address);
  });
  discovery.on('error', error => console.error('Station discovery:', error.message));
  discovery.bind(5444, '0.0.0.0');
  app.get('/station', (_req, res) => res.set({ 'X-Drony-Preview': 'jpeg', 'X-Drony-Stream': '1' }).sendStatus(204));
  server.on('close', () => { clearInterval(probe); discovery.close(); });
  server.listen(5443, '0.0.0.0', () => console.log('DJI telemetry listening on the private LAN (5443)'));
  return server;
}
