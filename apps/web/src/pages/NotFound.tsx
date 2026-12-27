import { ButtonLink, Empty, useTitle } from '@/ui/kit';
export function NotFound() {
  useTitle('Page not found');
  return <div className="in band"><Empty title="We can’t find that page" body="The link may be old, or typed wrongly."><ButtonLink to="/search">Find a ride</ButtonLink><ButtonLink to="/" kind="plain">Go to the home page</ButtonLink></Empty></div>;
}
