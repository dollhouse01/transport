import type { LivenessCheck, LivenessFailure, LivenessStep, PublicConfig } from '@/api/contract';

/** What to tell the person. Left and right are their own, which is also how the mirrored picture shows them. */
export const STEPS: Record<LivenessStep, { title: string; detail: string }> = {
  look_straight: { title: 'Look straight ahead', detail: 'Eyes open, no smile yet.' },
  turn_left: { title: 'Turn your head to the left', detail: 'Slowly, and hold it there.' },
  turn_right: { title: 'Turn your head to the right', detail: 'Slowly, and hold it there.' },
  blink: { title: 'Close your eyes', detail: 'Keep them closed until you hear the sound.' },
  smile: { title: 'Smile', detail: 'A big smile, showing your teeth.' },
  nod: { title: 'Lower your chin', detail: 'Hold it there.' },
};

const FAILURES: Record<LivenessFailure, string> = {
  not_live: 'We couldn’t confirm a live person in front of the camera. Use your own face, not a photo or a screen.',
  steps_not_followed: 'The photos didn’t match the movements. Follow each one and hold it until you hear the sound.',
  no_face: 'We couldn’t see your face clearly. Face a light, and take off your cap or sunglasses.',
  several_faces: 'More than one face was in view. Try again where you are alone.',
  bad_photo: 'The photos were too dark or blurred. Try again in better light and keep still.',
  different_people: 'The photos didn’t all look like the same person. Try again alone, in better light.',
};
export function failureText(c: Pick<LivenessCheck, 'status' | 'failure'>) {
  if (c.status === 'expired') return 'The check ran out of time. It must be finished within 5 minutes.';
  return c.failure ? FAILURES[c.failure] : 'The check didn’t work. Try again.';
}

/** How this person may give their selfie here: in front of the camera, as an ordinary photo, or only in the app. */
export function selfieBy(config: Pick<PublicConfig, 'livenessRequired' | 'webLiveness'>, who: 'passenger' | 'driver'): 'camera' | 'photo' | 'app' {
  if (config.webLiveness === 'everyone' || (config.webLiveness === 'passengers' && who === 'passenger')) return 'camera';
  return config.livenessRequired ? 'app' : 'photo';
}

/** One face in a picture that is not mirrored. */
export interface Face {
  /** Degrees. Positive when the person turns to their own left. */
  yaw: number;
  /** Degrees. Positive when the head is lowered. */
  pitch: number;
  /** The face's share of the picture's width. */
  size: number;
  /** 0 open to 1 shut, for the eye that is more open. */
  eyesShut: number;
  /** 0 to 1. */
  smile: number;
}

const degrees = (radians: number) => (radians * 180) / Math.PI;
/** Where a head points, from MediaPipe's 4 by 4 matrix (column by column; x to the right of the picture, y up, z to the camera). */
export const headAngles = (m: ArrayLike<number>) => ({ yaw: degrees(Math.atan2(m[8], m[10])), pitch: degrees(Math.atan2(-m[9], Math.hypot(m[8], m[10]))) });

/**
 * Whether the person is doing the step. It only decides when to take the photo. Whether the check passes is the server's
 * answer, so this asks for a little more than the server does (API.md, "What a photo needs"). `rest` is how they looked in
 * the first photo.
 */
export function follows(step: LivenessStep, faces: Face[], rest?: Face): { ok: boolean; hint: string | null } {
  const no = (hint: string | null = null) => ({ ok: false, hint });
  const yes = { ok: true, hint: null };
  const [f] = faces;
  if (!f) return no('Put your face inside the oval.');
  if (faces.length > 1) return no('Only your face should be in view.');
  if (f.size < 0.28) return no('Move closer.');
  if (f.size > 0.85) return no('Move back a little.');
  switch (step) {
    case 'look_straight':
      if (Math.abs(f.yaw) > 12 || Math.abs(f.pitch) > 20) return no('Look straight at the camera.');
      if (f.eyesShut > 0.35) return no('Open your eyes.');
      return f.smile > 0.35 ? no('Relax your face, no smile yet.') : yes;
    case 'turn_left':
    case 'turn_right': {
      const turned = (f.yaw - (rest?.yaw ?? 0)) * (step === 'turn_left' ? 1 : -1);
      if (turned > 45) return no('A little less.');
      return turned >= 22 ? yes : no(turned <= -12 ? 'Turn the other way.' : turned > 8 ? 'A little more.' : null);
    }
    case 'nod': {
      const lowered = f.pitch - (rest?.pitch ?? 0);
      if (lowered > 40) return no('A little less.');
      return lowered >= 14 ? yes : no(lowered > 5 ? 'A little lower.' : null);
    }
    case 'blink':
      return Math.abs(f.yaw) > 20 ? no('Face the camera.') : f.eyesShut >= Math.max(0.5, (rest?.eyesShut ?? 0) + 0.25) ? yes : no();
    case 'smile':
      return f.smile >= Math.max(0.55, (rest?.smile ?? 0) + 0.25) ? yes : no(f.smile > 0.2 ? 'A bigger smile.' : null);
  }
}
