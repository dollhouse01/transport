import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { assignKyc, decideKyc, runCheck } from "@/app/actions";
import { ConfirmAction } from "@/components/forms";
import { LivenessSection } from "@/components/liveness";
import { ReviewButtons } from "@/components/review";
import { Expiry, Facts, NoAccess, PageHead, PersonLink, Section, Status, Table } from "@/components/ui";
import type { IdentityCheck, RunnableCheckType } from "@/lib/api/interride-api";
import { formatDate, formatDateTime, label, providerName } from "@/lib/format";
import { readParam, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "KYC case" };

const ASKS: Record<RunnableCheckType, string> = {
  nin: "Asks the NIN register whether the number belongs to this name and date of birth.",
  driving_licence: "Asks the licence register whether the number belongs to this name and is valid.",
  face_match: "Compares the selfie with the photo held for the NIN. It runs by itself after a NIN check that passed.",
  id_photo: "Compares the selfie with the photo on the ID they sent. It runs by itself when papers come in.",
  cac: "Asks the Corporate Affairs Commission whether this RC number belongs to this company.",
  bank_account: "Asks the bank whose name is on the payout account.",
};
const MEANING: Record<IdentityCheck["status"], string> = {
  passed: "The details agree.", mismatch: "Some details do not agree. Compare them with the papers.", not_found: "The register has no such number.",
  unavailable: "The provider gave no answer. This says nothing about the person; try again later.",
};
const FACE_MEANING: Partial<Record<IdentityCheck["type"], Partial<typeof MEANING>>> = {
  liveness: { passed: "No problem found. Compare the photos before you decide.", unavailable: "No clear answer. Judge the photos yourself." },
  id_photo: { passed: "The faces look alike.", mismatch: "The faces do not look alike. Compare them yourself.", unavailable: "No face found on the ID, as with a PDF, or no clear answer. Compare them yourself." },
  face_match: { passed: "The faces look alike.", mismatch: "The faces do not look alike. Compare them yourself." },
};

