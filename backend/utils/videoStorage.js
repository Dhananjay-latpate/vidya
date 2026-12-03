import multer from "multer";

const VIDEO_MIME = new Set([
  "video/mp4",
  "video/quicktime",
  "video/x-msvideo",
  "video/x-matroska",
  "video/webm",
]);

const fileFilter = (req, file, cb) => {
  const ext = file.originalname?.toLowerCase().match(/\.(mp4|mkv|avi|mov|webm)$/)
    ? true
    : false;
  if (VIDEO_MIME.has(file.mimetype) || ext) {
    cb(null, true);
  } else {
    cb(new Error("Only video files (mp4, mkv, avi, mov, webm) are allowed"), false);
  }
};

export const uploadVideo = multer({
  storage: multer.diskStorage({
    destination: (req, _file, cb) => {
      if (!req.lectureUploadDir) {
        return cb(new Error("Upload path not prepared"));
      }
      cb(null, req.lectureUploadDir);
    },
    filename: (req, _file, cb) => {
      cb(null, req.lectureUploadFilename || "01 lecture.mp4");
    },
  }),
  limits: { fileSize: 1024 * 1024 * 1024 },
  fileFilter,
});