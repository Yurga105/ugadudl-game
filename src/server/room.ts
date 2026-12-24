import { randomBytes, randomUUID } from 'node:crypto';
import {
  DISCONNECTED_DRAWER_GRACE_MS,
  DRAWER_POINTS_PER_GUESS,
  DRAWING_MS,
  EMPTY_ROOM_CLEANUP_MS,
  GUESS_SCORES,
  MAX_CHAT_LENGTH,
  MAX_PLAYERS,
  MAX_STROKE_POINTS_PER_PACKET,
  MIN_CHAT_INTERVAL_MS,
  MIN_PLAYERS,
  PLAYER_RETENTION_MS,
  ROUNDS_PER_PLAYER,
  ROUND_END_MS,
  WORD_SELECTION_MS,
  type Durations,
  PALETTE,
  BRUSH_SIZES,
} from '../shared/game';
import { isCorrectAnswer, isNearAnswer, normalizeAnswer } from '../shared/answer';
import { validateNickname } from '../shared/nickname';
import { WORDS } from '../shared/words';
import type {
  ChatMessage,
  GamePhase,
  PlayerSummary,
  PublicRoomState,
  RoundResult,
  Stroke,
  StrokeBeginPayload,
  StrokePoint,
  StrokePointsPayload,
  ViewerRoomState,
  WordEntry,
  WordOption,
} from '../shared/types';
import { SERVER_EVENTS } from '../shared/types';

export interface InternalPlayer extends PlayerSummary {
  sessionToken: string;
  socketId: string;
  disconnectedAt: number | null;
  lastChatAt: number;
}

export interface RoomEventSink {
  broadcast(event: string, payload: unknown): void;
  sendTo(playerId: string, event: string, payload: unknown): void;
  stateChanged(includeDetails: boolean): void;
}

export interface RoomOptions {
  code: string;
  sink: RoomEventSink;
  durations?: Partial<Durations>;
  roundsPerPlayer?: number;
  now?: () => number;
}

export type RoomResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; code: string; message: string };

type TimerKind = 'phase' | 'drawer-grace' | 'cleanup' | 'player-retention';

interface PendingTimer {
  kind: TimerKind;
  endsAt: number;
  timeout: NodeJS.Timeout | null;
  action: () => void;
}

function roomError(code: string, message: string): { ok: false; code: string; message: string } {
  return { ok: false, code, message };
}

function success<T>(data: T): { ok: true; data: T } {
  return { ok: true, data };
}

function shuffle<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [copy[index], copy[swapIndex]] = [copy[swapIndex], copy[index]];
  }
  return copy;
}

function hashAvatar(value: string): number {
  let hash = 0;
  for (const character of value) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return hash % 8;
}

function createPlayer(nickname: string, socketId: string): InternalPlayer {
  const playerId = randomUUID();
  return {
    playerId,
    nickname,
    avatarIndex: hashAvatar(playerId),
    connected: true,
    isHost: false,
    isSpectator: false,
    score: 0,
    place: null,
    guessedThisRound: false,
    lastDelta: 0,
    wordsGuessed: 0,
    roundsDrawn: 0,
    sessionToken: randomBytes(32).toString('base64url'),
    socketId,
    disconnectedAt: null,
    lastChatAt: 0,
  };
}

export class GameRoom {
  readonly code: string;
  readonly createdAt: number;
  private readonly sink: RoomEventSink;
  private readonly durations: Durations;
  private readonly roundsPerPlayer: number;
  private readonly baseNow: () => number;
  private timeOffset = 0;
  private readonly players = new Map<string, InternalPlayer>();
  private readonly strokes = new Map<string, Stroke>();
  private strokeOrder: string[] = [];
  private chatHistory: ChatMessage[] = [];
  private usedWordIds = new Set<string>();
  private turnOrder: string[] = [];
  private readonly timers = new Map<TimerKind, PendingTimer>();
  private phaseValue: GamePhase = 'LOBBY';
  private roundNumberValue = 0;
  private totalRoundsValue = 0;
  private drawerIdValue: string | null = null;
  private currentWord: WordEntry | null = null;
  private wordOptions: WordEntry[] = [];
  private guessOrder: string[] = [];
  private readonly roundDeltas = new Map<string, number>();
  private endsAtValue: number | null = null;
  private resultValue: RoundResult | null = null;
  private roundResumeRemainingMs: number | null = null;

