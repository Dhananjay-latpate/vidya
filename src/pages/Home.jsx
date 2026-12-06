import Navbar from "../components/Navbar/Navbar";
import Cards from "../components/Cards/Cards";
import Loader from "../components/Loader/Loader.jsx";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import axios from "../api/axiosInstance.js";
import { useEffect, useState, useRef } from "react";
import ContinueWatching from "../components/Cards/ContinueWatching.jsx";
import { ChevronRight, CategoryAlt, ChalkboardSolid, GraduationSolid } from "../assets/index.jsx";
import { BRAND } from "../config/brand.js";
import PreNav from "../components/Navbar/PreNav";
import { useAuth } from "../context/AuthContext";

const GRID_ICON_COLORS = [
  "#e53935",
  "#1e88e5",
  "#43a047",
  "#fb8c00",
  "#8e24aa",
  "#00acc1",
  "#f4511e",
  "#3949ab",
];

const QUICK_LINKS = [
  {
    key: "all-courses",
    label: "All Courses",
    path: "/courses",
    icon: ChalkboardSolid,
    color: "#1565c0",
  },
  {
    key: "categories",
    label: "Categories",
    path: "/categories",
    icon: CategoryAlt,
    color: "#6a1b9a",
  },
  {
    key: "instructors",
    label: "Instructors",
    path: "/instructor",
    icon: GraduationSolid,
    color: "#00897b",
  },
];

const Home = ({ category }) => {
  const [homeData, setHomeData] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const navigate = useNavigate();
  const { user } = useAuth();
  const continueRef = useRef(null);
  const latestRef = useRef(null);

  const featured =
    homeData?.featuredCourse ?? homeData?.latestCourse?.[0] ?? null;

  const handlePlayer = () => {
    if (!featured?.id) return;
    navigate(`/course/play/${featured.id}`);
  };
  const handleCourse = () => {
    if (!featured?.id) return;
    navigate(`/courses/${featured.id}`);
  };
  const handleInstructor = (id) => {
    navigate(`instructor/${id}`);
  };
  const handleCategory = (id) => {
    navigate(`/category/${id}`);
  };

  const scrollLeft = () => {
    latestRef.current?.scrollBy({ left: -900, behavior: "smooth" });
  };
  const scrollRight = () => {
    latestRef.current?.scrollBy({ left: 900, behavior: "smooth" });
  };
  const scrollLeftContinue = () => {
    continueRef.current?.scrollBy({ left: -900, behavior: "smooth" });
  };
  const scrollRightContinue = () => {
    continueRef.current?.scrollBy({ left: 900, behavior: "smooth" });
  };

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

  const categoryTiles = (category ?? []).map((cat, index) => ({
    key: `cat-${cat.id}`,
    label: cat.category,
    onClick: () => handleCategory(cat.id),
    icon: CategoryAlt,
    color: GRID_ICON_COLORS[index % GRID_ICON_COLORS.length],
  }));

  const gridTiles = [
    ...categoryTiles,
    ...QUICK_LINKS.map((link) => ({
      ...link,
      onClick: () => navigate(link.path),
    })),
  ].slice(0, 8);

  const greetingName = user?.username || "Student";
  const hasAnnouncements = (homeData?.announcements?.length ?? 0) > 0;

  return (
    <>
      <PreNav
        name={BRAND.navTitle}
        showAnnouncementsDot={hasAnnouncements}
      />
      {isLoading && <Loader />}
      {!isLoading && (
        <motion.div
          className="home-shell"
          initial={{ opacity: 0, x: -200 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: 200 }}
        >
          <p className="home-greeting">Hello, {greetingName}</p>

          {featured && (
            <div
              className="home-hero"
              onClick={handleCourse}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") handleCourse();
              }}
              role="button"
              tabIndex={0}
            >
              <span className="home-hero-badge">Welcome to</span>
              <h1 className="home-hero-title">{BRAND.name}</h1>
              <p className="home-hero-subtitle">{BRAND.homeHeroSubtitle}</p>
              <div className="home-hero-featured">
                <img
                  className="home-hero-thumb"
                  src={
                    featured.photo === null
                      ? "/assets/placeholder.avif"
                      : featured.photo
                  }
                  alt=""
                />
                <div>
                  <motion.p
                    className="home-hero-featured-text"
                    onClick={(e) => {
                      e.stopPropagation();
                      handlePlayer();
                    }}
                  >
                    {featured.cleanedName}
                  </motion.p>
                  <motion.div
                    className="instructor-name"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {featured.instructors?.map((item, index) => (
                      <span
                        className="featured-instructor-link"
                        onClick={() => handleInstructor(item.id)}
                        key={item.id}
                      >
                        {(index ? ", " : "by ") + item.name}
                      </span>
                    ))}
                  </motion.div>
                </div>
              </div>
            </div>
          )}

          {gridTiles.length > 0 && (
            <motion.div className="home-grid" layout>
              {gridTiles.map((tile) => {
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
              })}
            </motion.div>
          )}

          <Navbar navItem={category} />

          {homeData?.continueWatching?.length > 0 && (
            <div className="continue">
              <div className="title-scroll-buttons">
                <p className="pinned-title home-section-title">
                  Continue learning
                </p>
                <div className="scroll-button">
                  <button
                    type="button"
                    className="left-scroll"
                    onClick={scrollLeftContinue}
                  >
                    <ChevronRight />
                  </button>
                  <button
                    type="button"
                    className="right-scroll"
                    onClick={scrollRightContinue}
                  >
                    <ChevronRight />
                  </button>
                </div>
              </div>
              <div className="card-divs home-card-divs" ref={continueRef}>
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
            </div>
          )}

          <div className="latest-courses">
            <div className="title-scroll-buttons">
              <p className="pinned-title home-section-title">Courses</p>
              <div className="scroll-button">
                <button type="button" className="left-scroll" onClick={scrollLeft}>
                  <ChevronRight />
                </button>
                <button type="button" className="right-scroll" onClick={scrollRight}>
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
          </div>

          {hasAnnouncements && (
            <div className="home-announcements" id="home-announcements">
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
            </div>
          )}
        </motion.div>
      )}
    </>
  );
};

export default Home;