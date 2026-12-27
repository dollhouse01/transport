"use client";

import { useRouter } from "next/navigation";
import { startTransition } from "react";

export default function ConsoleError({ reset }: { reset: () => void }) {
  const router = useRouter();
  return (
    <section className="card">
      <h1>This page could not be loaded</h1>
      <p className="intro">The InterRide API did not answer as expected. Nothing was changed.</p>
      <p><button className="button primary" onClick={() => startTransition(() => { router.refresh(); reset(); })}>Try again</button></p>
    </section>
  );
}
