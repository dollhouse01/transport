import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { addCompanyDriver, addCompanyPaper, decideKyc, removeCompanyDriver, updateCompany } from "@/app/actions";
import { BusTable, CompanyFields, ScheduleTable, TerminalTable } from "@/components/fleet";
import { ActionForm, ConfirmAction } from "@/components/forms";
import { ReviewButtons } from "@/components/review";
import { Expiry, Facts, Figures, NoAccess, PageHead, PersonLink, Section, Status, Table, Tabs } from "@/components/ui";
import type { CompanyDetail } from "@/lib/api/interride-api";
import { formatDate, formatNumber, label } from "@/lib/format";
import { readParam, type SearchParams } from "@/lib/query";
import { requireSession, type Session } from "@/lib/session";
import { COMPANY_DOCUMENTS } from "@/lib/statuses";

export const metadata: Metadata = { title: "Bus company" };

interface TabProps { company: CompanyDetail; session: Session }
const TABS = [
  { id: "company", label: "Company", View: Registration }, { id: "buses", label: "Buses", View: Buses }, { id: "drivers", label: "Drivers", View: Drivers }, { id: "routes", label: "Terminals and timetable", View: Routes },
];

export default async function CompanyPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SearchParams }) {
  const session = await requireSession();
  const { api, can } = session;
  if (!can("verification.read")) return <NoAccess title="Bus company" />;
  const { id } = await params;
  const company = await api.company(id);
  if (!company) notFound();
  const wanted = await readParam(searchParams, "tab");
  const tab = TABS.find((t) => t.id === wanted) ?? TABS[0]!;
  return (
    <>
      <PageHead title={company.name} intro={`${company.rcNumber}, ${company.city.name}`} back={{ href: "/companies", label: "Bus companies" }}
        actions={<><Link className="button plain" href={`/kyc/${company.kycCaseId}`}>Open in the KYC desk</Link>{can("verification.write") && <ReviewButtons action={decideKyc} id={company.kycCaseId} what="company" status={company.status} />}</>} />
      {company.reason && <p className="notice">{company.reason}</p>}
      <div><Tabs path={`/companies/${id}`} tabs={TABS} current={tab.id} /></div>
      <div className="stack"><tab.View company={company} session={session} /></div>
    </>
  );
}

async function Registration({ company: c, session: { api, can } }: TabProps) {
  const write = can("verification.write");
  const cities = write ? await api.cities() : [];
  return (
    <>
      <section className="card"><Figures rows={[["Buses", formatNumber(c.counts.buses)], ["Drivers", formatNumber(c.counts.drivers)], ["Terminals", formatNumber(c.counts.terminals)], ["Departures", formatNumber(c.counts.schedules), "on the timetable"]]} /></section>
      <div className="split">
        <Section title="Registration">
          <Facts rows={[
            ["KYC", <Status key="s" value={c.status} />], ["RC number", c.rcNumber], ["Contact person", c.contactName], ["Phone", c.phone], ["Email", c.email], ["Office", `${c.address}, ${c.city.name}`], ["Registered here", formatDate(c.createdAt)],
          ]} />
        </Section>
        <Section title="Directors">
          <Table rows={c.directors.map((d, i) => ({ ...d, id: String(i) }))} empty="No directors recorded." columns={[{ head: "Name", cell: (d) => d.name }, { head: "Phone", cell: (d) => d.phone ?? "–" }]} />
        </Section>
      </div>
      <Section title="Papers">
        <Table rows={c.documents.map((d) => ({ ...d, id: d.fileId }))} empty="No papers yet." columns={[
          { head: "Paper", cell: (d) => <a href={`/files/${encodeURIComponent(d.fileId)}`} target="_blank" rel="noreferrer">{label(d.type)}</a> },
          { head: "Valid", cell: (d) => <Expiry date={d.expiresOn} /> },
        ]} />
      </Section>
      {write && (
        <>
          <section className="card">
            <details className="more">
              <summary>Add a paper</summary>
              <p className="notice">A new paper sends the company back to review. It replaces an older paper of the same kind.</p>
              <ActionForm action={addCompanyPaper} values={{ id: c.id }} submit="Add paper" saved="Added. The company is waiting for review." resetOnDone>
                <div className="settings">
                  <label className="field"><span>Kind</span><select name="type">{COMPANY_DOCUMENTS.map((t) => <option key={t} value={t}>{label(t)}</option>)}</select></label>
                  <label className="field"><span>File</span><input name="file" type="file" required accept="image/jpeg,image/png,image/webp,application/pdf" /><small>JPEG, PNG, WebP or PDF, at most 10 MB.</small></label>
                  <label className="field"><span>Expires</span><input name="expiresOn" type="date" /><small>Leave empty if it does not expire.</small></label>
                </div>
              </ActionForm>
            </details>
          </section>
          <section className="card">
            <details className="more">
              <summary>Edit the registration</summary>
              <p className="notice">A new name or RC number sends the company back to review.</p>
              <ActionForm action={updateCompany} values={{ id: c.id }} submit="Save changes" saved="Saved."><CompanyFields company={c} cities={cities} /></ActionForm>
            </details>
          </section>
        </>
      )}
    </>
  );
}

async function Buses({ company, session: { api, can } }: TabProps) {
  const buses = await api.buses({ companyId: company.id, pageSize: 100 });
  return <Section title="Buses" aside={can("verification.write") && <Link className="button plain" href={`/buses?companyId=${company.id}`}>Add a bus</Link>}><BusTable rows={buses.items} /></Section>;
}

function Drivers({ company, session: { can } }: TabProps) {
  const write = can("verification.write");
  return (
    <Section title="Drivers">
      <Table rows={company.drivers} empty="No drivers belong to this company yet." columns={[
        { head: "Driver", cell: (d) => <PersonLink person={d} /> },
        { head: "", num: true, cell: (d) => write && <div className="row-actions"><ConfirmAction action={removeCompanyDriver} values={{ id: company.id, userId: d.id }} button="Remove" tone="danger" title={`Remove ${d.legalName}?`} body="They stay a driver on InterRide, for themselves." confirm="Remove" /></div> },
      ]} />
      {write && (
        <ActionForm action={addCompanyDriver} values={{ id: company.id }} submit="Add driver" saved="Added." resetOnDone className="spaced">
          <label className="field narrow"><span>Driver&apos;s phone number</span><input name="phone" type="tel" required minLength={7} /><small>They must have applied to drive in the app first.</small></label>
        </ActionForm>
      )}
    </Section>
  );
}

async function Routes({ company: { id }, session: { api, can } }: TabProps) {
  const [terminals, schedules] = await Promise.all([api.terminals({ companyId: id, pageSize: 100 }), api.schedules({ companyId: id, pageSize: 100 })]);
  return (
    <>
      <Section title="Timetable" aside={<Link className="button plain" href={`/schedules?companyId=${id}`}>Open timetable</Link>}><ScheduleTable rows={schedules.items} write={can("verification.write")} /></Section>
      <Section title="Terminals"><TerminalTable rows={terminals.items} /></Section>
    </>
  );
}
