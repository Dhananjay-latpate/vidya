import { motion } from "framer-motion";
import "./WelcomeScreen.css";

const WelcomeArtwork = () => (
  <svg viewBox="0 0 340 160" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <rect width="340" height="160" fill="#ECE4D2" />
    <circle cx="268" cy="46" r="22" fill="#E39D4B" />
    <path
      d="M135 120 Q210 66 290 98 L340 112 L340 160 L135 160 Z"
      fill="#6F8275"
    />
    <path
      d="M0 132 Q125 88 340 130 L340 160 L0 160 Z"
      fill="#1F3A2E"
    />
  </svg>
);

const WelcomeScreen = ({ onNext, stepIndex = 0, stepCount = 3 }) => (
  <motion.section
    className="eklavya-welcome-card"
    aria-label="Eklavya Foundation welcome"
    initial={{ opacity: 0, x: 20 }}
    animate={{ opacity: 1, x: 0 }}
    exit={{ opacity: 0, x: -20 }}
    transition={{ duration: 0.3 }}
  >
    <div className="eklavya-top-band">
      <span className="eklavya-badge">Eklavya • Knowledge Archive</span>
    </div>

    <div className="eklavya-sheet">
      <div className="eklavya-inner-frame">
        <div className="eklavya-artwork">
          <WelcomeArtwork />
        </div>

        <div className="eklavya-copy">
          <p className="eklavya-welcome-label">
            Welcome
            <br />
            to
          </p>
          <h1 className="eklavya-title">Eklavya Foundation</h1>
          <p className="eklavya-subtitle">A Media Server for video lectures</p>
          <div className="eklavya-divider" />
          <p className="eklavya-description">
            In Indian tradition, Eklavya stands for self-directed learning and
            disciplined mastery. Eklavya Foundation is a media server that
            helps your community organize educational video lectures.
          </p>
        </div>

        <div className="eklavya-footer">
          <div className="eklavya-dots" aria-hidden="true">
            {Array.from({ length: stepCount }, (_, i) => (
              <span
                key={i}
                className={i === stepIndex ? "active" : undefined}
              />
            ))}
          </div>
          <button className="eklavya-next-btn" type="button" onClick={onNext}>
            Next {"\u2192"}
          </button>
        </div>
      </div>
    </div>
  </motion.section>
);

export default WelcomeScreen;