import React, { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import Toast from "../Toast/Toast";
import {
  DotsVerticalRounded,
  FolderMinusSolid,
  FolderPlusSolid,
  Plus,
  Refresh,
  Hdd,
  Folder,
  FileBlank,
} from "../../assets";
import axios from "../../api/axiosInstance";
import { roleLabel } from "./CourseStudio";
import { BRAND } from "../../config/brand.js";

const USERS_PAGE_SIZE = 12;

const formatElapsed = (seconds) => {
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return `${minutes}:${String(remainingSeconds).padStart(2, "0")}`;
};

const Admin = () => {
  const [selectedUser, setSelectedUser] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isAddUserModalOpen, setIsAddUserModalOpen] = useState(false);
  const [scanStatus, setScanStatus] = useState({
    running: false,
    progress: 0,
    phase: "",
    startedAt: null,
    totalCourses: 0,
    processedCourses: 0,
  });
  const [scanSchedule, setScanSchedule] = useState({
    enabled: false,
    trigger: "disabled",
    intervalValue: 6,
    intervalUnit: "hours",
    time: "02:00",
    days: [0],
    nextRunAt: null,
    lastRunAt: null,
  });
  const [scheduleDraft, setScheduleDraft] = useState({
    trigger: "disabled",
    intervalValue: 6,
    intervalUnit: "hours",
    time: "02:00",
    days: [0],
  });
  const [savingSchedule, setSavingSchedule] = useState(false);
  const scheduleDirtyRef = useRef(false);
  const [scanElapsed, setScanElapsed] = useState(0);
  const wasScanningRef = useRef(false);
  const [newUserName, setNewUserName] = useState("");
  const [newUserPassword, setNewUserPassword] = useState("");
  const [newUserRole, setNewUserRole] = useState("user");
  const [inputValueRole, setInputValueRole] = useState("user");
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [action, setAction] = useState("");
  const [activeTab, setActiveTab] = useState("profile");
  const [inputValue, setInputValue] = useState(null);
  const [inputValuePass, setInputValuePass] = useState(null);
  const [adminData, setAdminData] = useState(null);
  const [usersPage, setUsersPage] = useState(1);
  const [usersDirectory, setUsersDirectory] = useState({
    users: [],
    total: 0,
    totalPages: 1,
    loading: true,
  });
  const [selectedFolders, setSelectedFolders] = useState([]);
  const [isChoosingFolder, setIsChoosingFolder] = useState(false);
  const [isAddFolderModalOpen, setIsAddFolderModalOpen] = useState(false);
  const [folderDelete, setFolderDelete] = useState(null);
  const [folderDeleteModal, setFolderDeleteModal] = useState(false);
  const [showToast, setShowToast] = useState(false);
  const [toastMessage, setToastMessage] = useState("Completed successfully");
  const [toastType, setToastType] = useState("success");
  const [enrollUserId, setEnrollUserId] = useState("");
  const [enrollCourseId, setEnrollCourseId] = useState("");

  const handleEnrollUser = async () => {
    if (!enrollUserId || !enrollCourseId) return;
    try {
      await axios.post(
        "/api/enrollments",
        { userId: enrollUserId, courseId: enrollCourseId },
        { withCredentials: true },
      );
      setToastMessage("Student enrolled");
      setToastType("success");
      setShowToast(true);
    } catch (error) {
      console.error(error);
      setToastMessage("Enrollment failed");
      setToastType("error");
      setShowToast(true);
    }
  };

  const handleCourseVisibility = async (courseId, visibility) => {
    try {
      await axios.patch(
        `/api/admin/courses/${courseId}`,
        { visibility },
        { withCredentials: true },
      );
      const { data } = await axios.get("/api/admin/admin", {
        withCredentials: true,
      });
      setAdminData(data);
      setToastMessage("Course visibility updated");
      setToastType("success");
      setShowToast(true);
    } catch (error) {
      console.error(error);
      setToastMessage("Failed to update course");
      setToastType("error");
      setShowToast(true);
    }
  };

  useEffect(() => {
    setShowConfirmation(false);
  }, [activeTab]);

  const refreshUsersDirectory = async (page = usersPage) => {
    setUsersDirectory((prev) => ({ ...prev, loading: true }));
    try {
      const { data } = await axios.get("/api/admin/users", {
        params: { page, limit: USERS_PAGE_SIZE },
        withCredentials: true,
      });
      setUsersDirectory({
        users: data.users,
        total: data.total,
        totalPages: data.totalPages,
        loading: false,
      });
      setUsersPage(data.page);
    } catch (error) {
      console.error(error);
      setUsersDirectory((prev) => ({ ...prev, loading: false }));
    }
  };

  useEffect(() => {
    refreshUsersDirectory(1);
  }, []);

  useEffect(() => {
    const fetchData = async () => {
      try {
        const { data } = await axios.get("/api/admin/admin", {
          withCredentials: true,
        });
        setAdminData(data);
      } catch (error) {
        console.error(error);
      }
    };
    fetchData();
  }, []);

  useEffect(() => {
    let isMounted = true;
    let eventSource = null;

    const refreshAdminData = async () => {
      try {
        const { data } = await axios.get("/api/admin/admin", {
          withCredentials: true,
        });
        if (isMounted) setAdminData(data);
      } catch (error) {
        console.error(error);
      }
    };

    const loadStatus = async () => {
      try {
        const { data } = await axios.get("/api/admin/scan/status", {
          withCredentials: true,
        });
        if (!isMounted) return;

        const { schedule, ...status } = data;
        setScanStatus(status);
        if (schedule) setScanSchedule(schedule);
        wasScanningRef.current = Boolean(status.running);
      } catch (error) {
        console.error(error);
      }
    };

    const connectEvents = () => {
      try {
        eventSource = new EventSource("/api/admin/scan/events");

        eventSource.onmessage = (event) => {
          try {
            const data = JSON.parse(event.data);
            const { schedule, ...status } = data;
            setScanStatus(status);
            if (schedule) setScanSchedule(schedule);

            if (!status.running && wasScanningRef.current) {
              refreshAdminData();
              setToastType(status.error ? "error" : "success");
              setToastMessage(status.error ? "scan failed" : "folders scanned");
              setShowToast(true);
            }

            wasScanningRef.current = Boolean(status.running);
          } catch (error) {
            console.error(error);
          }
        };

        eventSource.onerror = () => {
          console.error("Scan event stream disconnected");
        };
      } catch (error) {
        console.error(error);
      }
    };

    loadStatus().finally(() => {
      if (isMounted) connectEvents();
    });

    return () => {
      isMounted = false;
      eventSource?.close();
    };
  }, []);

  useEffect(() => {
    if (scheduleDirtyRef.current) return;
    setScheduleDraft({
      trigger: scanSchedule.trigger || "disabled",
      intervalValue: scanSchedule.intervalValue || 6,
      intervalUnit: scanSchedule.intervalUnit || "hours",
      time: scanSchedule.time || "02:00",
      days:
        Array.isArray(scanSchedule.days) && scanSchedule.days.length
          ? scanSchedule.days
          : [0],
    });
  }, [scanSchedule]);

  useEffect(() => {
    if (!scanStatus.running || !scanStatus.startedAt) {
      setScanElapsed(0);
      return;
    }

    const updateElapsed = () => {
      const startedAt = new Date(scanStatus.startedAt).getTime();
      setScanElapsed(
        Number.isFinite(startedAt)
          ? Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
          : 0
      );
    };

    updateElapsed();
    const timer = setInterval(updateElapsed, 1000);

    return () => clearInterval(timer);
  }, [scanStatus.running, scanStatus.startedAt]);

  const openModal = (user) => {
    setSelectedUser(user);
    setIsModalOpen(true);
    setInputValue(user.username);
    setInputValueRole(user.role || "user");
  };
  const handleUserChangeByAdmin = async () => {
    setShowToast(false);

    if (!inputValue && !inputValuePass) {
      setToastType("error");
      setToastMessage(
        "Please provide either a new username or password to update"
      );
      setShowToast(true);
      return;
    }

    if (inputValue !== null && inputValue.length < 5) {
      setToastType("error");
      setToastMessage("Username must be at least 5 characters long");
      setShowToast(true);
      return;
    }

    if (inputValuePass !== null && inputValuePass.length < 8) {
      setToastType("error");
      setToastMessage("Password must be at least 8 characters long");
      setShowToast(true);
      return;
    }

    const updateData = {};
    if (inputValue) updateData.username = inputValue;
    if (inputValuePass) updateData.password = inputValuePass;
    updateData.id = selectedUser.id;
    if (inputValueRole) updateData.role = inputValueRole;

    try {
      const response = await axios.post("/api/admin/update-user", updateData, {
        withCredentials: true,
      });

      setToastType("success");

      if (inputValue && inputValuePass) {
        setToastMessage("Username and password updated successfully");
      } else if (inputValue) {
        setToastMessage("Username updated successfully");
      } else {
        setToastMessage("Password updated successfully");
      }
      const { data } = await axios.get("/api/admin/admin", {
        withCredentials: true,
      });

      setAdminData(data);
      await refreshUsersDirectory(usersPage);
      setShowToast(true);
      setInputValue(null);
      setInputValuePass(null);
      closeModal();
    } catch (error) {
      const errorMessage =
        error.response?.data?.message || "Failed to update user";
      setToastType("error");
      setToastMessage(errorMessage);
      setShowToast(true);
      console.error("User update error:", error);
    }
  };
  const closeModal = () => {
    setIsModalOpen(false);
    setShowConfirmation(false);
    setActiveTab("profile");
  };

  const openAddUserModal = () => {
    setIsAddUserModalOpen(true);
  };

  const closeAddUserModal = () => {
    setIsAddUserModalOpen(false);
    setNewUserName("");
    setNewUserPassword("");
    setNewUserRole("user");
  };

  const openAddFolderModal = () => {
    setIsAddFolderModalOpen(true);
  };

  const closeAddFolderModal = () => {
    setIsAddFolderModalOpen(false);
  };

  const makeAdmin = async (user) => {
    setShowToast(false);

    try {
      const response = await axios.post(
        "/api/admin/promote-user",
        {
          userId: user.id,
        },
        { withCredentials: true }
      );

      setToastType("success");
      setToastMessage("User has been successfully promoted to admin");
      setShowToast(true);
      const { data } = await axios.get("/api/admin/admin", {
        withCredentials: true,
      });

      setAdminData(data);
      await refreshUsersDirectory(usersPage);
      closeModal();
    } catch (error) {
      const errorMessage =
        error.response?.data?.message || "Failed to promote user to admin";
      setToastType("error");
      setToastMessage(errorMessage);
      setShowToast(true);
      console.error("Admin promotion error:", error);
    }
  };

  const removeUser = async (user) => {
    setShowToast(false);

    try {
      const response = await axios.post(
        "/api/admin/remove-user/",
        { userId: user.id },
        { withCredentials: true }
      );

      setToastType("success");
      setToastMessage("User has been successfully removed");
      setShowToast(true);
      const { data } = await axios.get("/api/admin/admin", {
        withCredentials: true,
      });

      setAdminData(data);
      await refreshUsersDirectory(usersPage);
      closeModal();
    } catch (error) {
      const errorMessage =
        error.response?.data?.message || "Failed to remove user";
      setToastType("error");
      setToastMessage(errorMessage);
      setShowToast(true);
      console.error("User removal error:", error);
    }
  };

  const addUser = async () => {
    setShowToast(false);

    if (!newUserName.trim()) {
      setToastType("error");
      setToastMessage("Username is required");
      setShowToast(true);
      return;
    }

    if (!newUserPassword || newUserPassword.length < 8) {
      setToastType("error");
      setToastMessage("Password must be at least 8 characters long");
      setShowToast(true);
      return;
    }

    if (newUserName.trim().length < 5) {
      setToastType("error");
      setToastMessage("Username must be at least 5 characters long");
      setShowToast(true);
      return;
    }

    try {
      const response = await axios.post(
        "/api/admin/add-user",
        {
          username: newUserName.trim(),
          password: newUserPassword,
          role: newUserRole,
        },
        { withCredentials: true }
      );

      setToastType("success");
      setToastMessage("User has been successfully added");
      setShowToast(true);
      const { data } = await axios.get("/api/admin/admin", {
        withCredentials: true,
      });

      setAdminData(data);
      await refreshUsersDirectory(1);
      setNewUserName("");
      setNewUserPassword("");
      closeAddUserModal();
    } catch (error) {
      const errorMessage =
        error.response?.data?.message || "Failed to add user";
      setToastType("error");
      setToastMessage(errorMessage);
      setShowToast(true);
      console.error("Add user error:", error);
    }
  };

  const handleAction = (actionType) => {
    setAction(actionType);
    setShowConfirmation(true);
  };

  const handleFolderSelected = (path) => {
    if (selectedFolders.includes(path)) {
      setIsChoosingFolder(false);
      return;
    }
    setSelectedFolders([...selectedFolders, path]);
    setIsChoosingFolder(false);
  };

  const handleRemoveFolder = (folderPath) => {
    setSelectedFolders(selectedFolders.filter((path) => path !== folderPath));
  };

  const saveSelectedFolders = async () => {
    try {
      setToastType("warning");
      setToastMessage("adding folders");
      setShowToast(true);
      await axios.post(
        "/api/admin/folders",
        {
          folders: selectedFolders,
        },
        {
          withCredentials: true,
        }
      );
      const { data } = await axios.get("/api/admin/admin", {
        withCredentials: true,
      });

      setAdminData(data);
      closeAddFolderModal();
      setToastType("success");
      setToastMessage("folders added");
      setShowToast(true);
      setTimeout(handleScan, 1000);
    } catch (error) {
      console.error("Error saving folders:", error);
      setToastType("error");
      setToastMessage("error adding folders");
      setShowToast(true);
    }
  };
  const handleScan = async () => {
    if (scanStatus.running) {
      setToastType("warning");
      setToastMessage("scan already in progress");
      setShowToast(true);
      return;
    }

    try {
      const response = await axios.post(
        "/api/admin/scan",
        {},
        { withCredentials: true }
      );

      if (response.status === 202) {
        wasScanningRef.current = true;
        setScanStatus((prev) => ({
          ...prev,
          running: true,
          progress: 0,
          phase: "Starting scan",
          startedAt: new Date().toISOString(),
          totalCourses: 0,
          processedCourses: 0,
          error: null,
        }));
        setToastType("warning");
        setToastMessage("scanning folders");
        setShowToast(true);
      }
    } catch (error) {
      console.error(error);
      const alreadyRunning = error.response?.status === 409;
      setToastType(alreadyRunning ? "warning" : "error");
      setToastMessage(
        alreadyRunning ? "scan already in progress" : "error scanning"
      );
      setShowToast(true);
    }
  };

  const updateScheduleDraft = (patch) => {
    scheduleDirtyRef.current = true;
    setScheduleDraft((prev) => ({ ...prev, ...patch }));
  };

  const toggleScheduleDay = (day) => {
    scheduleDirtyRef.current = true;
    setScheduleDraft((prev) => ({
      ...prev,
      days: prev.days.includes(day)
        ? prev.days.filter((value) => value !== day)
        : [...prev.days, day].sort((a, b) => a - b),
    }));
  };

  const handleScheduleSave = async () => {
    setSavingSchedule(true);

    try {
      const { data } = await axios.post(
        "/api/admin/scan/schedule",
        scheduleDraft,
        { withCredentials: true }
      );

      scheduleDirtyRef.current = false;
      if (data.schedule) setScanSchedule(data.schedule);
      setToastType("success");
      setToastMessage(
        scheduleDraft.trigger === "disabled"
          ? "scheduled scan disabled"
          : "scan schedule updated"
      );
      setShowToast(true);
    } catch (error) {
      console.error(error);
      setToastType("error");
      setToastMessage(
        error?.response?.data?.message || "failed to update scan schedule"
      );
      setShowToast(true);
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleFolderDeleteModal = (item) => {
    setFolderDelete(item);
    setFolderDeleteModal(true);
  };
  const handleFolderDelete = async () => {
    try {
      setToastType("warning");
      setToastMessage("deleting folder");
      setShowToast(true);
      await axios.post(
        "/api/admin/folderdelete",
        { folderId: folderDelete.id },
        { withCredentials: true }
      );
      const { data } = await axios.get("/api/admin/admin", {
        withCredentials: true,
      });

      setAdminData(data);
      setFolderDeleteModal(false);
      setToastType("success");
      setToastMessage("folders deleted");
      setShowToast(true);
    } catch (error) {
      console.error(error);
      setToastType("error");
      setToastMessage("error deleting folder");
      setShowToast(true);
    }
  };
  const confirmAction = () => {
    if (action === "make admin") {
      makeAdmin(selectedUser);
    } else if (action === "remove") {
      removeUser(selectedUser);
    }
    setShowConfirmation(false);
  };

  const cancelAction = () => {
    setShowConfirmation(false);
  };

  const tabs = [
    { id: "profile", label: "Profile" },
    { id: "admin", label: "Admin" },
  ];

  const scheduleOptions = [
    { value: "disabled", label: "Disabled" },
    { value: "interval", label: "Interval" },
    { value: "daily", label: "Daily" },
    { value: "weekly", label: "Weekly" },
    { value: "startup", label: "On application startup" },
  ];

  const weekdayOptions = [
    { value: 1, label: "Mon" },
    { value: 2, label: "Tue" },
    { value: 3, label: "Wed" },
    { value: 4, label: "Thu" },
    { value: 5, label: "Fri" },
    { value: 6, label: "Sat" },
    { value: 0, label: "Sun" },
  ];

  const scanProgress = Math.max(
    0,
    Math.min(100, Number(scanStatus.progress) || 0)
  );

  const FileBrowser = ({ onSelect }) => {
    const [currentPath, setCurrentPath] = useState("");
    const [items, setItems] = useState([]);
    const [drives, setDrives] = useState([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    const [parentDirectory, setParentDirectory] = useState(null);

    const fetchDrives = async () => {
      try {
        setLoading(true);
        const response = await axios.get("/api/drive/drives", {
          withCredentials: true,
        });
        if (response.status !== 200) throw new Error("Failed to fetch drives");
        const { data } = response;
        setDrives(data);
        if (!currentPath && data.length > 0) {
          const firstAccessibleDrive = data.find((drive) => drive.accessible);
          if (firstAccessibleDrive) {
            fetchDirectory(firstAccessibleDrive.path);
          }
        }
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    };

    const fetchDirectory = async (path) => {
      try {
        setLoading(true);
        setError(null);
        const response = await axios.get(
          `/api/drive/browse?path=${encodeURIComponent(path)}`,
          { withCredentials: true }
        );
        if (response.status !== 200)
          throw new Error("Failed to fetch directory contents");
        const { data } = response;
        setItems(data.items);
        setCurrentPath(data.currentPath);
        setParentDirectory(data.parentDirectory);
      } catch (err) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    };

    const handleBack = () => {
      if (parentDirectory) {
        fetchDirectory(parentDirectory);
      }
    };

    const formatFileSize = (bytes) => {
      if (bytes === null) return "N/A";
      const sizes = ["Bytes", "KB", "MB", "GB", "TB"];
      if (bytes === 0) return "0 Bytes";
      const i = parseInt(Math.floor(Math.log(bytes) / Math.log(1024)));
      return Math.round(bytes / Math.pow(1024, i), 2) + " " + sizes[i];
    };

    useEffect(() => {
      fetchDrives();
    }, []);

    return (
      <div className="drive-container-admin">
        <div className="drive-setup">
          <div className="drive-title">Choose the Course directory</div>
        </div>
        <div className="drives">
          {drives.map((drive) => (
            <div
              key={drive.label}
              onClick={() => drive.accessible && fetchDirectory(drive.path)}
              className={`drive ${
                drive.accessible ? "accessible-drive" : "not-allowed-drive"
              }`}
            >
              <div className="drive-details">
                <div className="drive-icon">
                  <Hdd />
                </div>
                <div className="drive-info">
                  <div className="drive-label">{drive.label}</div>
                  <div className="drive-path">{drive.path}</div>
                </div>
              </div>
            </div>
          ))}
        </div>
        <div className="current-path">Current Path - {currentPath}</div>
        {parentDirectory && (
          <div className="parent-directory" onClick={handleBack}>
            ...
          </div>
        )}
        {loading ? (
          <div className="loading">Loading...</div>
        ) : (
          <div className="folder-list">
            {items.map((item) => (
              <div
                key={item.path}
                className="items"
                onClick={() =>
                  item.isDirectory ? fetchDirectory(item.path) : ""
                }
              >
                {item.isDirectory ? <Folder /> : <FileBlank />}
                <div className="item-lable">{item.name}</div>
                {!item.isDirectory && (
                  <span className="item-size">{formatFileSize(item.size)}</span>
                )}
              </div>
            ))}
          </div>
        )}
        {error && <div className="error">{error}</div>}
        <div
          className="select-folder"
          style={{ justifyContent: "space-around" }}
        >
          <div
            onClick={() => {
              onSelect(currentPath);
            }}
          >
            Select
          </div>
          <div onClick={() => setIsChoosingFolder(false)}>Close</div>
        </div>
      </div>
    );
  };

  const renderTabContent = () => {
    switch (activeTab) {
      case "profile":
        return (
          <div className="modal-profile">
            <div className="modal-heading">{selectedUser.username}</div>
            <label htmlFor="">Username</label>
            <input
              type="text"
              className="input"
              onChange={(e) => setInputValue(e.target.value)}
              value={inputValue}
            />
            <label htmlFor="">Password</label>
            <input
              className="input"
              onChange={(e) => setInputValuePass(e.target.value)}
              value={inputValuePass}
              type="password"
            />
            <label htmlFor="user-role">Role</label>
            <select
              id="user-role"
              className="scan-trigger-select"
              value={inputValueRole}
              onChange={(e) => setInputValueRole(e.target.value)}
            >
              <option value="user">Student</option>
              <option value="teacher">Teacher</option>
              <option value="admin">Admin</option>
            </select>
            <motion.div
              className="modal-buttons"
              whileHover={{ scale: 1.1 }}
              whileTap={{ scale: 0.95 }}
              style={{ color: "#00a6a6" }}
              onClick={handleUserChangeByAdmin}
            >
              Save
            </motion.div>
          </div>
        );
      case "admin":
        return (
          <>
            <div className="user-edit-title">{selectedUser.username}</div>
            <div className="modal-action-button">
              <motion.div
                className="modal-buttons"
                whileHover={{ scale: 1.1 }}
                whileTap={{ scale: 0.95 }}
                style={{ color: "#00a6a6" }}
                onClick={() => handleAction("make admin")}
              >
                Make Admin
              </motion.div>
              <motion.div
                className="modal-buttons"
                whileHover={{ scale: 1.1 }}
                whileTap={{ scale: 0.95 }}
                style={{ color: "#e20044" }}
                onClick={() => handleAction("remove")}
              >
                Remove User
              </motion.div>
            </div>
            {showConfirmation && (
              <div className="confirmation-popup">
                <p className="confirmation-message">
                  Are you sure you want to {action} {selectedUser?.username}?
                </p>
                <div className="confirmation-buttons">
                  <motion.div
                    className="modal-buttons"
                    whileHover={{ scale: 1.1 }}
                    whileTap={{ scale: 0.95 }}
                    style={{
                      color: action === "make admin" ? "#00a6a6" : "#e20044",
                    }}
                    onClick={confirmAction}
                  >
                    Yes
                  </motion.div>
                  <motion.div
                    className="modal-buttons"
                    whileHover={{ scale: 1.1 }}
                    whileTap={{ scale: 0.95 }}
                    style={{ color: "#0a2463" }}
                    onClick={cancelAction}
                  >
                    No
                  </motion.div>
                </div>
              </div>
            )}
          </>
        );
      default:
        return null;
    }
  };

  return (
    <div className="settings-content">
      {showToast && (
        <Toast
          message={toastMessage}
          type={toastType}
          duration={3000}
          onClose={() => setShowToast(false)}
        />
      )}
      <h2 className="settings-title">Admin</h2>

      <section className="admin-users-section">
        <div className="admin-users-header">
          <h3 className="admin-section-title">
            User directory
            <span className="admin-users-count">
              {usersDirectory.total} total
            </span>
          </h3>
          <button
            type="button"
            className="admin-add-user-btn"
            onClick={openAddUserModal}
          >
            <Plus />
            Add user
          </button>
        </div>
        {usersDirectory.loading ? (
          <p className="admin-users-hint">Loading users…</p>
        ) : usersDirectory.users.length === 0 ? (
          <p className="admin-users-hint">No users in the database.</p>
        ) : (
          <ul className="admin-user-list">
            {usersDirectory.users.map((user) => (
              <li key={user.id} className="admin-user-row">
                <div className="admin-user-row-main">
                  <span className="admin-user-name">{user.username}</span>
                  <span className="user-role-badge">{roleLabel(user.role)}</span>
                </div>
                <button
                  type="button"
                  className="admin-user-edit-btn"
                  title="Edit user"
                  onClick={() => openModal(user)}
                >
                  <DotsVerticalRounded />
                </button>
              </li>
            ))}
          </ul>
        )}
        {usersDirectory.totalPages > 1 && (
          <div className="admin-pagination">
            <button
              type="button"
              className="admin-page-btn"
              disabled={usersPage <= 1 || usersDirectory.loading}
              onClick={() => refreshUsersDirectory(usersPage - 1)}
            >
              Previous
            </button>
            <span className="admin-page-indicator">
              Page {usersPage} of {usersDirectory.totalPages}
            </span>
            <button
              type="button"
              className="admin-page-btn"
              disabled={
                usersPage >= usersDirectory.totalPages || usersDirectory.loading
              }
              onClick={() => refreshUsersDirectory(usersPage + 1)}
            >
              Next
            </button>
          </div>
        )}
      </section>

      <h3 className="admin-section-title">Library folders</h3>
      {adminData &&
        adminData.folders.map((item) => (
          <div className="folder-div" key={item.id}>
            <div className="folder-name-div">{item.directory}</div>
            <span onClick={() => handleFolderDeleteModal(item)}>
              <FolderMinusSolid />
            </span>
          </div>
        ))}
      {folderDeleteModal && (
        <div className="modal-overlay">
          <div className="modal small-modal">
            <div className="confiramation-dialog">
              <div className="dialog-message">
                Are you sure want to delete :
              </div>
              <div className="dialog-directory">{folderDelete.directory}</div>
            </div>
            <div className="confiramtion-button-group">
              <div className="yes-button" onClick={handleFolderDelete}>
                Yes
              </div>
              <div
                className="cancel-button"
                onClick={() => setFolderDeleteModal(false)}
              >
                Cancel
              </div>
            </div>
          </div>
        </div>
      )}
      <div className="folders-action-group">
        <div style={{ cursor: "pointer" }} onClick={openAddFolderModal}>
          Add Folder
          <div className="svg-div folder-plus">
            <FolderPlusSolid />
          </div>
        </div>
        <div
          style={{
            cursor: scanStatus.running ? "not-allowed" : "pointer",
            opacity: scanStatus.running ? 0.6 : 1,
          }}
          onClick={scanStatus.running ? undefined : handleScan}
        >
          Scan Folders
          <div
            className={`svg-div folder-refresh ${
              scanStatus.running ? "rotating" : ""
            }`}
          >
            <Refresh />
          </div>
        </div>
      </div>
      {scanStatus.running && (
        <div className="scan-progress-card">
          <div className="scan-progress-header">
            <span>Scanning library...</span>
            <span>{scanProgress}%</span>
          </div>
          <div className="scan-progress-track">
            <motion.div
              className="scan-progress-fill"
              initial={{ width: 0 }}
              animate={{ width: `${scanProgress}%` }}
            />
          </div>
          <div className="scan-progress-phase">
            {scanStatus.phase || "Preparing scan"}
          </div>
          <div className="scan-progress-meta">
            <span>
              {scanStatus.totalCourses > 0
                ? `${scanStatus.processedCourses}/${scanStatus.totalCourses} courses`
                : "Preparing courses"}
            </span>
            <span>{formatElapsed(scanElapsed)} elapsed</span>
          </div>
        </div>
      )}
      <div className="scan-schedule">
        <label className="scan-schedule-label" htmlFor="scan-trigger">
          Scheduled Scan
        </label>
        <div className="scan-schedule-controls">
          <select
            className="scan-trigger-select"
            id="scan-trigger"
            value={scheduleDraft.trigger}
            onChange={(event) =>
              updateScheduleDraft({ trigger: event.target.value })
            }
          >
            {scheduleOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {(scheduleDraft.trigger === "interval" ||
            scheduleDraft.trigger === "daily" ||
            scheduleDraft.trigger === "weekly") && (
            <div className="scan-schedule-fields">
              {scheduleDraft.trigger === "interval" && (
                <>
                  <input
                    className="scan-number-input"
                    type="number"
                    min="1"
                    value={scheduleDraft.intervalValue}
                    onChange={(event) =>
                      updateScheduleDraft({
                        intervalValue: Number(event.target.value),
                      })
                    }
                  />
                  <select
                    className="scan-unit-select"
                    value={scheduleDraft.intervalUnit}
                    onChange={(event) =>
                      updateScheduleDraft({ intervalUnit: event.target.value })
                    }
                  >
                    <option value="minutes">minutes</option>
                    <option value="hours">hours</option>
                  </select>
                </>
              )}
              {(scheduleDraft.trigger === "daily" ||
                scheduleDraft.trigger === "weekly") && (
                <input
                  className="scan-time-input"
                  type="time"
                  value={scheduleDraft.time}
                  onChange={(event) =>
                    updateScheduleDraft({ time: event.target.value })
                  }
                />
              )}
            </div>
          )}
          {scheduleDraft.trigger === "weekly" && (
            <div className="scan-weekdays">
              {weekdayOptions.map((day) => (
                <label
                  key={day.value}
                  className={`scan-weekday ${
                    scheduleDraft.days.includes(day.value) ? "active" : ""
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={scheduleDraft.days.includes(day.value)}
                    onChange={() => toggleScheduleDay(day.value)}
                  />
                  {day.label}
                </label>
              ))}
            </div>
          )}
          <button
            className="scan-schedule-save"
            type="button"
            onClick={handleScheduleSave}
            disabled={savingSchedule}
          >
            {savingSchedule ? "Saving..." : "Save"}
          </button>
        </div>
        {scheduleDraft.trigger === "startup" && (
          <div className="scan-schedule-next">
            {BRAND.serverStartHint}
          </div>
        )}
        {scanSchedule.nextRunAt && (
          <div className="scan-schedule-next">
            Next scan: {new Date(scanSchedule.nextRunAt).toLocaleString()}
          </div>
        )}
        {scanSchedule.lastRunAt && (
          <div className="scan-schedule-next">
            Last scan: {new Date(scanSchedule.lastRunAt).toLocaleString()}
          </div>
        )}
      </div>
      <div className="users-title">Classes & enrollment</div>
      <p className="scan-schedule-next">
        Set a course to &quot;Enrolled only&quot; and enable{" "}
        <code>FEATURE_ENROLLMENT=true</code> on the server to restrict access.
      </p>
      <div className="enrollment-panel">
        <label htmlFor="enroll-user">Student</label>
        <select
          id="enroll-user"
          className="scan-trigger-select"
          value={enrollUserId}
          onChange={(e) => setEnrollUserId(e.target.value)}
        >
          <option value="">Select user</option>
          {adminData?.users
            ?.filter((user) => user.role === "user")
            .map((user) => (
              <option key={user.id} value={user.id}>
                {user.username}
              </option>
            ))}
        </select>
        <label htmlFor="enroll-course">Course</label>
        <select
          id="enroll-course"
          className="scan-trigger-select"
          value={enrollCourseId}
          onChange={(e) => setEnrollCourseId(e.target.value)}
        >
          <option value="">Select course</option>
          {adminData?.courses?.map((course) => (
            <option key={course.id} value={course.id}>
              {course.cleanedName}
            </option>
          ))}
        </select>
        <motion.div
          className="modal-buttons"
          whileHover={{ scale: 1.05 }}
          whileTap={{ scale: 0.95 }}
          style={{ color: "#00a6a6", marginTop: "0.75rem" }}
          onClick={handleEnrollUser}
        >
          Enroll student
        </motion.div>
      </div>
      <div className="course-visibility-list">
        {adminData?.courses?.map((course) => (
          <div key={course.id} className="course-visibility-row">
            <span>{course.cleanedName}</span>
            <select
              className="scan-trigger-select"
              value={course.visibility || "open"}
              onChange={(e) =>
                handleCourseVisibility(course.id, e.target.value)
              }
            >
              <option value="open">Open</option>
              <option value="enrolled_only">Enrolled only</option>
              <option value="hidden">Hidden</option>
            </select>
          </div>
        ))}
      </div>
      {isModalOpen && (
          <div className="modal-overlay">
            <div className="modal">
              <div className="tabs-container">
                <div className="tabs">
                  {tabs.map((tab) => (
                    <div
                      key={tab.id}
                      className={`tab ${
                        activeTab === tab.id ? "active-tab" : ""
                      }`}
                      onClick={() => setActiveTab(tab.id)}
                    >
                      {tab.label}
                    </div>
                  ))}
                </div>
                <div className="tab-content">{renderTabContent()}</div>
              </div>
              <motion.div
                className="modal-buttons"
                whileHover={{ scale: 1.1 }}
                whileTap={{ scale: 0.95 }}
                style={{ color: "#45312d", marginTop: "1rem" }}
                onClick={closeModal}
              >
                Close
              </motion.div>
            </div>
          </div>
        )}
        {isAddUserModalOpen && (
          <div className="modal-overlay">
            <div className="modal medium-modal">
              <div className="add-user-modal">
                <div className="modal-heading">Add New User</div>
                <label htmlFor="">username</label>
                <input
                  className="input"
                  type="text"
                  value={newUserName}
                  onChange={(e) => setNewUserName(e.target.value)}
                  autoFocus
                />
                <label htmlFor="">password</label>
                <input
                  className="input"
                  type="password"
                  value={newUserPassword}
                  onChange={(e) => setNewUserPassword(e.target.value)}
                />
                <label htmlFor="new-user-role">Role</label>
                <select
                  id="new-user-role"
                  className="scan-trigger-select"
                  value={newUserRole}
                  onChange={(e) => setNewUserRole(e.target.value)}
                >
                  <option value="user">Student</option>
                  <option value="teacher">Teacher</option>
                  <option value="admin">Admin</option>
                </select>
                <div className="modal-buttons-group-user">
                  <motion.div
                    className="modal-buttons"
                    whileHover={{ scale: 1.1 }}
                    whileTap={{ scale: 0.95 }}
                    style={{ color: "#00a6a6" }}
                    onClick={addUser}
                  >
                    Add User
                  </motion.div>
                  <motion.div
                    className="modal-buttons"
                    whileHover={{ scale: 1.1 }}
                    whileTap={{ scale: 0.95 }}
                    style={{ color: "#45312d" }}
                    onClick={closeAddUserModal}
                  >
                    Cancel
                  </motion.div>
                </div>
              </div>
            </div>
          </div>
        )}
        {isAddFolderModalOpen && (
          <div className="modal-overlay">
            <div className="add-folder-modal">
              {isChoosingFolder ? (
                <FileBrowser onSelect={handleFolderSelected} />
              ) : (
                <>
                  <div className="selected-folders-container">
                    <div className="folders-setup">
                      <div className="folders-title">
                        Add Folders to scan for courses
                      </div>
                    </div>
                    <div className="folders-list">
                      {selectedFolders.map((folder, index) => (
                        <div key={index} className="selected-folder">
                          <div className="folder-path">{folder}</div>
                          <div
                            onClick={() => handleRemoveFolder(folder)}
                            className="remove-folder"
                          >
                            <FolderMinusSolid />
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="add-folder-button-wrap">
                      <div
                        onClick={() => setIsChoosingFolder(true)}
                        className="add-folder-button"
                      >
                        <Plus />
                        Add Folder
                      </div>
                    </div>
                  </div>

                  <div className="folder-actions">
                    <div
                      className="save-cancel-folder-buttons"
                      onClick={saveSelectedFolders}
                    >
                      Save Folders
                    </div>

                    <div
                      className="save-cancel-folder-buttons"
                      onClick={closeAddFolderModal}
                    >
                      Cancel
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
    </div>
  );
};

export default Admin;
