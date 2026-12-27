import { join } from 'node:path';
import { InferenceSession, Tensor } from 'onnxruntime-node';
import sharp from 'sharp';

/**
 * Looks at faces in photos, on this server. It only measures; what the measurements mean is decided in
 * `own.provider.ts`. Where the models come from and their licences are in models/README.md.
 */

export interface Face {
  /** Of the head, in the photo. */
  box: { x: number; y: number; width: number; height: number };
  /** Degrees. Positive when the person turns to their own left. */
  yaw: number;
  /** Degrees. Positive when the head is lowered. */
  pitch: number;
  /** 0 open to 1 shut, for the eye that is more open. */
  eyesShut: number;
  /** 0 to 1. */
  smile: number;
  /** Compare two with `likeness`. */
  identity: Float32Array;
}

interface Picture {
  data: Buffer;
  width: number;
  height: number;
}
type Point = [x: number, y: number];
interface Found {
  centre: Point;
  size: number;
  /** Radians, of the line between the eyes. */
  roll: number;
  score: number;
}

const MODELS = join(import.meta.dirname, '../../../models');
const LONGEST_SIDE = 1600;
const MOST_PIXELS = 50_000_000;

const loaded = new Map<string, Promise<InferenceSession>>();
function model(name: string): Promise<InferenceSession> {
  let session = loaded.get(name);
  if (!session) {
    // Two threads, so that a check does not hold up every other request.
    session = InferenceSession.create(join(MODELS, `${name}.onnx`), { intraOpNumThreads: 2, logSeverityLevel: 3 });
    loaded.set(name, session);
    session.catch(() => loaded.delete(name));
  }
  return session;
}

async function run(name: string, input: Float32Array, shape: number[]): Promise<Float32Array[]> {
  const session = await model(name);
  const result = await session.run({ [session.inputNames[0]!]: new Tensor('float32', input, shape) });
  return session.outputNames.map((output) => result[output]!.data as Float32Array);
}

/** Throws when the file is not a photo that can be read. */
export async function readPicture(photo: Buffer): Promise<Picture> {
  const { data, info } = await sharp(photo, { limitInputPixels: MOST_PIXELS })
    .rotate()
    .resize(LONGEST_SIDE, LONGEST_SIDE, { fit: 'inside', withoutEnlargement: true })
    .flatten()
    .toColourspace('srgb')
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

/**
 * Cuts a tilted square or rectangle out of the picture. `at` says where in the picture a point of the result comes
 * from. Outside the picture is black. Shrinking takes the average of several points, or fine detail turns into noise.
 */
function cut(picture: Picture, width: number, height: number, at: (x: number, y: number) => Point, most = 4): Float32Array {
  const { data, width: w, height: h } = picture;
  const [a, b] = [at(0, 0), at(1, 0)];
  const each = Math.min(most, Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]))));
  const out = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 3;
      for (let k = 0; k < each * each; k++) {
        const [px, py] = at(x + ((k % each) + 0.5) / each, y + (Math.floor(k / each) + 0.5) / each);
        const [sx, sy] = [px - 0.5, py - 0.5];
        const [x0, y0] = [Math.floor(sx), Math.floor(sy)];
        const [fx, fy] = [sx - x0, sy - y0];
        for (const [cx, cy, share] of [
          [x0, y0, (1 - fx) * (1 - fy)],
          [x0 + 1, y0, fx * (1 - fy)],
          [x0, y0 + 1, (1 - fx) * fy],
          [x0 + 1, y0 + 1, fx * fy],
        ] as const) {
          if (cx < 0 || cy < 0 || cx >= w || cy >= h) continue;
          const i = (cy * w + cx) * 3;
          for (let c = 0; c < 3; c++) out[o + c]! += (data[i + c]! * share) / (each * each);
        }
      }
    }
  }
  return out;
}

const square = (centre: Point, size: number, roll: number, to: number) => {
  const [cos, sin, scale] = [Math.cos(roll), Math.sin(roll), size / to];
  return (x: number, y: number): Point => {
    const [dx, dy] = [(x - to / 2) * scale, (y - to / 2) * scale];
    return [centre[0] + dx * cos - dy * sin, centre[1] + dx * sin + dy * cos];
  };
};

// ── Finding faces ──

const DETECTOR = 128;
/** The middles of the squares the detector gives its answers for: 16 × 16 with 2 each, then 8 × 8 with 6 each. */
const ANCHORS: Point[] = ([[16, 2], [8, 6]] as const).flatMap(([side, each]) =>
  Array.from({ length: side * side * each }, (_, i): Point => {
    const cell = Math.floor(i / each);
    return [((cell % side) + 0.5) / side, (Math.floor(cell / side) + 0.5) / side];
  }),
);
const SURE_ENOUGH = 0.6;

function overlap(a: Found, b: Found): number {
  const side = (i: 0 | 1) =>
    Math.max(0, Math.min(a.centre[i] + a.size / 2, b.centre[i] + b.size / 2) - Math.max(a.centre[i] - a.size / 2, b.centre[i] - b.size / 2));
  const shared = side(0) * side(1);
  return shared / Math.min(a.size, b.size) ** 2;
}

