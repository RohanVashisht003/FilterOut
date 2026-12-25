import fs from "fs";
import path from "path";
import { pathToFileURL } from "url";
import { google } from "googleapis";
import { authenticate } from "@google-cloud/local-auth";
import * as cheerio from "cheerio";

const SCOPES = ["https://www.googleapis.com/auth/gmail.modify"];
const TOKEN_PATH = path.join(process.cwd(), "token.json");
const CREDENTIALS_PATH = path.join(process.cwd(), "credentials.json");
const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "text/html,application/xhtml+xml",
  "Accept-Language": "en-IN,en;q=0.9",
};
const SEARCH_PARAM_KEYS = [
  "keywords",
  "location",
  "geoId",
  "distance",
  "f_TPR",
  "f_WT",
  "f_E",
  "f_JT",
  "f_SAL",
  "f_C",
  "f_PP",
];
const MAX_SEARCH_PAGES = 5;
const MAX_JOBS = 100;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function authorize() {
  if (process.env.GMAIL_TOKEN_JSON) {
    return google.auth.fromJSON(JSON.parse(process.env.GMAIL_TOKEN_JSON));
  }
  if (fs.existsSync(TOKEN_PATH)) {
    const creds = JSON.parse(fs.readFileSync(TOKEN_PATH, "utf8"));
    return google.auth.fromJSON(creds);
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("Missing Gmail token. Set GMAIL_TOKEN_JSON or copy token.json onto the server.");
  }
  const client = await authenticate({
    scopes: SCOPES,
    keyfilePath: CREDENTIALS_PATH,
  });
  if (client.credentials) {
    const keys = JSON.parse(fs.readFileSync(CREDENTIALS_PATH, "utf8"));
    const key = keys.installed || keys.web;
    fs.writeFileSync(
      TOKEN_PATH,
      JSON.stringify({
        type: "authorized_user",
        client_id: key.client_id,
        client_secret: key.client_secret,
        refresh_token: client.credentials.refresh_token,
      })
    );
  }
  return client;
}

function decodeBody(payload) {
  let html = "";
  if (payload.body?.data) {
    html += Buffer.from(payload.body.data, "base64url").toString("utf8");
  }
  if (payload.parts) {
    for (const part of payload.parts) {
      if (part.mimeType === "text/html" || part.parts) {
        html += decodeBody(part);
      }
    }
  }
  return html;
}

function headerValue(payload, name) {
  const headers = payload?.headers || [];
  const match = headers.find((header) => header.name?.toLowerCase() === name.toLowerCase());
  return match?.value || "";
}

function expectedJobCount(subject) {
  const extra = subject.match(/\band\s+(\d+)\s+other jobs?\b/i);
  if (extra) return Number(extra[1]) + 1;
  const listed = subject.match(/\b(\d+)\s+new jobs?\b/i);
  if (listed) return Number(listed[1]);
  return null;
}

function cleanText(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .replace(/\b(Easy Apply|Actively recruiting)\b/gi, "")
    .trim();
}

function isEasyApplyHtml(html) {
  return /apply-link-onsite|easy-apply|Easy Apply/i.test(html || "");
}

function jobIdFromHref(href) {
  const match = String(href || "").match(/linkedin\.com\/(?:comm\/)?jobs\/view\/(\d+)/i);
  return match ? match[1] : null;
}

function isSearchHref(href) {
  return /linkedin\.com\/(?:comm\/)?jobs\/search(?:-results)?\/?/i.test(href || "");
}

function searchDedupeKey(href) {
  try {
    const url = new URL(href, "https://www.linkedin.com");
    return SEARCH_PARAM_KEYS.map((key) => `${key}=${url.searchParams.get(key) || ""}`).join("&");
  } catch {
    return href;
  }
}

