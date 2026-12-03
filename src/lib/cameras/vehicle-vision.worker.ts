import * as ort from 'onnxruntime-web/webgpu';
import {
  createFramePaintReader, detectionRegions, mapTileDetection, mergeVehicleDetections,
  type Detection, type Vehicle,
} from './vehicle-vision';
import { decodeYolox, letterbox } from './yolox';
import { openDetector } from './yolo-session';

export type VisionRequest = { type: 'prepare' } | { type: 'analyze'; width: number; height: number; rgba: Uint8ClampedArray; detail: boolean };
export type VisionReply = { type: 'ready' } | { type: 'result'; vehicles: Vehicle[] } | { type: 'error'; message: string };

const scope = self as unknown as {
  location: Location;
  onmessage: ((event: MessageEvent<VisionRequest>) => void) | null;
  postMessage(value: VisionReply): void;
};
let session: ReturnType<typeof openDetector> | undefined;

scope.onmessage = async ({ data }) => {
  try {
    const detector = await (session ??= openDetector());
    if (data.type === 'prepare') {
      scope.postMessage({ type: 'ready' });
      return;
    }
    const { width, height, rgba } = data;
    if (width < 1 || height < 1 || width > 1280 || height > 1280 || rgba.length !== width * height * 4) {
      throw new Error('Invalid frame');
    }
    const detections: Detection[] = [];
    for (const region of detectionRegions(width, height, data.detail)) {
      const input = new ort.Tensor('float32', letterbox(rgba, width, region), [1,3,640,640]);
      try {
        const output = await detector.run(input);
        try {
          const boxes = decodeYolox(output[detector.outputName].data as Float32Array, region.w, region.h);
          for (const found of boxes) {
            const mapped = mapTileDetection(found, region, width, height);
            if (mapped) detections.push(mapped);
          }
        } finally { for (const tensor of Object.values(output)) tensor.dispose(); }
      } finally { input.dispose(); }
    }
    const readPaint = createFramePaintReader(rgba, width, height);
    const vehicles = mergeVehicleDetections(detections)
      .map(detection => ({ ...detection, paint: readPaint(detection.box) }));
    scope.postMessage({ type: 'result', vehicles });
  } catch {
    scope.postMessage({ type: 'error', message: 'Could not run the on-device vehicle detector in this browser.' });
  }
};
