import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/bricolage-grotesque/opsz.css";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Ride2Geda console", template: "%s · Ride2Geda console" },
  icons: "/icon.svg",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="en-NG"><body>{children}</body></html>;
}
