import * as ort from 'onnxruntime-web/wasm';
import { estimatePaint, vehicleBoxes, VISION_ASSETS, type Vehicle } from './vehicle-vision';

export type VisionRequest = { type: 'prepare' } | { type: 'analyze'; width: number; height: number; rgba: Uint8ClampedArray };
export type VisionReply = { type: 'ready' } | { type: 'result'; vehicles: Vehicle[] } | { type: 'error'; message: string };

const scope = self as unknown as {
  location: Location;
  onmessage: ((event: MessageEvent<VisionRequest>) => void) | null;
  postMessage(value: VisionReply): void;
};
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = new URL(VISION_ASSETS, scope.location.origin).href;

let session: Promise<ort.InferenceSession> | undefined;
const model = () => session ??= ort.InferenceSession.create(
  new URL(`${VISION_ASSETS}ssd-mobilenet-v1-int8.onnx`, scope.location.origin).href,
  { executionProviders: ['wasm'], graphOptimizationLevel: 'all' },
);

scope.onmessage = async ({ data }) => {
  try {
    const detector = await model();
    if (data.type === 'prepare') {
      scope.postMessage({ type: 'ready' });
      return;
    }
    const { width, height, rgba } = data;
    if (width < 1 || height < 1 || width > 640 || height > 640 || rgba.length !== width * height * 4) {
      throw new Error('Invalid frame');
    }
    const rgb = new Uint8Array(width * height * 3);
    for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
      rgb[j] = rgba[i]; rgb[j + 1] = rgba[i + 1]; rgb[j + 2] = rgba[i + 2];
    }
    const input = new ort.Tensor('uint8', rgb, [1, height, width, 3]);
    try {
      const output = await detector.run({ [detector.inputNames[0]]: input });
      try {
        const vehicles = vehicleBoxes(
          output.detection_classes.data as Float32Array,
          output.detection_scores.data as Float32Array,
          output.detection_boxes.data as Float32Array,
          Number(output.num_detections.data[0]),
        ).map(detection => ({ ...detection, paint: estimatePaint(rgba, width, height, detection.box) }));
        scope.postMessage({ type: 'result', vehicles });
      } finally { for (const tensor of Object.values(output)) tensor.dispose(); }
    } finally { input.dispose(); }
  } catch {
    scope.postMessage({ type: 'error', message: 'Could not run the on-device vehicle detector in this browser.' });
  }
};
