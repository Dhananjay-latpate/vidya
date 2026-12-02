import { useState, useEffect } from "react";
import { useLocation } from "react-router-dom";
import { motion } from "framer-motion";
import "./Background.css";

const Background = () => {
  const location = useLocation();
  const [positions, setPositions] = useState([
    { x: 0, y: 0 },
    { x: 0, y: 0 },
    { x: 0, y: 0 },
    { x: 0, y: 0 },
  ]);

  useEffect(() => {
    const newPositions = [
      {
        x:
          ((Math.random() * window.innerWidth) / 2) *
          (Math.random() < 0.5 ? -1 : 1),
        y: (Math.random() * window.innerHeight) / 2,
      },
      {
        x:
          ((Math.random() * window.innerWidth) / 2) *
          (Math.random() < 0.5 ? -1 : 1),
        y: (Math.random() * window.innerHeight) / 2,
      },
      {
        x:
          ((Math.random() * window.innerWidth) / 2) *
          (Math.random() < 0.5 ? -1 : 1),
        y: (Math.random() * window.innerHeight) / 2,
      },
      {
        x:
          ((Math.random() * window.innerWidth) / 2) *
          (Math.random() < 0.5 ? -1 : 1),
        y: (Math.random() * window.innerHeight) / 2,
      },
    ];

    setPositions(newPositions);
  }, [location.pathname]);

  return (
    <div className="background" aria-hidden="true">
      {/* Subtle architectural grid & soft paper grain */}
      <div className="bg-editorial-grid"></div>

      {/* Static Ambient Orbs (Warm Sand, Terracotta Blush, Sage Mist) */}
      <div className="circle"></div>
      <div className="circle2"></div>
      <div className="circle3"></div>
      <div className="circle8"></div>

      {/* Route-Reactive Floating Orbs (Framer Motion) */}
      <motion.div
        animate={{ x: positions[0].x, y: positions[0].y }}
        transition={{ duration: 1.4, ease: [0.22, 1, 0.36, 1] }}
        className="circle4"
      />
      <motion.div
        animate={{ x: positions[1].x, y: positions[1].y }}
        transition={{ duration: 1.6, ease: [0.22, 1, 0.36, 1] }}
        className="circle5"
      />
      <motion.div
        animate={{ x: positions[2].x, y: positions[2].y }}
        transition={{ duration: 1.5, ease: [0.22, 1, 0.36, 1] }}
        className="circle6"
      />
      <motion.div
        animate={{ x: positions[3].x, y: positions[3].y }}
        transition={{ duration: 1.7, ease: [0.22, 1, 0.36, 1] }}
        className="circle7"
      />
    </div>
  );
};

export default Background;
