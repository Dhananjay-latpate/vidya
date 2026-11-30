import { createContext, useContext, useEffect, useMemo, useState } from "react";
import axios from "../api/axiosInstance.js";

const defaultBrand = {
  appName: "Eklavya Foundation",
  shortName: "Eklavya",
  tagline: "A media server for video lectures",
  welcomeDescription: "",
  publisher: "Eklavya Foundation",
  website: "",
  pageTitle: "Eklavya Foundation — Lecture Media Server",
};

const BrandContext = createContext(defaultBrand);

export const BrandProvider = ({ children }) => {
  const [brand, setBrand] = useState(defaultBrand);

  useEffect(() => {
    axios
      .get("/api/brand")
      .then((res) => {
        setBrand({ ...defaultBrand, ...res.data });
        if (res.data?.pageTitle) {
          document.title = res.data.pageTitle;
        }
      })
      .catch(() => setBrand(defaultBrand));
  }, []);

  const value = useMemo(() => brand, [brand]);
  return <BrandContext.Provider value={value}>{children}</BrandContext.Provider>;
};

export const useBrand = () => useContext(BrandContext);