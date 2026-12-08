import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { promises as fsp } from "node:fs";
import {
  parseDriveFileId,
  parseDriveLinksFile,
  driveEntryToIngestFile,
} from "../utils/googleDrive.js";

test("parseDriveFileId accepts share and uc URLs", () => {
  assert.equal(
    parseDriveFileId(
      "https://drive.google.com/file/d/1PzG4HdDCU-BsmT_1gQMrmVbXLJTrZtUt/view?usp=sharing",
    ),
    "1PzG4HdDCU-BsmT_1gQMrmVbXLJTrZtUt",
  );
  assert.equal(
    parseDriveFileId(
      "https://drive.google.com/open?id=1PzG4HdDCU-BsmT_1gQMrmVbXLJTrZtUt",
    ),
    "1PzG4HdDCU-BsmT_1gQMrmVbXLJTrZtUt",
  );
  assert.equal(
    parseDriveFileId("1PzG4HdDCU-BsmT_1gQMrmVbXLJTrZtUt"),
    "1PzG4HdDCU-BsmT_1gQMrmVbXLJTrZtUt",
  );
});

test("parseDriveLinksFile supports title|url lines", async () => {
  const file = path.join(
    await fsp.mkdtemp(path.join(os.tmpdir(), "vidya-drive-links-")),
    "links.txt",
  );
  await fsp.writeFile(
    file,
    `# comments ignored
Human Diseases|https://drive.google.com/file/d/1PzG4HdDCU-BsmT_1gQMrmVbXLJTrZtUt/view
https://drive.google.com/file/d/abcDEFghijkLMNOPqrstuvwxy/view
`,
  );
  const entries = await parseDriveLinksFile(file);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].title, "Human Diseases");
  assert.equal(entries[0].fileId, "1PzG4HdDCU-BsmT_1gQMrmVbXLJTrZtUt");
  assert.equal(entries[1].fileId, "abcDEFghijkLMNOPqrstuvwxy");
});

test("driveEntryToIngestFile builds studio-compatible file descriptor", () => {
  const file = driveEntryToIngestFile(
    { fileId: "1PzG4HdDCU-BsmT_1gQMrmVbXLJTrZtUt", title: null },
    {
      destPath: "/tmp/x.mp4",
      filename: "Human Diseases.mp4",
      size: 643 * 1024 * 1024,
    },
  );
  assert.equal(file.title, "Human Diseases");
  assert.equal(file.ext, ".mp4");
  assert.equal(file.driveFileId, "1PzG4HdDCU-BsmT_1gQMrmVbXLJTrZtUt");
});
