import type { Metadata } from "next";
import { TwoStep } from "@/components/two-step";
import { Facts, PageHead, Section } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { ROLE_LABELS } from "@/lib/permissions";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Your sign-in" };

export default async function AccountPage() {
  const { admin } = await requireSession();
  return (
    <>
      <PageHead title="Your sign-in" />
      <div className="stack">
        <Section title="You"><Facts rows={[["Name", admin.name], ["Email", admin.email], ["Role", ROLE_LABELS[admin.role]], ["Last sign-in", admin.lastLoginAt && formatDateTime(admin.lastLoginAt)]]} /></Section>
        <Section title="Two-step sign-in"><TwoStep on={admin.twoStep} /></Section>
      </div>
    </>
  );
}
