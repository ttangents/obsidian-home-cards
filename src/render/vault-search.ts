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

export interface HandoffPaint {
  shown: boolean;
  hot: boolean;
  notice: string | null;
  live: string | null;
}

export function handoffPaint(wasHot: boolean, query: string, matches: number, cards: number, pictures: boolean): HandoffPaint {
  const { shown, hot, message } = handoffState(query, matches, cards);
  const live = hot && !wasHot
    ? `No ${pictures ? "pictures" : "cards"} on this page match. Press Enter to search the vault.`
    : wasHot && !hot ? "" : null;
  return { shown, hot, notice: message ? noMatchText(query, pictures) : null, live };
}
