import fs from "fs";
import path from "path";
import { pathToFileURL } from "url";
import PDFDocument from "pdfkit";

const ROOT = process.cwd();
const INPUT_DIR = path.join(ROOT, "input");
const OUTPUT_DIR = path.join(ROOT, "output");
const BASE_RESUME_PATH = path.join(ROOT, "resume", "base.json");

const RESUME_SKILLS = [
  { key: "react", labels: ["react.js", "reactjs", "react"], weight: 8 },
  { key: "next", labels: ["next.js", "nextjs", "next js"], weight: 7 },
  { key: "typescript", labels: ["typescript"], weight: 6 },
  { key: "javascript", labels: ["javascript", "es6"], weight: 2 },
  { key: "redux", labels: ["redux", "rtk query", "redux toolkit"], weight: 3 },
  { key: "tailwind", labels: ["tailwind"], weight: 3 },
  { key: "html", labels: ["html5", "html"], weight: 1 },
  { key: "css", labels: ["css3", "css"], weight: 1 },
  { key: "node", labels: ["node.js", "nodejs", "node"], weight: 8 },
  { key: "express", labels: ["express.js", "express"], weight: 4 },
  { key: "nestjs", labels: ["nestjs", "nest.js"], weight: 4 },
  { key: "python", labels: ["python", "fastapi", "flask"], weight: 2 },
  { key: "rest", labels: ["restful", "rest api", "rest apis"], weight: 3 },
  { key: "graphql", labels: ["graphql"], weight: 4 },
  { key: "microservices", labels: ["microservices", "microservice"], weight: 3 },
  { key: "kafka", labels: ["kafka"], weight: 3 },
  { key: "postgres", labels: ["postgresql", "postgres"], weight: 3 },
  { key: "mysql", labels: ["mysql"], weight: 2 },
  { key: "mongodb", labels: ["mongodb"], weight: 2 },
  { key: "redis", labels: ["redis"], weight: 3 },
  { key: "sql", labels: ["sql"], weight: 2 },
  { key: "aws", labels: ["aws"], weight: 3 },
  { key: "azure", labels: ["azure"], weight: 2 },
  { key: "docker", labels: ["docker"], weight: 3 },
  { key: "jenkins", labels: ["jenkins", "ci/cd"], weight: 2 },
  { key: "git", labels: ["git"], weight: 1 },
  { key: "newrelic", labels: ["new relic", "observability"], weight: 2 },
  { key: "ai-tools", labels: ["cursor", "github copilot", "claude code", "ai coding", "ai-assisted"], weight: 2 },
  { key: "mcp", labels: ["model context protocol", "mcp"], weight: 2 },
];

const GAP_SKILLS = [
  { key: "java", labels: ["java full stack", "spring boot", "springboot", "java & react", "java and react"] },
  { key: "angular", labels: ["angular micro frontend", "angular (v", "angularjs frontend"] },
  { key: "dotnet", labels: [".net core", "asp.net", ".net"] },
  { key: "shopify", labels: ["shopify"] },
  { key: "react-native", labels: ["react native"] },
  { key: "php", labels: ["wordpress", "php"] },
  { key: "langchain", labels: ["langchain", "langgraph"] },
];

function parseArgs(argv) {
  const args = { files: [], minScore: 0, all: true };
  for (const arg of argv) {
    if (arg === "--all") args.all = true;
    else if (arg.startsWith("--min-score=")) {
      args.minScore = Number(arg.split("=")[1]);
      args.all = false;
    } else if (!arg.startsWith("-")) args.files.push(arg);
  }
  return args;
}

