import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { updateTerminal } from "@/app/actions";
import { ScheduleTable, TerminalFields } from "@/components/fleet";
import { ActionForm } from "@/components/forms";
import { MapCar, NigeriaMap } from "@/components/map";
import { Facts, NoAccess, PageHead, Section, Status, Table } from "@/components/ui";
import { mapLink } from "@/lib/geo";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Terminal" };

export default async function TerminalPage({ params }: { params: Promise<{ id: string }> }) {
  const { api, can } = await requireSession();
  if (!can("verification.read")) return <NoAccess title="Terminal" />;
  const { id } = await params;
  const t = await api.terminal(id);
  if (!t) notFound();
  const write = can("verification.write");
  const [schedules, cities, companies] = await Promise.all([api.schedules({ terminalId: id, pageSize: 100 }), write ? api.cities() : [], write ? api.companies({ pageSize: 100 }) : null]);
  const place = t.lat !== null && t.lng !== null ? { lat: t.lat, lng: t.lng } : null;
  return (
    <>
      <PageHead title={t.name} intro={`${t.address}, ${t.city.name}`} back={{ href: "/terminals", label: "Terminals" }} />
      <div className="stack">
        <div className="split">
          <div className="stack">
            <Section title="Terminal">
              <Facts rows={[["Status", <Status key="s" value={t.active ? "active" : "closed"} />], ["Open", `${t.opensAt} to ${t.closesAt}`], ["Phone", t.phone], ["State", t.city.state]]} />
            </Section>
            <Section title="Companies here"><Table rows={t.companies} empty="No company uses this terminal yet." columns={[{ head: "Company", cell: (c) => <Link href={`/companies/${c.id}`}>{c.name}</Link> }]} /></Section>
          </div>
          <Section title="Position" aside={place && <a href={mapLink(place)} target="_blank" rel="noreferrer">Google Maps</a>}>
            {place ? <NigeriaMap title={`${t.name} on a map of Nigeria`}><MapCar at={place} state="live" label={t.name} /></NigeriaMap> : <p className="muted">No position recorded.</p>}
          </Section>
        </div>
        <Section title="Departures and arrivals"><ScheduleTable rows={schedules.items} write={write} /></Section>
        {companies && (
          <section className="card">
            <details className="more">
              <summary>Edit this terminal</summary>
              <ActionForm action={updateTerminal} values={{ id }} submit="Save changes" saved="Saved."><TerminalFields terminal={t} cities={cities} companies={companies.items} /></ActionForm>
            </details>
          </section>
        )}
      </div>
    </>
  );
}
