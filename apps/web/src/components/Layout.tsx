import { useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { EmergencyStrip } from "./Emergency";
import { BrandMark, CloseIcon, MenuIcon } from "./Icons";

const NAV = [
  { to: "/", label: "Home", end: true },
  { to: "/explore", label: "Explore Healthcare", end: false },
  { to: "/insights", label: "Accessibility Insights", end: false },
  { to: "/about", label: "About", end: false },
];

export function Layout() {
  const location = useLocation();
  // The mobile menu is open only on the page where it was opened, so following a link closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === location.pathname;

  return (
    <div className="app">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <EmergencyStrip />
      <header className="site-header">
        <div className="site-header__inner">
          <Link to="/" className="brand">
            <BrandMark className="brand__mark" />
            CareRoute
          </Link>
          <button
            type="button"
            className="btn btn--ghost nav-toggle"
            aria-expanded={open}
            aria-controls="site-nav"
            onClick={() => setOpenOn(open ? null : location.pathname)}
          >
            {open ? <CloseIcon /> : <MenuIcon />}
            <span>Menu</span>
          </button>
          <nav id="site-nav" className="site-nav" aria-label="Main" data-open={open}>
            <ul>
              {NAV.map((n) => (
                <li key={n.to}>
                  <NavLink to={n.to} end={n.end}>
                    {n.label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        <Outlet />
      </main>
      <footer className="site-footer">
        <div className="site-footer__inner">
          <div>
            <h2>CareRoute</h2>
            <p>
              An open information tool for finding women&apos;s healthcare in India and understanding where access is
              missing. It is not medical advice and does not replace calling a facility or an emergency service.
            </p>
            <p>No accounts, no tracking. Your location is used only for the request you make and is never stored.</p>
          </div>
          <div>
            <h2>Learn more</h2>
            <ul>
              <li>
                <Link to="/about#methodology">Methodology</Link>
              </li>
              <li>
                <Link to="/about#sources">Data sources and licences</Link>
              </li>
              <li>
                <Link to="/about#privacy">Privacy</Link>
              </li>
              <li>
                <Link to="/about#limitations">Limitations</Link>
              </li>
            </ul>
          </div>
          <div>
            <h2>Data</h2>
            <ul>
              <li>Facilities © OpenStreetMap contributors (ODbL)</li>
              <li>Certifications: NHSRC LaQshya</li>
              <li>Population: WorldPop (CC BY 4.0)</li>
              <li>Travel friction: Malaria Atlas Project (CC BY 3.0)</li>
              <li>Boundaries: Survey of India via DataMeet</li>
            </ul>
          </div>
        </div>
      </footer>
    </div>
  );
}
