export function vaultSearchUri(vault: string, query: string): string {
  return `obsidian://search?vault=${encodeURIComponent(vault)}&query=${encodeURIComponent(query.trim())}`;
}

export function handoffState(query: string, matches: number, cards: number): { shown: boolean; hot: boolean; message: boolean } {
  const shown = query.trim() !== "";
  const hot = shown && matches === 0;
  return { shown, hot, message: hot && cards > 0 };
}

export function noMatchText(query: string, pictures: boolean): string {
  return `No ${pictures ? "pictures" : "cards"} on this page match “${query.trim()}”.`;
}
