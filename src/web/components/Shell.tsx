import { NavLink, Outlet, ScrollRestoration } from 'react-router-dom';
import icon from '../icon.svg';

const TABS = [
  { to: '/', label: 'Snow', icon: 'M8 1v14M2 4.5l12 7M14 4.5l-12 7' },
  { to: '/whos-in', label: "Who's in", icon: 'M8 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6M2 15c0-3.2 2.6-5 6-5s6 1.8 6 5' },
  { to: '/settings', label: 'Settings', icon: 'M1 4.5h7M12 4.5h3M1 11.5h3M8 11.5h7M10 2.5v4M6 9.5v4' },
];

export function Shell() {
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="top">
        <NavLink to="/" className="brand">
          <img src={icon} alt="" width="44" height="44" />
          Powder Weasels
        </NavLink>
        <nav aria-label="Main">
          {TABS.map((tab) => (
            <NavLink key={tab.to} to={tab.to} end={tab.to === '/'}>
              <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">
                <path d={tab.icon} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
              {tab.label}
            </NavLink>
          ))}
        </nav>
      </header>
      <main id="main" tabIndex={-1}>
        <Outlet />
      </main>
      <footer className="credits">
        <p>
          <a href="https://open-meteo.com/">Weather data by Open-Meteo.com</a> (
          <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>), converted to US units and combined
          with the <a href="https://www.weather.gov/">National Weather Service</a> forecast. Snow station data: <a href="https://nwcc-apps.sc.egov.usda.gov/">USDA NRCS SNOTEL</a>.
        </p>
      </footer>
      <ScrollRestoration />
    </>
  );
}
