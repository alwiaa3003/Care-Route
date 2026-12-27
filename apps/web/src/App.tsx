import { lazy, Suspense, useEffect } from "react";
import { Route, Routes, useLocation } from "react-router";
import { Layout } from "./components/Layout";
import { Loading } from "./components/Notes";
import { AboutPage } from "./pages/AboutPage";
import { FacilityPage } from "./pages/FacilityPage";
import { HomePage } from "./pages/HomePage";
import { NotFoundPage } from "./pages/NotFoundPage";

// The map-heavy pages are split out so the home page loads quickly on slow connections.
const ExplorePage = lazy(() => import("./pages/ExplorePage").then((m) => ({ default: m.ExplorePage })));
const InsightsPage = lazy(() => import("./pages/InsightsPage").then((m) => ({ default: m.InsightsPage })));

const TITLES: Record<string, string> = {
  "/": "CareRoute: women's healthcare access in India",
  "/explore": "Explore healthcare · CareRoute",
  "/insights": "Accessibility insights · CareRoute",
  "/about": "About, methodology and data · CareRoute",
};

function useScrollAndTitle() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (TITLES[pathname]) document.title = TITLES[pathname];
    if (hash) {
      const el = document.getElementById(decodeURIComponent(hash.slice(1)));
      if (el) {
        el.scrollIntoView();
        return;
      }
    }
    window.scrollTo(0, 0);
  }, [pathname, hash]);
}

export function App() {
  useScrollAndTitle();
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<HomePage />} />
        <Route
          path="explore"
          element={
            <Suspense fallback={<Loading label="Loading the map…" />}>
              <ExplorePage />
            </Suspense>
          }
        />
        <Route path="facility/:id" element={<FacilityPage />} />
        <Route
          path="insights"
          element={
            <Suspense fallback={<Loading label="Loading insights…" />}>
              <InsightsPage />
            </Suspense>
          }
        />
        <Route path="about" element={<AboutPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
