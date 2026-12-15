import { Navigate, Route, Routes, useParams } from "react-router-dom";
import UploadGate from "./UploadGate.jsx";

const App = () => (
  <Routes>
    <Route path="/:token" element={<UploadGate />} />
    <Route path="/t/:token" element={<TokenAlias />} />
    <Route path="*" element={<MissingLink />} />
  </Routes>
);

const TokenAlias = () => {
  const { token } = useParams();
  return <Navigate to={`/${token}`} replace />;
};

const MissingLink = () => (
  <div className="portal-page">
    <div className="portal-shell">
      <div className="portal-card">
        <p className="portal-kicker">Teacher upload</p>
        <h1 className="portal-title">Link required</h1>
        <p className="portal-sub">
          Open the special upload URL you were given. It looks like{" "}
          <code>…/abc123…</code> and needs the 6-digit PIN.
        </p>
      </div>
    </div>
  </div>
);

export default App;
