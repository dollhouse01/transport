import type { Metadata } from "next";
import { ChangeTable } from "@/components/tables";
import { Filters, NoAccess, PageHead, Pager } from "@/components/ui";
import { label } from "@/lib/format";
import { readChoice, readDates, readList, readParam, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";
import { CHANGED_RECORDS } from "@/lib/statuses";

export const metadata: Metadata = { title: "Change log" };

export default async function ChangesPage({ searchParams }: { searchParams: SearchParams }) {
  const { api, can } = await requireSession();
  if (!can("audit")) return <NoAccess title="Change log" />;
  const { page } = await readList(searchParams, []);
  const query = { recordType: await readChoice(searchParams, "recordType", CHANGED_RECORDS), recordId: await readParam(searchParams, "recordId"), actorId: await readParam(searchParams, "actorId"), ...(await readDates(searchParams)) };
  const changes = await api.changes({ ...query, page });
  return (
    <>
      <PageHead title="Change log" intro="What each record was before and after, whoever changed it: administrators, app users or the system. Secrets and identity numbers are hidden." />
      <section className="card">
        <Filters path="/changes" dates={query} keep={{ recordId: query.recordId, actorId: query.actorId }} extra={{ name: "recordType", all: "Any record", value: query.recordType, options: CHANGED_RECORDS.map((r) => [r, label(r)]) }} />
        <ChangeTable rows={changes.items} empty="Nothing matches these filters." />
        <Pager page={changes} path="/changes" noun="change" values={query} />
      </section>
    </>
  );
}