export default async function KycCasePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const { api, admin, can } = await requireSession();
  if (!can("verification.read")) return <NoAccess title="KYC case" />;
  const { id } = await params;
  const c = await api.kycCase(id);
  if (!c) notFound();
  const write = can("verification.write");
  const company = c.subjectType === "company";
  const blocked = !company && !c.consentAt;
  const main = c.checks.find((k) => k.type === (company ? "cac" : c.identityType === "nin" ? "nin" : "driving_licence"));
  const answer = !main ? "No register check has been run on this case yet." : main.status !== "passed" ? `The last ${label(main.type)} check did not pass (${label(main.status).toLowerCase()}).` : undefined;
  const live = company ? undefined : !c.liveness ? "The selfie did not come from a liveness check."
    : c.liveness.status !== "passed" ? "The liveness check gave no clear answer, so compare the photos first." : c.liveness.source === "web" ? "The liveness check was done on the website, which is easier to fool, so compare the photos first." : undefined;
  const face = c.checks.some((k) => (k.type === "id_photo" || k.type === "face_match") && k.status === "mismatch") && "The selfie does not look like the photo it was compared with.";
  const warning = [answer, live, face].filter(Boolean).join(" ") || undefined;
  const test = c.checkHistory.some((k) => k.provider === "test");
  return (
    <>
      <PageHead title={c.name} back={{ href: "/kyc", label: "KYC desk" }} intro={`${label(c.subjectType)}, sent ${formatDateTime(c.submittedAt)}`}
        actions={write && <ReviewButtons action={decideKyc} id={id} what={c.subjectType} status={c.status} warning={warning} />} />
      {c.reason && <p className="notice">{c.reason}</p>}
      {c.sameIdentity.length > 0 && (
        <p className="notice bad"><strong>The same identity number is on {c.sameIdentity.length === 1 ? "another account" : "other accounts"}:</strong>{" "}
          {c.sameIdentity.map((p, i) => <span key={p.id}>{i > 0 && ", "}<Link href={`/users/${p.id}`}>{p.legalName}</Link></span>)}. Find out why before you approve.</p>
      )}
      <div className="split">
        <div className="stack">
          <Section title="Details">
            <Facts rows={[
              ["Status", <Status key="s" value={c.status} />],
              [company ? "Company" : "Account", <Link key="a" href={`${company ? "/companies" : "/users"}/${c.subjectId}`}>{c.name}</Link>],
              ["Phone", c.phone],
              ...(company ? [["RC number", c.rcNumber] as [string, string | null]] : [
                ["Date of birth", c.dateOfBirth && formatDate(c.dateOfBirth)], ["Identity document", c.identityType && `${label(c.identityType)} ${c.identityNumberMasked ?? ""}`],
              ] as [string, string | null][]),
              ...(c.licenceNumber ? [["Driving licence", c.licenceNumber] as [string, string]] : []),
              ...(c.address ? [["Address", c.address] as [string, string]] : []),
              ...(company ? [] : [["Agreed to checks", c.consentAt ? formatDateTime(c.consentAt) : <Status key="n" value="failed" text="Not given" />] as [string, React.ReactNode]]),
            ]} />
          </Section>
          <Section title="Papers">
            <Table rows={c.documents.map((d) => ({ ...d, id: d.fileId }))} empty="No papers were sent." columns={[
              { head: "Paper", cell: (d) => <a href={`/files/${encodeURIComponent(d.fileId)}`} target="_blank" rel="noreferrer">{label(d.type)}</a> },
              { head: "Valid", cell: (d) => <Expiry date={d.expiresOn} /> },
            ]} />
            <small>Opening a paper is written to the audit log.</small>
          </Section>
          {!company && <LivenessSection kyc={c} open={(await readParam(searchParams, "photos")) === "1"} />}
          <Section title="Answers so far">
            <Table rows={c.checkHistory} empty="No check has been run." columns={[
              { head: "Check", cell: (k) => label(k.type) },
              { head: "Answer", cell: (k) => <span className="two"><Status value={k.status} /><small>{FACE_MEANING[k.type]?.[k.status] ?? MEANING[k.status]}</small></span> },
              { head: "Compared", cell: (k) => (k.comparisons.length ? <span className="checks">{k.comparisons.map((f) => <Status key={f.field} value={f.result} text={`${f.field}: ${label(f.result).toLowerCase()}`} />)}</span> : "–") },
              { head: "Run by", cell: (k) => <span className="two"><span>{k.runBy}</span><small>{formatDateTime(k.createdAt)}</small></span> },
              { head: "Provider", cell: (k) => <span className="two"><span>{providerName(k.provider)}</span><small>{k.providerReference}</small></span> },
            ]} />
          </Section>
        </div>
        <div className="stack">
          <Section title="Run a check">
            {test && <p className="notice">No identity provider is connected yet. Test answers mean nothing about the person.</p>}
            {blocked ? <p>This person has not agreed to identity checks, so none can be run. Ask them for more, and they can agree in the app when they send it again.</p> : (
              <ul className="asks">
                {c.availableChecks.map((type) => (
                  <li key={type}>
                    <span className="two"><strong>{label(type)}</strong><small>{ASKS[type]}</small></span>
                    {write && <ConfirmAction action={runCheck} values={{ id, type }} button={c.checks.some((k) => k.type === type) ? "Run again" : "Run"} title={`Run the ${label(type)} check?`}
                      body={`${ASKS[type]} The answer is kept with this case and the provider may charge for it.`} confirm="Run check" />}
                  </li>
                ))}
              </ul>
            )}
          </Section>
          <Section title="Officer">
            <p>{c.assignedTo ? `${c.assignedTo.name} is working on this case.` : "Nobody has taken this case."}</p>
            {write && (
              <div className="actions spaced">
                {c.assignedTo?.id !== admin.id && <ConfirmAction action={assignKyc} values={{ id, to: "me" }} button="Take this case" title="Take this case?" body={c.assignedTo ? `It moves from ${c.assignedTo.name} to you.` : "Others will see that you are working on it."} confirm="Take it" />}
                {c.assignedTo && <ConfirmAction action={assignKyc} values={{ id, to: "nobody" }} button="Put it back" title="Put this case back?" body="Any officer can take it again." confirm="Put it back" />}
              </div>
            )}
          </Section>
          {c.sameIdentity.length > 0 && <Section title="Same identity number"><Table rows={c.sameIdentity} empty="" columns={[{ head: "Account", cell: (p) => <PersonLink person={p} /> }]} /></Section>}
        </div>
      </div>
    </>
  );
}
