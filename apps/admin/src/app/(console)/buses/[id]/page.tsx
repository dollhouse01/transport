import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { decideBus, updateBus } from "@/app/actions";
import { BusFields, ScheduleTable } from "@/components/fleet";
import { ActionForm } from "@/components/forms";
import { ReviewButtons } from "@/components/review";
import { Expiry, Facts, NoAccess, PageHead, Section, Status } from "@/components/ui";
import { formatDate, label } from "@/lib/format";
import { requireSession } from "@/lib/session";
import { SERVICE_STATUSES } from "@/lib/statuses";

export const metadata: Metadata = { title: "Bus" };

export default async function BusPage({ params }: { params: Promise<{ id: string }> }) {
  const { api, can } = await requireSession();
  if (!can("verification.read")) return <NoAccess title="Bus" />;
  const { id } = await params;
  const b = await api.bus(id);
  if (!b) notFound();
  const write = can("verification.write");
  const departures = (await api.schedules({ companyId: b.company.id, pageSize: 100 })).items.filter((s) => s.bus?.id === id);
  return (
    <>
      <PageHead title={b.plateNumber} intro={`${b.make} ${b.model} ${b.year}, ${b.company.name}`} back={{ href: "/buses", label: "Buses" }} actions={write && <ReviewButtons action={decideBus} id={id} what="bus" status={b.verification} />} />
      {b.reason && <p className="notice">{b.reason}</p>}
      <div className="stack">
        <Section title="Bus">
          <Facts rows={[
            ["Papers", <Status key="v" value={b.verification} />], ["Service", <Status key="s" value={b.service} />], ["Company", <Link key="c" href={`/companies/${b.company.id}`}>{b.company.name}</Link>], ["Passenger seats", b.seats],
            ["Air conditioned", b.airConditioned ? "Yes" : "No"], ["Insurance", <Expiry key="i" date={b.insuranceExpiresOn} />], ["Roadworthiness", <Expiry key="r" date={b.roadworthinessExpiresOn} />], ["Added", formatDate(b.createdAt)],
          ]} />
        </Section>
        <Section title="Departures with this bus"><ScheduleTable rows={departures} write={write} empty="This bus is not on the timetable." /></Section>
        {write && (
          <section className="card">
            <details className="more">
              <summary>Edit this bus</summary>
              <ActionForm action={updateBus} values={{ id }} submit="Save changes" saved="Saved.">
                <div className="settings">
                  <label className="field"><span>Service</span><select name="service" defaultValue={b.service}>{SERVICE_STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></label>
                  <BusFields bus={b} />
                </div>
              </ActionForm>
            </details>
          </section>
        )}
      </div>
    </>
  );
}
