import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import { useNavigate, useLocation } from "react-router-dom";
import Toast from "../components/Toast/Toast";
import PreNav from "../components/Navbar/PreNav";
import { SCREEN_TITLES } from "../config/navigation.js";
import Admin from "../components/Settings/Admin";
import CourseStudio from "../components/Settings/CourseStudio";
import { useAuth } from "../context/AuthContext";
import axios from "../api/axiosInstance";
const Settings = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const path = location.pathname.split("/").pop();

  const isStaff = user?.role === "admin" || user?.role === "teacher";

  const tabs = [
    { id: "profile", label: "Profile" },
    { id: "display", label: "Display" },
    ...(isStaff ? [{ id: "teaching", label: "Teaching" }] : []),
    ...(user?.role === "admin" ? [{ id: "admin", label: "Admin" }] : []),
  ];

  const validTab = tabs.find((tab) => tab.id === path);
  const [activeTab, setActiveTab] = useState(validTab?.id || tabs[0].id);

  useEffect(() => {
    if (path === "admin" && user?.role !== "admin") {
      navigate(`/settings/${tabs[0].id}`, { replace: true });
      return;
    }

    if (path === "teaching" && !isStaff) {
      navigate(`/settings/${tabs[0].id}`, { replace: true });
      return;
    }

    if (!validTab) {
      navigate(`/settings/${tabs[0].id}`, { replace: true });
    } else {
      setActiveTab(validTab.id);
    }
  }, [location.pathname, navigate, validTab, path, user]);

  const handleTabChange = (tabId) => {
    setActiveTab(tabId);
    navigate(`/settings/${tabId}`, { replace: true });
  };

  return (
    <>
      <PreNav name={SCREEN_TITLES.settings} />
      <div className="settings-container screen-shell screen-shell--settings">
        <div className="settings-tab-bar" role="tablist" aria-label="Settings sections">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={
                activeTab === tab.id
                  ? "settings-tab settings-tab--active"
                  : "settings-tab"
              }
              onClick={(event) => {
                handleTabChange(tab.id);
                event.currentTarget.scrollIntoView({
                  behavior: "smooth",
                  inline: "center",
                  block: "nearest",
                });
              }}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="settings-panel">
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
          >
            {activeTab === "profile" && <ProfileSettings user={user} />}
            {activeTab === "display" && <DisplaySettings />}
            {activeTab === "teaching" && isStaff && <CourseStudio />}
            {activeTab === "admin" && user?.role === "admin" && <Admin />}
          </motion.div>
        </div>
      </div>
    </>
  );
};

const ProfileSettings = ({ user }) => {
  const [newPass, setNewPass] = useState("");
  const [confirmNewPass, setConfirmNewPass] = useState("");
  const [showToast, setShowToast] = useState(false);
  const [toastMessage, setToastMessage] = useState("Completed successfully");
  const [toastType, setToastType] = useState("success");

  const handlePassChange = async () => {
    setShowToast(false);

    if (newPass.length > 0 && confirmNewPass.length > 0) {
      if (newPass !== confirmNewPass) {
        setToastType("error");
        setToastMessage("Passwords don't match");
        setShowToast(true);
        return;
      }

      if (newPass.length < 8) {
        setToastType("error");
        setToastMessage("Password must be at least 8 characters long");
        setShowToast(true);
        return;
      }

      try {
        const response = await axios.post(
          "/api/auth/password-change",
          {
            newPassword: newPass,
          },
          { withCredentials: true }
        );

        setToastType("success");
        setToastMessage("Password changed successfully");
        setShowToast(true);
        setNewPass("");
        setConfirmNewPass("");
      } catch (error) {
        const errorMessage =
          error.response?.data?.message || "Failed to change password";
        setToastType("error");
        setToastMessage(errorMessage);
        setShowToast(true);
        console.error("Password change error:", error);
      }
    } else {
      setToastType("error");
      setToastMessage("Please fill in both password fields");
      setShowToast(true);
    }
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
      <div className="settings-content">
        <h2 className="settings-title">Profile Settings</h2>
        <p className="settings-username">{user?.username}</p>
        <form
          className="password-form"
          onSubmit={(e) => {
            e.preventDefault();
            handlePassChange();
          }}
        >
          <label className="password-form-label" htmlFor="settings-new-password">
            New password
          </label>
          <input
            id="settings-new-password"
            type="password"
            className="password settings-input"
            value={newPass}
            onChange={(e) => setNewPass(e.target.value)}
            autoComplete="new-password"
          />
          <label
            className="password-form-label"
            htmlFor="settings-confirm-password"
          >
            Confirm new password
          </label>
          <input
            id="settings-confirm-password"
            type="password"
            className="password settings-input"
            value={confirmNewPass}
            onChange={(e) => setConfirmNewPass(e.target.value)}
            autoComplete="new-password"
          />
          <button type="submit" className="change-password-button">
            Change password
          </button>
        </form>
      </div>
    </>
  );
};

const DisplaySettings = () => (
  <div className="settings-content">
    <h2 className="settings-title">Display Settings</h2>
    <label className="password-form-label" htmlFor="settings-theme">
      Theme
    </label>
    <select className="settings-select" name="languages" id="settings-theme">
      <option value="academy">Academy (default)</option>
    </select>
  </div>
);
export default Settings;
