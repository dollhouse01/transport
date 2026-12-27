import type { Metadata } from "next";
import { sendAnnouncement } from "@/app/actions";
import { ConfirmAction } from "@/components/forms";
import { NoAccess, PageHead, Pager, Table, Two } from "@/components/ui";
import { formatDateTime, formatNumber, label } from "@/lib/format";
import { readList, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";
import { AUDIENCES } from "@/lib/statuses";

export const metadata: Metadata = { title: "Announcements" };

export default async function AnnouncementsPage({ searchParams }: { searchParams: SearchParams }) {
  const { api, can } = await requireSession();
  if (!can("support.write")) return <NoAccess title="Announcements" />;
  const { page } = await readList(searchParams, []);
  const sent = await api.announcements({ page });
  return (
    <>
      <PageHead title="Announcements" intro="Messages sent to many people at once, in the app." actions={(
        <ConfirmAction action={sendAnnouncement} values={{}} button="Write an announcement" tone="primary" title="Send an announcement" body="It is sent at once and can't be taken back." confirm="Send now">
          <label className="field"><span>To</span><select name="audience">{AUDIENCES.map((a) => <option key={a} value={a}>{label(a)}</option>)}</select></label>
          <label className="field"><span>Title</span><input name="title" required maxLength={80} /></label>
          <label className="field"><span>Message</span><textarea name="body" rows={4} required maxLength={500} /></label>
        </ConfirmAction>
      )} />
      <section className="card">
        <Table rows={sent.items} empty="Nothing has been sent yet." columns={[
          { head: "Sent", cell: (a) => <Two title={<span className="nowrap">{formatDateTime(a.sentAt)}</span>} sub={a.sentBy} /> },
          { head: "Message", cell: (a) => <Two title={<strong>{a.title}</strong>} sub={a.body} /> },
          { head: "To", cell: (a) => label(a.audience) },
          { head: "People", num: true, cell: (a) => formatNumber(a.recipients) },
        ]} />
        <Pager page={sent} path="/announcements" noun="announcement" values={{}} />
      </section>
    </>
  );
}
