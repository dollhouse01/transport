import type { Metadata } from "next";
import { ReviewTable } from "@/components/tables";
import { Filters, NoAccess, PageHead, Pager } from "@/components/ui";
import { readChoice, readList, readParam, type SearchParams } from "@/lib/query";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Reviews" };

export default async function ReviewsPage({ searchParams }: { searchParams: SearchParams }) {
  const { api, can } = await requireSession();
  if (!can("reviews.read")) return <NoAccess title="Reviews" />;
  const list = await readList(searchParams, ["visible", "hidden"]);
  const [maxRating, userId] = [await readChoice(searchParams, "maxRating", ["1", "2", "3"]), await readParam(searchParams, "userId")];
  const reviews = await api.reviews({ ...list, userId, maxRating: maxRating ? Number(maxRating) : undefined });
  return (
    <>
      <PageHead title="Reviews" intro="What passengers and drivers wrote about each other, newest first." />
      <section className="card">
        <Filters path="/reviews" q={list.q} status={list.status} statuses={["visible", "hidden"]} placeholder="Name or words" keep={{ userId }} extra={{ name: "maxRating", all: "Any rating", value: maxRating, options: [["3", "3 stars or less"], ["2", "2 stars or less"], ["1", "1 star"]] }} />
        <ReviewTable rows={reviews.items} write={can("support.write")} empty="No reviews match these filters." />
        <Pager page={reviews} path="/reviews" noun="review" values={{ ...list, maxRating, userId }} />
      </section>
    </>
  );
}
