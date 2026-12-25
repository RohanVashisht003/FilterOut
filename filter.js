import fs from "fs";
import path from "path";
import { pathToFileURL } from "url";
import { scoreJob } from "./tailor.js";

export const MIN_SCORE = 55;

const ROOT = process.cwd();
const INPUT_DIR = path.join(ROOT, "input");
const OUTPUT_DIR = path.join(ROOT, "output");
const BASE_RESUME_PATH = path.join(ROOT, "resume", "base.json");

function readJd(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  const company = (raw.match(/^Company:\s*(.+)$/m) || [])[1]?.trim() || "Unknown Company";
  const role = (raw.match(/^Role:\s*(.+)$/m) || [])[1]?.trim() || "Unknown Role";
  const url = (raw.match(/^URL:\s*(.+)$/m) || [])[1]?.trim() || "";
  const apply = (raw.match(/^Apply:\s*(.+)$/m) || [])[1]?.trim() || "";
  const body = raw
    .replace(/^Company:.*$/m, "")
    .replace(/^Role:.*$/m, "")
    .replace(/^URL:.*$/m, "")
    .replace(/^Location:.*$/m, "")
    .replace(/^Posted:.*$/m, "")
    .replace(/^Apply:.*$/m, "")
    .trim();
  return {
    filePath,
    company,
    role,
    url,
    apply,
    body,
    title: role.toLowerCase(),
    text: `${role}\n${body}`.toLowerCase(),
  };
}

function has(text, pattern) {
  return pattern.test(text);
}

function rejectReason(jd) {
  const { title, text } = jd;

  if (/easy apply/i.test(jd.apply || "") || has(text, /\beasy apply\b/)) {
    return "Easy Apply listing";
  }
  if (has(title, /\b(trainee|intern|fresher|junior)\b/) || has(text, /\b(freshers?|recent graduates?)\b.{0,40}(encouraged|apply)/)) {
    return "junior / trainee / fresher role";
  }
  if (has(title, /\b(html developer|website developer|shopify)\b/)) {
    return "not a software-engineering role for this profile";
  }
  if (has(text, /up to ₹\s?(25,?000|30,?000|35,?000|40,?000|45,?000)/) || has(text, /₹30,000 to ₹40,000/)) {
    return "fresher-level pay band";
  }
  if (has(text, /(0\s*[–-]\s*2|1\s*[–-]\s*3|2\s*[–-]\s*3)\s*years?/) && !has(text, /([4-9]|[1-9]\d)\s*[–-]\s*\d+\s*years?/)) {
    return "experience band is below 4+ years";
  }
  if (has(text, /\bbeginners?\b/)) {
    return "junior / trainee / fresher role";
  }
  if (has(text, /(?<![\d–-])(8\s*\+|8\+|minimum 7\.5|7\.5 years?|typically spent 8\+)/)) {
    return "asks for 8+ years";
  }
  if (has(title, /\bconsultant\b/)) {
    return "consulting / client-lead role";
  }
  if (has(text, /5\s*[-–]\s*8 years/) && has(text, /python backend|developing python/)) {
    return "Python backend role asking for 5-8 years";
  }
  if (has(text, /spring boot framework \(mandatory\)|strong experience in java or node js with spring boot/)) {
    return "Spring Boot is mandatory";
  }
  if (has(text, /\b(6\s*[-–to]+\s*9|7\s*to\s*9|6\+\s*years).{0,20}(years|experience)/) || has(text, /experience required- 7 to 9/)) {
    return "asks for 6-9 years / lead level";
  }
  if (has(text, /java full stack|must have skills\s*:\s*java|proficiency in java|strong proficiency in java/)) {
    return "Java / Spring is the required stack";
  }
  if (has(title, /java/) && has(text, /spring/)) {
    return "Java / Spring is the required stack";
  }
  if (has(text, /angular \(v|angular micro frontend|\.net core|asp\.net/)) {
    return "Angular / .NET is the required stack";
  }
  if (has(text, /wordpress/) && has(text, /\bphp\b/)) {
    return "WordPress / PHP website work";
  }
  if (has(text, /must have.{0,40}python|strong programming knowledge in python|proficiency in python/) && !has(text, /\b(react|node\.js|nodejs|typescript)\b/)) {
    return "Python-only AI / backend role";
  }
  if (has(title, /agentic ai|ai agent/) && has(text, /\bpython\b/) && !has(text, /\b(react|node\.js|typescript)\b/)) {
    return "Python AI-agent specialist role";
  }
  if (has(text, /5\+ years of experience in software engineering/) && has(text, /forward deployed|customer teams/)) {
    return "forward-deployed / 5+ years specialist role";
  }

  const engineeringTitle = has(title, /\b(engineer|developer|full[- ]?stack|frontend|front[- ]end|backend|back[- ]end|software)\b/);
  if (!engineeringTitle) return "title is not a software engineering role";

  const stackOverlap = has(text, /\b(react|next\.js|next js|node\.js|nodejs|typescript|javascript|mern|full[- ]?stack)\b/);
  if (!stackOverlap) return "no overlap with React / Node / TypeScript / full-stack work";

  return null;
}

function deleteIrrelevant(filePath) {
  fs.unlinkSync(filePath);

  const slug = path.basename(filePath, ".txt");
  const outDir = path.join(OUTPUT_DIR, slug);
  if (fs.existsSync(outDir)) fs.rmSync(outDir, { recursive: true, force: true });
}

function purgeSkippedDir() {
  const skippedDir = path.join(ROOT, "skipped");
  if (fs.existsSync(skippedDir)) fs.rmSync(skippedDir, { recursive: true, force: true });
}

export function filterJobs() {
  if (!fs.existsSync(BASE_RESUME_PATH)) {
    throw new Error("Upload a base resume PDF first.");
  }
  if (!fs.existsSync(INPUT_DIR)) {
    console.log("No input/ folder found.");
    return { keptCount: 0, removedCount: 0, kept: [] };
  }

  purgeSkippedDir();

  const files = fs.readdirSync(INPUT_DIR).filter((name) => name.endsWith(".txt"));
  const kept = [];
  let removedCount = 0;

  for (const name of files) {
    const filePath = path.join(INPUT_DIR, name);
    const jd = readJd(filePath);
    const analysis = scoreJob(jd);
    const reason =
      rejectReason(jd) ||
      (analysis.score < MIN_SCORE ? `score ${analysis.score}% is below ${MIN_SCORE}%` : null);
    if (reason) {
      deleteIrrelevant(filePath);
      removedCount += 1;
      console.log(`Deleted: ${jd.company} — ${jd.role} (${reason})`);
    } else {
      kept.push({ company: jd.company, role: jd.role, url: jd.url, score: analysis.score, file: name });
      console.log(`Kept:    ${analysis.score}%  ${jd.company} — ${jd.role}`);
    }
  }

  const report = {
    keptCount: kept.length,
    removedCount,
    kept,
  };
  fs.writeFileSync(path.join(ROOT, "filter-report.json"), JSON.stringify(report, null, 2));
  console.log(`\nKept ${kept.length} role(s) scoring ${MIN_SCORE}% or higher. Deleted ${removedCount} irrelevant role(s).`);
  return report;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  filterJobs();
}
