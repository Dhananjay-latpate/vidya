import { useState, useEffect } from "react";
import FirstStartUp from "./pages/FirstStartUp";
import Background from "./components/Background/Background";
import AnimatedRoutes from "./AnimatedRoutes";
import TeacherUpload from "./pages/TeacherUpload";
import { AuthProvider } from "./context/AuthContext";
import { UploadJobsProvider } from "./context/UploadJobsContext";
import UploadProgressPanel from "./components/Settings/UploadProgressPanel";
import "./style.css";
import "./styles/mobile-app.css";
import axios from "./api/axiosInstance.js";
import {
  BrowserRouter as Router,
  Routes,
  Route,
  useLocation,
} from "react-router-dom";
import { SkeletonLoader } from "./assets/index.jsx";

const AppShell = ({ firstStartUp }) => {
  const location = useLocation();
  const isTeacherUpload = location.pathname.startsWith("/upload/");

  if (isTeacherUpload) {
    return (
      <Routes>
        <Route path="/upload/:token" element={<TeacherUpload />} />
      </Routes>
    );
  }

  return (
    <>
      <Background />
      {firstStartUp ? <FirstStartUp /> : <AnimatedRoutes />}
      <UploadProgressPanel />
    </>
  );
};

const App = () => {
  const [data, setData] = useState(null);
  const fetchData = async () => {
    try {
      const res = await axios.get("/isFirstStartUp");
      setData(res.data);
    } catch (error) {
      console.error("Error fetching data:", error);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  if (data === null) {
    return (
      <Router>
        <Background />
        <SkeletonLoader />
      </Router>
    );
  }

  return (
    <Router>
      <AuthProvider>
        <UploadJobsProvider>
          <AppShell firstStartUp={data} />
        </UploadJobsProvider>
      </AuthProvider>
    </Router>
  );
};

export default App;
