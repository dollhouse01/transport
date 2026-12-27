import { useEffect, useRef, useState } from 'react';
import { AppError } from '@/api/client';
import type { LivenessCheck, LivenessStep } from '@/api/contract';
import { failureText, STEPS } from '@/lib/liveness';
import { api, demo } from '@/state/session';
import { useAction } from '@/state/useAction';
import { FaceCamera, openCamera, type Camera } from './FaceCamera';
import { Icon } from './Icon';
import { Button, Dialog, Loading, Notice, Problem, Tick } from './kit';

const TEST = 'This is a test check. No faces are being checked yet, so the result doesn’t show that anyone is real.';
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Sending the same photos again is safe: the server answers with its first result. */
async function sendPhotos(check: LivenessCheck, photos: Blob[]) {
  let c = await api.sendLiveness(check.id, photos);
  for (let i = 0; c.status === 'checking' && i < 45; i++) {
    await pause(2000);
    c = await api.liveness(check.id);
  }
  if (c.status === 'checking') throw new AppError('NETWORK', 'The check is taking longer than usual. Try again in a moment.');
  return c;
}

/** The selfie for an identity check, taken in a guided check in front of the camera. */
export function FaceCheckField({ value, onChange, error }: { value?: string; onChange: (selfieFileId: string) => void; error?: boolean }) {
  const [open, setOpen] = useState(false);
  const [test, setTest] = useState(false);
  return (
    <div className="stack">
      <button type="button" className={`file ${value ? 'done' : ''} ${error && !value ? 'bad' : ''}`} onClick={() => setOpen(true)}>
        <Icon name={value ? 'check' : 'user'} /><span><b>Face check</b><small>{value ? 'Done. Press to do it again.' : 'A few quick movements in front of your camera'}</small></span>
      </button>
      {value && test ? <Notice tone="wait">{TEST}</Notice> : null}
      <Dialog open={open} onClose={() => setOpen(false)} title="Face check" keepOpen>
        <FaceCheck close={() => setOpen(false)} onDone={(c) => { setTest(c.test); onChange(c.selfieFileId!); }} />
      </Dialog>
    </div>
  );
}

const cameraProblem = (e: unknown) => {
  const name = e instanceof DOMException ? e.name : '';
  if (name === 'NotAllowedError') return 'Your browser isn’t letting this site use the camera. Allow it in the browser’s site settings, then try again.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'We couldn’t find a camera here. Try on your phone.';
  return 'The camera didn’t open. Close other apps that use it, then try again.';
};

