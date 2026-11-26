(() => {
  try {
    const saved = localStorage.getItem("portfolio-theme");
    document.documentElement.dataset.theme =
      saved === "light" || saved === "dark"
        ? saved
        : matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light";
  } catch {
    document.documentElement.dataset.theme = "light";
  }
  const updateThemeColor = () => {
    document.querySelector('meta[name="theme-color"]')?.setAttribute(
      "content",
      document.documentElement.dataset.theme === "dark" ? "#172233" : "#f8f7f3",
    );
  };
  updateThemeColor();
  new MutationObserver(updateThemeColor).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
})();
