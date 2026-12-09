const CATEGORY_LABELS = {
  quantum_computing: "Quantum Computing",
  quantum_physics: "Quantum Physics",
  quantum_mechanics: "Quantum Mechanics",
  quantum_ai: "Quantum & AI",
};

const storyList = document.querySelector("#story-list");
const feedFreshness = document.querySelector("#feed-freshness");
const filterStatus = document.querySelector("#filter-status");
const searchInput = document.querySelector("#news-search");
const filterButtons = [...document.querySelectorAll("[data-category]")];

let stories = [];
let selectedCategory = "all";
let searchQuery = "";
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

function displayDate(value, precision = "day", rawValue = null) {
  if (precision !== "day" || !value) {
    return rawValue || "Recent";
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) {
    return rawValue || "Recent";
  }
  return new Intl.DateTimeFormat("en", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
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

function renderStories() {
  if (feedError) return;

  const q = searchQuery.trim().toLowerCase();
  const visible = stories.filter((item) => {
    const catOk = selectedCategory === "all" || item.category === selectedCategory;
    if (!catOk) return false;
    if (!q) return true;
    const hay = `${item.title} ${item.publisher} ${(item.tags || []).join(" ")}`.toLowerCase();
    return hay.includes(q);
  });

  filterStatus.textContent = `Showing ${visible.length} quantum news items.`;

  if (!visible.length) {
    setFeedMessage({
      label: "No matches",
      heading: "No quantum headlines match this filter.",
      description: "Try selecting another category or clearing the search query.",
      foot: "QUANTUM HUB / NEWS",
    });
    return;
  }

  storyList.innerHTML = visible
    .map((item) => {
      const href = safeSourceUrl(item.source_url) || "#";
      const catLabel = CATEGORY_LABELS[item.category] || item.category;
      const dateStr = displayDate(
        item.publication_date,
        item.publication_date_precision,
        item.publication_date_raw
      );
      const tags = (item.tags || [])
        .filter((t) => t !== "needs_review" && t !== item.category)
        .slice(0, 4);

      return `
        <article class="story-card">
          <div>
            <div class="story-meta-top">
              <span class="story-category" data-cat="${escapeHtml(item.category)}">${escapeHtml(catLabel)}</span>
              <span class="story-date">${escapeHtml(dateStr)}</span>
            </div>
            <h3 class="story-title" style="margin-top: 0.65rem;">
              <a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.title)}</a>
            </h3>
            <p class="story-publisher" style="margin-top: 0.4rem;">
              ${escapeHtml(item.publisher)}${item.author ? ` · ${escapeHtml(item.author)}` : ""}
            </p>
          </div>
          ${tags.length ? `<div class="story-tags">${tags.map((t) => `<span class="story-tag">#${escapeHtml(t)}</span>`).join("")}</div>` : ""}
          <a class="story-link" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">
            Read primary source <span aria-hidden="true">→</span>
          </a>
        </article>
      `;
    })
    .join("");
}

async function loadFeed() {
  try {
    const res = await fetch("./news.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    stories = Array.isArray(data.items) ? data.items : [];
    const updated = data.last_successful_collection
      ? new Date(data.last_successful_collection).toUTCString()
      : "Live";
    feedFreshness.textContent = `${stories.length} stories · Updated ${updated}`;
    storyList.setAttribute("aria-busy", "false");
    renderStories();
  } catch (err) {
    feedError = true;
    storyList.setAttribute("aria-busy", "false");
    feedFreshness.textContent = "Feed status: unavailable";
    setFeedMessage({
      label: "Feed error",
      heading: "Unable to load quantum news feed.",
      description: String(err),
      foot: "QUANTUM HUB / NEWS",
    });
  }
}

filterButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    selectedCategory = btn.dataset.category || "all";
    filterButtons.forEach((b) => {
      const active = b === btn;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-pressed", String(active));
    });
    renderStories();
  });
});

if (searchInput) {
  searchInput.addEventListener("input", (e) => {
    searchQuery = e.target.value || "";
    renderStories();
  });
}

document.addEventListener("DOMContentLoaded", loadFeed);
