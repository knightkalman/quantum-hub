const LOCATION_LABELS = {
  vienna: "Vienna",
  europe: "Europe",
  us: "US",
  asia: "Asia",
  other: "Global",
};

const storyList = document.querySelector("#story-list");
const feedFreshness = document.querySelector("#feed-freshness");
const filterStatus = document.querySelector("#filter-status");
const locationButtons = [...document.querySelectorAll("[data-location]")];
const timeframeButtons = [...document.querySelectorAll("[data-timeframe]")];

let events = [];
let selectedLocation = "all";
let selectedTimeframe = "upcoming";
let referenceDateIso = new Date().toISOString().slice(0, 10);
let currentYear = Number(referenceDateIso.slice(0, 4));
let feedError = false;

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
}

function safeSourceUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function matchesLocation(eventItem) {
  if (selectedLocation === "all") return true;
  if (eventItem.location === selectedLocation) return true;
  if (Array.isArray(eventItem.location_groups)) {
    return eventItem.location_groups.includes(selectedLocation);
  }
  return false;
}

function matchesTimeframe(eventItem) {
  const dateStr = eventItem.publication_date;
  if (!dateStr) return selectedTimeframe !== "past";
  const isUpcoming = dateStr >= referenceDateIso;
  if (selectedTimeframe === "upcoming") return isUpcoming;
  if (selectedTimeframe === "past") {
    return !isUpcoming && Number(dateStr.slice(0, 4)) === currentYear;
  }
  return true;
}

function setFeedMessage({ label, heading, description, foot }) {
  storyList.innerHTML = `
    <div class="feed-message">
      <p class="eyebrow">${escapeHtml(label)}</p>
      <h3>${escapeHtml(heading)}</h3>
      <p>${escapeHtml(description)}</p>
      <span class="editorial-index">${escapeHtml(foot)}</span>
    </div>
  `;
}

function sortEventsByNearest(list) {
  return [...list].sort((a, b) => {
    const da = a.publication_date || "";
    const db = b.publication_date || "";
    const aUpcoming = !da || da >= referenceDateIso;
    const bUpcoming = !db || db >= referenceDateIso;

    if (aUpcoming !== bUpcoming) {
      return aUpcoming ? -1 : 1;
    }
    if (!da && !db) return 0;
    if (!da) return 1;
    if (!db) return -1;

    if (aUpcoming) {
      return da.localeCompare(db);
    }
    return db.localeCompare(da);
  });
}

function renderEvents() {
  if (feedError) return;

  const visible = sortEventsByNearest(
    events.filter((ev) => matchesLocation(ev) && matchesTimeframe(ev))
  );
  filterStatus.textContent = `Showing ${visible.length} quantum conferences and events.`;

  if (!visible.length) {
    setFeedMessage({
      label: "No matches",
      heading: "No quantum conferences match this filter.",
      description: "Try switching the region or timeframe filter above.",
      foot: "QUANTUM HUB / EVENTS",
    });
    return;
  }

  storyList.innerHTML = visible
    .map((ev) => {
      const href = safeSourceUrl(ev.source_url) || "#";
      const locLabel = LOCATION_LABELS[ev.location] || "Global";
      const dateStr = ev.publication_date_raw || ev.publication_date || "Date TBA";
      return `
        <article class="story-card">
          <div>
            <div class="story-meta-top">
              <span class="location-badge" data-loc="${escapeHtml(ev.location || "other")}">${escapeHtml(locLabel)}</span>
              <span class="story-date">${escapeHtml(dateStr)}</span>
            </div>
            <h3 class="story-title" style="margin-top: 0.65rem;">
              <a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(ev.title)}</a>
            </h3>
            <p class="story-publisher" style="margin-top: 0.35rem;">${escapeHtml(ev.publisher)}</p>
            ${ev.summary ? `<p class="event-summary">${escapeHtml(ev.summary)}</p>` : ""}
          </div>
          <a class="story-link" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">
            Official conference page <span aria-hidden="true">→</span>
          </a>
        </article>
      `;
    })
    .join("");
}

async function loadEvents() {
  try {
    const res = await fetch("./events.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    events = Array.isArray(data.items) ? data.items : [];
    const updated = data.last_successful_collection
      ? new Date(data.last_successful_collection).toUTCString()
      : "Live";
    feedFreshness.textContent = `${events.length} conferences · Updated ${updated}`;
    storyList.setAttribute("aria-busy", "false");
    renderEvents();
  } catch (err) {
    feedError = true;
    storyList.setAttribute("aria-busy", "false");
    feedFreshness.textContent = "Feed status: unavailable";
    setFeedMessage({
      label: "Feed error",
      heading: "Unable to load quantum events feed.",
      description: String(err),
      foot: "QUANTUM HUB / EVENTS",
    });
  }
}

locationButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    selectedLocation = btn.dataset.location || "all";
    locationButtons.forEach((b) => {
      const active = b === btn;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-pressed", String(active));
    });
    renderEvents();
  });
});

timeframeButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    selectedTimeframe = btn.dataset.timeframe || "upcoming";
    timeframeButtons.forEach((b) => {
      const active = b === btn;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-pressed", String(active));
    });
    renderEvents();
  });
});

document.addEventListener("DOMContentLoaded", loadEvents);
