const CATEGORY_LABELS = {
  quantum_computing: "Quantum Computing",
  quantum_physics: "Quantum Physics",
  quantum_mechanics: "Quantum Mechanics",
  quantum_ai: "Quantum & AI",
};

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
}

function safeUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : "#";
  } catch {
    return "#";
  }
}

async function loadHomePreviews() {
  const newsContainer = document.querySelector("#home-news-preview");
  const eventsContainer = document.querySelector("#home-events-preview");
  const newsCountEl = document.querySelector("#stat-news-count");
  const eventsCountEl = document.querySelector("#stat-events-count");

  try {
    const res = await fetch("./news/news.json");
    if (res.ok) {
      const data = await res.json();
      const items = Array.isArray(data.items) ? data.items : [];
      if (newsCountEl && items.length > 0) {
        newsCountEl.textContent = String(items.length);
      }
      if (newsContainer) {
        const top = items.slice(0, 5);
        newsContainer.innerHTML = top
          .map(
            (item) => `
          <a class="live-item" href="${escapeHtml(safeUrl(item.source_url))}" target="_blank" rel="noopener noreferrer">
            <div class="live-item-meta">
              <span>${escapeHtml(CATEGORY_LABELS[item.category] || item.category)}</span>
              <span>${escapeHtml(item.publication_date_raw || item.publication_date || "Recent")}</span>
            </div>
            <p class="live-item-title">${escapeHtml(item.title)}</p>
            <p class="live-item-sub">${escapeHtml(item.publisher)}</p>
          </a>`
          )
          .join("");
      }
    }
  } catch {
    if (newsContainer) {
      newsContainer.innerHTML = `<p class="live-item-sub">Unable to load news preview.</p>`;
    }
  }

  try {
    const res = await fetch("./events/events.json");
    if (res.ok) {
      const data = await res.json();
      const items = Array.isArray(data.items) ? data.items : [];
      if (eventsCountEl && items.length > 0) {
        eventsCountEl.textContent = String(items.length);
      }
      if (eventsContainer) {
        const top = items.slice(0, 5);
        eventsContainer.innerHTML = top
          .map(
            (item) => `
          <a class="live-item" href="${escapeHtml(safeUrl(item.source_url))}" target="_blank" rel="noopener noreferrer">
            <div class="live-item-meta">
              <span>${escapeHtml((item.location || "global").toUpperCase())}</span>
              <span>${escapeHtml(item.publication_date_raw || item.publication_date || "Upcoming")}</span>
            </div>
            <p class="live-item-title">${escapeHtml(item.title)}</p>
            <p class="live-item-sub">${escapeHtml(item.publisher)}</p>
          </a>`
          )
          .join("");
      }
    }
  } catch {
    if (eventsContainer) {
      eventsContainer.innerHTML = `<p class="live-item-sub">Unable to load events preview.</p>`;
    }
  }
}

document.addEventListener("DOMContentLoaded", loadHomePreviews);
