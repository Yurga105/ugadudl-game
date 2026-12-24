export const GAME_NAME = 'УгаДудл';
export const GAME_TAGLINE = 'Рисуй каракули. Угадывай слова';
export const GAME_COMPETITIVE_TAGLINE = 'Рисуй. Угадывай. Побеждай';

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;
export const ROUNDS_PER_PLAYER = 3;
export const MIN_NICKNAME_LENGTH = 2;
export const MAX_NICKNAME_LENGTH = 16;
export const MAX_CHAT_LENGTH = 80;
export const ROOM_CODE_LENGTH = 6;
export const CANVAS_ASPECT_RATIO = 4 / 3;
export const MAX_STROKE_POINTS_PER_PACKET = 64;
export const MAX_CANVAS_PACKETS_PER_SECOND = 45;
export const MIN_CHAT_INTERVAL_MS = 600;

export const WORD_SELECTION_MS = 15_000;
export const DRAWING_MS = 80_000;
export const ROUND_END_MS = 8_000;
export const PLAYER_RETENTION_MS = 45_000;
export const DISCONNECTED_DRAWER_GRACE_MS = 10_000;
export const EMPTY_ROOM_CLEANUP_MS = 5_000;

export const GUESS_SCORES = [100, 80, 60, 40, 20] as const;
export const DRAWER_POINTS_PER_GUESS = 20;
export const NEAR_ANSWER_MIN_LENGTH = 5;

export const BRUSH_SIZES = [4, 8, 14, 22] as const;
export const PALETTE = [
  '#111827',
  '#6B7280',
  '#FFFFFF',
  '#EF4444',
  '#F97316',
  '#FACC15',
  '#22C55E',
  '#14B8A6',
  '#0EA5E9',
  '#3B82F6',
  '#8B5CF6',
  '#EC4899',
  '#8B5A2B',
] as const;

export const TEST_GAME_OVERRIDES = {
  wordSelectionMs: 2_000,
  drawingMs: 10_000,
  roundEndMs: 300,
} as const;

export type Durations = {
  wordSelectionMs: number;
  drawingMs: number;
  roundEndMs: number;
};
