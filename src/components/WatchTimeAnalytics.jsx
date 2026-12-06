import React from "react";

const ORDERED_DAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

const formatTime = (duration) => {
  if (duration < 60) {
    return `${Math.round(duration)}s`;
  }
  if (duration < 3600) {
    return `${(duration / 60).toFixed(1)}m`;
  }
  if (duration < 86400) {
    return `${(duration / 3600).toFixed(1)}h`;
  }
  return `${(duration / 86400).toFixed(1)}d`;
};

const WatchTimeAnalytics = ({ weeklyWatchTime, categoryWatchTime }) => {
  const byDay = weeklyWatchTime?.watchTimeByDay ?? {};
  const dayValues = ORDERED_DAYS.map((day) => byDay[day] || 0);
  const maxDailyWatchTime = Math.max(...dayValues, 0);
  const weekTotal = dayValues.reduce((sum, v) => sum + v, 0);

  const categories = categoryWatchTime?.categoryWatchtime ?? [];
  const maxCategoryWatchTime =
    categories.length > 0
      ? Math.max(...categories.map((cat) => cat.watchtime))
      : 0;

  const chartMaxPx = 88;

  return (
    <div className="watch-time-analytics analytics-card">
      <div className="watch-time-analytics-graph">
        <h3 className="watch-time-title">Watch Time Analytics</h3>
        <p className="watch-time-details">Your learning activity this week</p>

        {weekTotal < 1 ? (
          <p className="analytics-empty">No watch time recorded this week yet.</p>
        ) : (
          <div className="analytics-week-chart" aria-hidden>
            {ORDERED_DAYS.map((day, index) => {
              const watchSeconds = dayValues[index];
              const barHeightPx =
                maxDailyWatchTime > 0
                  ? Math.max(
                      6,
                      (watchSeconds / maxDailyWatchTime) * chartMaxPx,
                    )
                  : 6;
              return (
                <div className="analytics-week-column" key={day}>
                  <span className="analytics-week-value">
                    {watchSeconds > 0 ? formatTime(watchSeconds) : ""}
                  </span>
                  <div
                    className="analytics-week-bar"
                    style={{ height: `${barHeightPx}px` }}
                  />
                  <span className="analytics-week-day">
                    {day.substring(0, 3)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="watch-time-analytics-categories">
        <p className="watch-time-category-details">
          Your watch time by categories
        </p>
        {categories.length === 0 ? (
          <p className="analytics-empty">No category watch time yet.</p>
        ) : (
          <ul className="analytics-category-list">
            {categories.map((category) => {
              const widthPct =
                maxCategoryWatchTime > 0
                  ? (category.watchtime / maxCategoryWatchTime) * 100
                  : 0;
              return (
                <li key={category.category} className="analytics-category-row">
                  <span className="analytics-category-name">
                    {category.category}
                  </span>
                  <div className="analytics-category-track">
                    <div
                      className="analytics-category-fill"
                      style={{ width: `${Math.max(widthPct, 2)}%` }}
                    />
                  </div>
                  <span className="analytics-category-time">
                    {category.watchtime > 0
                      ? formatTime(category.watchtime)
                      : "—"}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
};

export default WatchTimeAnalytics;