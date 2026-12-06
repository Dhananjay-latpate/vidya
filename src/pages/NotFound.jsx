import { Link } from "react-router-dom";
import PreNav from "../components/Navbar/PreNav";
import { useAuth } from "../context/AuthContext";

const NotFound = () => {
  const { user } = useAuth();

  return (
    <>
      {user ? <PreNav name="Not found" /> : null}
      <div className="not-found-shell">
        <h1 className="not-found-title">Page not found</h1>
        <p className="not-found-copy">
          That link does not match any screen in the app.
        </p>
        <Link className="not-found-link" to={user ? "/" : "/login"}>
          {user ? "Go to Home" : "Go to Log In"}
        </Link>
      </div>
    </>
  );
};

export default NotFound;
