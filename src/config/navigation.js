/**
 * Single source of truth for app screens, titles, and primary navigation.
 */

export const SCREEN_TITLES = {
  home: null,
  courses: "All Courses",
  categories: "Categories",
  instructors: "Instructors",
  myZone: "My Zone",
  live: "Live",
  settings: "Settings",
  login: "Log In",
  player: "Now Playing",
};

/** Routes where the bottom tab bar is hidden (immersive or auth flows). */
export function shouldHideBottomNav(pathname) {
  if (pathname === "/login") return true;
  if (pathname.startsWith("/course/play")) return true;
  return false;
}

/** Match a base path for active nav highlighting. */
export function isNavPathActive(pathname, basePath) {
  if (basePath === "/") return pathname === "/";
  if (basePath.startsWith("/settings")) {
    return pathname.startsWith("/settings");
  }
  if (basePath === "/category") {
    return pathname.startsWith("/category");
  }
  if (basePath === "/course/play") {
    return pathname.startsWith("/course/play");
  }
  return pathname === basePath || pathname.startsWith(`${basePath}/`);
}

/** Bottom tab definitions (order matters). */
export const BOTTOM_NAV_ITEMS = [
  {
    id: "home",
    label: "Home",
    path: "/",
    matchPaths: ["/"],
  },
  {
    id: "my-zone",
    label: "My Zone",
    path: "/dashboard",
    matchPaths: ["/dashboard"],
  },
  {
    id: "live",
    label: "Live",
    path: "/live",
    matchPaths: ["/live"],
  },
  {
    id: "settings",
    label: "Settings",
    path: "/settings/profile",
    matchPaths: ["/settings"],
  },
];

export const SIDEBAR_SECTIONS = [
  {
    id: "main",
    label: "Main",
    items: [
      { id: "home", label: "Home", path: "/" },
      { id: "my-zone", label: "My Zone", path: "/dashboard" },
      { id: "courses", label: "All Courses", path: "/courses" },
    ],
  },
  {
    id: "explore",
    label: "Explore",
    items: [
      { id: "categories", label: "Categories", path: "/categories" },
      { id: "instructors", label: "Instructors", path: "/instructor" },
    ],
  },
  {
    id: "account",
    label: "Account",
    items: [
      { id: "settings", label: "Settings", path: "/settings/profile" },
    ],
  },
];

/**
 * Default title from URL when the page does not pass a custom `name` to PreNav.
 */
export function resolveTitleFromPath(pathname) {
  if (pathname === "/") return null;
  if (pathname.startsWith("/dashboard")) return SCREEN_TITLES.myZone;
  if (pathname.startsWith("/live")) return SCREEN_TITLES.live;
  if (pathname.startsWith("/settings")) return SCREEN_TITLES.settings;
  if (pathname.startsWith("/course/play")) return null;
  if (pathname.startsWith("/courses/")) return null;
  if (pathname.startsWith("/courses")) return SCREEN_TITLES.courses;
  if (pathname.startsWith("/categories")) return SCREEN_TITLES.categories;
  if (pathname.startsWith("/category/")) return null;
  if (pathname.startsWith("/instructor/")) return null;
  if (pathname.startsWith("/instructor")) return SCREEN_TITLES.instructors;
  if (pathname === "/login") return SCREEN_TITLES.login;
  return null;
}