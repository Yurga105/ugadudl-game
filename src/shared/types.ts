export type GamePhase = 'LOBBY' | 'WORD_SELECTION' | 'DRAWING' | 'ROUND_END' | 'GAME_END';

export type WordCategory = 'Животные' | 'Еда' | 'Предметы' | 'Транспорт' | 'Профессии' | 'Спорт';
export type WordDifficulty = 1 | 2 | 3;

export interface WordEntry {
  id: string;
  answer: string;
  category: WordCategory;
  difficulty: WordDifficulty;
  aliases: string[];
}

export type DrawingTool = 'brush' | 'eraser';

export interface StrokePoint {
  x: number;
  y: number;
}

export interface Stroke {
  id: string;
  playerId: string;
  color: string;
  size: number;
  tool: DrawingTool;
  points: StrokePoint[];
}

export interface StrokeBeginPayload {
  clientStrokeId: string;
  color: string;
  size: number;
  tool: DrawingTool;
  points: StrokePoint[];
}

export interface StrokePointsPayload {
  strokeId: string;
  points: StrokePoint[];
}

export interface PlayerSummary {
  playerId: string;
  nickname: string;
  avatarIndex: number;
  connected: boolean;
  isHost: boolean;
  isSpectator: boolean;
  score: number;
  place: number | null;
  guessedThisRound: boolean;
  lastDelta: number;
  wordsGuessed: number;
  roundsDrawn: number;
}

export type ChatKind = 'message' | 'system' | 'connection' | 'correct';

export interface ChatMessage {
  id: string;
  kind: ChatKind;
  text: string;
  authorId?: string;
  authorName?: string;
  createdAt: number;
}

export interface GuessResultEntry {
  playerId: string;
  nickname: string;
  points: number;
}

export interface RoundResult {
  roundNumber: number;
  word: string;
  category: WordCategory;
  guessed: GuessResultEntry[];
  scoreDeltas: Record<string, number>;
  drawerDisconnected: boolean;
}

export interface PublicRoomState {
  code: string;
  phase: GamePhase;
  players: PlayerSummary[];
  activePlayerCount: number;
  maxPlayers: number;
  roundNumber: number;
  totalRounds: number;
  drawerId: string | null;
  drawerName: string | null;
  category: WordCategory | null;
  maskedWord: string | null;
  endsAt: number | null;
  strokes: Stroke[];
  result: RoundResult | null;
  winners: string[];
  chat: ChatMessage[];
  createdAt: number;
}

export interface ViewerRoomState extends PublicRoomState {
  playerId: string;
  isSpectator: boolean;
  hasGuessed: boolean;
}

export interface WordOption {
  id: string;
  answer: string;
  category: WordCategory;
  difficulty: WordDifficulty;
}

export interface RoomError {
  code: string;
  message: string;
}

export type Ack<T> = { ok: true; data: T } | { ok: false; error: RoomError };

export interface JoinRoomData {
  room: ViewerRoomState;
  playerId: string;
  sessionToken: string;
}

export interface ResumeRoomData {
  room: ViewerRoomState;
  playerId: string;
}

export interface SelectWordPayload {
  wordId: string;
}

export interface ChatSendPayload {
  text: string;
}

export const CLIENT_EVENTS = {
  createRoom: 'room:create',
  joinRoom: 'room:join',
  resume: 'session:resume',
  leaveRoom: 'room:leave',
  startGame: 'game:start',
  playAgain: 'game:playAgain',
  returnLobby: 'game:returnLobby',
  selectWord: 'game:selectWord',
  sendChat: 'chat:send',
  beginStroke: 'canvas:begin',
  strokePoints: 'canvas:points',
  undoStroke: 'canvas:undo',
  clearCanvas: 'canvas:clear',
} as const;

export const SERVER_EVENTS = {
  roomState: 'room:state',
  chatPublic: 'chat:public',
  wordOptions: 'word:options',
  wordSecret: 'word:secret',
  guessCorrect: 'guess:correct',
  guessHint: 'guess:hint',
  strokeBegan: 'canvas:stroke:began',
  strokePoints: 'canvas:points',
  strokeUndone: 'canvas:stroke:undone',
  canvasCleared: 'canvas:cleared',
} as const;