function parseEmailAlert(html) {
  const $ = cheerio.load(html);
  const cards = new Map();
  const searches = [];
  const seenSearches = new Set();

  $("a[href]").each((_, el) => {
    const href = $(el).attr("href") || "";
    const rawText = $(el).text();
    const text = cleanText(rawText);
    const jobId = jobIdFromHref(href);

    if (jobId) {
      const card = cards.get(jobId) || {
        jobId,
        title: "",
        company: "",
        location: "",
        url: `https://www.linkedin.com/jobs/view/${jobId}`,
        easyApply: false,
      };
      if (/\beasy apply\b/i.test(rawText)) card.easyApply = true;
      if (text.includes("·")) {
        const [left, right] = text.split("·");
        if (!card.title) card.title = cleanText(left);
        const companyLoc = cleanText(right);
        const locMatch = companyLoc.match(/^(.*?)\s+\((.+)\)$/);
        if (locMatch) {
          if (!card.company) card.company = cleanText(locMatch[1]);
          if (!card.location) card.location = cleanText(locMatch[2]);
        } else if (!card.company) {
          card.company = companyLoc;
        }
      } else if (text && text.length <= 140 && !card.title) {
        card.title = text;
      }
      cards.set(jobId, card);
    }

    if (isSearchHref(href) || /^(view jobs|see all jobs)$/i.test(text)) {
      if (!isSearchHref(href)) return;
      const key = searchDedupeKey(href);
      if (seenSearches.has(key)) return;
      seenSearches.add(key);
      searches.push({
        href,
        label: text || "View jobs",
        key,
      });
    }
  });

  return { cards: [...cards.values()], searches };
}

function guestSearchUrl(emailHref, start) {
  const source = new URL(emailHref, "https://www.linkedin.com");
  const params = new URLSearchParams();
  for (const key of SEARCH_PARAM_KEYS) {
    const value = source.searchParams.get(key);
    if (value) params.set(key, value);
  }

  const geoId = params.get("geoId") || "";
  if (!params.get("location") && (!geoId || geoId.includes(","))) {
    params.set("location", "India");
  }
  if (geoId.includes(",")) params.delete("geoId");
  params.set("sortBy", "DD");
  params.set("start", String(start));
  return `https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?${params.toString()}`;
}

function parsePostedAt(datetime, agoText, fallbackMs = 0) {
  if (datetime) {
    const parsed = Date.parse(datetime);
    if (!Number.isNaN(parsed)) return parsed;
  }

  const text = String(agoText || "").toLowerCase();
  const now = Date.now();
  if (/just now|moment/.test(text)) return now;
  const match = text.match(/(\d+)\s*(minute|hour|day|week|month)s?\s*ago/);
  if (match) {
    const amount = Number(match[1]);
    const unitMs = {
      minute: 60 * 1000,
      hour: 60 * 60 * 1000,
      day: 24 * 60 * 60 * 1000,
      week: 7 * 24 * 60 * 60 * 1000,
      month: 30 * 24 * 60 * 60 * 1000,
    }[match[2]];
    return now - amount * unitMs;
  }
  return fallbackMs;
}

function formatPostedAt(postedAt) {
  if (!postedAt) return "";
  return new Date(postedAt).toISOString();
}

async function fetchHtml(url, attempts = 4) {
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetch(url, { headers: HEADERS, redirect: "follow" });
      const text = await res.text();
      const blocked =
        res.status === 429 ||
        res.status >= 500 ||
        (/authwall|session_redirect|linkedin login/i.test(text) && !/jobPosting|top-card-layout__title/i.test(text));
      if (!blocked && res.ok) return text;
      lastError = new Error(`HTTP ${res.status} for ${url}`);
    } catch (error) {
      lastError = error;
    }
    await sleep(2500 * attempt + Math.random() * 1000);
  }
  console.log(`  Fetch failed after retries: ${lastError?.message || url}`);
  return null;
}

