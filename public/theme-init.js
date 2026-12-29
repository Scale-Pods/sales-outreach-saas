// Applies the saved light or dark choice before the page is drawn (AppThemeProvider takes over afterwards).
(function () {
    try {
        var choice = localStorage.getItem("theme") || "system";
        var theme = choice === "system" ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : choice;
        var root = document.documentElement;
        root.classList.remove("light", "dark");
        root.classList.add(theme);
        if (theme === "light" || theme === "dark") root.style.colorScheme = theme;
    } catch (e) {}
})();
