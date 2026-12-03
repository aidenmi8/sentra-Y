# Camera detection and counting

**Analyze** runs one full view plus four overlapping detail crops on eligible frames, suppresses duplicate boxes, and estimates car paint from agreeing body regions. **Watch 30s** uses one full-frame pass on live video. The in-frame count is occupancy; the separate arrows count observed vehicle centers crossing the horizontal line up or down. Snapshots never contribute passages. A temporary match is discarded on gaps or ambiguous neighbors. This is not a count of all traffic through the interchange.

The paint legend counts only cars, not every vehicle in the frame. Both Analyze and Watch sample the provider image or video before Sentra draws boxes, labels or controls. A blue estimate needs agreement from two body regions; the windshield alone is not enough. A consistent cool cast across the frame's shadows can support a black or gray estimate when bright neutral references are present. Otherwise ambiguous paint stays **Unknown**.

The default weights are the [OpenCV Zoo YOLOX-S detector](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/object_detection_yolox), not an Ultralytics export. Its input is top-left-padded RGB in the 0-255 range; its raw output needs decoding and duplicate suppression. The build verifies the 35,858,002-byte artifact against its pinned SHA-256. The browser loads it on demand. YOLO classes do **not** predict paint or make/model. Shadows, glass, distant cars and compressed stills limit what we can infer; the optional make/model provider is separate.

## Live pipeline

- A dedicated worker owns inference. It prefers [ONNX Runtime WebGPU](https://onnxruntime.ai/docs/tutorials/web/ep-webgpu.html), with a WASM retry at initialization or inference. The reported GPU label is a preference, not a claim that every graph operation ran on the GPU.
- When supported, a [track processor](https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrackProcessor) transfers the readable frame stream to the worker, or the worker processes a transferred track. Otherwise the controller transfers one presented video frame at a time. It never opens a webcam to substitute for a traffic feed.
- Live video stays visible. A worker-owned canvas resizes the frame and reads pixels into a reusable NCHW buffer. The frame is closed immediately after drawing. Transfer is not a promise of end-to-end zero-copy: pixel readback, tensor upload and inference take time. Only boxes, paint estimates, timing and counters come back. The overlay follows video aspect ratio and clears stale boxes.
- Hover over **On-device** during live Watch for processing latency, result rate and frames explicitly dropped by the worker. This does not measure provider delay, camera exposure latency, or frames dropped by the browser before the worker.
- [Ultralytics' counting guide](https://docs.ultralytics.com/guides/object-counting/) separates detections from line/region crossings. Sentra uses conservative short-lived associations, not the Python tracker or a persistent identity system. A future **people-in-frame** count can use a compatible person-class model without adding person tracking.

## Optional local model and webcam

Export a COCO detection model you are entitled to use; [Ultralytics export guide](https://docs.ultralytics.com/modes/export/):

```sh
yolo export model=yolo11n.pt format=onnx imgsz=640 batch=1 dynamic=False nms=True opset=17
```

Call `startYoloVideo` from `src/lib/cameras/useYoloVideo.ts` after an explicit user action, with `source: 'webcam'`, a video element, a transparent overlay canvas, an AbortSignal, a local model File, and onReading/onError callbacks. It requests video only on localhost or HTTPS. Abort or invoke the returned disposer to stop. With `source: 'playback'`, supply an already playing video; stopping analysis leaves that playback alone.

The optional model contract is one float32 input [1,3,640,640], centered letterbox, RGB 0-1, and float32 output [1,N,6] in padded input pixels (xyxy, confidence, zero-based COCO class). Threshold is configurable, default 0.45. Raw YOLO heads are rejected. The built-in traffic detector has its own preprocessing, decoder and threshold. No Ultralytics weights are redistributed.

## Repeatable checks

```sh
npm run vision:assets
node --experimental-strip-types scripts/check-traffic-frame.mjs local-frame.jpg
# Optional screenshot crop: left,top,width,height in original screenshot pixels.
node --experimental-strip-types scripts/check-traffic-frame.mjs screenshot.png 199,130,865,692
npm run test:cameras
```

On the two supplied Miami screenshots the detailed scan detected four vehicles in each; it recovered the foreground red car on I-95. These were annotated screenshots, not clean source frames or labeled ground truth. The fast full-frame pass detected two on the I-395 sample. More detections on two images do not establish overall accuracy; compare missed and false detections on labeled raw daylight, night, and congested footage before treating counts as traffic statistics.

Local Chromium performance check (December 3, 2026): production worker bundles, 640x512 bridge image replayed through a 20 fps canvas capture stream, single client. Of 25 GPU-preferred results, the 24 warm observations had 35 ms median and 38 ms p95 worker time. Forced WASM returned around 1.4 fps (707-711 ms warm). Detailed GPU snapshots on the same replay image took 193 and 196 ms warm and found four vehicles. The worker timer starts on frame acceptance, not sensor exposure. Stopping the controller cleared the overlay and left the underlying playback track live. A simulated webcam and a fixed-output six-column ONNX fixture verified the optional input contract and device cleanup, not a physical webcam or a third-party model's detection accuracy.
