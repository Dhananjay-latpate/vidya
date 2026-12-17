#!/usr/bin/env node
/**
 * Read-only report: is every lesson's video present in BOTH Firebase Storage and R2 (same size)?
 *
 *   node reconcile.mjs            Print a table of gaps and a per-section summary.
 *   node reconcile.mjs --json     Also write reconcile-report.json.
 *
 * R2 location of a lesson's copy: the `lectures/fb_<lessonId>/master.<ext>` key written by
 * firebase-to-r2.mjs, or the original `lectures/<lectureId>/master.<ext>` key that publish.mjs stored
 * as `r2Key` metadata on the Firebase object. Nothing is changed.
 */
import fs from "node:fs";
import { Storage } from "@google-cloud/storage";
import { OAuth2Client } from "google-auth-library";
import { decodeFields, publicR2Url, r2KeyForLesson } from "./lib.mjs";

const env = (name, fallback = "") => String(process.env[name] ?? "").trim() || fallback;
const projectId = env("FIREBASE_PROJECT_ID");
const databaseId = env("FIRESTORE_DATABASE_ID", "(default)");
const bucketName = env("FIREBASE_STORAGE_BUCKET");
const courseId = env("COURSE_ID", "eklavya_mpsc_group_c");
const r2Public = env("R2_PUBLIC_BASE");
if (!projectId || !bucketName || !r2Public) throw new Error("FIREBASE_PROJECT_ID, FIREBASE_STORAGE_BUCKET and R2_PUBLIC_BASE are required");

const auth = new OAuth2Client(env("GOOGLE_OAUTH_CLIENT_ID"), env("GOOGLE_OAUTH_CLIENT_SECRET"));
auth.setCredentials({ refresh_token: env("GOOGLE_REFRESH_TOKEN") });
const bucket = new Storage({ projectId, authClient: auth }).bucket(bucketName);

const token = async () => (await auth.getAccessToken()).token;
const listRes = await fetch(
  `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents/courses/${courseId}/lessons?pageSize=500`,
  { headers: { Authorization: `Bearer ${await token()}` } },
);
const lessons = (await listRes.json()).documents
  .map((d) => ({ id: d.name.split("/").pop(), ...decodeFields(d.fields) }))
  .filter((l) => l.courseStatus === "published")
  .sort((a, b) => a.orderIndex - b.orderIndex);

const [files] = await bucket.getFiles({ prefix: `lectures/${courseId}/` });
const fbByPath = new Map(files.map((f) => [f.name, f]));

const head = async (url) => {
  try {
    const r = await fetch(url, { method: "HEAD" });
    return r.status === 200 ? Number(r.headers.get("content-length")) : null;
  } catch {
    return null;
  }
};

const rows = [];
for (const l of lessons) {
  const fbFile = l.storagePath ? fbByPath.get(l.storagePath) : null;
  const fbSize = fbFile ? Number(fbFile.metadata.size) : null;
  let r2Size = null;
  let r2Key = null;
  const candidates = [];
  if (fbFile?.metadata?.metadata?.r2Key) candidates.push(fbFile.metadata.metadata.r2Key);
  if (l.storagePath) candidates.push(r2KeyForLesson(l.id, l.storagePath));
  for (const key of candidates) {
    const size = await head(publicR2Url(r2Public, key));
    if (size) { r2Size = size; r2Key = key; break; }
  }
  const state =
    fbSize && r2Size ? (fbSize === r2Size ? "BOTH" : "SIZE-MISMATCH") : fbSize ? "FIREBASE-ONLY" : r2Size ? "R2-ONLY" : "NEITHER (Drive/link only)";
  rows.push({ id: l.id, section: l.sectionName, order: l.orderIndex, title: l.title, state, fbSize, r2Size, r2Key, playsFrom: /r2\.dev/.test(l.videoUrl) ? "R2" : /firebasestorage/.test(l.videoUrl) ? "Firebase" : /drive\.google/.test(l.videoUrl) ? "Drive" : "other" });
}

const summary = {};
for (const r of rows) {
  summary[r.section] ||= {};
  summary[r.section][r.state] = (summary[r.section][r.state] || 0) + 1;
}
console.log("Dual-store status per section:");
for (const [s, v] of Object.entries(summary)) console.log(`  ${s.padEnd(16)} ${JSON.stringify(v)}`);
const gaps = rows.filter((r) => r.state !== "BOTH");
console.log(`\nLessons: ${rows.length} | in both stores: ${rows.length - gaps.length} | gaps: ${gaps.length}`);
for (const g of gaps) console.log(`  ${g.state.padEnd(26)} ${g.section.padEnd(16)} #${g.order} ${g.id} | ${g.title.slice(0, 50)}`);
const playing = {};
for (const r of rows) playing[r.playsFrom] = (playing[r.playsFrom] || 0) + 1;
console.log("\nStudents currently stream from:", JSON.stringify(playing));
if (process.argv.includes("--json")) fs.writeFileSync("reconcile-report.json", JSON.stringify(rows, null, 1));
