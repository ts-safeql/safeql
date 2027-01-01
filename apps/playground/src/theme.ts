export function toggleTheme(): void {
  const { dataset } = document.documentElement;
  const next = dataset.theme === "dark" ? "light" : "dark";
  const apply = () => void (dataset.theme = next);
  localStorage.setItem("safeql-playground-theme", next);

  if (document.startViewTransition) {
    document.startViewTransition(apply);
  } else {
    apply();
  }
}