async function findIn(picture: Picture, centre: Point, size: number): Promise<Found[]> {
  const input = cut(picture, DETECTOR, DETECTOR, square(centre, size, 0, DETECTOR), 2).map((v) => v / 127.5 - 1);
  const [boxes, scores] = await run('face_detector', input, [1, DETECTOR, DETECTOR, 3]);
  const place = (i: number, at: number): Point => [
    centre[0] + (boxes![i * 16 + at]! / DETECTOR + ANCHORS[i]![0] - 0.5) * size,
    centre[1] + (boxes![i * 16 + at + 1]! / DETECTOR + ANCHORS[i]![1] - 0.5) * size,
  ];
  return ANCHORS.flatMap((_, i) => {
    const score = 1 / (1 + Math.exp(-scores![i]!));
    if (score < SURE_ENOUGH) return [];
    const [right, left] = [place(i, 4), place(i, 6)];
    return {
      score,
      centre: place(i, 0),
      size: (Math.max(boxes![i * 16 + 2]!, boxes![i * 16 + 3]!) / DETECTOR) * size,
      roll: Math.atan2(left[1] - right[1], left[0] - right[0]),
    };
  });
}

/** Biggest first. `small` also looks closely at parts of the picture, for the little photo on an ID card. */
async function findFaces(picture: Picture, small: boolean): Promise<Found[]> {
  const { width, height } = picture;
  const middle: Point = [width / 2, height / 2];
  const all = await findIn(picture, middle, Math.max(width, height));
  // A face that fills the whole photo is too big to be seen, so look again from further away.
  if (!all.length) all.push(...(await findIn(picture, middle, Math.max(width, height) * 1.8)));
  if (small) {
    for (const part of [1 / 2, 1 / 4]) {
      const size = Math.max(width, height) * part;
      for (let y = size / 2; y < height + size / 4; y += size / 2) {
        for (let x = size / 2; x < width + size / 4; x += size / 2) all.push(...(await findIn(picture, [x, y], size)));
      }
    }
  }
  const kept: Found[] = [];
  for (const face of all.sort((a, b) => b.score - a.score)) {
    if (!kept.some((k) => overlap(k, face) > 0.3)) kept.push(face);
  }
  return kept.sort((a, b) => b.size - a.size);
}

// ── Measuring one face ──

const MESH = 256;
/** The 146 of the 478 points of a face that say what its expression is. The order matters. */
// prettier-ignore
const EXPRESSION_POINTS = [
  0, 1, 4, 5, 6, 7, 8, 10, 13, 14, 17, 21, 33, 37, 39, 40, 46, 52, 53, 54, 55, 58, 61, 63,
  65, 66, 67, 70, 78, 80, 81, 82, 84, 87, 88, 91, 93, 95, 103, 105, 107, 109, 127, 132, 133, 136, 144, 145,
  146, 148, 149, 150, 152, 153, 154, 155, 157, 158, 159, 160, 161, 162, 163, 168, 172, 173, 176, 178, 181, 185, 191, 195,
  197, 234, 246, 249, 251, 263, 267, 269, 270, 276, 282, 283, 284, 285, 288, 291, 293, 295, 296, 297, 300, 308, 310, 311,
  312, 314, 317, 318, 321, 323, 324, 332, 334, 336, 338, 356, 361, 362, 365, 373, 374, 375, 377, 378, 379, 380, 381, 382,
  384, 385, 386, 387, 388, 389, 390, 397, 398, 400, 402, 405, 409, 415, 454, 466, 468, 469, 470, 471, 472, 473, 474, 475,
  476, 477,
];
const EXPRESSION = { eyeBlinkLeft: 9, eyeBlinkRight: 10, mouthSmileLeft: 44, mouthSmileRight: 45 };
/** Where the eyes, the tip of the nose and the corners of the mouth must be for the identity model. */
const IDENTITY = 112;
const IDENTITY_PLACES: Point[] = [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]];
const degrees = (radians: number) => (radians * 180) / Math.PI;

/** The turn, size and shift that best put `to` onto `from`. */
function fit(from: Point[], to: Point[]) {
  const middle = (points: Point[]): Point => [0, 1].map((i) => points.reduce((sum, p) => sum + p[i]!, 0) / points.length) as Point;
  const [f, t] = [middle(from), middle(to)];
  let [along, across, spread] = [0, 0, 0];
  to.forEach(([x, y], i) => {
    const [tx, ty, fx, fy] = [x - t[0], y - t[1], from[i]![0] - f[0], from[i]![1] - f[1]];
    along += tx * fx + ty * fy;
    across += tx * fy - ty * fx;
    spread += tx * tx + ty * ty;
  });
  const [a, b] = [along / spread, across / spread];
  return (x: number, y: number): Point => {
    const [dx, dy] = [x - t[0], y - t[1]];
    return [f[0] + a * dx - b * dy, f[1] + b * dx + a * dy];
  };
}