  constructor(options: RoomOptions) {
    this.code = options.code;
    this.sink = options.sink;
    this.baseNow = options.now ?? Date.now;
    this.createdAt = this.now();
    this.durations = {
      wordSelectionMs: options.durations?.wordSelectionMs ?? WORD_SELECTION_MS,
      drawingMs: options.durations?.drawingMs ?? DRAWING_MS,
      roundEndMs: options.durations?.roundEndMs ?? ROUND_END_MS,
    };
    this.roundsPerPlayer = Math.max(1, Math.floor(options.roundsPerPlayer ?? ROUNDS_PER_PLAYER));
  }

  now(): number {
    return this.baseNow() + this.timeOffset;
  }

  get phase(): GamePhase {
    return this.phaseValue;
  }

  get activePlayerCount(): number {
    return [...this.players.values()].filter((player) => !player.isSpectator).length;
  }

  get connectedActivePlayerCount(): number {
    return [...this.players.values()].filter((player) => !player.isSpectator && player.connected).length;
  }

  get isEmpty(): boolean {
    return [...this.players.values()].every((player) => !player.connected);
  }

  addPlayer(nicknameInput: string, socketId: string): RoomResult<InternalPlayer> {
    const nicknameError = validateNickname(nicknameInput);
    if (nicknameError) return roomError('INVALID_NICKNAME', nicknameError);
    if (this.phaseValue === 'LOBBY' && this.activePlayerCount >= MAX_PLAYERS) {
      return roomError('ROOM_FULL', 'Комната заполнена');
    }

    const player = createPlayer(nicknameInput.trim(), socketId);
    if (this.phaseValue !== 'LOBBY') player.isSpectator = true;
    this.players.set(player.playerId, player);
    if (![...this.players.values()].some((candidate) => candidate.isHost)) player.isHost = true;
    this.addChat(
      'connection',
      player.isSpectator ? `${player.nickname} наблюдает за матчем` : `${player.nickname} подключился`,
    );
    this.sink.stateChanged(false);
    return success(player);
  }

  findByToken(token: string): InternalPlayer | undefined {
    return [...this.players.values()].find((player) => player.sessionToken === token);
  }

  findBySocketId(socketId: string): InternalPlayer | undefined {
    return [...this.players.values()].find((player) => player.socketId === socketId);
  }

  getPlayer(playerId: string): InternalPlayer | undefined {
    return this.players.get(playerId);
  }

  resumePlayer(player: InternalPlayer, socketId: string): ViewerRoomState {
    const wasDisconnected = !player.connected;
    player.socketId = socketId;
    player.connected = true;
    player.disconnectedAt = null;
    if (this.drawerIdValue === player.playerId && this.isRoundPhase()) {
      this.clearTimer('drawer-grace');
      const remainingMs = this.roundResumeRemainingMs ?? this.currentPhaseDuration();
      this.roundResumeRemainingMs = null;
      this.endsAtValue = this.now() + Math.max(0, remainingMs);
      this.schedule('phase', Math.max(0, remainingMs), () => {
        if (this.phaseValue === 'WORD_SELECTION') this.autoSelectWord(false);
        else this.endRound(false);
      });
    }

    if (wasDisconnected) {
      this.addChat('connection', `${player.nickname} снова в игре`);
    }
    this.sink.stateChanged(false);
    this.sendPrivateRoundData(player);
    return this.getViewerState(player.playerId);
  }

  disconnectPlayer(playerId: string): RoomResult<undefined> {
    const player = this.players.get(playerId);
    if (!player || !player.connected) return roomError('PLAYER_NOT_FOUND', 'Игрок не найден');

    player.connected = false;
    player.disconnectedAt = this.now();
    this.addChat('connection', `${player.nickname} отключился`);
    this.transferHostIfNeeded();

    if (this.drawerIdValue === player.playerId && this.isRoundPhase()) {
      this.roundResumeRemainingMs = this.endsAtValue === null ? null : Math.max(0, this.endsAtValue - this.now());
      this.clearTimer('phase');
      this.endsAtValue = this.now() + DISCONNECTED_DRAWER_GRACE_MS;
      this.scheduleDrawerGrace();
    }

    this.schedule('player-retention', PLAYER_RETENTION_MS, () => this.expireDisconnectedPlayers());
    if (this.isEmpty) {
      this.schedule('cleanup', EMPTY_ROOM_CLEANUP_MS, () => undefined);
    }
    this.sink.stateChanged(false);
    return success(undefined);
  }

