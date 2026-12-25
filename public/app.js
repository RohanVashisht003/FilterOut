const resumeStatus = document.getElementById("resumeStatus");
const resultStatus = document.getElementById("resultStatus");
const results = document.getElementById("results");
const logEl = document.getElementById("log");
const runBtn = document.getElementById("runBtn");
const applyLink = document.getElementById("applyLink");
const todayLabel = document.getElementById("todayLabel");

function renderJobs(jobs) {
  if (!jobs?.length) {
    results.innerHTML = "";
    return;
  }
  results.innerHTML = `
    <table>
      <thead>
        <tr><th>Score</th><th>Company</th><th>Role</th><th>Job link</th><th>Resume PDF</th></tr>
      </thead>
      <tbody>
        ${jobs
          .map((job) => {
            const folder = (job.output || "").replace(/^output\//, "");
            const downloadName = job.downloadName || "Rohan_Sharma_Resume.pdf";
            return `
              <tr>
                <td>${job.score}%</td>
                <td>${job.company}</td>
                <td>${job.role}</td>
                <td><a href="${job.url}" target="_blank" rel="noreferrer">Open job</a></td>
                <td><a href="/output/${folder}/Rohan_Sharma_Resume.pdf" download="${downloadName}">Download resume PDF</a></td>
              </tr>`;
          })
          .join("")}
      </tbody>
    </table>`;
}

async function refresh() {
  const res = await fetch("/api/status");
  const data = await res.json();
  todayLabel.textContent = data.today;
  if (data.resume?.uploaded || data.resume?.name) {
    resumeStatus.textContent = `Current resume: ${data.resume.name || "uploaded"}${data.resume.email ? " · " + data.resume.email : ""}`;
  } else {
    resumeStatus.textContent = "No resume uploaded yet.";
  }
  runBtn.disabled = data.running;
  logEl.textContent = data.log?.length ? data.log.join("\n") : "Idle.";
  if (data.running) {
    resultStatus.textContent = "Running today's LinkedIn alerts…";
  } else if (data.error) {
    resultStatus.textContent = data.error;
  } else if (data.result) {
    resultStatus.textContent = `${data.result.keptCount} role(s) in the HTML report for ${data.result.dateLabel}.`;
    applyLink.hidden = false;
    renderJobs(data.result.jobs);
  }
}

document.getElementById("uploadForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const file = document.getElementById("resumeFile").files[0];
  const body = new FormData();
  body.append("resume", file);
  const res = await fetch("/api/resume", { method: "POST", body });
  const data = await res.json();
  if (!res.ok) {
    resumeStatus.textContent = data.error || "Upload failed.";
    return;
  }
  await refresh();
});

runBtn.addEventListener("click", async () => {
  const res = await fetch("/api/run", { method: "POST" });
  const data = await res.json();
  if (!res.ok) resultStatus.textContent = data.error || "Could not start run.";
  await refresh();
});

refresh();
setInterval(refresh, 1500);
