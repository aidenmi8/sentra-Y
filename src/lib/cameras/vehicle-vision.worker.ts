import * as ort from 'onnxruntime-web/wasm';
import {
  detectionRegions, estimatePaint, mapTileDetection, mergeVehicleDetections, vehicleBoxes, VISION_ASSETS,
  type Detection, type Vehicle,
} from './vehicle-vision';

export type VisionRequest = { type: 'prepare' } | { type: 'analyze'; width: number; height: number; rgba: Uint8ClampedArray; detail: boolean };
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
    const detections: Detection[] = [];
    for (const region of detectionRegions(width, height, data.detail)) {
      const rgb = new Uint8Array(region.w * region.h * 3);
      for (let y = 0, j = 0; y < region.h; y++) {
        let i = ((region.y + y) * width + region.x) * 4;
        for (let x = 0; x < region.w; x++, i += 4, j += 3) {
          rgb[j] = rgba[i]; rgb[j + 1] = rgba[i + 1]; rgb[j + 2] = rgba[i + 2];
        }
      }
      const input = new ort.Tensor('uint8', rgb, [1, region.h, region.w, 3]);
      try {
        const output = await detector.run({ [detector.inputNames[0]]: input });
        try {
          const boxes = vehicleBoxes(
            output.detection_classes.data as Float32Array,
            output.detection_scores.data as Float32Array,
            output.detection_boxes.data as Float32Array,
            Number(output.num_detections.data[0]),
          );
          for (const found of boxes) {
            const mapped = mapTileDetection(found, region, width, height);
            if (mapped) detections.push(mapped);
          }
        } finally { for (const tensor of Object.values(output)) tensor.dispose(); }
      } finally { input.dispose(); }
    }
    const vehicles = (data.detail ? mergeVehicleDetections(detections) : detections)
      .map(detection => ({ ...detection, paint: estimatePaint(rgba, width, height, detection.box) }));
    scope.postMessage({ type: 'result', vehicles });
  } catch {
    scope.postMessage({ type: 'error', message: 'Could not run the on-device vehicle detector in this browser.' });
  }
};
