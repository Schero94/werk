const THEME = "n8n";

export function applyTheme(): void {
  document.documentElement.dataset.theme = THEME;
}
