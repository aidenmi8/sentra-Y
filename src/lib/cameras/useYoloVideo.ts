// Export once: yolo export model=yolo11n.pt format=onnx imgsz=640 batch=1 dynamic=False nms=True opset=17
// source: 'webcam' requests video only. 'playback' never requests a device or stops the original feed.
import { COUNT_LINE } from './passage-counter';
import type { Processor, VideoCommand, VideoReading, VideoReply } from './yolo-video';

type Options = {
  source: 'webcam' | 'playback'; video: HTMLVideoElement; canvas: HTMLCanvasElement;
  model?: File; confidence?: number; signal: AbortSignal; countLine?: boolean;
  onReading: (reading: VideoReading) => void; onError: (message: string) => void;
};

export function startYoloVideo(options: Options): () => void {
  const { video, canvas, signal } = options;
  if (signal.aborted) throw new Error('Camera analysis was cancelled.');
  const confidence = options.confidence ?? .45;
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) throw new Error('Invalid confidence threshold.');
  if (options.model && options.model.size > 128 * 1024 * 1024) throw new Error('Select an ONNX model smaller than 128 MB.');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas rendering is unavailable.');
  const worker = new Worker(new URL('./yolo.worker.ts', import.meta.url));
  let owned: MediaStream | undefined, stopped = false, workerBusy = false, beenDrawn = false;
  let raf = 0, callback = 0, deadline = 0;
  let latest: VideoReading | undefined, drawn: VideoReading | undefined;
  function post(data: VideoCommand, transfer: Transferable[] = []) { worker.postMessage(data, transfer); }
  function visibility() {
    post({ type: 'pause', paused: document.hidden });
    workerBusy = false;
    if (document.hidden) { clearTimeout(deadline); latest = undefined; }
    else timeout(12_000);
  }
  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(deadline); cancelAnimationFrame(raf);
    if (callback) video.cancelVideoFrameCallback(callback);
    document.removeEventListener('visibilitychange', visibility);
    signal.removeEventListener('abort', stop);
    if (owned && video.srcObject === owned) video.srcObject = null;
    owned?.getTracks().forEach(t => t.stop());
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
    const kill = window.setTimeout(() => worker.terminate(), 1500);
    worker.onmessage = ({ data }: MessageEvent<VideoReply>) => {
      if (data.type === 'closed') { clearTimeout(kill); worker.terminate(); }
    };
    try { post({ type: 'stop' }); } catch { clearTimeout(kill); worker.terminate(); }
  }
  function fail(message: string) { if (!stopped) { stop(); options.onError(message); } }
  function timeout(ms: number) {
    clearTimeout(deadline);
    deadline = window.setTimeout(() => fail('No readable video frames from the detector.'), ms);
  }
  function draw() {
    if (stopped) return;
    raf = requestAnimationFrame(draw);
    const r = latest;
    if (!r || document.hidden || performance.timeOrigin + performance.now() - r.startedAt > 1500) {
      if (beenDrawn) { ctx!.clearRect(0, 0, canvas.width, canvas.height); beenDrawn = false; }
      return;
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr);
    if (!w || !h || (drawn === r && w === canvas.width && h === canvas.height && beenDrawn)) return;
    if (w !== canvas.width || h !== canvas.height) { canvas.width = w; canvas.height = h; }
    drawn = r; beenDrawn = true;
    const fit = getComputedStyle(video).objectFit;
    const scale = fit === 'cover' ? Math.max(w / r.width, h / r.height) : Math.min(w / r.width, h / r.height);
    const vw = fit === 'fill' ? w : r.width * scale, vh = fit === 'fill' ? h : r.height * scale, ox = (w - vw) / 2, oy = (h - vh) / 2;
    ctx!.clearRect(0, 0, w, h); ctx!.lineWidth = 1.5 * dpr;
    if (options.countLine) {
      ctx!.strokeStyle = '#facc15'; ctx!.setLineDash([8 * dpr, 5 * dpr]); ctx!.beginPath();
      ctx!.moveTo(ox, oy + vh * COUNT_LINE); ctx!.lineTo(ox + vw, oy + vh * COUNT_LINE); ctx!.stroke(); ctx!.setLineDash([]);
    }
    ctx!.font = `${10 * dpr}px sans-serif`;
    for (const b of r.boxes) {
      const x = ox + b.x * vw, y = oy + b.y * vh;
      ctx!.strokeStyle = '#22d3ee'; ctx!.strokeRect(x, y, b.w * vw, b.h * vh);
      const caption = b.paint && b.paint !== 'Unknown' ? `${b.paint} ${b.label}` : b.label;
      if (ctx!.measureText(caption).width < b.w * vw) {
        ctx!.fillStyle = '#08151a'; ctx!.fillRect(x, y - 11 * dpr, ctx!.measureText(caption).width + 3 * dpr, 11 * dpr);
        ctx!.fillStyle = '#cffafe'; ctx!.fillText(caption, x + dpr, y - dpr);
      }
    }
  }
  function frameCallback() {
    if (stopped) return;
    callback = video.requestVideoFrameCallback(frameCallback);
    if (workerBusy || document.hidden || video.readyState < 2) return;
    let frame: VideoFrame | undefined;
    try {
      frame = new VideoFrame(video, { timestamp: Math.round(video.currentTime * 1e6) });
      post({ type: 'frame', frame }, [frame]); workerBusy = true;
    } catch { frame?.close(); fail('This video does not allow frame access.'); }
  }
  async function attach(workerProcessor: boolean) {
    if (options.source === 'webcam') {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Webcam capture needs HTTPS or localhost.');
      clearTimeout(deadline); // A user may take time to answer the permission prompt.
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      if (stopped) { stream.getTracks().forEach(t => t.stop()); return; }
      owned = stream; video.srcObject = stream; video.muted = true; video.playsInline = true; await video.play();
    } else if (video.srcObject instanceof MediaStream) {
      // captureStream() can return the original tracks for a MediaStream-backed
      // player. Only the analysis clone belongs to this controller.
      const original = video.srcObject.getVideoTracks()[0];
      if (original) owned = new MediaStream([original.clone()]);
    } else {
      const capture = (video as HTMLVideoElement & { captureStream?: () => MediaStream }).captureStream;
      // An HTML video may still be readable through WebCodecs without captureStream().
      if (capture) try { owned = capture.call(video); } catch { /* Try the presented video frame instead. */ }
    }
    if (stopped) return;
    const track = owned?.getVideoTracks()[0];
    const Processor = (globalThis as typeof globalThis & { MediaStreamTrackProcessor?: Processor }).MediaStreamTrackProcessor;
    if (Processor && track) {
      const { readable } = new Processor({ track, maxBufferSize: 1 });
      post({ type: 'stream', stream: readable }, [readable]);
    } else if (track && workerProcessor) {
      // Standards-based implementations expose the processor only in a dedicated worker.
      const clone = track.clone();
      try { post({ type: 'track', track: clone }, [clone as unknown as Transferable]); }
      catch { clone.stop(); frameCallback(); }
    } else if (typeof VideoFrame === 'function' && typeof video.requestVideoFrameCallback === 'function') frameCallback();
    else throw new Error('This browser does not support video frame capture.');
    visibility(); draw();
  }
  worker.onmessage = ({ data }: MessageEvent<VideoReply>) => {
    if (stopped) return;
    if (data.type === 'ready') void attach(data.trackProcessor).catch(e => fail(e instanceof Error ? e.message : 'Camera access failed.'));
    else if (data.type === 'error') fail(data.message);
    else if (data.type === 'result') {
      workerBusy = false; timeout(12_000); latest = data.reading; options.onReading(data.reading);
    }
  };
  worker.onerror = () => fail('Video worker could not run.');
  worker.onmessageerror = () => fail('Video worker communication failed.');
  signal.addEventListener('abort', stop, { once: true });
  document.addEventListener('visibilitychange', visibility);
  timeout(45_000);
  try { post({ type: 'init', model: options.model, confidence }); } catch { stop(); throw new Error('Could not initialize video analysis.'); }
  return stop;
}
