const refresh = document.getElementById("refresh");
const statusLine = document.getElementById("status");
const summary = document.getElementById("summary");
const number = new Intl.NumberFormat("id-ID");

function showCoverage(key, count, total) {
  const bar = document.getElementById(key + "Bar");
  bar.max = total;
  bar.value = count;
  document.getElementById(key + "Count").textContent =
    number.format(count) + " dari " + number.format(total);
}

function render({ totals, projectCount, noteProjects, checkpointProjects }) {
  const { notes, journalProjects, checkpoints } = totals;
  const counts = [notes, journalProjects, checkpoints, projectCount, noteProjects, checkpointProjects];
  if (counts.some(value => !Number.isSafeInteger(value) || value < 0)
      || Math.max(noteProjects, journalProjects, checkpointProjects) > projectCount
      || noteProjects > notes || checkpointProjects > checkpoints) {
    throw new Error("Invalid storage counts");
  }
  for (const key of ["notes", "journalProjects", "checkpoints"]) {
    document.getElementById(key).textContent = number.format(totals[key]);
  }
  document.getElementById("empty").hidden = projectCount > 0;
  document.getElementById("coverage").hidden = projectCount === 0;
  if (projectCount > 0) {
    document.getElementById("projectCount").textContent = number.format(projectCount) + " proyek";
    showCoverage("note", noteProjects, projectCount);
    showCoverage("journal", journalProjects, projectCount);
    showCoverage("checkpoint", checkpointProjects, projectCount);
  }
}

async function loadStats() {
  refresh.disabled = true;
  statusLine.className = "";
  statusLine.textContent = "Memuat ringkasan…";
  try {
    const query = globalThis.location?.search || "";
    const response = await fetch("/api/stats" + query, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error("Stats request failed");
    render(await response.json());
    summary.hidden = false;
    statusLine.textContent = "Diperbarui pukul " + new Date().toLocaleTimeString("id-ID");
    refresh.textContent = "Perbarui";
  } catch {
    summary.hidden = true;
    statusLine.className = "error";
    statusLine.textContent = "Ringkasan tidak tersedia.";
    refresh.textContent = "Coba lagi";
  } finally {
    refresh.disabled = false;
  }
}

refresh.addEventListener("click", loadStats);
loadStats();
