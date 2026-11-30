import { useState, useEffect } from "react";
import FirstStartUp from "./pages/FirstStartUp";
import Background from "./components/Background/Background";
import AnimatedRoutes from "./AnimatedRoutes";
import { AuthProvider } from "./context/AuthContext";
import { BrandProvider } from "./context/BrandContext";
import "./style.css";
import axios from "./api/axiosInstance.js";
import { BrowserRouter as Router } from "react-router-dom";
import { SkeletonLoader } from "./assets/index.jsx";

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
        <BrandProvider>
          <Background />
          <SkeletonLoader />
        </BrandProvider>
      </Router>
    );
  }

  return (
    <Router>
      <BrandProvider>
        <AuthProvider>
          <Background />
          {data ? <FirstStartUp /> : <AnimatedRoutes />}
        </AuthProvider>
      </BrandProvider>
    </Router>
  );
};

export default App;
