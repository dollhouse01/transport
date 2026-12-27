import type { Metadata } from "next";
import { createSchedule } from "@/app/actions";
import { DayPicker, ScheduleTable } from "@/components/fleet";
import { ActionForm } from "@/components/forms";
import { Filters, NoAccess, PageHead, Pager } from "@/components/ui";
import { WEEKDAYS } from "@/lib/format";
import { readChoice, readList, readParam, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Timetable" };

export default async function SchedulesPage({ searchParams }: { searchParams: SearchParams }) {
  const { api, can } = await requireSession();
  if (!can("verification.read")) return <NoAccess title="Timetable" />;
  const list = await readList(searchParams, ["active", "paused"]);
  const [companyId, terminalId, day] = [await readParam(searchParams, "companyId"), await readParam(searchParams, "terminalId"), await readChoice(searchParams, "day", ["1", "2", "3", "4", "5", "6", "7"])];
  const [schedules, companies, terminals, buses] = await Promise.all([
    api.schedules({ ...list, companyId, terminalId, day: day && Number(day) || undefined }), api.companies({ pageSize: 100, status: "approved" }), api.terminals({ pageSize: 100, status: "active" }), api.buses({ pageSize: 100, status: "approved", service: "in_service" }),
  ]);
  const places = terminals.items.map((t) => [t.id, `${t.city.name}, ${t.name}`] as const).sort((a, b) => a[1].localeCompare(b[1]));
  const values = { ...list, companyId, terminalId, day };
  return (
    <>
      <PageHead title="Timetable" intro="Regular bus departures between terminals. Times are Nigerian." />
      <div className="stack">
        {can("verification.write") && (
          <section className="card">
            <details className="more">
              <summary>Add a departure</summary>
              <ActionForm action={createSchedule} submit="Add departure" saved="Added." resetOnDone>
                <div className="settings">
                  <label className="field"><span>Company</span><select name="companyId" required defaultValue={companyId ?? ""}><option value="" disabled>Choose a company</option>{companies.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
                  {(["fromTerminalId", "toTerminalId"] as const).map((name) => (
                    <label className="field" key={name}><span>{name === "fromTerminalId" ? "From" : "To"}</span><select name={name} required defaultValue=""><option value="" disabled>Choose a terminal</option>{places.map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select></label>
                  ))}
                  <label className="field"><span>Bus</span><select name="busId"><option value="">Choose later</option>{buses.items.map((b) => <option key={b.id} value={b.id}>{b.plateNumber}, {b.company.name}</option>)}</select><small>It must belong to the same company.</small></label>
                  <label className="field"><span>Leaves at</span><input name="departsAt" type="time" required /></label>
                  <div className="field"><span>Journey time</span><div className="with-unit"><input name="hours" type="number" min={0} max={48} required defaultValue={5} aria-label="Hours" /> h <input name="minutes" type="number" min={0} max={59} required defaultValue={0} aria-label="Minutes" /> min</div></div>
                  <label className="field"><span>Fare a seat, in naira</span><input name="fare" inputMode="decimal" required placeholder="12000" /></label>
                </div>
                <DayPicker />
              </ActionForm>
            </details>
          </section>
        )}
        <section className="card">
          <Filters path="/schedules" q={list.q} status={list.status} statuses={["active", "paused"]} placeholder="Company, route or plate" extra={[
            { name: "day", all: "Any day", value: day, options: WEEKDAYS.map((name, i) => [String(i + 1), name]) }, { name: "companyId", all: "Any company", value: companyId, options: companies.items.map((c) => [c.id, c.name]) }, { name: "terminalId", all: "Any terminal", value: terminalId, options: places },
          ]} />
          <ScheduleTable rows={schedules.items} write={can("verification.write")} empty="No departures match these filters." />
          <Pager page={schedules} path="/schedules" noun="departure" values={values} />
        </section>
      </div>
    </>
  );
}
