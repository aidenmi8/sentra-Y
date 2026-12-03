import * as ort from 'onnxruntime-web/webgpu';
import { VISION_ASSETS } from './vehicle-vision';
import { MODEL_FILE } from './yolox';

export async function openDetector(file?: File) {
  const base = new URL(VISION_ASSETS, self.location.origin);
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = base.href;
  const create = async (executionProviders: string[]) => file
    ? ort.InferenceSession.create(new Uint8Array(await file.arrayBuffer()), { executionProviders })
    : ort.InferenceSession.create(new URL(MODEL_FILE, base).href, { executionProviders });
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  let backend = 'WASM', session: ort.InferenceSession;
  if (gpu && await gpu.requestAdapter().catch(() => null)) {
    try { session = await create(['webgpu', 'wasm']); backend = 'WebGPU preferred'; }
    catch { session = await create(['wasm']); }
  } else { session = await create(['wasm']); }
  return {
    get backend() { return backend; },
    get outputName() { return session.outputNames[0]; },
    release: () => session.release(),
    async run(input: ort.Tensor) {
      try { return await session.run({ [session.inputNames[0]]: input }); }
      catch (error) {
        if (backend === 'WASM') throw error;
        await session.release();
        backend = 'WASM';
        session = await create(['wasm']);
        return session.run({ [session.inputNames[0]]: input });
      }
    },
  };
}
