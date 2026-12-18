import { useEffect, useState } from "react";
import { ControlPage } from "./pages/ControlPage";
import { OverlayPage } from "./pages/OverlayPage";

interface RouteState {
  view: "control" | "overlay";
  roomId: string | null;
  demo: boolean;
}

function parseRouteFromLocation(): RouteState {
  const pathname = window.location.pathname.toLowerCase();
  const hash = window.location.hash || "";
  const searchParams = new URLSearchParams(window.location.search);

  const hashWithoutPrefix = hash.startsWith("#") ? hash.slice(1) : hash;
  const [hashPathRaw, hashQueryRaw = ""] = hashWithoutPrefix.split("?");
  const hashPath = hashPathRaw.toLowerCase();
  const hashParams = new URLSearchParams(hashQueryRaw);

  const isOverlay =
    hashPath === "/overlay" ||
    hashPath === "overlay" ||
    searchParams.get("view")?.toLowerCase() === "overlay" ||
    pathname.endsWith("/overlay") ||
    pathname.endsWith("/overlay/");

  const roomId = hashParams.get("room") ?? searchParams.get("room");
  const demoFlag =
    hashParams.get("demo") === "1" ||
    searchParams.get("demo") === "1" ||
    hashPath === "/demo";

  return {
    view: isOverlay ? "overlay" : "control",
    roomId: roomId?.trim() || null,
    demo: demoFlag,
  };
}

export function App() {
  const [route, setRoute] = useState<RouteState>(() => parseRouteFromLocation());

  useEffect(() => {
    const syncRoute = () => setRoute(parseRouteFromLocation());
    window.addEventListener("hashchange", syncRoute);
    window.addEventListener("popstate", syncRoute);
    return () => {
      window.removeEventListener("hashchange", syncRoute);
      window.removeEventListener("popstate", syncRoute);
    };
  }, []);

  if (route.view === "overlay") {
    return <OverlayPage roomId={route.roomId} />;
  }
  return <ControlPage initialDemo={route.demo} />;
}

export default App;
