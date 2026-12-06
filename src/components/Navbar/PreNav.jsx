import React, { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useLocation, useNavigate } from "react-router-dom";
import Search from "../Search/Search";
import {
  ArrowBack,
  CategoryAlt,
  ChalkboardSolid,
  Cog,
  DashboardSolid,
  GraduationSolid,
  HomeAlt2,
  LogOutCircle,
  Menu,
  User,
  Bell,
} from "../../assets";
import { useAuth } from "../../context/AuthContext";
import { BRAND } from "../../config/brand.js";
import {
  SIDEBAR_SECTIONS,
  isNavPathActive,
  resolveTitleFromPath,
} from "../../config/navigation.js";

const SIDEBAR_ICONS = {
  home: HomeAlt2,
  "my-zone": DashboardSolid,
  courses: ChalkboardSolid,
  categories: CategoryAlt,
  instructors: GraduationSolid,
  settings: Cog,
};

const PreNav = ({ name, progress, showAnnouncementsDot }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const sidebarRef = useRef(null);
  const { logout } = useAuth();

  const isRootPage = location.pathname === "/";
  const resolvedTitle =
    name ?? resolveTitleFromPath(location.pathname) ?? "Eklavya";

  const closeSidebar = () => setIsSidebarOpen(false);

  const goTo = (path) => {
    closeSidebar();
    navigate(path);
  };

  const handleBack = () => navigate(-1);
  const handleLogOut = async () => {
    closeSidebar();
    logout();
  };

  const toggleSidebar = () => setIsSidebarOpen((open) => !open);

  useEffect(() => {
    closeSidebar();
  }, [location.pathname]);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (sidebarRef.current && !sidebarRef.current.contains(event.target)) {
        closeSidebar();
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const onBellClick = () => {
    if (isRootPage) {
      document
        .getElementById("home-announcements")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    goTo("/");
    window.setTimeout(() => {
      document
        .getElementById("home-announcements")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 400);
  };

  return (
    <>
      <div
        className={
          isRootPage
            ? "pre-nav pre-nav--home"
            : "pre-nav pre-nav--inner"
        }
      >
        <div className="left-group pre-nav-leading">
          <AnimatePresence>
            {!isRootPage && (
              <div
                key="back-button"
                className="navbar-btn pre-nav-back"
                onClick={handleBack}
              >
                <div className="svg-div">
                  <ArrowBack />
                </div>
              </div>
            )}
          </AnimatePresence>
          <div className="menu-bar navbar-btn" onClick={toggleSidebar}>
            <div className="svg-div">
              <Menu />
            </div>
          </div>
        </div>
        {!isRootPage && (
          <div className="pre-nav-title-center">{resolvedTitle}</div>
        )}
        {isRootPage && (
          <motion.div className="pre-nav-center">
            <img
              className="pre-nav-center-logo"
              src={BRAND.logoUrl}
              alt=""
            />
            <span className="pre-nav-center-name">{BRAND.name}</span>
          </motion.div>
        )}
        <div className="search-bar pre-nav-search">
          <Search />
        </div>
        {isRootPage ? (
          <div className="pre-nav-actions">
            <div
              className="navbar-btn pre-nav-bell"
              onClick={onBellClick}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") onBellClick();
              }}
            >
              <div className="svg-div">
                <Bell />
              </div>
              {showAnnouncementsDot && <span className="pre-nav-bell-dot" />}
            </div>
          </div>
        ) : (
          <div className="profile pre-nav-profile">
            <div className="svg-div">
              {progress ? (
                progress
              ) : (
                <span
                  style={{ cursor: "pointer" }}
                  onClick={() => navigate("/settings/profile")}
                >
                  <User />
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      <AnimatePresence>
        {isSidebarOpen && (
          <motion.div
            className="overlay app-drawer-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            onClick={closeSidebar}
          />
        )}
      </AnimatePresence>

      <motion.div
        ref={sidebarRef}
        className="sidebar app-drawer"
        initial={{ x: "-100%" }}
        animate={{ x: isSidebarOpen ? 0 : "-100%" }}
        transition={{ type: "spring", stiffness: 320, damping: 32 }}
      >
        <motion.div className="app-drawer-brand">
          <img src={BRAND.logoUrl} alt="" className="app-drawer-logo" />
          <motion.div className="app-drawer-brand-text">
            <span className="app-drawer-title">{BRAND.name}</span>
            <span className="app-drawer-tagline">{BRAND.tagline}</span>
          </motion.div>
        </motion.div>

        {SIDEBAR_SECTIONS.map((section) => (
          <div key={section.id} className="app-drawer-section">
            <div className="app-drawer-section-label">{section.label}</div>
            {section.items.map((item) => {
              const Icon = SIDEBAR_ICONS[item.id] ?? ChalkboardSolid;
              const active = isNavPathActive(location.pathname, item.path);
              return (
                <button
                  key={item.id}
                  type="button"
                  className={
                    active
                      ? "app-drawer-item app-drawer-item--active"
                      : "app-drawer-item"
                  }
                  onClick={() => goTo(item.path)}
                >
                  <Icon />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        ))}

        <div className="app-drawer-section app-drawer-section--footer">
          <button
            type="button"
            className="app-drawer-item app-drawer-item--danger"
            onClick={handleLogOut}
          >
            <LogOutCircle />
            <span>Log Out</span>
          </button>
        </div>
      </motion.div>
    </>
  );
};

export default PreNav;