function parseSearchCards(html) {
  const $ = cheerio.load(html);
  const cards = [];
  $(".job-search-card, [data-entity-urn*='jobPosting']").each((_, el) => {
    const urn = $(el).attr("data-entity-urn") || "";
    const jobId = (urn.match(/jobPosting:(\d+)/) || [])[1];
    if (!jobId) return;
    const timeEl = $(el).find("time.job-search-card__listdate, time.job-search-card__listdate--new");
    cards.push({
      jobId,
      title: cleanText($(el).find(".base-search-card__title").text()) || "Unknown Role",
      company: cleanText($(el).find(".base-search-card__subtitle").text()) || "Unknown Company",
      location: cleanText($(el).find(".job-search-card__location").text()),
      url: `https://www.linkedin.com/jobs/view/${jobId}`,
      postedAt: parsePostedAt(timeEl.attr("datetime"), timeEl.text()),
      easyApply: /easy apply/i.test($(el).text()),
    });
  });
  return cards;
}

async function collectSearchJobs(search) {
  const collected = [];
  const seen = new Set();
  console.log(`  Opening ${search.label}: ${search.key}`);

  for (let page = 0; page < MAX_SEARCH_PAGES; page++) {
    const start = page * 10;
    await sleep(2200 + Math.random() * 1200);
    const html = await fetchHtml(guestSearchUrl(search.href, start));
    if (!html) break;
    const cards = parseSearchCards(html);
    console.log(`    page ${page + 1}: ${cards.length} job card(s)`);
    if (cards.length === 0) break;
    for (const card of cards) {
      if (seen.has(card.jobId)) continue;
      seen.add(card.jobId);
      collected.push(card);
    }
    if (cards.length < 10) break;
  }

  return collected;
}

async function fetchJobDetail(jobId) {
  const html = await fetchHtml(`https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${jobId}`);
  if (!html) return null;

  const $ = cheerio.load(html);
  const title = cleanText($("h2.top-card-layout__title").text()) || "Unknown Role";
  const company = cleanText($("a.topcard__org-name-link").text()) || "Unknown Company";
  const location = cleanText($(".topcard__flavor--bullet").first().text());
  const postedText = cleanText($(".posted-time-ago__text").first().text());
  const description = $("div.show-more-less-html__markup").text().trim();
  const easyApply = isEasyApplyHtml(html);

  if (!description) return null;
  return {
    jobId,
    title,
    company,
    location,
    postedAt: parsePostedAt("", postedText),
    easyApply,
    url: `https://www.linkedin.com/jobs/view/${jobId}`,
    description,
  };
}

function mergeCard(target, incoming) {
  if (!incoming) return target;
  return {
    jobId: target.jobId || incoming.jobId,
    title: target.title && target.title !== "Unknown Role" ? target.title : incoming.title,
    company: target.company && target.company !== "Unknown Company" ? target.company : incoming.company,
    location: target.location || incoming.location || "",
    postedAt: Math.max(target.postedAt || 0, incoming.postedAt || 0) || 0,
    easyApply: Boolean(target.easyApply || incoming.easyApply),
    url: target.url || incoming.url,
  };
}

