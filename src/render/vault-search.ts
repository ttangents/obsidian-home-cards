export function vaultSearchUri(vault: string, query: string): string {
  return `obsidian://search?vault=${encodeURIComponent(vault)}&query=${encodeURIComponent(query.trim())}`;
}

export function handoffState(query: string, matches: number): { shown: boolean; hot: boolean } {
  const shown = query.trim() !== "";
  return { shown, hot: shown && matches === 0 };
}

export function noMatchText(query: string, pictures: boolean): string {
  return `No ${pictures ? "pictures" : "cards"} on this page match “${query.trim()}”.`;
}
