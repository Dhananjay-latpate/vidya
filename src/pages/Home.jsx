import Cards from "../components/Cards/Cards";
import Loader from "../components/Loader/Loader.jsx";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import axios from "../api/axiosInstance.js";
import { useEffect, useState, useRef, useCallback } from "react";
import ContinueWatching from "../components/Cards/ContinueWatching.jsx";
import { ChevronRight, ChalkboardSolid } from "../assets/index.jsx";
import { BRAND } from "../config/brand.js";
import PreNav from "../components/Navbar/PreNav";
import { useAuth } from "../context/AuthContext";

const QUICK_LINKS = [
  {
    key: "classes",
    label: "Classes",
    path: "/courses",
    icon: ChalkboardSolid,
    color: "#1565c0",
  },
];

const Home = () => {
  const [homeData, setHomeData] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const navigate = useNavigate();
  const { user } = useAuth();
  const continueRef = useRef(null);
  const latestRef = useRef(null);

  const scrollCarousel = useCallback((ref, direction) => {
    if (!ref.current) return;
    const card = ref.current.querySelector(".cards, .continue-card");
    const step = card
      ? card.getBoundingClientRect().width + 16
      : Math.min(window.innerWidth * 0.8, 320);
    ref.current.scrollBy({ left: direction * step, behavior: "smooth" });
  }, []);

  useEffect(() => {
    const fetchData = async () => {
      try {
        setIsLoading(true);
        const response = await axios.get("/api/home", {
          withCredentials: true,
        });
        setHomeData(response.data);
        setIsLoading(false);
      } catch (error) {
        console.error(error);
        setIsLoading(false);
      }
    };
    fetchData();
  }, []);

  const greetingName = user?.username || "Student";
  const hasAnnouncements = (homeData?.announcements?.length ?? 0) > 0;
  const hasCustomBanner = Boolean(BRAND.homeBannerUrl?.trim());

  const renderTile = (tile) => {
    const Icon = tile.icon;
    return (
      <button
        key={tile.key}
        type="button"
        className="home-grid-tile"
        onClick={tile.onClick}
      >
        <span
          className="home-grid-icon"
          style={{ backgroundColor: tile.color }}
        >
          <Icon />
        </span>
        <span className="home-grid-label">{tile.label}</span>
      </button>
    );
  };

  return (
    <>
      <PreNav name={BRAND.navTitle} showAnnouncementsDot={hasAnnouncements} />
      {isLoading && <Loader />}
      {!isLoading && (
        <motion.div
          className="home-shell"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -12 }}
        >
          <p className="home-greeting">Hello, {greetingName}</p>

          <section className="home-hero-banner" aria-label="Welcome">
            {hasCustomBanner ? (
              <img
                className="home-hero-banner-img"
                src={BRAND.homeBannerUrl}
                alt="एकलव्य फाउंडेशन — गट (क) पूर्व परीक्षा २०२६ FastTrack batch"
              />
            ) : (
              <div className="home-hero-banner-fallback">
                <span className="home-hero-badge">Welcome to</span>
                <h1 className="home-hero-title">{BRAND.name}</h1>
                <p className="home-hero-subtitle">{BRAND.homeHeroSubtitle}</p>
              </div>
            )}
          </section>

          <nav className="home-quick-actions" aria-label="Classes">
            {QUICK_LINKS.map((link) =>
              renderTile({
                ...link,
                onClick: () => navigate(link.path),
              }),
            )}
          </nav>

          {homeData?.continueWatching?.length > 0 && (
            <section className="continue">
              <div className="title-scroll-buttons">
                <p className="pinned-title home-section-title">
                  Continue learning
                </p>
                <div className="scroll-button">
                  <button
                    type="button"
                    className="left-scroll carousel-nav-btn"
                    onClick={() => scrollCarousel(continueRef, -1)}
                    aria-label="Scroll left"
                  >
                    <ChevronRight />
                  </button>
                  <button
                    type="button"
                    className="right-scroll carousel-nav-btn"
                    onClick={() => scrollCarousel(continueRef, 1)}
                    aria-label="Scroll right"
                  >
                    <ChevronRight />
                  </button>
                </div>
              </div>
              <div
                className="card-divs home-card-divs"
                ref={continueRef}
              >
                {homeData.continueWatching.map((item, index) => (
                  <ContinueWatching
                    key={index}
                    imgsrc={
                      item.course.photo === null
                        ? "/assets/placeholder.avif"
                        : item.course.photo
                    }
                    lectureName={item.lecture?.cleanedName}
                    courseId={item.course.id}
                    courseName={item.course.cleanedName}
                  />
                ))}
              </div>
            </section>
          )}

          <section className="latest-courses">
            <div className="title-scroll-buttons">
              <p className="pinned-title home-section-title">Courses</p>
              <div className="scroll-button">
                <button
                  type="button"
                  className="left-scroll carousel-nav-btn"
                  onClick={() => scrollCarousel(latestRef, -1)}
                  aria-label="Scroll left"
                >
                  <ChevronRight />
                </button>
                <button
                  type="button"
                  className="right-scroll carousel-nav-btn"
                  onClick={() => scrollCarousel(latestRef, 1)}
                  aria-label="Scroll right"
                >
                  <ChevronRight />
                </button>
              </div>
            </div>

            <div className="card-divs home-card-divs" ref={latestRef}>
              {homeData?.latestCourse?.map((item, index) => (
                <Cards
                  key={index}
                  imgsrc={
                    item.photo === null
                      ? "/assets/placeholder.avif"
                      : item.photo
                  }
                  info={item.cleanedName}
                  courseId={item.id}
                />
              ))}
            </div>
          </section>

          {hasAnnouncements && (
            <section className="home-announcements" id="home-announcements">
              <p className="pinned-title home-section-title">Announcements</p>
              <div className="announcement-list">
                {homeData.announcements.map((item) => (
                  <div className="announcement-card" key={item.id}>
                    <div className="announcement-meta">
                      <span className="announcement-course">
                        {item.course?.cleanedName || "Course"}
                      </span>
                    </div>
                    <div className="announcement-title">{item.title}</div>
                    <div className="announcement-body">{item.body}</div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </motion.div>
      )}
    </>
  );
};

export default Home;