(() => {
  const header = document.querySelector(".site-header");
  if (!header) return;

  const getScrollY = () =>
    Math.max(
      0,
      window.scrollY ||
        window.pageYOffset ||
        document.documentElement.scrollTop ||
        document.body.scrollTop ||
        0
    );

  let lastScrollY = getScrollY();
  let ticking = false;
  const TOP_THRESHOLD = 48;
  const DELTA_THRESHOLD = 4;

  function updateHeader() {
    const currentY = getScrollY();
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

  function onScroll() {
    if (!ticking) {
      window.requestAnimationFrame(updateHeader);
      ticking = true;
    }
  }

  window.addEventListener("scroll", onScroll, { passive: true });
  document.addEventListener("scroll", onScroll, { passive: true });

  header.addEventListener("focusin", () => {
    header.classList.remove("is-hidden");
  });
})();