function FaceCheck({ close, onDone }: { close: () => void; onDone: (c: LivenessCheck) => void }) {
  const [agreed, setAgreed] = useState(false);
  const [asked, setAsked] = useState(false);
  const [run, setRun] = useState<{ check: LivenessCheck; camera: Camera | null } | null>(null);
  const [photos, setPhotos] = useState<Blob[]>([]);
  const camera = useRef<Camera>(null);
  const gone = useRef(false);
  const shut = () => { camera.current?.close(); camera.current = null; };
  useEffect(() => { gone.current = false; return () => { gone.current = true; shut(); }; }, []);

  const sending = useAction((all: Blob[]) => sendPhotos(run!.check, all), (c) => { if (c.selfieFileId) onDone(c); });
  // The camera comes first, because the server gives five minutes from the start of the check.
  const start = useAction(async () => {
    shut();
    const opened = await openCamera().catch((e: unknown) => { if (demo) return null; throw new AppError('VALIDATION_FAILED', cameraProblem(e)); });
    if (gone.current) { opened?.close(); return null; }
    camera.current = opened;
    try { return { check: await api.startLiveness(), camera: opened }; } catch (e) { shut(); throw e; }
  }, (r) => { if (r) { setPhotos([]); sending.reset(); setRun(r); } });

  const onPhoto = (photo: Blob) => {
    const all = [...photos, photo];
    setPhotos(all);
    if (all.length === run!.check.steps.length) { shut(); sending.mutate(all); }
  };
  const begin = () => { setAsked(true); if (agreed) start.mutate(); };
  const step = run?.check.steps[photos.length];
  const result = sending.data;
  const lost = sending.error instanceof AppError && ['NETWORK', 'INTERNAL'].includes(sending.error.code);
  const test = run?.check.test ? <Notice tone="wait">{TEST}</Notice> : null;

  if (start.isPending) return <><Loading /><p className="centre">Opening the camera. The first time, this loads about 7 MB.</p></>;
  if (!run) return (
    <>
      <p>Your camera opens and asks you to make a few movements, such as turning your head or smiling. It takes a photo of each one, in about a minute.</p>
      <ul className="ticks"><li>Find a bright place, with the light on your face</li><li>Take off your cap, mask or sunglasses</li><li>Make sure nobody else is in view</li></ul>
      <Tick checked={agreed} onChange={setAgreed} error={asked && !agreed ? 'We need your agreement to do this check.' : null}>I agree to Ride2Geda taking photos of my face, checking that they show a live person, and comparing them with my ID.</Tick>
      <p className="muted">Ride2Geda deletes the photos after 30 days, except the selfie, which stays with your identity check.</p>
      <Problem of={start.error} /><Button wide icon="camera" onClick={begin}>{start.error ? 'Try again' : 'Start'}</Button>
    </>
  );
  if (step) return (
    <>
      <div className="facesteps" role="img" aria-label={`Step ${photos.length + 1} of ${run.check.steps.length}`}>{run.check.steps.map((s, i) => <i key={s} className={i < photos.length ? 'past' : i === photos.length ? 'now' : ''} />)}</div>
      <div className="centre" aria-live="assertive"><h3>{STEPS[step].title}</h3><p>{STEPS[step].detail}</p></div>
      {run.camera ? <FaceCamera camera={run.camera} step={step} onPhoto={onPhoto} /> : <NoCamera step={step} onPhoto={onPhoto} />}
      {test}
    </>
  );
  if (result?.selfieFileId) return (
    <>
      <div className="outcome"><Icon name="check" size={34} /></div>
      <div className="centre"><h3>{result.status === 'unavailable' ? 'Photos sent' : result.test ? 'Test check finished' : 'Face check passed'}</h3>
        <p>{result.status === 'unavailable' ? 'The automatic check wasn’t sure. You can go on, and our team will look at your photos.' : 'Now finish the form and send it for review.'}</p></div>
      {test}<Button wide onClick={close}>Continue</Button>
    </>
  );
  if (result) return (
    <>
      <Notice tone="bad" title="That didn’t work">{failureText(result)}</Notice>
      {result.triesLeft > 0 ? <p className="muted">{result.triesLeft} {result.triesLeft === 1 ? 'try' : 'tries'} left today</p> : <p>You have used all your tries for now. Try again in 24 hours, or write to us on the help page.</p>}
      {test}<Problem of={start.error} />{result.triesLeft > 0 ? <Button wide onClick={begin}>Start again</Button> : null}
    </>
  );
  if (sending.error) return <><Problem of={sending.error} /><Problem of={start.error} />{lost ? <Button wide onClick={() => sending.mutate(photos)}>Send again</Button> : <Button wide onClick={begin}>Start again</Button>}</>;
  return <><Loading /><p className="centre">Checking your photos. This can take a minute.</p></>;
}

/** The demo goes on without a camera. Nothing looks at its photos. */
function NoCamera({ step, onPhoto }: { step: LivenessStep; onPhoto: (photo: Blob) => void }) {
  return <div className="demo"><p><b>Demo.</b> No camera is open here. On the live site, the photo is taken when you make the movement.</p><Button kind="plain" onClick={() => onPhoto(new Blob([step]))}>I did it</Button></div>;
}