  private transferHostIfNeeded(): void {
    const currentHost = [...this.players.values()].find((player) => player.isHost);
    if (currentHost?.connected) return;

    if (currentHost) currentHost.isHost = false;
    const candidates = [...this.players.values()].filter((player) => player.connected);
    const nextHost =
      candidates.find((player) => !player.isSpectator) ??
      candidates[0];
    if (nextHost) {
      nextHost.isHost = true;
      this.addChat('system', `${nextHost.nickname} теперь хост комнаты`);
    }
  }

  private expireDisconnectedPlayers(): void {
    const now = this.now();
    for (const player of [...this.players.values()]) {
      if (!player.connected && player.disconnectedAt !== null && now - player.disconnectedAt >= PLAYER_RETENTION_MS) {
        this.players.delete(player.playerId);
      }
    }
    if (this.players.size === 0) return;
    this.sink.stateChanged(false);
  }

  private scheduleDrawerGrace(): void {
    this.schedule('drawer-grace', DISCONNECTED_DRAWER_GRACE_MS, () => {
      const drawer = this.drawerIdValue ? this.players.get(this.drawerIdValue) : undefined;
      if (drawer?.connected || !this.isRoundPhase()) return;
      if (this.phaseValue === 'DRAWING') {
        this.endRound(true);
        return;
      }
      const word = this.wordOptions[0];
      if (word) this.beginDrawing(word);
      this.endRound(true);
    });
  }

  private isRoundPhase(): boolean {
    return this.phaseValue === 'WORD_SELECTION' || this.phaseValue === 'DRAWING';
  }

  private currentPhaseDuration(): number {
    if (this.phaseValue === 'WORD_SELECTION') return this.durations.wordSelectionMs;
    if (this.phaseValue === 'DRAWING') return this.durations.drawingMs;
    return 0;
  }

  private schedule(kind: TimerKind, duration: number, action: () => void): void {
    this.clearTimer(kind);
    const endsAt = this.now() + Math.max(0, duration);
    const timeout = setTimeout(() => {
      this.timers.delete(kind);
      action();
    }, Math.max(0, duration));
    this.timers.set(kind, { kind, endsAt, timeout, action });
  }

  private clearTimer(kind: TimerKind): void {
    const timer = this.timers.get(kind);
    if (timer?.timeout) clearTimeout(timer.timeout);
    this.timers.delete(kind);
  }

  advanceTime(milliseconds: number): void {
    this.timeOffset += milliseconds;
    const now = this.now();
    const due = [...this.timers.values()].sort((left, right) => left.endsAt - right.endsAt);
    for (const timer of due) {
      if (timer.endsAt <= now && this.timers.get(timer.kind) === timer) {
        this.clearTimer(timer.kind);
        timer.action();
      }
    }
  }

  dispose(): void {
    for (const kind of [...this.timers.keys()]) this.clearTimer(kind);
  }


  returnToLobby(playerId: string): RoomResult<undefined> {
    const player = this.players.get(playerId);
    if (!player || !player.connected) return roomError('PLAYER_NOT_FOUND', 'Игрок не найден');
    if (this.phaseValue !== 'GAME_END') return roomError('INVALID_PHASE', 'Сейчас нельзя вернуться в комнату');
    this.clearTimer('phase');
    this.phaseValue = 'LOBBY';
    this.endsAtValue = null;
    this.currentWord = null;
    this.wordOptions = [];
    this.drawerIdValue = null;
    this.resultValue = null;
    this.strokes.clear();
    this.strokeOrder = [];
    for (const candidate of this.players.values()) {
      candidate.guessedThisRound = false;
      candidate.lastDelta = 0;
    }
    this.sink.stateChanged(true);
    return success(undefined);
  }

