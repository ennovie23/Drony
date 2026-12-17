import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { ingestPreview } from '../lib/bridgeIngress.js';

async function ingest(chunks) {
  const frames = [];
  let status;
  const req = Readable.from(chunks);
  req.setTimeout = () => {};
  await ingestPreview(req, { sendStatus(code) { status = code; } }, {
    receive(frame) { frames.push([...frame]); return 204; },
  });
  return { frames, status };
}

test('stream accepts split headers, split frames and adjacent frames', async () => {
  const data = Buffer.from([0, 0, 0, 4, 255, 216, 255, 217, 0, 0, 0, 5, 255, 216, 1, 255, 217]);
  const result = await ingest([data.subarray(0, 2), data.subarray(2, 6), data.subarray(6)]);
  assert.equal(result.status, 204);
  assert.deepEqual(result.frames, [[255, 216, 255, 217], [255, 216, 1, 255, 217]]);
});

test('stream rejects oversized or incomplete frames', async () => {
  for (const bytes of [[255, 255, 255, 255], [0, 0, 0, 9, 255, 216], [0, 0]]) {
    assert.deepEqual(await ingest([Buffer.from(bytes)]), { frames: [], status: 400 });
  }
});
