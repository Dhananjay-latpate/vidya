import { useLocation, useNavigate } from "react-router-dom";
import {
  Cog,
  DashboardSolid,
  HomeAlt2,
  VideoSolid,
} from "../../assets";
import { BRAND } from "../../config/brand.js";
import { useAuth } from "../../context/AuthContext";
import {
  BOTTOM_NAV_ITEMS,
  isNavPathActive,
  shouldHideBottomNav,
} from "../../config/navigation.js";

const BOTTOM_ICONS = {
  home: HomeAlt2,
  "my-zone": DashboardSolid,
  live: VideoSolid,
  settings: Cog,
};

const BottomNav = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { pathname } = location;

  if (!user || shouldHideBottomNav(pathname)) {
    return null;
  }

  const isActive = (item) =>
    item.matchPaths.some((p) =>
      p === "/" ? pathname === "/" : isNavPathActive(pathname, p),
    );

  const handleWhatsapp = () => {
    if (BRAND.whatsappUrl) {
      window.open(BRAND.whatsappUrl, "_blank", "noopener,noreferrer");
    }
  };

  return (
    <nav className="bottom-nav" aria-label="Primary">
      {BOTTOM_NAV_ITEMS.map((item) => {
        const Icon = BOTTOM_ICONS[item.id];
        const active = isActive(item);
        return (
          <button
            key={item.id}
            type="button"
            className={
              active
                ? "bottom-nav-item bottom-nav-item--active"
                : "bottom-nav-item"
            }
            onClick={() => navigate(item.path)}
          >
            <Icon />
            <span>{item.label}</span>
          </button>
        );
      })}
      <button
        type="button"
        className="bottom-nav-item"
        onClick={handleWhatsapp}
        aria-label="WhatsApp"
      >
        <span className="bottom-nav-whatsapp" aria-hidden>
          WA
        </span>
        <span>Whatsapp</span>
      </button>
    </nav>
  );
};

export default BottomNav;