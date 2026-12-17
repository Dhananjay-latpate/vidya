#!/usr/bin/env node
/**
 * Choose where lessons stream from: R2 (cheap) or Firebase Storage (safety copy).
 * Every lesson must already be stored in BOTH places (see reconcile.mjs). Only `videoUrl` and
 * `updatedAt` are written, with an exists precondition, after the target link has been verified.
 *
 *   node set-source.mjs status                                   Where does each lesson play from?
 *   node set-source.mjs plan  --to r2|firebase [filters]         Verify targets, change nothing.
 *   node set-source.mjs apply --to r2|firebase [filters]         Verify, write a rollback file, switch.
 *
 * Filters: --section "Science"   --ids a,b,c   --limit 3   (omit all filters to select every lesson)
 *
 * Guard: switching to R2 is refused when R2_PUBLIC_BASE is the shared *.r2.dev test address, which is
 * rate-limited and not meant for production. Set ALLOW_R2_DEV=true only for deliberate short tests.
 * Switching to Firebase is always allowed so a problem can be rolled back in seconds.
 */
import fs from "node:fs";
import { Storage } from "@google-cloud/storage";
import { OAuth2Client } from "google-auth-library";
import { decodeFields, encodeFields, isR2DevBase, publicR2Url, r2KeyForLesson } from "./lib.mjs";

const env = (name, fallback = "") => String(process.env[name] ?? "").trim() || fallback;
const argv = process.argv.slice(2);
const mode = argv[0] || "status";
const flag = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const to = flag("to");
const sectionFilter = flag("section");
const idFilter = flag("ids") ? flag("ids").split(",").map((s) => s.trim()) : null;
const limit = flag("limit") ? Number(flag("limit")) : Infinity;

const projectId = env("FIREBASE_PROJECT_ID");
const databaseId = env("FIRESTORE_DATABASE_ID", "(default)");
const bucketName = env("FIREBASE_STORAGE_BUCKET");
const courseId = env("COURSE_ID", "eklavya_mpsc_group_c");
const r2Public = env("R2_PUBLIC_BASE");
if (!projectId || !bucketName || !r2Public) throw new Error("FIREBASE_PROJECT_ID, FIREBASE_STORAGE_BUCKET and R2_PUBLIC_BASE are required");
if (mode !== "status" && !["r2", "firebase"].includes(to)) throw new Error("--to r2|firebase is required");
if (to === "r2" && isR2DevBase(r2Public) && env("ALLOW_R2_DEV") !== "true") {
  throw new Error("Refusing to switch students to the shared r2.dev address (not for production). Use a custom domain in R2_PUBLIC_BASE, or set ALLOW_R2_DEV=true for a deliberate test.");
}