async function measure(picture: Picture, found: Found): Promise<Face | null> {
  const place = square(found.centre, found.size * 1.5, found.roll, MESH);
  const image = cut(picture, MESH, MESH, place).map((v) => v / 255);
  const [mesh, present] = await run('face_landmarks', image, [1, MESH, MESH, 3]);
  if (present![0]! < 0.5) return null;
  // In the square, where the eyes are level, so a tilted head does not count as a movement.
  const level = (i: number) => [mesh![i * 3]!, mesh![i * 3 + 1]!, mesh![i * 3 + 2]!] as const;
  const point = (i: number): Point => place(mesh![i * 3]!, mesh![i * 3 + 1]!);
  const [rightCheek, leftCheek, forehead, chin] = [level(234), level(454), level(10), level(152)];

  const [expression] = await run('face_blendshapes', Float32Array.from(EXPRESSION_POINTS.flatMap(point)), [1, EXPRESSION_POINTS.length, 2]);
  const between = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const marks = [between(point(33), point(133)), between(point(362), point(263)), point(1), point(61), point(291)];
  const aligned = cut(picture, IDENTITY, IDENTITY, fit(marks, IDENTITY_PLACES));
  const [identity] = await run('face_identity', byColour(aligned, [0, 1, 2]), [1, 3, IDENTITY, IDENTITY]);

  const outline = Array.from({ length: 468 }, (_, i) => point(i));
  const [xs, ys] = [outline.map((p) => p[0]), outline.map((p) => p[1])];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return {
    box: { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y },
    yaw: degrees(Math.atan2(leftCheek[2] - rightCheek[2], leftCheek[0] - rightCheek[0])),
    pitch: degrees(Math.atan2(chin[2] - forehead[2], chin[1] - forehead[1])),
    eyesShut: Math.min(expression![EXPRESSION.eyeBlinkLeft]!, expression![EXPRESSION.eyeBlinkRight]!),
    smile: (expression![EXPRESSION.mouthSmileLeft]! + expression![EXPRESSION.mouthSmileRight]!) / 2,
    identity: identity!.slice(),
  };
}

/** From one pixel after another to one colour after another, in the order given. */
function byColour(pixels: Float32Array, order: number[]): Float32Array {
  const count = pixels.length / 3;
  return Float32Array.from(pixels, (_, i) => pixels[(i % count) * 3 + order[Math.floor(i / count)]!]!);
}

/** Every face that is at least a third as big as the biggest, biggest first. Smaller ones are people in the background. */
export async function facesIn(picture: Picture, { small = false } = {}): Promise<Face[]> {
  const found = await findFaces(picture, small);
  const faces: Face[] = [];
  for (const one of found.filter((f) => small || f.size * 3 >= found[0]!.size)) {
    const face = await measure(picture, one);
    if (face) faces.push(face);
  }
  return faces;
}

/** From -1 to 1. Above about 0.36 the model takes two faces for one person. */
export function likeness(a: Face, b: Face): number {
  let [dot, aa, bb] = [0, 0, 0];
  a.identity.forEach((v, i) => {
    const w = b.identity[i]!;
    dot += v * w;
    aa += v * v;
    bb += w * w;
  });
  return dot / Math.sqrt(aa * bb);
}

/** 0 to 1: how sure the two models are that this is a face, and not a print or a screen showing one. */
export async function realness(picture: Picture, { box }: Face): Promise<number> {
  const size = 80;
  const scores = await Promise.all(
    ([['face_real_near', 2.7], ['face_real_wide', 4]] as const).map(async ([name, wanted]) => {
      const { width: w, height: h } = picture;
      const scale = Math.min((h - 1) / box.height, (w - 1) / box.width, wanted);
      const [cw, ch] = [box.width * scale, box.height * scale];
      // Moved inside the picture where it would stick out, as the models were trained.
      const x = Math.min(Math.max(0, box.x + box.width / 2 - cw / 2), w - cw);
      const y = Math.min(Math.max(0, box.y + box.height / 2 - ch / 2), h - ch);
      const pixels = cut(picture, size, size, (px, py) => [x + (px * cw) / size, y + (py * ch) / size]);
      const [answer] = await run(name, byColour(pixels, [2, 1, 0]), [1, 3, size, size]);
      return answer![1]!;
    }),
  );
  return (scores[0]! + scores[1]!) / 2;
}

export function sharpness(picture: Picture, { box }: Face): number {
  const size = 128;
  const pixels = cut(picture, size, size, (x, y) => [box.x + (x * box.width) / size, box.y + (y * box.height) / size]);
  const grey = (x: number, y: number) => {
    const i = (y * size + x) * 3;
    return 0.3 * pixels[i]! + 0.59 * pixels[i + 1]! + 0.11 * pixels[i + 2]!;
  };
  const edges: number[] = [];
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) edges.push(4 * grey(x, y) - grey(x - 1, y) - grey(x + 1, y) - grey(x, y - 1) - grey(x, y + 1));
  }
  const mean = edges.reduce((sum, e) => sum + e, 0) / edges.length;
  return edges.reduce((sum, e) => sum + (e - mean) ** 2, 0) / edges.length;
}
