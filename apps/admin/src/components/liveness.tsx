import Link from "next/link";
import { Facts, Section, Status } from "@/components/ui";
import type { KycCaseDetail, LivenessDoubt, LivenessReview, LivenessStep } from "@/lib/api/interride-api";
import { formatDate, formatDateTime, formatNumber, label, providerName } from "@/lib/format";

// Left and right are the person's own.
const STEPS: Record<LivenessStep, string> = {
  look_straight: "Look straight ahead", turn_left: "Turn to their left", turn_right: "Turn to their right", blink: "Eyes shut", smile: "Smile", nod: "Nod, head lowered",
};

const DOUBTS: Record<LivenessDoubt, string> = {
  movement_unclear: "A movement was not clear. Is the person doing what each photo asked for?",
  maybe_different_people: "The faces may not all be the same person. Compare them with each other.",
  maybe_print_or_screen: "This may be a photo of a print or a screen. Look for edges, glare, dots or flat light.",
};

function Verdict({ live }: { live: LivenessReview }) {
  if (live.doubts.length) return <div className="notice"><strong>The check was not sure, so you decide.</strong><ul>{live.doubts.map((d) => <li key={d}>{DOUBTS[d] ?? label(d)}</li>)}</ul></div>;
  if (live.status === "unavailable") return <p className="notice">The check could not run. Look at the photos yourself: is it one real person, doing each movement?</p>;
  return <p className="lead">The check found no problem. That helps, but it does not approve anyone: compare the photos before you decide.</p>;
}

function Photo({ fileId, name }: { fileId: string | null; name: string }) {
  const href = fileId && `/files/${encodeURIComponent(fileId)}`;
  return (
    <li>
      {/* A stored photo needs the administrator's sign-in, so Next.js can't resize it. */}
      {href ? <a href={href} target="_blank" rel="noreferrer"><img src={href} alt={name} /></a> : <span className="gone">Deleted</span>}
      {name}
    </li>
  );
}

/** How the selfie was taken, and the photos to compare it with. Each photo shown is audited, so they wait to be asked for. */
export function LivenessSection({ kyc, open }: { kyc: KycCaseDetail; open: boolean }) {
  const live = kyc.liveness;
  const papers = kyc.documents.filter((d) => d.type === "selfie" || d.type === "identity");
  const kept = live?.photos.some((p) => p.fileId);
  const path = `/kyc/${encodeURIComponent(kyc.id)}`;
  return (
    <Section title="Liveness check">
      {!live && <p className="notice">This selfie did not come from a liveness check, so nothing shows that the person was in front of the camera.</p>}
      {live && <Verdict live={live} />}
      {live?.source === "web" && <p className="notice"><strong>Done on the website.</strong> A recording can be played into a browser, so this is easier to fool than a check in the app. Look closer.</p>}
      {live?.provider === "test" && <p className="notice">This came from the test provider. A test result means nothing about the person.</p>}
      {live && (
        <Facts rows={[
          ["Result", <Status key="r" value={live.status} />],
          ["Done in", live.source === "web" ? "The website" : "The app"],
          ["Checked by", [providerName(live.provider), live.provider !== "test" && live.providerReference].filter(Boolean).join(", ")],
          ["Taken", formatDateTime(live.takenAt)],
          ["Agreed to the face check", formatDateTime(live.consentAt)],
          ["Failed tries in 30 days", formatNumber(live.failedTries)],
          [kept ? "Photos are deleted on" : "Photos were deleted on", formatDate(live.photosDeletedOn)],
        ]} />
      )}
      {open ? (
        <>
          <ul className="photos">
            {papers.map((d) => <Photo key={d.fileId} fileId={d.fileId} name={d.type === "selfie" ? "Selfie" : "Identity document"} />)}
            {live?.photos.map((p, i) => <Photo key={i} fileId={p.fileId} name={`${i + 1}. ${STEPS[p.step] ?? label(p.step)}`} />)}
          </ul>
          <Link href={path}>Hide the photos</Link>
        </>
      ) : (papers.length > 0 || kept) && (
        <span className="two"><Link href={`${path}?photos=1`}>{kept ? "Compare the photos with the selfie and ID" : "Compare the selfie with the ID"}</Link><small>Each photo shown is written to the audit log.</small></span>
      )}
    </Section>
  );
}
