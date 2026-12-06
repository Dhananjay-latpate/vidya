import { useState } from "react";
import Toast from "../components/Toast/Toast";
import { AnimatePresence, motion } from "framer-motion";
import { useAuth } from "../context/AuthContext";
import { BRAND } from "../config/brand.js";

const LogIn = () => {
  const [usernameInput, setUsernameInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");

  const {
    isSubmitting,
    login,
    toastMessage,
    toastType,
    showToast,
    setShowToast,
  } = useAuth();

  const handleSubmit = (event) => {
    event.preventDefault();
    if (isSubmitting) return;
    login({ username: usernameInput, password: passwordInput });
  };

  return (
    <>
      {showToast && (
        <Toast
          message={toastMessage}
          type={toastType}
          duration={3000}
          onClose={() => setShowToast(false)}
        />
      )}

      <div className="login-container">
        <form className="login-inner" onSubmit={handleSubmit} noValidate>
          <motion.div
            className="login-brand"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35 }}
          >
            <img
              className="login-brand-logo"
              src={BRAND.logoUrl}
              alt={`${BRAND.name} logo`}
            />
            <p className="login-brand-name">{BRAND.name}</p>
          </motion.div>

          <h1 className="username-title">Log In</h1>

          <div className="login-field">
            <label className="login-label" htmlFor="login-username">
              Username
            </label>
            <input
              id="login-username"
              className="login-input"
              autoComplete="username"
              onChange={(e) => setUsernameInput(e.target.value)}
              value={usernameInput}
              type="text"
            />
          </div>

          <div className="login-field">
            <label className="login-label" htmlFor="login-password">
              Password
            </label>
            <input
              id="login-password"
              className="login-input"
              autoComplete="current-password"
              onChange={(e) => setPasswordInput(e.target.value)}
              value={passwordInput}
              type="password"
            />
          </div>

          <button
            type="submit"
            className="login-submit"
            disabled={isSubmitting}
          >
            <AnimatePresence mode="wait">
              {isSubmitting ? (
                <motion.svg
                  key="spinner"
                  initial={{ rotate: 0 }}
                  animate={{ rotate: 360 }}
                  transition={{
                    duration: 1,
                    repeat: Infinity,
                    ease: "linear",
                  }}
                  viewBox="0 0 50 50"
                  style={{ width: 24, height: 24 }}
                  className="spinny"
                  aria-hidden
                >
                  <circle
                    cx="25"
                    cy="25"
                    r="20"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="4"
                    strokeLinecap="round"
                    strokeDasharray="1, 60"
                  />
                </motion.svg>
              ) : (
                <motion.span
                  key="label"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.2 }}
                >
                  Log In
                </motion.span>
              )}
            </AnimatePresence>
          </button>
        </form>
      </div>
    </>
  );
};

export default LogIn;
