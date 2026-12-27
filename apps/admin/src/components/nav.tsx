"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment } from "react";

export interface NavLink {
  href: string;
  label: string;
  /** Heading of the group that starts here. */
  group?: string;
}

export function Nav({ links }: { links: NavLink[] }) {
  const path = usePathname();
  return (
    <nav aria-label="Main">
      {links.map(({ href, label, group }) => (
        <Fragment key={href}>
          {group && <h2>{group}</h2>}
          <Link href={href} aria-current={(href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`)) ? "page" : undefined}>{label}</Link>
        </Fragment>
      ))}
    </nav>
  );
}
