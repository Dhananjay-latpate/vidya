import { useLocation, useNavigate } from "react-router-dom";
import {
  ChalkboardSolid,
  DashboardSolid,
  Download,
  HomeAlt2,
  VideoSolid,
} from "../../assets";
import { BRAND } from "../../config/brand.js";

const HIDDEN_PATHS = ["/login"];

const BottomNav = () => {
  const location = useLocation();
  const navigate = useNavigate();

  if (HIDDEN_PATHS.includes(location.pathname)) {
    return null;
  }

  const isActive = (paths) =>
    paths.some(
      (p) => p === "/" ? location.pathname === "/" : location.pathname.startsWith(p),
    );

  const items = [
    {
      id: "home",
      label: "Home",
      paths: ["/"],
      icon: HomeAlt2,
      onClick: () => navigate("/"),
    },
    {
      id: "zone",
      label: "My Zone",
      paths: ["/dashboard"],
      icon: DashboardSolid,
      onClick: () => navigate("/dashboard"),
    },
    {
      id: "live",
      label: "Live",
      paths: ["/courses", "/course/play"],
      icon: VideoSolid,
      onClick: () => navigate("/courses"),
    },
    {
      id: "downloads",
      label: "Downloads",
      paths: ["/settings"],
      icon: Download,
      onClick: () => navigate("/settings"),
    },
  ];

  const handleWhatsapp = () => {
    if (BRAND.whatsappUrl) {
      window.open(BRAND.whatsappUrl, "_blank", "noopener,noreferrer");
    }
  };

  return (
    <nav className="bottom-nav" aria-label="Primary">
      {items.map((item) => {
        const Icon = item.icon;
        const active = isActive(item.paths);
        return (
          <button
            key={item.id}
            type="button"
            className={
              active
                ? "bottom-nav-item bottom-nav-item--active"
                : "bottom-nav-item"
            }
            onClick={item.onClick}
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