  startMatch(playerId: string): RoomResult<undefined> {
    const hostError = this.requireHost(playerId);
    if (hostError) return hostError;
    if (this.phaseValue !== 'LOBBY' && this.phaseValue !== 'GAME_END') {
      return roomError('INVALID_PHASE', 'Матч уже идёт');
    }
    if (this.connectedActivePlayerCount < MIN_PLAYERS) {
      return roomError('NOT_ENOUGH_PLAYERS', 'Нужно минимум два подключённых игрока');
    }

    for (const player of this.players.values()) {
      player.score = 0;
      player.place = null;
      player.lastDelta = 0;
      player.wordsGuessed = 0;
      player.roundsDrawn = 0;
      player.guessedThisRound = false;
      player.isSpectator = player.isSpectator && !player.connected;
    }

    const roster = [...this.players.values()]
      .filter((player) => !player.isSpectator && player.connected)
      .map((player) => player.playerId);
    if (roster.length < MIN_PLAYERS) {
      return roomError('NOT_ENOUGH_PLAYERS', 'Нужно минимум два подключённых игрока');
    }

    this.usedWordIds.clear();
    this.turnOrder = Array.from({ length: this.roundsPerPlayer }, () => shuffle(roster)).flat();
    this.totalRoundsValue = this.turnOrder.length;
    this.roundNumberValue = 0;
    this.resultValue = null;
    this.addChat('system', 'Матч начался. Удачи!');
    this.startRound();
    return success(undefined);
  }

  private requireHost(playerId: string): RoomResult<undefined> | null {
    const player = this.players.get(playerId);
    if (!player) return roomError('PLAYER_NOT_FOUND', 'Игрок не найден');
    if (!player.connected) return roomError('PLAYER_DISCONNECTED', 'Игрок отключён');
    if (!player.isHost) return roomError('NOT_HOST', 'Начать матч может только хост');
    return null;
  }

  private startRound(): void {
    this.clearTimer('phase');
    this.clearTimer('drawer-grace');
    this.currentWord = null;
    this.wordOptions = [];
    this.guessOrder = [];
    this.roundDeltas.clear();
    this.strokes.clear();
    this.strokeOrder = [];
    this.resultValue = null;

    for (const player of this.players.values()) {
      player.guessedThisRound = false;
      player.lastDelta = 0;
    }

    if (this.roundNumberValue >= this.totalRoundsValue) {
      this.finishMatch();
      return;
    }

    const drawerId = this.turnOrder[this.roundNumberValue];
    const drawer = this.players.get(drawerId);
    if (!drawer) {
      this.roundNumberValue += 1;
      this.startRound();
      return;
    }

    this.roundNumberValue += 1;
    this.drawerIdValue = drawerId;
    drawer.roundsDrawn += 1;
    this.phaseValue = 'WORD_SELECTION';
    this.endsAtValue = this.now() + this.durations.wordSelectionMs;
    const available = WORDS.filter((word) => !this.usedWordIds.has(word.id));
    this.wordOptions = shuffle(available).slice(0, Math.min(3, available.length));
    this.schedule('phase', this.durations.wordSelectionMs, () => this.autoSelectWord(false));
    this.sink.stateChanged(false);
    this.sendPrivateRoundData(drawer);
  }

  private sendPrivateRoundData(player: InternalPlayer): void {
    if (this.phaseValue === 'WORD_SELECTION' && this.drawerIdValue === player.playerId) {
      const options: WordOption[] = this.wordOptions.map(({ id, answer, category, difficulty }) => ({
        id,
        answer,
        category,
        difficulty,
      }));
      this.sink.sendTo(player.playerId, SERVER_EVENTS.wordOptions, { options, endsAt: this.endsAtValue });
    }
    if (this.phaseValue === 'DRAWING' && this.drawerIdValue === player.playerId && this.currentWord) {
      this.sink.sendTo(player.playerId, SERVER_EVENTS.wordSecret, {
        word: this.currentWord.answer,
        category: this.currentWord.category,
        endsAt: this.endsAtValue,
      });
    }
  }

