// yolo export model=yolo11n.pt format=onnx imgsz=640 batch=1 dynamic=False nms=True opset=17
import * as ort from 'onnxruntime-web/webgpu';
import { decodeSix, paddedSize, type Processor, type VideoBox, type VideoCommand, type VideoReply } from './yolo-video';
import { decodeYolox } from './yolox';
import { createFramePaintReader, mergeVehicleDetections } from './vehicle-vision';
import { openDetector } from './yolo-session';

const scope = self as unknown as {
  location: Location; MediaStreamTrackProcessor?: Processor; close(): void;
  onmessage: ((e: MessageEvent<VideoCommand>) => void) | null; postMessage(data: VideoReply): void;
};
let session: Awaited<ReturnType<typeof openDetector>> | undefined, reader: ReadableStreamDefaultReader<VideoFrame> | undefined;
let track: MediaStreamTrack | undefined, pending: Promise<void> | undefined;
let stopped = false, paused = false, custom = false, confidence = .45;
let dropped = 0, lastResult = 0;
const canvas = new OffscreenCanvas(640, 640);
const ctx = canvas.getContext('2d', { willReadFrequently: true });
const input = new Float32Array(3 * 640 * 640);

async function finish() {
  if (stopped) return;
  stopped = true;
  track?.stop();
  try { await reader?.cancel(); } catch { /* source already closed */ }
  try { await pending; await session?.release(); }
  finally { scope.postMessage({ type: 'closed' }); scope.close(); }
}
function fail(e: unknown) {
  if (!stopped) scope.postMessage({ type: 'error', message: e instanceof Error ? e.message : 'Video analysis is unavailable.' });
}

async function infer(frame: VideoFrame) {
  const began = performance.now(), startedAt = performance.timeOrigin + began;
  const width = frame.displayWidth, height = frame.displayHeight, timestamp = frame.timestamp;
  const pad = paddedSize(width, height, custom);
  try {
    if (!ctx || !session) throw new Error('Video detector is not ready.');
    ctx.fillStyle = 'rgb(114,114,114)';
    ctx.fillRect(0, 0, 640, 640);
    ctx.drawImage(frame, pad.x, pad.y, pad.w, pad.h);
  } finally { frame.close(); }
  const rgba = ctx.getImageData(0, 0, 640, 640).data, factor = custom ? 1 / 255 : 1, plane = 640 * 640;
  for (let i = 0, p = 0; i < plane; i++, p += 4) {
    input[i] = rgba[p] * factor; input[plane + i] = rgba[p + 1] * factor; input[2 * plane + i] = rgba[p + 2] * factor;
  }
  const tensor = new ort.Tensor('float32', input, [1, 3, 640, 640]);
  try {
    const outputs = await session.run(tensor);
    try {
      if (stopped || paused) return;
      const out = outputs[session.outputName];
      if (out.type !== 'float32') throw new Error('Expected float32 model output.');
      const data = out.data as Float32Array;
      const boxes: VideoBox[] = custom ? decodeSix(data, out.dims, pad, confidence)
        : mergeVehicleDetections(decodeYolox(data, width, height)).filter(d => d.score >= confidence)
          .map(d => ({ ...d.box, label: d.kind.toLowerCase(), score: d.score }));
      const readPaint = createFramePaintReader(rgba, 640, 640, pad);
      for (const box of boxes) if (box.label === 'car')
        box.paint = readPaint({ x: (pad.x + box.x * pad.w) / 640, y: (pad.y + box.y * pad.h) / 640, w: box.w * pad.w / 640, h: box.h * pad.h / 640 });
      const now = performance.now(), latencyMs = now - began;
      scope.postMessage({
        type: 'result', reading: {
          boxes, width, height, timestamp, startedAt, backend: session.backend, dropped,
          latencyMs, fps: lastResult ? 1000 / (now - lastResult) : 0
        }
      });
      lastResult = now;
    } finally { for (const out of Object.values(outputs)) out.dispose(); }
  } finally { tensor.dispose(); }
}

function offer(frame: VideoFrame) {
  if (stopped || paused || pending) { frame.close(); dropped++; return; }
  pending = infer(frame).catch(fail).finally(() => { pending = undefined; });
}
async function consume(stream: ReadableStream<VideoFrame>) {
  const inputReader = stream.getReader();
  reader = inputReader;
  try {
    while (!stopped) {
      const { done, value } = await inputReader.read();
      if (done) { if (!stopped) throw new Error('The video track ended.'); break; }
      offer(value); // Keep draining while session.run() is in flight; there is no inference queue.
    }
  } finally { inputReader.releaseLock(); reader = undefined; }
}
scope.onmessage = async ({ data }) => {
  try {
    if (data.type === 'stop') { await finish(); return; }
    if (stopped) { if (data.type === 'frame') data.frame.close(); return; }
    if (data.type === 'pause') { paused = data.paused; return; }
    if (data.type === 'frame') { offer(data.frame); return; }
    if (data.type === 'stream') { await consume(data.stream); return; }
    if (data.type === 'track') {
      track = data.track;
      if (!scope.MediaStreamTrackProcessor) throw new Error('Track processing is not supported in this worker.');
      await consume(new scope.MediaStreamTrackProcessor({ track, maxBufferSize: 1 }).readable);
      return;
    }
    custom = !!data.model; confidence = data.confidence;
    session = await openDetector(data.model);
    if (!stopped) scope.postMessage({ type: 'ready', trackProcessor: !!scope.MediaStreamTrackProcessor });
    else await session.release();
  } catch (e) { fail(e); }
};
