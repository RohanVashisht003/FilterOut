import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { fetchTodaysJobs } from "./fetch-from-gmail.js";
import { filterJobs, MIN_SCORE } from "./filter.js";
import { tailorAll } from "./tailor.js";
import { saveUploadedResume } from "./parse-resume.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
process.chdir(ROOT);

function clearRunFolders() {
  for (const dir of ["input", "output"]) {
    fs.rmSync(path.join(ROOT, dir), { recursive: true, force: true });
    fs.mkdirSync(path.join(ROOT, dir), { recursive: true });
  }
}

function findResumePdf() {
  const resumeDir = path.join(ROOT, "resume");
  if (!fs.existsSync(resumeDir)) return null;
  const preferred = ["base.pdf", "Rohan_Sharma_Resume.pdf", "Rohan Sharma -  Resume.pdf"];
  for (const name of preferred) {
    const filePath = path.join(resumeDir, name);
    if (fs.existsSync(filePath)) return filePath;
  }
  const pdf = fs.readdirSync(resumeDir).find((name) => name.toLowerCase().endsWith(".pdf"));
  return pdf ? path.join(resumeDir, pdf) : null;
}

async function ensureBaseResume() {
  const jsonPath = path.join(ROOT, "resume", "base.json");
  if (fs.existsSync(jsonPath)) return;

  const pdfPath = findResumePdf();
  if (!pdfPath) {
    throw new Error("Put your resume PDF in the resume/ folder, then run npm start again.");
  }

  console.log(`Parsing base resume from ${path.basename(pdfPath)}...`);
  await saveUploadedResume(fs.readFileSync(pdfPath), path.basename(pdfPath));
}

async function main() {
  await ensureBaseResume();

  console.log("1/3 Fetching the latest 100 LinkedIn jobs by posting time...");
  clearRunFolders();
  const fetched = await fetchTodaysJobs();
  console.log(`Fetched ${fetched.savedCount} job posting(s) from ${fetched.emailCount} email(s) on ${fetched.dateLabel}.`);

  console.log("\n2/3 Filtering roles...");
  const filtered = filterJobs();
  console.log(`Kept ${filtered.keptCount} role(s) scoring ${MIN_SCORE}% or higher.`);

  console.log("\n3/3 Tailoring resumes...");
  const tailored = await tailorAll();
  console.log(`\nDone. HTML report: ${tailored.applyFile}`);
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