  chooseWord(playerId: string, wordId: string): RoomResult<undefined> {
    const drawerError = this.requireDrawer(playerId);
    if (drawerError) return drawerError;
    if (this.phaseValue !== 'WORD_SELECTION') return roomError('INVALID_PHASE', 'Сейчас нельзя выбрать слово');
    if (this.endsAtValue !== null && this.now() > this.endsAtValue) {
      return roomError('ROUND_EXPIRED', 'Время выбора истекло');
    }

    const word = this.wordOptions.find((option) => option.id === wordId);
    if (!word) return roomError('INVALID_WORD', 'Такое слово недоступно');
    this.beginDrawing(word);
    return success(undefined);
  }

  private autoSelectWord(drawerDisconnected: boolean): void {
    if (this.phaseValue !== 'WORD_SELECTION') return;
    const word = this.wordOptions[0];
    if (!word) {
      this.endRound(true);
      return;
    }
    this.beginDrawing(word);
    if (drawerDisconnected) this.endRound(true);
  }

  private beginDrawing(word: WordEntry): void {
    this.usedWordIds.add(word.id);
    this.currentWord = word;
    this.wordOptions = [];
    this.phaseValue = 'DRAWING';
    this.endsAtValue = this.now() + this.durations.drawingMs;
    this.schedule('phase', this.durations.drawingMs, () => this.endRound(false));
    this.sink.stateChanged(false);
    const drawer = this.drawerIdValue ? this.players.get(this.drawerIdValue) : undefined;
    if (drawer) this.sendPrivateRoundData(drawer);
  }

  private finishMatch(): void {
    this.clearTimer('phase');
    this.clearTimer('drawer-grace');
    this.phaseValue = 'GAME_END';
    this.endsAtValue = null;
    this.currentWord = null;
    this.wordOptions = [];
    this.drawerIdValue = null;

    const ranked = [...this.players.values()]
      .filter((player) => !player.isSpectator)
      .sort((left, right) => right.score - left.score);
    let previousScore: number | null = null;
    let previousPlace = 0;
    ranked.forEach((player, index) => {
      const place = previousScore === player.score ? previousPlace : index + 1;
      player.place = place;
      previousPlace = place;
      previousScore = player.score;
    });
    this.addChat('system', 'Матч завершён');
    this.sink.stateChanged(false);
  }


  submitGuess(playerId: string, rawText: string): RoomResult<'correct' | 'incorrect' | 'near'> {
    const player = this.players.get(playerId);
    if (!player || !player.connected) return roomError('PLAYER_NOT_FOUND', 'Игрок не найден');
    if (player.isSpectator) return roomError('SPECTATOR', 'Наблюдатели не участвуют в угадывании');
    if (this.phaseValue !== 'DRAWING') return roomError('INVALID_PHASE', 'Сейчас нельзя отправлять ответы');
    if (this.drawerIdValue === playerId) return roomError('DRAWER_CANNOT_GUESS', 'Рисующий не может угадывать своё слово');
    if (player.guessedThisRound) return roomError('ALREADY_GUESSED', 'Вы уже угадали слово в этом раунде');
    if (!this.currentWord || this.endsAtValue === null || this.now() > this.endsAtValue) {
      return roomError('ROUND_EXPIRED', 'Время раунда истекло');
    }

    const text = rawText.trim();
    if (!text || text.length > MAX_CHAT_LENGTH) return roomError('INVALID_MESSAGE', 'Некорректное сообщение');
    const now = this.now();
    if (now - player.lastChatAt < MIN_CHAT_INTERVAL_MS) {
      return roomError('RATE_LIMITED', 'Слишком частые сообщения');
    }
    player.lastChatAt = now;

    if (isCorrectAnswer(text, this.currentWord)) {
      const drawer = this.drawerIdValue ? this.players.get(this.drawerIdValue) : undefined;
      const guessIndex = this.guessOrder.length;
      const points = GUESS_SCORES[Math.min(guessIndex, GUESS_SCORES.length - 1)];
      this.guessOrder.push(player.playerId);
      player.guessedThisRound = true;
      player.score += points;
      player.lastDelta = points;
      player.wordsGuessed += 1;
      this.addRoundDelta(player.playerId, points);

      if (drawer) {
        drawer.score += DRAWER_POINTS_PER_GUESS;
        drawer.lastDelta += DRAWER_POINTS_PER_GUESS;
        this.addRoundDelta(drawer.playerId, DRAWER_POINTS_PER_GUESS);
      }

      this.sink.sendTo(player.playerId, SERVER_EVENTS.guessCorrect, {
        message: 'Верно! Вы угадали слово',
        points,
        totalScore: player.score,
      });
      this.addChat('correct', `Игрок ${player.nickname} угадал слово`);
      this.sink.stateChanged(false);

      const eligibleGuessers = [...this.players.values()].filter(
        (candidate) => !candidate.isSpectator && candidate.connected && candidate.playerId !== this.drawerIdValue,
      );
      if (eligibleGuessers.length > 0 && eligibleGuessers.every((candidate) => candidate.guessedThisRound)) {
        this.endRound(false);
      }
      return success('correct');
    }

    if (isNearAnswer(text, this.currentWord)) {
      this.sink.sendTo(player.playerId, SERVER_EVENTS.guessHint, { message: 'Почти получилось' });
    }

    this.addChat('message', text, player);
    return success('incorrect');
  }


