import fs from "fs";
import path from "path";
import { PDFParse } from "pdf-parse";

const ROOT = process.cwd();
const RESUME_DIR = path.join(ROOT, "resume");
const BASE_JSON_PATH = path.join(RESUME_DIR, "base.json");
const BASE_PDF_PATH = path.join(RESUME_DIR, "base.pdf");

function cleanText(text) {
  return text
    .replace(/\r/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^•\s*$/gm, "")
    .replace(/^-- \d+ of \d+ --$/gm, "")
    .trim();
}

function sectionBetween(text, startLabel, endLabels) {
  const start = text.search(new RegExp(`^${startLabel}\\s*$`, "im"));
  if (start < 0) return "";
  const after = text.slice(start).replace(new RegExp(`^${startLabel}\\s*`, "i"), "");
  let end = after.length;
  for (const label of endLabels) {
    const idx = after.search(new RegExp(`^${label}\\s*$`, "im"));
    if (idx >= 0 && idx < end) end = idx;
  }
  return after.slice(0, end).trim();
}

function joinWrapped(lines) {
  const joined = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (!joined.length) {
      joined.push(line);
      continue;
    }
    const prev = joined[joined.length - 1];
    const startsNew =
      /:$/.test(prev) === false &&
      (/^[A-Z][^:]{0,40}:\s/.test(line) ||
        /—/.test(line) ||
        /\|/.test(line) ||
        /^(PROFESSIONAL|TECHNICAL|KEY|EDUCATION)/.test(line));
    if (!startsNew && !/[.!?]$/.test(prev)) joined[joined.length - 1] = `${prev} ${line}`;
    else joined.push(line);
  }
  return joined;
}

function parseContact(lines) {
  const name = lines[0] || "Candidate";
  const headline = lines[1] || "";
  const contact = lines[2] || "";
  const parts = contact.split("|").map((part) => part.trim());
  return {
    name,
    headline,
    location: parts[0] || "",
    email: parts.find((part) => part.includes("@")) || "",
    phone: parts.find((part) => /\+?\d[\d\s-]{7,}/.test(part)) || "",
    linkedin: parts.find((part) => /linkedin\.com/i.test(part)) || "",
    github: parts.find((part) => /github\.com/i.test(part)) || "",
  };
}

function splitSkillItems(value) {
  const items = [];
  let current = "";
  let depth = 0;
  for (const char of value) {
    if (char === "(") depth += 1;
    if (char === ")") depth = Math.max(0, depth - 1);
    if (char === "," && depth === 0) {
      if (current.trim()) items.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim()) items.push(current.trim());
  return items;
}

function parseSkills(block) {
  const lines = joinWrapped(block.split("\n"));
  const groups = [];
  for (const line of lines) {
    const match = line.match(/^([^:]+):\s*(.+)$/);
    if (!match) continue;
    groups.push({
      label: match[1].trim(),
      items: splitSkillItems(match[2]),
    });
  }
  return groups;
}

function parseRoleHeader(line) {
  if (!line.includes("|") || !/[—-]/.test(line)) return null;
  const [left, dates] = line.split("|").map((part) => part.trim());
  const dashParts = left.split(/\s+[—-]\s+/);
  if (dashParts.length < 2 || !dates) return null;
  const company = dashParts[0].trim();
  const rest = dashParts.slice(1).join(" — ").trim();
  const roleParts = rest.split(/\t+|\s{2,}/).map((part) => part.trim()).filter(Boolean);
  return {
    company,
    title: roleParts[0] || rest,
    location: roleParts.slice(1).join(" ") || "",
    dates,
  };
}

function parseExperience(block) {
  const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
  const jobs = [];
  let current = null;

  for (const line of lines) {
    const header = parseRoleHeader(line);
    if (header) {
      if (current) jobs.push(current);
      current = { ...header, bullets: [] };
      continue;
    }
    if (!current) continue;
    if (current.bullets.length && !/[.!?]$/.test(current.bullets[current.bullets.length - 1])) {
      current.bullets[current.bullets.length - 1] += ` ${line}`;
    } else {
      current.bullets.push(line);
    }
  }
  if (current) jobs.push(current);
  return jobs;
}

function parseProjects(block) {
  const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
  const projects = [];
  let current = null;
  for (const line of lines) {
    if (line.includes("|") && !/[.!?].*\|/.test(line)) {
      if (current) projects.push(current);
      const [name, stack] = line.split("|").map((part) => part.trim());
      current = { name, stack: stack || "", bullet: "" };
      continue;
    }
    if (!current) continue;
    current.bullet = current.bullet ? `${current.bullet} ${line}` : line;
  }
  if (current) projects.push(current);
  return projects;
}

function parseEducation(block) {
  const line = joinWrapped(block.split("\n"))[0] || "";
  const parsed = parseRoleHeader(line);
  if (!parsed) {
    return { school: line, degree: "", location: "", year: "" };
  }
  return {
    school: parsed.company,
    degree: parsed.title,
    location: parsed.location,
    year: parsed.dates,
  };
}

export async function extractResumeText(pdfPath) {
  const parser = new PDFParse({ data: fs.readFileSync(pdfPath) });
  try {
    const result = await parser.getText();
    return cleanText(result.text || "");
  } finally {
    await parser.destroy();
  }
}

export function parseResumeText(text) {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const contact = parseContact(lines);
  const summary = joinWrapped(
    sectionBetween(text, "PROFESSIONAL SUMMARY", ["TECHNICAL SKILLS", "PROFESSIONAL EXPERIENCE"]).split("\n")
  ).join(" ");
  const skills = parseSkills(sectionBetween(text, "TECHNICAL SKILLS", ["PROFESSIONAL EXPERIENCE", "KEY PROJECTS"]));
  const experience = parseExperience(sectionBetween(text, "PROFESSIONAL EXPERIENCE", ["KEY PROJECTS", "EDUCATION"]));
  const projects = parseProjects(sectionBetween(text, "KEY PROJECTS", ["EDUCATION"]));
  const education = parseEducation(sectionBetween(text, "EDUCATION", []));

  return {
    ...contact,
    summary,
    skills,
    experience,
    projects,
    education,
  };
}

function isUsable(resume) {
  return Boolean(resume.name && resume.summary && resume.skills.length && resume.experience.length);
}

export async function saveUploadedResume(buffer, originalName = "base.pdf") {
  fs.mkdirSync(RESUME_DIR, { recursive: true });
  fs.writeFileSync(BASE_PDF_PATH, buffer);
  fs.writeFileSync(path.join(RESUME_DIR, originalName.replace(/[^\w.\- ]+/g, "_")), buffer);

  const text = await extractResumeText(BASE_PDF_PATH);
  const parsed = parseResumeText(text);
  if (!isUsable(parsed)) {
    throw new Error("Could not read enough resume content from that PDF. Upload a text-based resume PDF.");
  }
  fs.writeFileSync(BASE_JSON_PATH, JSON.stringify(parsed, null, 2));
  fs.writeFileSync(path.join(RESUME_DIR, "extracted.txt"), text);
  return parsed;
}

export function currentResumeStatus() {
  if (!fs.existsSync(BASE_JSON_PATH)) return { uploaded: false };
  const resume = JSON.parse(fs.readFileSync(BASE_JSON_PATH, "utf8"));
  return {
    uploaded: fs.existsSync(BASE_PDF_PATH),
    name: resume.name,
    headline: resume.headline,
    email: resume.email,
    pdf: fs.existsSync(BASE_PDF_PATH) ? "resume/base.pdf" : null,
  };
}
