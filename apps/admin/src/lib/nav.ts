import type { NavLink } from "@/components/nav";
import type { Permission } from "@/lib/permissions";

type Item = [href: string, label: string, needs?: Permission];

const V = "verification.read";
const GROUPS: [heading: string, items: Item[]][] = [
  ["Operations", [["/", "Overview"], ["/tracker", "Live tracker"], ["/trips", "Trips"], ["/bookings", "Bookings"], ["/negotiations", "Negotiations"]]],
  ["People", [["/customers", "Customers"], ["/drivers", "Drivers"], ["/vehicles", "Vehicles", V], ["/kyc", "KYC desk", V], ["/expiring", "Expiring papers", V]]],
  ["Bus companies", [["/companies", "Companies", V], ["/buses", "Buses", V], ["/terminals", "Terminals", V], ["/schedules", "Timetable", V]]],
  ["Money", [["/payments", "Payments", "payments.read"], ["/wallets", "Wallets", "payments.read"], ["/approvals", "Approvals", "payments.read"], ["/promotions", "Promotions", "payments.read"]]],
  ["Care and safety", [["/support", "Support", "tickets.read"], ["/risk", "Risk", V], ["/reviews", "Reviews", "reviews.read"], ["/announcements", "Announcements", "support.write"]]],
  ["Business", [["/analytics", "Analytics"], ["/settings", "Settings"], ["/admins", "Administrators", "admins"], ["/audit", "Audit log", "audit"], ["/changes", "Change log", "audit"]]],
];

/** The menu for one role. A group with nothing in it is left out. */
export function menuFor(can: (permission: Permission) => boolean): NavLink[] {
  return GROUPS.flatMap(([heading, items]) =>
    items.filter(([, , needs]) => !needs || can(needs)).map(([href, label], i) => ({ href, label, group: i === 0 ? heading : undefined })));
}
