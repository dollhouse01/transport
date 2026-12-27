import Link from "next/link";
import type { ReactNode } from "react";
import { signOut } from "@/app/actions";
import { Nav, type NavLink } from "@/components/nav";
import { ROLE_LABELS } from "@/lib/permissions";
import { requireSession } from "@/lib/session";

export default async function ConsoleLayout({ children }: { children: ReactNode }) {
  const { admin, demo, can } = await requireSession();
  const links: (NavLink | false)[] = [
    { href: "/", label: "Overview" },
    can("tickets.read") && { href: "/support", label: "Support" },
    { href: "/drivers", label: "Drivers", group: true },
    can("verification.read") && { href: "/vehicles", label: "Vehicles" },
    { href: "/passengers", label: "Passengers" },
    { href: "/trips", label: "Trips", group: true },
    { href: "/negotiations", label: "Negotiations" },
    { href: "/bookings", label: "Bookings" },
    can("payments.read") && { href: "/payments", label: "Payments" },
    { href: "/analytics", label: "Analytics", group: true },
    { href: "/settings", label: "Settings" },
    can("admins") && { href: "/admins", label: "Administrators" },
    can("audit") && { href: "/audit", label: "Audit log" },
  ];
  return (
    <>
      {demo && <p className="demo">Sample data. The people, trips and payments here are invented, and changes are lost when the server restarts.</p>}
      <div className="shell">
        <div className="side">
          <Link href="/" className="brand"><img src="/icon.svg" alt="" />InterRide</Link>
          <Nav links={links.filter((l) => l !== false)} />
          <div className="who">
            <strong>{admin.name}</strong>
            <small>{ROLE_LABELS[admin.role]}</small>
            <form action={signOut}><button>Sign out</button></form>
          </div>
        </div>
        <main className="main">{children}</main>
      </div>
    </>
  );
}
