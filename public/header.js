(() => {
  const header = document.querySelector(".site-header");
  if (!header) return;

  let lastScrollY = window.scrollY || 0;
  let ticking = false;
  const TOP_THRESHOLD = 56;
  const DELTA_THRESHOLD = 6;

  function updateHeader() {
    const currentY = Math.max(0, window.scrollY || 0);
    const delta = currentY - lastScrollY;

    if (currentY <= TOP_THRESHOLD) {
      header.classList.remove("is-hidden");
      lastScrollY = currentY;
    } else if (Math.abs(delta) >= DELTA_THRESHOLD) {
      if (delta > 0) {
        header.classList.add("is-hidden");
      } else {
        header.classList.remove("is-hidden");
      }
      lastScrollY = currentY;
    }

    ticking = false;
  }

  window.addEventListener(
    "scroll",
    () => {
      if (!ticking) {
        window.requestAnimationFrame(updateHeader);
        ticking = true;
      }
    },
    { passive: true }
  );

  header.addEventListener("focusin", () => {
    header.classList.remove("is-hidden");
  });
})();
