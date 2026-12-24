export function formatSeconds(milliseconds: number): string {
  return String(Math.max(0, Math.ceil(milliseconds / 1000))).padStart(2, '0');
}

export function formatTime(timestamp: number): string {
  return new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' }).format(timestamp);
}

export function getInitials(name: string): string {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => [...part][0]?.toUpperCase() ?? '')
    .join('') || '?';
}
