const CATEGORY_LABELS = {
  quantum_computing: "Quantum Computing",
  quantum_physics: "Quantum Physics",
  quantum_mechanics: "Quantum Mechanics",
  quantum_ai: "Quantum & AI",
};

const AREA_DETAILS = {
  computing: {
    kicker: "01 / QUANTUM COMPUTING",
    title: "More Reliable Quantum Computers",
    image: "./images/quantum-computing.jpg",
    imageAlt: "Illustration of a glowing quantum processor inside a cryogenic chandelier",
    summary:
      "Regular computers store information as 1s and 0s. Quantum computers use quantum bits (qubits) that can explore many possibilities at the same time — making them great for designing new medicines, better batteries, and faster logistics.",
    points: [
      "Fixing mistakes automatically: Qubits are fragile, so engineers now group many physical qubits together to catch and fix errors as they happen.",
      "Different ways to build a chip: Some teams use super-cold superconducting circuits, while others trap individual atoms with lasers or guide photons of light.",
      "Moving from lab demos to real work: The focus has shifted from simply counting raw qubits to running longer, dependable calculations.",
    ],
    links: [
      { label: "Read Quantum Computing News", href: "./news/", primary: true },
      { label: "IBM Quantum Learning (Beginner Guide)", href: "https://learning.quantum.ibm.com/", external: true },
      { label: "Google Quantum AI Overview", href: "https://quantumai.google/", external: true },
    ],
  },
  physics: {
    kicker: "02 / QUANTUM PHYSICS & MECHANICS",
    title: "How the Tiny World Works",
    image: "./images/quantum-physics.jpg",
    imageAlt: "Illustration of two glowing entangled quantum particles linked by neon light waves",
    summary:
      "At the scale of atoms and light, nature follows surprising rules. Particles can act like waves, exist in blended states until measured, and stay linked across huge distances — a phenomenon called entanglement.",
    points: [
      "Linked across distance: Measuring one entangled particle instantly tells you about its partner, even miles away.",
      "Ultra-sensitive sensors: Quantum physics powers atomic clocks, MRI scanners, and sensors that can map underground structures or track tiny brain signals.",
      "Secure light networks: Sending single photons of light through fiber-optic cables makes eavesdropping physically impossible to hide.",
    ],
    links: [
      { label: "Read Quantum Physics News", href: "./news/", primary: true },
      { label: "Quanta Magazine: Quantum Physics", href: "https://www.quantamagazine.org/tag/quantum-physics/", external: true },
      { label: "Phys.org Quantum News", href: "https://phys.org/physics-news/quantum-physics/", external: true },
    ],
  },
  "quantum-ai": {
    kicker: "03 / QUANTUM + AI CONVERGENCE",
    title: "Quantum & AI Working Together",
    image: "./images/quantum-ai.jpg",
    imageAlt: "Illustration of a glowing AI neural network merging with a quantum sphere",
    summary:
      "Artificial intelligence and quantum computing are becoming powerful partners. Each helps solve the hardest problems holding the other back.",
    points: [
      "AI makes quantum machines smarter: Machine learning watches quantum chips in real time, spotting and correcting errors faster than human-written rules.",
      "Quantum could speed up AI: Quantum computers can explore huge mathematical spaces quickly, which may help train future AI models with less energy.",
      "Faster scientific discovery: Together, AI and quantum simulation can test millions of new molecules for clean energy and healthcare.",
    ],
    links: [
      { label: "Read Quantum & AI News", href: "./news/", primary: true },
      { label: "See Upcoming Quantum-AI Events", href: "./events/" },
      { label: "arXiv Quantum & AI Papers", href: "https://arxiv.org/list/quant-ph/recent", external: true },
    ],
  },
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

function renderNewsPreview(newsContainer, newsCountEl, items, totalCount) {
  const total = typeof totalCount === "number" ? totalCount : items.length;
  if (newsCountEl && total > 0) {
    newsCountEl.textContent = String(total);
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

function renderEventsPreview(eventsContainer, eventsCountEl, items, totalCount, alreadySorted) {
  const total = typeof totalCount === "number" ? totalCount : items.length;
  if (eventsCountEl && total > 0) {
    eventsCountEl.textContent = String(total);
  }
  if (eventsContainer) {
    let ordered = items;
    if (!alreadySorted) {
      const todayIso = new Date().toISOString().slice(0, 10);
      ordered = [...items].sort((a, b) => {
        const da = a.publication_date || "";
        const db = b.publication_date || "";
        const aUp = !da || da >= todayIso;
        const bUp = !db || db >= todayIso;
        if (aUp !== bUp) return aUp ? -1 : 1;
        if (!da && !db) return 0;
        if (!da) return 1;
        if (!db) return -1;
        return aUp ? da.localeCompare(db) : db.localeCompare(da);
      });
    }
    const top = ordered.slice(0, 5);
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

async function loadHomePreviews() {
  const newsContainer = document.querySelector("#home-news-preview");
  const eventsContainer = document.querySelector("#home-events-preview");
  const newsCountEl = document.querySelector("#stat-news-count");
  const eventsCountEl = document.querySelector("#stat-events-count");

  // Prefer the lightweight Worker preview endpoint (~3 KB) over downloading full feeds.
  try {
    const previewRes = await fetch("./api/preview");
    if (previewRes.ok) {
      const preview = await previewRes.json();
      const hasNews = preview && preview.news && Array.isArray(preview.news.items);
      const hasEvents = preview && preview.events && Array.isArray(preview.events.items);
      if (hasNews) {
        renderNewsPreview(newsContainer, newsCountEl, preview.news.items, preview.news.total);
      }
      if (hasEvents) {
        renderEventsPreview(
          eventsContainer,
          eventsCountEl,
          preview.events.items,
          preview.events.total,
          true
        );
      }
      if (hasNews && hasEvents) {
        return;
      }
    }
  } catch {
    // Fall back to static JSON feeds (e.g. local python -m http.server preview).
  }

  try {
    const res = await fetch("./news/news.json");
    if (res.ok) {
      const data = await res.json();
      const items = Array.isArray(data.items) ? data.items : [];
      renderNewsPreview(newsContainer, newsCountEl, items, items.length);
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
      renderEventsPreview(eventsContainer, eventsCountEl, items, items.length, false);
    }
  } catch {
    if (eventsContainer) {
      eventsContainer.innerHTML = `<p class="live-item-sub">Unable to load events preview.</p>`;
    }
  }
}

function setupAreaModals() {
  const modal = document.querySelector("#area-modal");
  if (!modal) return;

  const imgEl = document.querySelector("#area-modal-img");
  const kickerEl = document.querySelector("#area-modal-kicker");
  const titleEl = document.querySelector("#area-modal-title");
  const summaryEl = document.querySelector("#area-modal-summary");
  const pointsEl = document.querySelector("#area-modal-points");
  const linksEl = document.querySelector("#area-modal-links");
  const closeBtn = modal.querySelector(".area-modal-close");
  const cards = [...document.querySelectorAll(".neon-card[data-area]")];
  let lastTrigger = null;

  function openModal(areaKey, triggerEl) {
    const info = AREA_DETAILS[areaKey];
    if (!info) return;
    lastTrigger = triggerEl || null;

    imgEl.src = info.image;
    imgEl.alt = info.imageAlt;
    kickerEl.textContent = info.kicker;
    titleEl.textContent = info.title;
    summaryEl.textContent = info.summary;
    pointsEl.innerHTML = info.points.map((pt) => `<li>${escapeHtml(pt)}</li>`).join("");
    linksEl.innerHTML = info.links
      .map((lnk) => {
        const attrs = lnk.external
          ? ` target="_blank" rel="noopener noreferrer"`
          : "";
        const cls = lnk.primary ? "area-modal-link is-primary" : "area-modal-link";
        return `<a class="${cls}" href="${escapeHtml(lnk.href)}"${attrs}>${escapeHtml(lnk.label)} <span aria-hidden="true">→</span></a>`;
      })
      .join("");

    modal.hidden = false;
    document.body.style.overflow = "hidden";
    if (closeBtn) closeBtn.focus();
  }

  function closeModal() {
    if (modal.hidden) return;
    modal.hidden = true;
    document.body.style.overflow = "";
    if (lastTrigger && typeof lastTrigger.focus === "function") {
      lastTrigger.focus();
    }
  }

  cards.forEach((card) => {
    card.addEventListener("click", () => openModal(card.dataset.area, card));
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openModal(card.dataset.area, card);
      }
    });
  });

  modal.querySelectorAll("[data-close-modal]").forEach((el) => {
    el.addEventListener("click", closeModal);
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !modal.hidden) {
      closeModal();
    }
  });
}

function initHomePage() {
  loadHomePreviews();
  setupAreaModals();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initHomePage);
} else {
  initHomePage();
}
