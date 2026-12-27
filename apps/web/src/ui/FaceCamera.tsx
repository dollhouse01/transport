import { useEffect, useRef, useState } from 'react';
import type { LivenessStep } from '@/api/contract';
import type { FaceFinder } from '@/lib/faceFinder';
import { follows, type Face } from '@/lib/liveness';
import { Button } from './kit';

export interface Camera { stream: MediaStream; finder: FaceFinder | null; sound: AudioContext | null; close: () => void }

/** Asks for the camera, then loads what finds the face. Without the second, the person takes the photos by button. */
export async function openCamera(): Promise<Camera> {
  // Browsers only allow sound that starts from a press, so this comes before anything that waits.
  const sound = typeof AudioContext === 'undefined' ? null : new AudioContext();
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } } });
  } catch (e) {
    void sound?.close();
    throw e;
  }
  // The preview is one file, so it has nowhere to load the face finder from.
  const finder = import.meta.env.MODE === 'preview' ? null : await import('@/lib/faceFinder').then((m) => m.faceFinder()).catch(() => null);
  return { stream, finder, sound, close: () => { stream.getTracks().forEach((t) => t.stop()); finder?.close(); void sound?.close(); } };
}

function chime(sound: AudioContext | null) {
  if (!sound) return;
  const tone = sound.createOscillator(), volume = sound.createGain();
  tone.frequency.value = 880;
  volume.gain.setValueAtTime(0.2, sound.currentTime);
  volume.gain.exponentialRampToValueAtTime(0.001, sound.currentTime + 0.25);
  tone.connect(volume).connect(sound.destination);
  tone.start();
  tone.stop(sound.currentTime + 0.25);
}

/** The part of the picture that the oval shows, never mirrored, and at least 480 across where the camera has that many. */
function snap(video: HTMLVideoElement, canvas: HTMLCanvasElement) {
  const { videoWidth: w, videoHeight: h } = video;
  const width = Math.min(w, Math.max(480, Math.round(h * 0.75)));
  canvas.width = width;
  canvas.height = Math.min(h, Math.round(width / 0.75));
  canvas.getContext('2d', { willReadFrequently: true })!.drawImage(video, (w - width) / 2, (h - canvas.height) / 2, width, canvas.height, 0, 0, width, canvas.height);
}

const READ_FIRST_MS = 1200, BETWEEN_LOOKS_MS = 90, LOOKS = 3, HELP_AFTER_MS = 12000;

export function FaceCamera({ camera, step, onPhoto }: { camera: Camera; step: LivenessStep; onPhoto: (photo: Blob) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [canvas] = useState(() => document.createElement('canvas'));
  const rest = useRef<Face>(undefined);
  const [hint, setHint] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const [count, setCount] = useState(0);
  const send = useRef(onPhoto);
  useEffect(() => { send.current = onPhoto; });

  useEffect(() => { const v = video.current!; v.srcObject = camera.stream; void v.play().catch(() => {}); }, [camera]);

  useEffect(() => {
    let live = true, held = 0, timer: ReturnType<typeof setTimeout>;
    setHint(null);
    setSlow(false);
    const help = setTimeout(() => setSlow(true), HELP_AFTER_MS);
    const look = () => {
      if (!live) return;
      const v = video.current;
      if (camera.finder && v && v.readyState >= 2) {
        snap(v, canvas);
        const faces = camera.finder.find(canvas);
        const seen = follows(step, faces, rest.current);
        setHint(seen.hint);
        held = seen.ok ? held + 1 : 0;
        if (held >= LOOKS) {
          if (step === 'look_straight') rest.current = faces[0];
          live = false;
          take();
          return;
        }
      }
      timer = setTimeout(look, BETWEEN_LOOKS_MS);
    };
    const take = () => { chime(camera.sound); canvas.toBlob((b) => { if (b) send.current(b); }, 'image/jpeg', 0.9); };
    if (count === 0) timer = setTimeout(look, READ_FIRST_MS);
    return () => { live = false; clearTimeout(timer); clearTimeout(help); };
  }, [step, camera, canvas, count === 0]);

  // By hand there are three seconds to make the movement, and the server judges what the photo shows.
  useEffect(() => {
    if (!count) return;
    const t = setTimeout(() => {
      if (count > 1) { setCount(count - 1); return; }
      snap(video.current!, canvas);
      chime(camera.sound);
      canvas.toBlob((b) => { setCount(0); if (b) send.current(b); }, 'image/jpeg', 0.9);
    }, 1000);
    return () => clearTimeout(t);
  }, [count, canvas, camera]);

  return (
    <div className="facecam">
      <div className="oval"><video ref={video} muted playsInline aria-label="You, as in a mirror" />{count ? <b>{count}</b> : null}</div>
      <p aria-live="polite">{hint}</p>
      {!camera.finder || slow ? <Button kind="plain" icon="camera" disabled={count > 0} onClick={() => setCount(3)}>Take the photo in 3 seconds</Button> : null}
    </div>
  );
}
