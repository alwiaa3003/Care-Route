import { Link } from "react-router";

export function NotFoundPage() {
  return (
    <div className="page page--narrow">
      <h1>Page not found</h1>
      <p className="muted">The page you were looking for does not exist or has moved.</p>
      <p>
        <Link to="/explore">Find healthcare near you</Link> or go back to the <Link to="/">home page</Link>.
      </p>
    </div>
  );
}
