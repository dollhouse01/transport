import Link from "next/link";
import type { ReactNode } from "react";
import { signOut } from "@/app/actions";
import { Nav } from "@/components/nav";
import { menuFor } from "@/lib/nav";
import { ROLE_LABELS } from "@/lib/permissions";
import { requireSession } from "@/lib/session";

export default async function ConsoleLayout({ children }: { children: ReactNode }) {
  const { admin, demo, can } = await requireSession();
  return (
    <>
      {demo && <p className="demo">Sample data. The people, companies, trips and money here are invented, and changes are lost when the server restarts.</p>}
      <div className="shell">
        <div className="side">
          <Link href="/" className="brand"><img src="/icon.svg" alt="" />InterRide</Link>
          <form action="/search" role="search"><input type="search" name="q" placeholder="Search everything" aria-label="Search everything" minLength={2} required /></form>
          <Nav links={menuFor(can)} />
          <div className="who">
            <strong>{admin.name}</strong>
            <small>{ROLE_LABELS[admin.role]}</small>
            <Link href="/account">Your sign-in</Link>
            <form action={signOut}><button>Sign out</button></form>
          </div>
        </div>
        <main className="main">{children}</main>
      </div>
    </>
  );
}
