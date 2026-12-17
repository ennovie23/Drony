// Recognized capture modes (any case), otherwise null.
export function parseVideoSource(value) {
  const source = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return ['dji', 'file', 'webcam'].includes(source) ? source : null;
}

// The browser consumes the detector preview for every capture source.
export function buildVideoConfig(env) {
  const source = parseVideoSource(env.VIDEO_SOURCE) ?? 'file';
  const filename = env.ACTIVE_VIDEO || 'smoke.mp4';
  const port = env.PORT || 5001;
  const streamPort = env.STREAM_PORT || 5002;
  return {
    source,
    filename,
    videoUrl: `http://localhost:${port}/videos/${filename}`,
    streamUrl: `http://localhost:${streamPort}/stream`,
  };
}
