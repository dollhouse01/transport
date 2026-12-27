import { notFound, redirect } from "next/navigation";
import { NoAccess } from "@/components/ui";
import { requireSession } from "@/lib/session";

/** A vehicle is reviewed on its owner's page. */
export default async function VehiclePage({ params }: { params: Promise<{ id: string }> }) {
  const { api, can } = await requireSession();
  if (!can("verification.read")) return <NoAccess title="Vehicle" />;
  const vehicle = await api.vehicle((await params).id);
  if (!vehicle) notFound();
  redirect(`/users/${vehicle.owner.id}?tab=verification#${vehicle.id}`);
}
