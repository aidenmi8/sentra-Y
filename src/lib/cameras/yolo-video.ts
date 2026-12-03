// Compatible local COCO export: yolo export model=yolo11n.pt format=onnx imgsz=640 batch=1 dynamic=False nms=True opset=17
import type { Box, Paint } from './vehicle-vision';

export type VideoBox = Box & { label: string; score: number; paint?: Paint };
export type VideoReading = {
  boxes: VideoBox[]; width: number; height: number; timestamp: number; startedAt: number;
  latencyMs: number; fps: number; dropped: number; backend: string;
};
export type VideoCommand =
  | { type: 'init'; model?: File; confidence: number }
  | { type: 'stream'; stream: ReadableStream<VideoFrame> }
  | { type: 'track'; track: MediaStreamTrack }
  | { type: 'frame'; frame: VideoFrame }
  | { type: 'pause'; paused: boolean }
  | { type: 'stop' };
export type VideoReply = { type: 'ready'; trackProcessor: boolean } | { type: 'closed' }
  | { type: 'result'; reading: VideoReading } | { type: 'error'; message: string };
export type Processor = new (options: { track: MediaStreamTrack; maxBufferSize: number }) => { readable: ReadableStream<VideoFrame> };

const labels = ('person,bicycle,car,motorcycle,airplane,bus,train,truck,boat,traffic light,fire hydrant,stop sign,parking meter,bench,bird,cat,dog,horse,sheep,cow,elephant,bear,zebra,giraffe,backpack,umbrella,handbag,tie,suitcase,frisbee,skis,snowboard,sports ball,kite,baseball bat,baseball glove,skateboard,surfboard,tennis racket,bottle,wine glass,cup,fork,knife,spoon,bowl,banana,apple,sandwich,orange,broccoli,carrot,hot dog,pizza,donut,cake,chair,couch,potted plant,bed,dining table,toilet,tv,laptop,mouse,remote,keyboard,cell phone,microwave,oven,toaster,sink,refrigerator,book,clock,vase,scissors,teddy bear,hair drier,toothbrush').split(',');

export function paddedSize(width: number, height: number, centered: boolean) {
  const scale = 640 / Math.max(width, height);
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  return { w, h, x: centered ? Math.floor((640 - w) / 2) : 0, y: centered ? Math.floor((640 - h) / 2) : 0 };
}

export function decodeSix(data: Float32Array, dims: readonly number[], pad: ReturnType<typeof paddedSize>, confidence = .45) {
  if (dims.length !== 3 || dims[0] !== 1 || dims[2] !== 6 || data.length !== dims[1] * 6)
    throw new Error('Expected [1,N,6] detections. Export a detection model with embedded NMS.');
  const boxes: VideoBox[] = [];
  const unit = (v: number) => Math.min(1, Math.max(0, v));
  for (let i = 0; i < data.length; i += 6) {
    const [left, top, right, bottom, score, id] = data.subarray(i, i + 6);
    if (!(score > 0 && score >= confidence && score <= 1) || !Number.isInteger(id) || id < 0) continue;
    const x = unit((left - pad.x) / pad.w), y = unit((top - pad.y) / pad.h);
    const w = unit((right - pad.x) / pad.w) - x, h = unit((bottom - pad.y) / pad.h) - y;
    if ([left, top, right, bottom].every(Number.isFinite) && w > 0 && h > 0)
      boxes.push({ x, y, w, h, score, label: labels[id] ?? `class ${id}` });
  }
  return boxes;
}