const auth = new OAuth2Client(env("GOOGLE_OAUTH_CLIENT_ID"), env("GOOGLE_OAUTH_CLIENT_SECRET"));
auth.setCredentials({ refresh_token: env("GOOGLE_REFRESH_TOKEN") });
const bucket = new Storage({ projectId, authClient: auth }).bucket(bucketName);
const base = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${databaseId}/documents`;
const docName = (path) => `projects/${projectId}/databases/${databaseId}/documents/${path}`;
const firestore = async (method, path, body) => {
  const t = (await auth.getAccessToken()).token;
  const r = await fetch(base + path, { method, headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  const d = await r.json();
  if (!r.ok) throw new Error(`${method} ${path}: ${JSON.stringify(d.error)}`);
  return d;
};

const hostOf = (url) =>
  /r2\.dev|r2\.cloudflarestorage/.test(url) || (r2Public && url.startsWith(r2Public)) ? "R2" : /firebasestorage/.test(url) ? "Firebase" : /drive\.google/.test(url) ? "Drive" : "other";

const lessons = (await firestore("GET", `/courses/${courseId}/lessons?pageSize=500`)).documents
  .map((d) => ({ id: d.name.split("/").pop(), ...decodeFields(d.fields) }))
  .filter((l) => l.courseStatus === "published")
  .sort((a, b) => a.orderIndex - b.orderIndex);

if (mode === "status") {
  const by = {};
  for (const l of lessons) {
    by[l.sectionName] ||= {};
    const h = hostOf(l.videoUrl);
    by[l.sectionName][h] = (by[l.sectionName][h] || 0) + 1;
  }
  console.log(JSON.stringify(by, null, 1));
  process.exit(0);
}

const selected = lessons
  .filter((l) => (!sectionFilter || l.sectionName === sectionFilter) && (!idFilter || idFilter.includes(l.id)) && l.storagePath)
  .slice(0, limit);

const probe = async (url, size) => {
  const head = await fetch(url, { method: "HEAD" });
  const range = await fetch(url, { headers: { Range: "bytes=1000000-1001023" } });
  await range.arrayBuffer();
  return head.status === 200 && Number(head.headers.get("content-length")) === size && range.status === 206;
};

const plan = [];
const problems = [];
for (const l of selected) {
  try {
    const file = bucket.file(l.storagePath);
    const [meta] = await file.getMetadata();
    const size = Number(meta.size);
    let target;
    if (to === "firebase") {
      const token = (meta.metadata?.firebaseStorageDownloadTokens || "").split(",")[0];
      if (!token) throw new Error("Firebase copy has no download token");
      target = `https://firebasestorage.googleapis.com/v0/b/${bucketName}/o/${encodeURIComponent(l.storagePath)}?alt=media&token=${token}`;
    } else {
      const keys = [meta.metadata?.r2Key, r2KeyForLesson(l.id, l.storagePath)].filter(Boolean);
      let found = null;
      for (const key of keys) {
        const url = publicR2Url(r2Public, key);
        if (await probe(url, size)) { found = url; break; }
      }
      if (!found) throw new Error("no R2 copy with the same size");
      target = found;
    }
    if (to === "firebase" && !(await probe(target, size))) throw new Error("Firebase link does not answer");
    if (target === l.videoUrl) continue;
    plan.push({ id: l.id, section: l.sectionName, title: l.title, from: l.videoUrl, to: target });
  } catch (e) {
    problems.push(`${l.id}: ${e.message}`);
  }
}
console.log(`selected ${selected.length} lesson(s): ${plan.length} to switch to ${to}, ${selected.length - plan.length - problems.length} already there, ${problems.length} problem(s)`);
for (const p of problems) console.log("  PROBLEM", p);
if (mode === "plan" || problems.length) {
  if (problems.length && mode === "apply") console.log("Nothing changed because of the problems above.");
  process.exit(problems.length ? 1 : 0);
}

const rollback = env("ROLLBACK_FILE", `rollback-set-source-${to}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
fs.writeFileSync(rollback, JSON.stringify(plan, null, 1));
console.log("rollback file:", rollback);
const now = new Date();
for (let i = 0; i < plan.length; i += 10) {
  await firestore("POST", ":commit", {
    writes: plan.slice(i, i + 10).map((p) => ({
      update: { name: docName(`courses/${courseId}/lessons/${p.id}`), fields: encodeFields({ videoUrl: p.to, updatedAt: now }) },
      updateMask: { fieldPaths: ["videoUrl", "updatedAt"] },
      currentDocument: { exists: true },
    })),
  });
}
let bad = 0;
for (const p of plan) {
  const d = decodeFields((await firestore("GET", `/courses/${courseId}/lessons/${p.id}`)).fields);
  const r = await fetch(d.videoUrl, { headers: { Range: "bytes=0-1023" } });
  await r.arrayBuffer();
  if (d.videoUrl !== p.to || ![200, 206].includes(r.status)) bad += 1;
}
console.log(JSON.stringify({ switchedTo: to, lessons: plan.length, readbackProblems: bad }, null, 2));
if (bad) process.exitCode = 1;
