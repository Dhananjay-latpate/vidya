import PreNav from "../components/Navbar/PreNav";
import Cards from "../components/Cards/Cards";
import { motion } from "framer-motion";
import Loader from "../components/Loader/Loader";
import { useParams } from "react-router-dom";
import { useEffect, useState } from "react";
import axios from "../api/axiosInstance";

const CourseCategories = () => {
  const [courses, setCourses] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const { id } = useParams();

  useEffect(() => {
    const fetchData = async () => {
      setLoading(true);
      setError(null);
      try {
        const { data } = await axios.post(
          "/api/category/course",
          { CategoryId: id },
          { withCredentials: true }
        );
        setCourses(data);
      } catch (err) {
        console.error("Error fetching courses:", err);
        setError("Failed to load category courses.");
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [id]);

  return (
    <>
      <PreNav name={courses?.category} />
      {error ? <div className="error-message">{error}</div> : null}
      <motion.div
        key={id}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 1, ease: "easeInOut" }}
        className="card-divs-wrap screen-shell screen-shell--catalog"
      >
        {loading && <Loader />}
        {!loading &&
          courses &&
          courses.courses.map((item, index) => (
            <Cards
              key={index}
              imgsrc={item?.photo}
              info={item.cleanedName}
              courseId={item.id}
            />
          ))}
      </motion.div>
    </>
  );
};

export default CourseCategories;