  sendChat(playerId: string, rawText: string): RoomResult<'correct' | 'incorrect' | 'near'> {
    const player = this.players.get(playerId);
    if (!player || !player.connected) return roomError('PLAYER_NOT_FOUND', 'Игрок не найден');
    if (player.isSpectator) return roomError('SPECTATOR', 'Наблюдатели могут только смотреть');
    if (this.phaseValue !== 'DRAWING') return roomError('INVALID_PHASE', 'Чат предположений доступен во время раунда');
    if (this.drawerIdValue === playerId) return roomError('DRAWER_CANNOT_GUESS', 'Рисующий не отправляет предположения');
    if (player.guessedThisRound) return roomError('ALREADY_GUESSED', 'Вы уже угадали слово');

    const text = rawText.trim();
    if (!text) return roomError('EMPTY_MESSAGE', 'Введите сообщение');
    if (text.length > MAX_CHAT_LENGTH) return roomError('MESSAGE_TOO_LONG', 'Максимум 80 символов');
    return this.submitGuess(playerId, text);
  }

  private addRoundDelta(playerId: string, points: number): void {
    this.roundDeltas.set(playerId, (this.roundDeltas.get(playerId) ?? 0) + points);
  }

  private endRound(drawerDisconnected: boolean): void {
    if (this.phaseValue !== 'WORD_SELECTION' && this.phaseValue !== 'DRAWING') return;
    this.clearTimer('phase');
    this.clearTimer('drawer-grace');

    const word = this.currentWord;
    if (!word) {
      this.advanceAfterRoundEnd();
      return;
    }

    const drawer = this.drawerIdValue ? this.players.get(this.drawerIdValue) : undefined;
    if (drawerDisconnected && drawer) {
      const returnedPoints = this.roundDeltas.get(drawer.playerId) ?? 0;
      drawer.score = Math.max(0, drawer.score - returnedPoints);
      drawer.lastDelta = 0;
      this.roundDeltas.set(drawer.playerId, 0);
    }

    const scoreDeltas: Record<string, number> = {};
    for (const player of this.players.values()) {
      const delta = this.roundDeltas.get(player.playerId) ?? 0;
      scoreDeltas[player.playerId] = delta;
      player.lastDelta = delta;
    }

    this.resultValue = {
      roundNumber: this.roundNumberValue,
      word: word.answer,
      category: word.category,
      guessed: this.guessOrder
        .map((playerId) => this.players.get(playerId))
        .filter((player): player is InternalPlayer => Boolean(player))
        .map((player) => ({
          playerId: player.playerId,
          nickname: player.nickname,
          points: player.guessedThisRound ? GUESS_SCORES[Math.min(this.guessOrder.indexOf(player.playerId), GUESS_SCORES.length - 1)] : 0,
        })),
      scoreDeltas,
      drawerDisconnected,
    };

    this.phaseValue = 'ROUND_END';
    this.endsAtValue = this.now() + this.durations.roundEndMs;
    this.schedule('phase', this.durations.roundEndMs, () => this.advanceAfterRoundEnd());
    this.sink.stateChanged(false);
  }

