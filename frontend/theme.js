// Light, dark or whatever the phone uses. Loaded in the page's head, so the
// right colours are there from the first paint.
(() => {
  const KEY = "kage-theme";
  const system = matchMedia("(prefers-color-scheme: dark)");

  function saved() {
    try {
      const v = localStorage.getItem(KEY);
      return v === "light" || v === "dark" ? v : "auto";
    } catch {
      return "auto";
    }
  }
  let choice = saved();

  function apply() {
    document.documentElement.dataset.theme = choice === "auto" ? (system.matches ? "dark" : "light") : choice;
  }
  apply();
  system.addEventListener("change", apply);

  window.kageTheme = {
    get: () => choice,
    set(next) {
      choice = next;
      apply();
      try {
        if (next === "auto") localStorage.removeItem(KEY);
        else localStorage.setItem(KEY, next);
      } catch {
        // storage blocked: the choice lasts until the app closes
      }
    },
  };
})();