export function readJd(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  const company = (raw.match(/^Company:\s*(.+)$/m) || [])[1]?.trim() || "Unknown Company";
  const role = (raw.match(/^Role:\s*(.+)$/m) || [])[1]?.trim() || "Unknown Role";
  const url = (raw.match(/^URL:\s*(.+)$/m) || [])[1]?.trim() || "";
  const location = (raw.match(/^Location:\s*(.+)$/m) || [])[1]?.trim() || "";
  const posted = (raw.match(/^Posted:\s*(.+)$/m) || [])[1]?.trim() || "";
  const body = raw
    .replace(/^Company:.*$/m, "")
    .replace(/^Role:.*$/m, "")
    .replace(/^URL:.*$/m, "")
    .replace(/^Location:.*$/m, "")
    .replace(/^Posted:.*$/m, "")
    .trim();
  return { filePath, company, role, url, location, posted, body, text: `${role}\n${body}`.toLowerCase() };
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasTerm(text, label) {
  const pattern = new RegExp(`(^|[^a-z0-9+])${escapeRegex(label)}([^a-z0-9+]|$)`, "i");
  return pattern.test(text);
}

function hasAny(text, labels) {
  return labels.some((label) => hasTerm(text, label));
}

function matchedSkills(jdText) {
  return RESUME_SKILLS.filter((skill) => hasAny(jdText, skill.labels)).map((skill) => skill.key);
}

function missingSkills(jdText) {
  return GAP_SKILLS.filter((skill) => hasAny(jdText, skill.labels)).map((skill) => skill.key);
}

function extractYears(jdText) {
  const patterns = [
    /(\d+)\s*[-–to]+\s*(\d+)\s*years?(?: of)?(?: professional| hands-on| relevant)?(?: software| full[- ]stack)?(?: engineering| development| experience)?/,
    /(\d+)\s*\+\s*years?(?: of)?(?: professional| hands-on| relevant)?(?: software| full[- ]stack)?(?: engineering| development| experience)/,
    /minimum\s+(\d+(?:\.\d+)?)\s*years?/,
    /(\d+(?:\.\d+)?)\s*years? of (?:professional |hands-on |relevant )?(?:software |full[- ]stack )?(?:engineering |development )?experience/,
  ];
  for (const pattern of patterns) {
    const match = jdText.match(pattern);
    if (!match) continue;
    if (match[2] && pattern === patterns[0]) return { min: Number(match[1]), max: Number(match[2]) };
    return { min: Number(match[1]), max: null };
  }
  return null;
}

export function scoreJob(jd) {
  const matched = matchedSkills(jd.text);
  const gaps = missingSkills(jd.text);
  const years = extractYears(jd.text);
  const haystack = `${jd.role} ${jd.company} ${jd.body}`.toLowerCase();

  let score = 38;
  for (const skill of RESUME_SKILLS) {
    if (matched.includes(skill.key)) score += skill.weight;
  }

  if (matched.includes("react") && matched.includes("node")) score += 8;
  if (matched.includes("next") && matched.includes("typescript")) score += 4;
  if (/\bnoida\b/.test(haystack)) score += 4;
  if (/\bremote\b/.test(haystack) && /\bindia\b/.test(haystack)) score += 3;

  if (years) {
    if (years.min >= 8) score -= 24;
    else if (years.min >= 7) score -= 20;
    else if (years.min >= 6) score -= 14;
    else if (years.min >= 5) score -= 5;
    if (years.max && years.max <= 2) score -= 18;
    else if (years.max && years.max <= 3) score -= 16;
  }

  if (/(trainee|fresher|freshers|recent graduates?|0\s*[-–]\s*2 years|junior ai|html developer|web developer)/.test(haystack)) {
    score -= 30;
  }
  if (/up to ₹\s?(25,?000|30,?000|35,?000|40,?000|45,?000)/.test(jd.body) || /₹30,000 to ₹40,000/.test(jd.body)) {
    score -= 20;
  }
  if (gaps.includes("java")) score -= 16;
  if (gaps.includes("angular") || gaps.includes("dotnet") || gaps.includes("shopify") || gaps.includes("php")) score -= 28;
  if (/\bshopify\b|\bhtml developer\b|\bwordpress\b/.test(`${jd.role}`.toLowerCase())) score = Math.min(score, 35);
  if (gaps.includes("react-native") && /5\+ years|react native/.test(haystack) && !matched.includes("node")) score -= 8;
  if (gaps.includes("langchain") && /(required|must).{0,40}(langchain|langgraph|python)/.test(haystack)) score -= 12;
  if (/immediate joiners? only/.test(haystack)) score -= 6;
  if (/\b6\s*[-–to]+\s*9 years|\b7\s*to\s*9/.test(haystack)) score -= 16;

  score = Math.max(8, Math.min(95, Math.round(score)));
  const fit = score >= 80 ? "Strong" : score >= 60 ? "Moderate" : "Skip";
  return { score, fit, matched, gaps, years };
}

function skillHitCount(text, matched) {
  const lower = text.toLowerCase();
  return matched.reduce((count, key) => {
    const skill = RESUME_SKILLS.find((item) => item.key === key);
    return count + (skill && hasAny(lower, skill.labels) ? 1 : 0);
  }, 0);
}

function reorderByMatch(items, matched, getText) {
  return [...items].sort((a, b) => skillHitCount(getText(b), matched) - skillHitCount(getText(a), matched));
}

function headlineFor(jd, matched) {
  const role = jd.role.toLowerCase();
  if (role.includes("frontend") || role.includes("front-end") || role.includes("front end")) {
    return "Senior Full-Stack Developer | React.js • Next.js • TypeScript • Frontend Systems";
  }
  if (role.includes("backend") || role.includes("back-end") || role.includes("back end")) {
    return "Senior Full-Stack Developer | Node.js • NestJS • APIs • PostgreSQL • Redis";
  }
  if (matched.includes("next") || matched.includes("react")) {
    return "Senior Full-Stack Developer | React.js • Next.js • Node.js • TypeScript";
  }
  return "Senior Full-Stack Developer | React.js • Next.js • Node.js • TypeScript • Distributed Systems";
}

function summaryFor(jd, matched) {
  const bits = [];
  bits.push(
    `Senior Full-Stack Software Developer with 4+ years of production experience building web platforms and backend services`
  );

  const stack = [];
  if (matched.includes("react")) stack.push("React.js");
  if (matched.includes("next")) stack.push("Next.js");
  if (matched.includes("typescript")) stack.push("TypeScript");
  if (matched.includes("node")) stack.push("Node.js");
  if (matched.includes("express")) stack.push("Express.js");
  if (matched.includes("nestjs")) stack.push("NestJS");
  if (stack.length === 1) bits[0] += ` using ${stack[0]}`;
  else if (stack.length > 1) bits[0] += ` using ${stack.slice(0, -1).join(", ")}, and ${stack[stack.length - 1]}`;
  bits[0] += ".";

  const apiBits = [];
  if (matched.includes("rest")) apiBits.push("RESTful APIs");
  if (matched.includes("graphql")) apiBits.push("GraphQL APIs");
  if (matched.includes("postgres") || matched.includes("mysql") || matched.includes("mongodb") || matched.includes("sql")) {
    apiBits.push("SQL and NoSQL data stores");
  }
  if (matched.includes("redis")) apiBits.push("Redis caching");
  if (apiBits.length) bits.push(`Hands-on work designing ${apiBits.join(", ")}.`);

  const shipBits = [];
  if (matched.includes("docker")) shipBits.push("Docker");
  if (matched.includes("jenkins")) shipBits.push("Jenkins CI/CD");
  if (matched.includes("aws")) shipBits.push("AWS");
  if (matched.includes("newrelic")) shipBits.push("New Relic");
  if (shipBits.length) bits.push(`Ships and operates services with ${shipBits.join(", ")}.`);

  if (matched.includes("ai-tools") || matched.includes("mcp")) {
    bits.push(
      "Uses Claude Code, Cursor, GitHub Copilot, and Codex in daily development, with manual review for security, correctness, and performance."
    );
  }

  return bits.join(" ");
}

function tailorResume(base, jd, analysis) {
  const matched = analysis.matched;
  const skills = reorderByMatch(base.skills, matched, (group) => `${group.label} ${group.items.join(" ")}`).map(
    (group) => ({
      ...group,
      items: reorderByMatch(group.items, matched, (item) => item),
    })
  );

  const experience = base.experience.map((job) => ({
    ...job,
    bullets: reorderByMatch(job.bullets, matched, (bullet) => bullet),
  }));

  const projects = reorderByMatch(base.projects, matched, (project) => `${project.name} ${project.stack} ${project.bullet}`);

  return {
    ...base,
    headline: headlineFor(jd, matched),
    summary: summaryFor(jd, matched),
    skills,
    experience,
    projects,
  };
}

function renderText(resume) {
  const lines = [
    resume.name,
    resume.headline,
    `${resume.location} | ${resume.email} | ${resume.phone} | ${resume.linkedin} | ${resume.github}`,
    "",
    "PROFESSIONAL SUMMARY",
    resume.summary,
    "",
    "TECHNICAL SKILLS",
    ...resume.skills.map((group) => `${group.label}: ${group.items.join(", ")}`),
    "",
    "PROFESSIONAL EXPERIENCE",
  ];

  for (const job of resume.experience) {
    lines.push(`${job.company} — ${job.title}`);
    lines.push(`${job.location} | ${job.dates}`);
    for (const bullet of job.bullets) lines.push(`• ${bullet}`);
    lines.push("");
  }

  lines.push("KEY PROJECTS");
  for (const project of resume.projects) {
    lines.push(`${project.name} | ${project.stack}`);
    lines.push(`• ${project.bullet}`);
    lines.push("");
  }

  lines.push("EDUCATION");
  lines.push(`${resume.education.school} — ${resume.education.degree}`);
  lines.push(`${resume.education.location} | ${resume.education.year}`);
  return lines.join("\n");
}

function renderHtml(resume, jd, analysis) {
  const skillHtml = resume.skills
    .map((group) => `<p><strong>${group.label}:</strong> ${group.items.join(", ")}</p>`)
    .join("\n");
  const expHtml = resume.experience
    .map(
      (job) => `
      <h3>${job.company} — ${job.title}</h3>
      <p class="meta">${job.location} | ${job.dates}</p>
      <ul>${job.bullets.map((bullet) => `<li>${bullet}</li>`).join("")}</ul>`
    )
    .join("\n");
  const projectHtml = resume.projects
    .map(
      (project) => `
      <h3>${project.name}</h3>
      <p class="meta">${project.stack}</p>
      <ul><li>${project.bullet}</li></ul>`
    )
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${resume.name} — ${jd.company} — ${jd.role}</title>
  <style>
    body { font-family: Georgia, serif; max-width: 800px; margin: 32px auto; color: #111; line-height: 1.45; }
    h1 { margin-bottom: 4px; }
    h2 { border-bottom: 1px solid #ccc; padding-bottom: 4px; margin-top: 24px; }
    h3 { margin-bottom: 0; }
    .meta, .contact { color: #444; }
    .banner { background: #f4f4f4; padding: 10px 12px; margin-bottom: 20px; font-family: sans-serif; font-size: 13px; }
  </style>
</head>
<body>
  <div class="banner">Tailored for ${jd.company} — ${jd.role} · Fit ${analysis.score}% (${analysis.fit}) · Original resume was not changed</div>
  <h1>${resume.name}</h1>
  <p>${resume.headline}</p>
  <p class="contact">${resume.location} | ${resume.email} | ${resume.phone} | ${resume.linkedin} | ${resume.github}</p>
  <h2>Professional Summary</h2>
  <p>${resume.summary}</p>
  <h2>Technical Skills</h2>
  ${skillHtml}
  <h2>Professional Experience</h2>
  ${expHtml}
  <h2>Key Projects</h2>
  ${projectHtml}
  <h2>Education</h2>
  <p>${resume.education.school} — ${resume.education.degree}<br />${resume.education.location} | ${resume.education.year}</p>
</body>
</html>`;
}

function writePdf(resume, outPath) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 36, size: "A4" });
    const stream = fs.createWriteStream(outPath);
    doc.pipe(stream);
    const right = 559;

    doc.font("Times-Bold").fontSize(16).text(resume.name);
    doc.font("Times-Roman").fontSize(10).text(resume.headline);
    doc.fontSize(8).fillColor("#333").text(
      `${resume.location} | ${resume.email} | ${resume.phone} | ${resume.linkedin} | ${resume.github}`
    );
    doc.moveDown(0.4).fillColor("#000");

    const section = (title) => {
      doc.moveDown(0.25).font("Times-Bold").fontSize(10).text(title.toUpperCase());
      doc.moveTo(36, doc.y).lineTo(right, doc.y).strokeColor("#999").stroke();
      doc.moveDown(0.2).font("Times-Roman").fontSize(9).fillColor("#000");
    };

    section("Professional Summary");
    doc.text(resume.summary, { align: "left" });

    section("Technical Skills");
    for (const group of resume.skills) {
      doc.font("Times-Bold").text(`${group.label}: `, { continued: true });
      doc.font("Times-Roman").text(group.items.join(", "));
    }

    section("Professional Experience");
    for (const job of resume.experience) {
      doc.font("Times-Bold").text(`${job.company} — ${job.title}`);
      doc.font("Times-Italic").fontSize(8).text(`${job.location} | ${job.dates}`);
      doc.font("Times-Roman").fontSize(9);
      for (const bullet of job.bullets) doc.text(`• ${bullet}`);
      doc.moveDown(0.15);
    }

    section("Key Projects");
    for (const project of resume.projects) {
      doc.font("Times-Bold").text(`${project.name} | ${project.stack}`);
      doc.font("Times-Roman").fontSize(9).text(`• ${project.bullet}`);
    }

    section("Education");
    doc.font("Times-Bold").text(`${resume.education.school} — ${resume.education.degree}`);
    doc.font("Times-Roman").text(`${resume.education.location} | ${resume.education.year}`);

    doc.end();
    stream.on("finish", resolve);
    stream.on("error", reject);
  });
}

function slugFor(jd) {
  return path.basename(jd.filePath, ".txt");
}

async function writeOutputs(base, jd, analysis) {
  const tailored = tailorResume(base, jd, analysis);
  const dir = path.join(OUTPUT_DIR, slugFor(jd));
  fs.mkdirSync(dir, { recursive: true });

  fs.writeFileSync(path.join(dir, "resume.txt"), renderText(tailored));
  fs.writeFileSync(path.join(dir, "resume.html"), renderHtml(tailored, jd, analysis));
  fs.writeFileSync(
    path.join(dir, "match.json"),
    JSON.stringify(
      {
        company: jd.company,
        role: jd.role,
        url: jd.url,
        score: analysis.score,
        fit: analysis.fit,
        matchedSkills: analysis.matched,
        gapSkills: analysis.gaps,
        years: analysis.years,
        sourceJd: path.relative(ROOT, jd.filePath),
        resumePdf: path.relative(ROOT, path.join(dir, "Rohan_Sharma_Resume.pdf")),
      },
      null,
      2
    )
  );
  await writePdf(tailored, path.join(dir, "Rohan_Sharma_Resume.pdf"));
  return dir;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function jdDetails(item) {
  const filePath = item.file ? path.join(INPUT_DIR, item.file) : "";
  if (!filePath || !fs.existsSync(filePath)) {
    return { location: item.location || "", posted: item.posted || "", excerpt: "" };
  }
  const jd = readJd(filePath);
  const excerpt = jd.body.replace(/\s+/g, " ").trim().slice(0, 280);
  return {
    location: jd.location,
    posted: jd.posted,
    excerpt: excerpt ? `${excerpt}${jd.body.length > 280 ? "…" : ""}` : "",
  };
}

function skillPills(values, kind) {
  if (!values?.length) return `<span class="muted">None listed</span>`;
  return values.map((value) => `<span class="pill ${kind}">${escapeHtml(value)}</span>`).join("");
}

function writeApplyList(index) {
  const jobs = index.filter((item) => item.tailored && item.resumePdf);
  const strongCount = jobs.filter((item) => item.score >= 80).length;
  const moderateCount = jobs.filter((item) => item.score >= 55 && item.score < 80).length;
  const generatedOn = new Date().toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
  let removedCount = 0;
  const reportPath = path.join(ROOT, "filter-report.json");
  if (fs.existsSync(reportPath)) {
    try {
      removedCount = JSON.parse(fs.readFileSync(reportPath, "utf8")).removedCount || 0;
    } catch {
      removedCount = 0;
    }
  }

  const cards = jobs
    .map((item) => {
      const details = jdDetails(item);
      const pdfHref = path.relative(OUTPUT_DIR, path.join(ROOT, item.resumePdf));
      return `
      <article class="job" data-search="${escapeHtml(`${item.company} ${item.role} ${details.location} ${(item.matched || []).join(" ")}`.toLowerCase())}">
        <header>
          <div>
            <p class="score">${item.score}% · ${escapeHtml(item.fit)}</p>
            <h2>${escapeHtml(item.role)}</h2>
            <p class="meta">${escapeHtml(item.company)}${details.location ? ` · ${escapeHtml(details.location)}` : ""}${details.posted ? ` · Posted ${escapeHtml(details.posted.slice(0, 10))}` : ""}</p>
          </div>
          <div class="actions">
            <a class="btn" href="${escapeHtml(item.url)}" target="_blank" rel="noreferrer">Open job</a>
            <a class="btn secondary" href="${escapeHtml(pdfHref)}" download="${escapeHtml(item.downloadName || "Rohan_Sharma_Resume.pdf")}">Download resume PDF</a>
          </div>
        </header>
        <p class="label">Matched skills</p>
        <p>${skillPills(item.matched, "match")}</p>
        <p class="label">Gaps</p>
        <p>${skillPills(item.gaps, "gap")}</p>
        ${details.excerpt ? `<p class="excerpt">${escapeHtml(details.excerpt)}</p>` : ""}
      </article>`;
    })
    .join("");

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Job report — Rohan Sharma</title>
  <style>
    :root { color-scheme: light; }
    html, body { background: #f6f4ef; color: #1b1b1b; }
    body { font-family: Georgia, serif; margin: 0; }
    main { max-width: 980px; margin: 0 auto; padding: 32px 20px 64px; }
    h1 { margin: 0 0 8px; font-size: 32px; }
    h2 { margin: 4px 0; font-size: 22px; }
    p { line-height: 1.45; }
    a { color: #0b57d0; }
    .muted, .meta, .label { color: #5c584f; }
    .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; margin: 20px 0; }
    .stat, .job { background: #fff; border: 1px solid #ddd6c8; padding: 16px 18px; }
    .stat strong { display: block; font-size: 28px; }
    .toolbar { margin: 18px 0; }
    input { width: 100%; box-sizing: border-box; font: inherit; padding: 10px 12px; border: 1px solid #ddd6c8; }
    .job { margin-top: 14px; }
    .job header { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; }
    .score { margin: 0; font-weight: 700; }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .btn { display: inline-block; background: #1b1b1b; color: #fff; text-decoration: none; padding: 8px 12px; }
    .btn.secondary { background: #fff; color: #1b1b1b; border: 1px solid #1b1b1b; }
    .label { margin: 12px 0 6px; font-size: 13px; text-transform: uppercase; letter-spacing: 0.04em; }
    .pill { display: inline-block; margin: 0 6px 6px 0; padding: 3px 8px; border: 1px solid #ddd6c8; font-size: 13px; }
    .pill.match { background: #eef6ea; }
    .pill.gap { background: #f8eee8; }
    .excerpt { color: #3d3a34; }
    @media (max-width: 720px) {
      .job header { flex-direction: column; }
    }
  </style>
</head>
<body>
  <main>
    <h1>Job report</h1>
    <p class="muted">LinkedIn roles scoring 55% or higher for Rohan Sharma. Generated ${escapeHtml(generatedOn)}.</p>
    <section class="stats">
      <div class="stat"><strong>${jobs.length}</strong> jobs to apply</div>
      <div class="stat"><strong>${strongCount}</strong> strong matches (80%+)</div>
      <div class="stat"><strong>${moderateCount}</strong> other matches</div>
      <div class="stat"><strong>${removedCount}</strong> roles filtered out</div>
    </section>
    <div class="toolbar">
      <input id="search" type="search" placeholder="Filter by company, role, location, or skill" />
    </div>
    <section id="jobs">${cards || "<p>No matching jobs in this run.</p>"}
    </section>
  </main>
  <script>
    const search = document.getElementById("search");
    const jobs = [...document.querySelectorAll(".job")];
    search?.addEventListener("input", () => {
      const q = search.value.trim().toLowerCase();
      for (const job of jobs) job.hidden = q && !job.dataset.search.includes(q);
    });
  </script>
</body>
</html>`;

  fs.writeFileSync(path.join(OUTPUT_DIR, "apply.html"), html);
}

export function writeHtmlReport() {
  const indexPath = path.join(OUTPUT_DIR, "index.json");
  if (!fs.existsSync(indexPath)) {
    throw new Error("No output/index.json found. Run the pipeline first.");
  }
  const index = JSON.parse(fs.readFileSync(indexPath, "utf8"));
  writeApplyList(index);
  return path.join(OUTPUT_DIR, "apply.html");
}

function listJdFiles(args) {
  if (args.files.length) {
    return args.files.map((file) => path.resolve(file));
  }
  if (!fs.existsSync(INPUT_DIR)) return [];
  return fs
    .readdirSync(INPUT_DIR)
    .filter((name) => name.endsWith(".txt"))
    .map((name) => path.join(INPUT_DIR, name));
}

export async function tailorAll(argv = []) {
  return run(argv);
}

async function run(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (!fs.existsSync(BASE_RESUME_PATH)) {
    throw new Error("Missing resume/base.json");
  }

  const base = JSON.parse(fs.readFileSync(BASE_RESUME_PATH, "utf8"));
  const files = listJdFiles(args);
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  const index = [];
  for (const file of files) {
    const jd = readJd(file);
    const analysis = scoreJob(jd);
    if (!args.files.length && analysis.score < args.minScore) {
      index.push({ ...analysis, company: jd.company, role: jd.role, url: jd.url, tailored: false, file: path.basename(file) });
      continue;
    }
    const dir = await writeOutputs(base, jd, analysis);
    index.push({
      ...analysis,
      company: jd.company,
      role: jd.role,
      url: jd.url,
      tailored: true,
      file: path.basename(file),
      output: path.relative(ROOT, dir),
      resumePdf: path.relative(ROOT, path.join(dir, "Rohan_Sharma_Resume.pdf")),
      downloadName: `${(base.name || "Resume").replace(/\s+/g, "_")}_${jd.company}_${jd.role}`
        .replace(/[^a-zA-Z0-9._-]+/g, "_")
        .replace(/_+/g, "_") + ".pdf",
    });
    console.log(`Tailored ${analysis.score}% ${analysis.fit}: ${jd.company} — ${jd.role}`);
  }

  index.sort((a, b) => b.score - a.score);
  fs.writeFileSync(path.join(OUTPUT_DIR, "index.json"), JSON.stringify(index, null, 2));
  writeApplyList(index);

  const tailoredCount = index.filter((item) => item.tailored).length;
  console.log(`\nDone. Tailored ${tailoredCount} resume(s) into output/. Original resume was not changed.`);
  console.log("Open output/apply.html for the HTML job report.");
  return { index, tailoredCount, applyFile: path.join(OUTPUT_DIR, "apply.html") };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  tailorAll().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