  private advanceAfterRoundEnd(): void {
    if (this.phaseValue !== 'ROUND_END') return;
    if (this.roundNumberValue >= this.totalRoundsValue) this.finishMatch();
    else this.startRound();
  }

  private requireDrawer(playerId: string): RoomResult<never> | null {
    const player = this.players.get(playerId);
    if (!player) return roomError('PLAYER_NOT_FOUND', 'Игрок не найден');
    if (!player.connected) return roomError('PLAYER_DISCONNECTED', 'Игрок отключён');
    if (player.isSpectator) return roomError('SPECTATOR', 'Наблюдатель не может рисовать');
    if (this.drawerIdValue !== playerId) return roomError('NOT_DRAWER', 'Сейчас не ваш ход');
    return null;
  }


  beginStroke(playerId: string, payload: StrokeBeginPayload): RoomResult<Stroke> {
    const drawerError = this.requireDrawer(playerId);
    if (drawerError) return drawerError;
    if (this.phaseValue !== 'DRAWING') return roomError('INVALID_PHASE', 'Сейчас нельзя рисовать');
    if (this.endsAtValue === null || this.now() > this.endsAtValue) return roomError('ROUND_EXPIRED', 'Время раунда истекло');
    if (!payload || typeof payload !== 'object') return roomError('INVALID_STROKE', 'Некорректные данные штриха');
    if (!this.isValidStrokeStyle(payload.color, payload.size, payload.tool)) {
      return roomError('INVALID_STROKE', 'Недопустимые параметры штриха');
    }
    if (!payload.clientStrokeId || payload.clientStrokeId.length > 80 || this.strokes.has(payload.clientStrokeId)) {
      return roomError('INVALID_STROKE_ID', 'Недопустимый идентификатор штриха');
    }
    if (!this.areValidPoints(payload.points) || payload.points.length === 0) {
      return roomError('INVALID_POINTS', 'Недопустимые координаты');
    }

    const stroke: Stroke = {
      id: payload.clientStrokeId,
      playerId,
      color: payload.color,
      size: payload.size,
      tool: payload.tool,
      points: [...payload.points],
    };
    this.strokes.set(stroke.id, stroke);
    this.strokeOrder.push(stroke.id);
    this.sink.broadcast(SERVER_EVENTS.strokeBegan, { stroke });
    return success(stroke);
  }

  appendStrokePoints(playerId: string, payload: StrokePointsPayload): RoomResult<undefined> {
    const drawerError = this.requireDrawer(playerId);
    if (drawerError) return drawerError;
    if (this.phaseValue !== 'DRAWING') return roomError('INVALID_PHASE', 'Сейчас нельзя рисовать');
    if (!payload || typeof payload !== 'object' || typeof payload.strokeId !== 'string') {
      return roomError('INVALID_POINTS', 'Некорректные данные штриха');
    }
    const stroke = this.strokes.get(payload.strokeId);
    if (!stroke || stroke.playerId !== playerId) return roomError('STROKE_NOT_FOUND', 'Штрих не найден');
    if (!Array.isArray(payload.points) || payload.points.length === 0 || payload.points.length > MAX_STROKE_POINTS_PER_PACKET) {
      return roomError('INVALID_POINTS', 'Недопустимое количество точек');
    }
    if (!this.areValidPoints(payload.points)) return roomError('INVALID_POINTS', 'Недопустимые координаты');

    stroke.points.push(...payload.points);
    this.sink.broadcast(SERVER_EVENTS.strokePoints, payload);
    return success(undefined);
  }

  undoStroke(playerId: string): RoomResult<Stroke> {
    const drawerError = this.requireDrawer(playerId);
    if (drawerError) return drawerError;
    if (this.phaseValue !== 'DRAWING') return roomError('INVALID_PHASE', 'Сейчас нельзя менять холст');
    const strokeId = [...this.strokeOrder].reverse().find((candidate) => this.strokes.get(candidate)?.playerId === playerId);
    const stroke = strokeId ? this.strokes.get(strokeId) : undefined;
    if (!stroke || !strokeId) return roomError('STROKE_NOT_FOUND', 'Ваших штрихов пока нет');

    this.strokes.delete(strokeId);
    this.strokeOrder = this.strokeOrder.filter((candidate) => candidate !== strokeId);
    this.sink.broadcast(SERVER_EVENTS.strokeUndone, { strokeId });
    return success(stroke);
  }