function writeJobFile(job) {
  fs.mkdirSync("input", { recursive: true });
  const slug = `${job.company}_${job.title}_${job.jobId}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_");
  const outFile = path.join("input", `${slug}.txt`);
  const locationLine = job.location ? `Location: ${job.location}\n` : "";
  const postedLine = job.postedAt ? `Posted: ${formatPostedAt(job.postedAt)}\n` : "";
  const applyLine = `Apply: ${job.easyApply ? "Easy Apply" : "Company site"}\n`;
  fs.writeFileSync(
    outFile,
    `Company: ${job.company}\nRole: ${job.title}\nURL: ${job.url}\n${locationLine}${postedLine}${applyLine}\n${job.description}`
  );
  return outFile;
}

function startOfLocalDay(date = new Date()) {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  return start;
}

function isSameLocalDay(internalDateMs, day = new Date()) {
  const start = startOfLocalDay(day).getTime();
  const end = start + 24 * 60 * 60 * 1000;
  return internalDateMs >= start && internalDateMs < end;
}

function todayQuery() {
  const start = startOfLocalDay();
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  const after = Math.floor(start.getTime() / 1000);
  const before = Math.floor(end.getTime() / 1000);
  return `from:(jobalerts-noreply OR jobs-noreply) after:${after} before:${before}`;
}

export async function fetchTodaysJobs() {
  const auth = await authorize();
  const gmail = google.gmail({ version: "v1", auth });
  const runDate = new Date();
  const query = todayQuery();

  const listRes = await gmail.users.messages.list({
    userId: "me",
    q: query,
    maxResults: 50,
  });

  const messages = listRes.data.messages || [];
  const dateLabel = runDate.toLocaleDateString("en-CA");
  if (messages.length === 0) {
    console.log(`No LinkedIn job emails received on ${dateLabel}.`);
    return { dateLabel, emailCount: 0, savedCount: 0, savedFiles: [] };
  }

  fs.mkdirSync("input", { recursive: true });
  const savedFiles = [];
  const jobsById = new Map();

  for (const msg of messages) {
    const fullMsg = await gmail.users.messages.get({
      userId: "me",
      id: msg.id,
      format: "full",
    });

    const receivedAt = Number(fullMsg.data.internalDate);
    if (!isSameLocalDay(receivedAt, runDate)) {
      console.log(`Skipped email ${msg.id}: not received on ${dateLabel}.`);
      continue;
    }

    const html = decodeBody(fullMsg.data.payload);
    const subject = headerValue(fullMsg.data.payload, "Subject");
    const expected = expectedJobCount(subject);
    const parsed = parseEmailAlert(html);
    for (const card of parsed.cards) {
      jobsById.set(
        card.jobId,
        mergeCard(jobsById.get(card.jobId) || { jobId: card.jobId, postedAt: receivedAt }, { ...card, postedAt: card.postedAt || receivedAt })
      );
    }

    console.log(
      `Email ${msg.id}: ${parsed.cards.length} job card(s) in the message` +
        (expected ? `, subject lists ${expected} job(s)` : "") +
        `, ${parsed.searches.length} View jobs / See all jobs link(s)`
    );
    if (subject) console.log(`  Subject: ${subject}`);

    for (const search of parsed.searches) {
      const searchCards = await collectSearchJobs(search);
      for (const card of searchCards) {
        jobsById.set(card.jobId, mergeCard(jobsById.get(card.jobId) || { jobId: card.jobId }, card));
      }
    }

    await gmail.users.messages.modify({
      userId: "me",
      id: msg.id,
      requestBody: { removeLabelIds: ["UNREAD"] },
    });
  }

  const ranked = [...jobsById.values()].sort((a, b) => (b.postedAt || 0) - (a.postedAt || 0));
  const latest = ranked.slice(0, MAX_JOBS);
  console.log(`Collected ${ranked.length} unique job(s); keeping the latest ${latest.length} by posting time`);

  for (const card of latest) {
    const jobId = card.jobId;
    const existing = fs.readdirSync("input").some((file) => file.includes(`_${jobId}.txt`));
    if (existing) continue;

    await sleep(2500 + Math.random() * 1500);
    const detail = await fetchJobDetail(jobId);
    const job = detail
      ? mergeCard(detail, card)
      : {
          ...card,
          title: card.title || "Unknown Role",
          company: card.company || "Unknown Company",
          url: card.url || `https://www.linkedin.com/jobs/view/${jobId}`,
          description: `${card.title || "Role"} at ${card.company || "company"}${
            card.location ? ` in ${card.location}` : ""
          }. Full LinkedIn description could not be fetched.`,
        };

    if (!detail) {
      console.log(`  JD fetch failed for ${jobId}; saved email/search card details instead`);
    }

    if (job.easyApply) {
      console.log(`  Skipped Easy Apply: ${job.company} — ${job.title}`);
      continue;
    }

    const outFile = writeJobFile({ ...job, description: detail?.description || job.description });
    savedFiles.push(outFile);
    console.log(`  Saved: ${outFile}`);
  }

  console.log(`\nDone! Saved ${savedFiles.length} new JD(s) to input/`);
  return { dateLabel, emailCount: messages.length, savedCount: savedFiles.length, savedFiles };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  fetchTodaysJobs().catch(console.error);
}
