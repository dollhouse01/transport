import { FaceLandmarker } from '@mediapipe/tasks-vision';
import { headAngles, type Face } from './liveness';

// Written out like this, Vite puts the files beside the site's own.
const LOADER = new URL('../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.js', import.meta.url).href;
const BINARY = new URL('../../node_modules/@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm', import.meta.url).href;
const MODEL = new URL('../assets/face_landmarker.task', import.meta.url).href;

/**
 * Finds faces in the browser, to know when to take a photo. All of it is served from this site and nothing is sent anywhere.
 * Keep @mediapipe/tasks-vision at 0.10.21: newer versions report their use to Google (seen in 1.5.0).
 */
export async function faceFinder() {
  const task = await FaceLandmarker.createFromOptions({ wasmLoaderPath: LOADER, wasmBinaryPath: BINARY }, {
    baseOptions: { modelAssetPath: MODEL }, runningMode: 'VIDEO', numFaces: 2, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true,
  });
  return {
    find(picture: HTMLCanvasElement): Face[] {
      const seen = task.detectForVideo(picture, performance.now());
      return seen.faceLandmarks.map((points, i) => {
        const shape = (name: string) => seen.faceBlendshapes[i]?.categories.find((c) => c.categoryName === name)?.score ?? 0;
        const across = points.map((p) => p.x);
        return {
          ...headAngles(seen.facialTransformationMatrixes[i].data), size: Math.max(...across) - Math.min(...across),
          eyesShut: Math.min(shape('eyeBlinkLeft'), shape('eyeBlinkRight')), smile: (shape('mouthSmileLeft') + shape('mouthSmileRight')) / 2,
        };
      });
    },
    close: () => task.close(),
  };
}
export type FaceFinder = Awaited<ReturnType<typeof faceFinder>>;