  clearCanvas(playerId: string): RoomResult<undefined> {
    const drawerError = this.requireDrawer(playerId);
    if (drawerError) return drawerError;
    if (this.phaseValue !== 'DRAWING') return roomError('INVALID_PHASE', 'Сейчас нельзя менять холст');
    this.strokes.clear();
    this.strokeOrder = [];
    this.sink.broadcast(SERVER_EVENTS.canvasCleared, { clearedAt: this.now() });
    return success(undefined);
  }

  private isValidStrokeStyle(color: string, size: number, tool: Stroke['tool']): boolean {
    return PALETTE.includes(color as (typeof PALETTE)[number]) && BRUSH_SIZES.includes(size as (typeof BRUSH_SIZES)[number]) && (tool === 'brush' || tool === 'eraser');
  }

  private areValidPoints(points: unknown): points is StrokePoint[] {
    return (
      Array.isArray(points) &&
      points.every((point) => {
        const candidate = point as Partial<StrokePoint> | null;
        const x = candidate?.x;
        const y = candidate?.y;
        return typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= 1 && y >= 0 && y <= 1;
      })
    );
  }


  private addChat(kind: ChatMessage['kind'], text: string, player?: InternalPlayer): ChatMessage {
    const message: ChatMessage = {
      id: randomUUID(),
      kind,
      text,
      authorId: player?.playerId,
      authorName: player?.nickname,
      createdAt: this.now(),
    };
    this.chatHistory.push(message);
    if (this.chatHistory.length > 100) this.chatHistory = this.chatHistory.slice(-100);
    this.sink.broadcast(SERVER_EVENTS.chatPublic, { message });
    return message;
  }

  private getOrderedStrokes(): Stroke[] {
    return this.strokeOrder
      .map((strokeId) => this.strokes.get(strokeId))
      .filter((stroke): stroke is Stroke => Boolean(stroke))
      .map((stroke) => ({ ...stroke, points: [...stroke.points] }));
  }

  private maskWord(answer: string): string {
    return [...answer].map((character) => (/\s/.test(character) ? ' ' : '_')).join('');
  }

  getPublicState(includeDetails = false): PublicRoomState {
    const players: PlayerSummary[] = [...this.players.values()].map((player) => ({
      playerId: player.playerId,
      nickname: player.nickname,
      avatarIndex: player.avatarIndex,
      connected: player.connected,
      isHost: player.isHost,
      isSpectator: player.isSpectator,
      score: player.score,
      place: player.place,
      guessedThisRound: player.guessedThisRound,
      lastDelta: player.lastDelta,
      wordsGuessed: player.wordsGuessed,
      roundsDrawn: player.roundsDrawn,
    }));

    return {
      code: this.code,
      phase: this.phaseValue,
      players,
      activePlayerCount: this.activePlayerCount,
      maxPlayers: MAX_PLAYERS,
      roundNumber: this.roundNumberValue,
      totalRounds: this.totalRoundsValue,
      drawerId: this.drawerIdValue,
      drawerName: this.drawerIdValue ? this.players.get(this.drawerIdValue)?.nickname ?? null : null,
      category: this.currentWord && this.phaseValue !== 'WORD_SELECTION' ? this.currentWord.category : null,
      maskedWord: this.currentWord && this.phaseValue === 'DRAWING' ? this.maskWord(this.currentWord.answer) : null,
      endsAt: this.endsAtValue,
      strokes: includeDetails ? this.getOrderedStrokes() : [],
      result: this.resultValue,
      winners:
        this.phaseValue === 'GAME_END'
          ? players.filter((player) => player.place === 1 && !player.isSpectator).map((player) => player.nickname)
          : [],
      chat: includeDetails ? [...this.chatHistory] : [],
      createdAt: this.createdAt,
    };
  }

  getViewerState(playerId: string): ViewerRoomState {
    const player = this.players.get(playerId);
    const publicState = this.getPublicState(true);
    return {
      ...publicState,
      playerId,
      isSpectator: player?.isSpectator ?? false,
      hasGuessed: player?.guessedThisRound ?? false,
    };
  }
}
