(function () {
  try {
    var theme = localStorage.getItem("dv_theme") || "dark";
    var isDark =
      theme === "dark" ||
      (theme === "system" &&
        window.matchMedia &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);
    var root = document.documentElement;
    root.classList.toggle("dark", isDark);
    root.style.backgroundColor = isDark ? "#16171a" : "#ffffff";
    root.style.colorScheme = isDark ? "dark" : "light";
  } catch (e) {}
})();
