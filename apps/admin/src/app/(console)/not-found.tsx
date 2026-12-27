import Link from "next/link";

export default function NotFound() {
  return (
    <section className="card">
      <h1>Not found</h1>
      <p className="intro">This record does not exist, or the link is wrong.</p>
      <p><Link href="/">Go to the overview</Link></p>
    </section>
  );
}
