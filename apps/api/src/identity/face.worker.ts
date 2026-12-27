import { type ChildProcess, fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { facesIn, likeness, readPicture, realness, sharpness } from './face.js';
import type { Look } from './own.provider.js';

/**
 * Judging a face takes about a second of work for each photo, so it happens in a process of its own, one job after
 * another. The API keeps answering, even if a strange photo makes the models crash. This file is both sides of that.
 */
type Job = { kind: 'look'; photos: Uint8Array[] } | { kind: 'compare'; selfie: Uint8Array; document: Uint8Array };
type Answer = { id: number; result?: unknown; error?: string };

const FILE = fileURLToPath(import.meta.url);
const CHILD = 'face-worker';
/** Longer than this and a member of staff looks instead. */
const LONGEST_WAIT = 60_000;
const SMALLEST_SIDE = 480;
const SMALLEST_FACE = 100;
const LEAST_SHARP = 15;

export class FaceWorker {
  private worker: ChildProcess | null = null;
  private last = 0;
  private readonly waiting = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();

  look = (photos: Buffer[]) => this.ask<Look[]>({ kind: 'look', photos });
  /** Null when there is no face to compare on one of them. */
  compare = (selfie: Buffer, document: Buffer) => this.ask<number | null>({ kind: 'compare', selfie, document });

  stop() {
    this.worker?.kill('SIGKILL');
  }

  private start(): ChildProcess {
    const worker = fork(FILE, [CHILD], { serialization: 'advanced', execArgv: [] });
    // An idle worker does not keep the API running.
    worker.unref();
    worker.channel?.unref();
    worker.on('message', (message) => {
      const { id, result, error } = message as Answer;
      const asked = this.waiting.get(id);
      if (error === undefined) asked?.resolve(result);
      else asked?.reject(new Error(error));
    });
    const gone = (error: Error) => {
      if (this.worker !== worker) return;
      this.worker = null;
      for (const { reject } of this.waiting.values()) reject(error);
    };
    worker.on('error', gone);
    worker.on('exit', () => gone(new Error('The face check stopped')));
    return worker;
  }

  private async ask<T>(job: Job): Promise<T> {
    this.worker ??= this.start();
    const id = ++this.last;
    let timer: NodeJS.Timeout;
    try {
      return await new Promise<T>((resolve, reject) => {
        this.waiting.set(id, { resolve, reject });
        timer = setTimeout(() => reject(new Error('The face check took too long')), LONGEST_WAIT);
        this.worker!.send({ id, job }, (error) => error && reject(error));
      });
    } finally {
      clearTimeout(timer!);
      this.waiting.delete(id);
    }
  }
}

async function lookAt(photos: Uint8Array[]): Promise<Look[]> {
  const looks: Look[] = [];
  const nothing: Look = { bad: false, faces: 0, yaw: 0, pitch: 0, eyesShut: 0, smile: 0, real: 0, same: 0 };
  let first: Awaited<ReturnType<typeof facesIn>>[number] | undefined;
  for (const photo of photos) {
    const picture = await readPicture(Buffer.from(photo)).catch(() => null);
    if (!picture || Math.min(picture.width, picture.height) < SMALLEST_SIDE) {
      looks.push({ ...nothing, bad: true });
      continue;
    }
    const faces = await facesIn(picture);
    const [face] = faces;
    if (!face) {
      looks.push(nothing);
      continue;
    }
    first ??= face;
    looks.push({
      bad: face.box.width < SMALLEST_FACE || sharpness(picture, face) < LEAST_SHARP,
      faces: faces.length,
      yaw: face.yaw,
      pitch: face.pitch,
      eyesShut: face.eyesShut,
      smile: face.smile,
      real: await realness(picture, face),
      same: likeness(first, face),
    });
  }
  return looks;
}

async function comparePhotos(selfie: Uint8Array, document: Uint8Array): Promise<number | null> {
  const [person] = await facesIn(await readPicture(Buffer.from(selfie)));
  // A PDF cannot be read as a photo; an admin opens it.
  const paper = await readPicture(Buffer.from(document)).catch(() => null);
  if (!person || !paper) return null;
  const onPaper = await facesIn(paper, { small: true });
  return onPaper.length ? Math.max(...onPaper.map((face) => likeness(person, face))) : null;
}

if (process.argv[2] === CHILD && process.argv[1] === FILE) {
  const answer = (message: Answer) => process.send!(message);
  process.on('disconnect', () => process.exit());
  let queue = Promise.resolve();
  process.on('message', (message) => {
    const { id, job } = message as { id: number; job: Job };
    queue = queue.then(async () => {
      try {
        const result = job.kind === 'look' ? await lookAt(job.photos) : await comparePhotos(job.selfie, job.document);
        answer({ id, result });
      } catch (error) {
        answer({ id, error: (error as Error).message });
      }
    });
  });
}
