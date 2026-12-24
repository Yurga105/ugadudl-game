import { describe, expect, it } from 'vitest';
import { GameRoom, type InternalPlayer } from '../../src/server/room';
import type { PublicRoomState, StrokeBeginPayload, StrokePointsPayload, WordOption } from '../../src/shared/types';
import { SERVER_EVENTS } from '../../src/shared/types';

interface CapturedEvent {
  type: 'broadcast' | 'private' | 'state';
  event: string;
  payload: any;
  to?: string;
}

interface TestContext {
  room: GameRoom;
  events: CapturedEvent[];
}

const DURATIONS = {
  wordSelectionMs: 1_000,
  drawingMs: 2_000,
  roundEndMs: 1_000,
};

function createTestRoom(): TestContext {
  const events: CapturedEvent[] = [];
  let room!: GameRoom;
  room = new GameRoom({
    code: 'ABC123',
    durations: DURATIONS,
    sink: {
      broadcast(event, payload) {
        events.push({ type: 'broadcast', event, payload });
      },
      sendTo(playerId, event, payload) {
        events.push({ type: 'private', event, payload, to: playerId });
      },
      stateChanged(includeDetails) {
        events.push({ type: 'state', event: SERVER_EVENTS.roomState, payload: room.getPublicState(includeDetails) });
      },
    },
  });
  return { room, events };
}

function latestState(events: CapturedEvent[]): PublicRoomState {
  const state = [...events].reverse().find((event) => event.type === 'state');
  if (!state) throw new Error('Состояние комнаты не отправлено');
  return state.payload as PublicRoomState;
}

function latestPrivate<T>(events: CapturedEvent[], playerId: string, event: string): T {
  const message = [...events].reverse().find((item) => item.type === 'private' && item.to === playerId && item.event === event);
  if (!message) throw new Error(`Событие ${event} для ${playerId} не отправлено`);
  return message.payload as T;
}

function addPlayers(room: GameRoom, nicknames: string[]): InternalPlayer[] {
  return nicknames.map((nickname, index) => {
    const result = room.addPlayer(nickname, `socket-${index}`);
    if (!result.ok) throw new Error(result.message);
    return result.data;
  });
}

function startAndChoose(room: GameRoom, events: CapturedEvent[]): { drawer: InternalPlayer; word: string } {
  const hostSummary = room.getPublicState().players.find((player) => player.isHost);
  const host = hostSummary ? room.getPlayer(hostSummary.playerId) : undefined;
  if (!host) throw new Error('Хост не найден');
  const started = room.startMatch(host.playerId);
  expect(started.ok).toBe(true);
  const drawerId = latestState(events).drawerId;
  const drawer = room.getPlayer(drawerId ?? '');
  if (!drawer) throw new Error('Рисующий не найден');
  const options = latestPrivate<{ options: WordOption[] }>(events, drawer.playerId, SERVER_EVENTS.wordOptions).options;
  expect(options).toHaveLength(3);
  const option = options.find((candidate) => candidate.answer.length >= 5) ?? options[0];
  const selected = room.chooseWord(drawer.playerId, option.id);
  expect(selected.ok).toBe(true);
  const secret = latestPrivate<{ word: string }>(events, drawer.playerId, SERVER_EVENTS.wordSecret);
  return { drawer, word: secret.word };
}

function containsValue(value: unknown, forbidden: string[]): boolean {
  if (typeof value === 'string') return forbidden.some((item) => value.includes(item));
  if (Array.isArray(value)) return value.some((item) => containsValue(item, forbidden));
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).some(([key, item]) => {
      const suspiciousKey = ['word', 'currentWord', 'secretWord', 'sessionToken', 'wordOptions'].includes(key);
      return suspiciousKey || containsValue(item, forbidden);
    });
  }
  return false;
}

const strokePayload: StrokeBeginPayload = {
  clientStrokeId: 'stroke-1',
  color: '#111827',
  size: 8,
  tool: 'brush',
  points: [{ x: 0.1, y: 0.2 }],
};

describe('очки и угадывание', () => {
  it('начисляет очки по порядку ответов и за каждого угадавшего рисующему', () => {
    const { room, events } = createTestRoom();
    const players = addPlayers(room, ['Хост', 'Угадалка', 'Следопыт']);
    const { drawer, word } = startAndChoose(room, events);
    const guessers = players.filter((player) => player.playerId !== drawer.playerId);

    room.advanceTime(700);
    const first = room.submitGuess(guessers[0].playerId, ` ${word.toUpperCase()} `);
    expect(first).toMatchObject({ ok: true, data: 'correct' });
    room.advanceTime(700);
    const second = room.submitGuess(guessers[1].playerId, word);
    expect(second).toMatchObject({ ok: true, data: 'correct' });

    const state = latestState(events);
    expect(state.phase).toBe('ROUND_END');
    expect(room.getPlayer(guessers[0].playerId)?.score).toBe(100);
    expect(room.getPlayer(guessers[1].playerId)?.score).toBe(80);
    expect(room.getPlayer(drawer.playerId)?.score).toBe(40);
    expect(state.result?.guessed.map((guess) => guess.points)).toEqual([100, 80]);
    expect(state.result?.scoreDeltas[drawer.playerId]).toBe(40);

    const repeat = room.submitGuess(guessers[0].playerId, word);
    expect(repeat.ok).toBe(false);
    if (!repeat.ok) expect(repeat.code).toBe('INVALID_PHASE');
    room.dispose();
  });

  it('завершает раунд, когда все участники угадали, и не даёт угадать дважды', () => {
    const { room, events } = createTestRoom();
    const players = addPlayers(room, ['Хост', 'Гость']);
    const { drawer, word } = startAndChoose(room, events);
    const guesser = players.find((player) => player.playerId !== drawer.playerId);
    if (!guesser) throw new Error('Угадывающий не найден');

    room.advanceTime(700);
    expect(room.submitGuess(guesser.playerId, word)).toMatchObject({ ok: true, data: 'correct' });
    expect(latestState(events).phase).toBe('ROUND_END');
    expect(room.getPlayer(guesser.playerId)?.guessedThisRound).toBe(true);
    expect(room.getPublicState().maskedWord).toBeNull();
    room.dispose();
  });

  it('не позволяет рисующему угадать собственное слово', () => {
    const { room, events } = createTestRoom();
    addPlayers(room, ['Хост', 'Гость']);
    const { drawer, word } = startAndChoose(room, events);
    room.advanceTime(700);
    const result = room.submitGuess(drawer.playerId, word);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('DRAWER_CANNOT_GUESS');
    room.dispose();
  });

  it('показывает неправильный ответ в чате, а близкий ответ отправляет лично', () => {
    const { room, events } = createTestRoom();
    const players = addPlayers(room, ['Хост', 'Гость']);
    const { drawer, word } = startAndChoose(room, events);
    const guesser = players.find((player) => player.playerId !== drawer.playerId);
    if (!guesser) throw new Error('Угадывающий не найден');
    const nearWord = `${word}о`;

    const wrong = room.submitGuess(guesser.playerId, 'совершенно неправильный ответ');
    expect(wrong).toMatchObject({ ok: true, data: 'incorrect' });
    expect(events.some((event) => event.event === SERVER_EVENTS.chatPublic && event.payload.message.text === 'совершенно неправильный ответ')).toBe(true);

    room.advanceTime(700);
    const near = room.submitGuess(guesser.playerId, nearWord);
    expect(near.ok).toBe(true);
    const hints = events.filter((event) => event.event === SERVER_EVENTS.guessHint);
    expect(hints).toHaveLength(1);
    expect(hints[0]).toMatchObject({ type: 'private', to: guesser.playerId, payload: { message: 'Почти получилось' } });
    expect(events.some((event) => event.type === 'broadcast' && event.event === SERVER_EVENTS.guessHint)).toBe(false);
    room.dispose();
  });
});


describe('ход раунда и словарь', () => {
  it('автоматически выбирает слово по таймауту', () => {
    const { room, events } = createTestRoom();
    const players = addPlayers(room, ['Хост', 'Гость']);
    const host = players.find((player) => player.isHost);
    if (!host) throw new Error('Хост не найден');
    expect(room.startMatch(host.playerId).ok).toBe(true);
    expect(latestState(events).phase).toBe('WORD_SELECTION');
    room.advanceTime(1_100);
    expect(latestState(events).phase).toBe('DRAWING');
    const drawerId = latestState(events).drawerId;
    if (!drawerId) throw new Error('Рисующий не найден');
    expect(latestPrivate<{ word: string }>(events, drawerId, SERVER_EVENTS.wordSecret).word.length).toBeGreaterThan(0);
    room.dispose();
  });

  it('меняет рисующего и не повторяет слова внутри матча', () => {
    const { room, events } = createTestRoom();
    const players = addPlayers(room, ['Хост', 'Гость', 'Третий']);
    const host = players.find((player) => player.isHost);
    if (!host) throw new Error('Хост не найден');
    expect(room.startMatch(host.playerId).ok).toBe(true);

    const drawers = new Set<string>();
    const words = new Set<string>();
    const roundDrawers: string[] = [];
    for (let round = 1; round <= 9; round += 1) {
      room.advanceTime(1_100);
      const state = latestState(events);
      expect(state.roundNumber).toBe(round);
      expect(state.totalRounds).toBe(9);
      const drawerId = state.drawerId;
      if (!drawerId) throw new Error('Рисующий не найден');
      drawers.add(drawerId);
      roundDrawers.push(drawerId);
      const secret = latestPrivate<{ word: string }>(events, drawerId, SERVER_EVENTS.wordSecret).word;
      words.add(secret);

      const guessers = players.filter((player) => player.playerId !== drawerId);
      room.advanceTime(700);
      expect(room.submitGuess(guessers[0].playerId, secret)).toMatchObject({ ok: true, data: 'correct' });
      room.advanceTime(700);
      expect(room.submitGuess(guessers[1].playerId, secret)).toMatchObject({ ok: true, data: 'correct' });
      expect(latestState(events).phase).toBe('ROUND_END');
      room.advanceTime(1_100);
    }

    expect(drawers.size).toBe(3);
    expect(words.size).toBe(9);
    expect(players.map((player) => player.roundsDrawn)).toEqual([3, 3, 3]);
    const roster = players.map((player) => player.playerId).sort();
    for (let offset = 0; offset < roundDrawers.length; offset += roster.length) {
      expect([...roundDrawers.slice(offset, offset + roster.length)].sort()).toEqual(roster);
    }
    expect(latestState(events).phase).toBe('GAME_END');
    room.dispose();
  });

  it('даёт двум игрокам по три хода и перемешивает каждый круг', () => {
    const { room, events } = createTestRoom();
    const players = addPlayers(room, ['Хост', 'Гость']);
    const host = players.find((player) => player.isHost);
    if (!host) throw new Error('Хост не найден');
    expect(room.startMatch(host.playerId).ok).toBe(true);
    expect(latestState(events).totalRounds).toBe(6);

    const roundDrawers: string[] = [];
    for (let round = 1; round <= 6; round += 1) {
      room.advanceTime(1_100);
      const state = latestState(events);
      expect(state.phase).toBe('DRAWING');
      expect(state.roundNumber).toBe(round);
      if (!state.drawerId) throw new Error('Рисующий не найден');
      roundDrawers.push(state.drawerId);
      room.advanceTime(2_100);
      room.advanceTime(1_100);
    }

    expect(latestState(events).phase).toBe('GAME_END');
    expect(players.map((player) => player.roundsDrawn)).toEqual([3, 3]);
    const roster = players.map((player) => player.playerId).sort();
    for (let offset = 0; offset < roundDrawers.length; offset += roster.length) {
      expect([...roundDrawers.slice(offset, offset + roster.length)].sort()).toEqual(roster);
    }
    room.dispose();
  });

  it('не добавляет секретное слово в публичные события и состояние', () => {
    const { room, events } = createTestRoom();
    addPlayers(room, ['Хост', 'Гость']);
    const { drawer, word } = startAndChoose(room, events);

    const publicEvents = events.filter((event) => event.type !== 'private' || event.to !== drawer.playerId);
    for (const event of publicEvents) {
      expect(containsValue(event.payload, [word, 'wordSecret'])).toBe(false);
    }
    const publicState = latestState(events);
    expect(publicState.result).toBeNull();
    expect(publicState.maskedWord).not.toBe(word);
    expect(publicState.category).toBeTruthy();
    expect(events.some((event) => event.event === SERVER_EVENTS.wordSecret && event.to !== drawer.playerId)).toBe(false);
    room.dispose();
  });

  it('позволяет рисовать только текущему рисующему и валидирует координаты', () => {
    const { room, events } = createTestRoom();
    const players = addPlayers(room, ['Хост', 'Гость']);
    const { drawer, word } = startAndChoose(room, events);
    const other = players.find((player) => player.playerId !== drawer.playerId);
    if (!other) throw new Error('Второй игрок не найден');

    const denied = room.beginStroke(other.playerId, strokePayload);
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.code).toBe('NOT_DRAWER');
    expect(latestState(events).strokes).toHaveLength(0);

    const invalid = room.beginStroke(drawer.playerId, {
      ...strokePayload,
      clientStrokeId: 'stroke-invalid',
      points: [{ x: -0.2, y: 0.5 }],
    });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.code).toBe('INVALID_POINTS');

    const stroke = room.beginStroke(drawer.playerId, strokePayload);
    expect(stroke.ok).toBe(true);
    expect(room.getPublicState(true).strokes).toHaveLength(1);
    room.advanceTime(700);
    expect(room.submitGuess(other.playerId, word)).toMatchObject({ ok: true, data: 'correct' });
    expect(room.getPublicState(true).strokes).toHaveLength(1);
    room.dispose();
  });

  it('не падает на некорректных данных холста', () => {
    const { room, events } = createTestRoom();
    const players = addPlayers(room, ['Хост', 'Гость']);
    const { drawer } = startAndChoose(room, events);

    const invalidBegin = room.beginStroke(drawer.playerId, null as unknown as StrokeBeginPayload);
    expect(invalidBegin.ok).toBe(false);
    if (!invalidBegin.ok) expect(invalidBegin.code).toBe('INVALID_STROKE');

    const stroke = room.beginStroke(drawer.playerId, strokePayload);
    if (!stroke.ok) throw new Error('Не удалось создать штрих');
    const invalidAppend = room.appendStrokePoints(drawer.playerId, {
      strokeId: stroke.data.id,
      points: null as unknown as StrokePointsPayload['points'],
    });
    expect(invalidAppend.ok).toBe(false);
    if (!invalidAppend.ok) expect(invalidAppend.code).toBe('INVALID_POINTS');

    const invalidPoint = room.appendStrokePoints(drawer.playerId, {
      strokeId: stroke.data.id,
      points: [null as unknown as StrokePointsPayload['points'][number]],
    });
    expect(invalidPoint.ok).toBe(false);
    if (!invalidPoint.ok) expect(invalidPoint.code).toBe('INVALID_POINTS');
    expect(room.getPublicState(true).strokes).toHaveLength(1);
    room.dispose();
  });

  it('запрещает отмену и очистку холста вне фазы рисования', () => {
    const { room, events } = createTestRoom();
    const players = addPlayers(room, ['Хост', 'Гость']);
    const { drawer, word } = startAndChoose(room, events);
    const guesser = players.find((player) => player.playerId !== drawer.playerId);
    if (!guesser) throw new Error('Угадывающий не найден');
    expect(room.beginStroke(drawer.playerId, strokePayload).ok).toBe(true);

    room.advanceTime(700);
    expect(room.submitGuess(guesser.playerId, word)).toMatchObject({ ok: true, data: 'correct' });
    expect(latestState(events).phase).toBe('ROUND_END');

    const undo = room.undoStroke(drawer.playerId);
    expect(undo.ok).toBe(false);
    if (!undo.ok) expect(undo.code).toBe('INVALID_PHASE');
    const clear = room.clearCanvas(drawer.playerId);
    expect(clear.ok).toBe(false);
    if (!clear.ok) expect(clear.code).toBe('INVALID_PHASE');
    expect(room.getPublicState(true).strokes).toHaveLength(1);
    room.dispose();
  });
});


describe('хост, наблюдатели и отключения', () => {
  it('сразу передаёт роль хоста другому подключённому игроку', () => {
    const { room } = createTestRoom();
    const [host, guest] = addPlayers(room, ['Старший хост', 'Новый хост']);
    expect(room.getPlayer(host.playerId)?.isHost).toBe(true);

    expect(room.disconnectPlayer(host.playerId).ok).toBe(true);
    const newHost = room.getPlayer(guest.playerId);
    expect(newHost?.isHost).toBe(true);
    expect(room.getPlayer(host.playerId)?.isHost).toBe(false);
    room.dispose();
  });

  it('подключающийся во время матча становится наблюдателем', () => {
    const { room, events } = createTestRoom();
    const players = addPlayers(room, ['Хост', 'Гость']);
    const host = players.find((player) => player.isHost);
    if (!host) throw new Error('Хост не найден');
    expect(room.startMatch(host.playerId).ok).toBe(true);
    const late = room.addPlayer('Поздний', 'socket-late');
    expect(late.ok).toBe(true);
    if (late.ok) expect(late.data.isSpectator).toBe(true);
    expect(latestState(events).activePlayerCount).toBe(2);
    room.dispose();
  });

  it('возвращает подключённого наблюдателя в следующий матч', () => {
    const { room, events } = createTestRoom();
    const players = addPlayers(room, ['Хост', 'Гость']);
    const host = players.find((player) => player.isHost);
    if (!host) throw new Error('Хост не найден');
    expect(room.startMatch(host.playerId).ok).toBe(true);
    const late = room.addPlayer('Поздний', 'socket-late');
    if (!late.ok) throw new Error('Наблюдатель не подключился');

    for (let round = 1; round <= 6; round += 1) {
      room.advanceTime(1_100);
      room.advanceTime(2_100);
      room.advanceTime(1_100);
    }
    expect(latestState(events).phase).toBe('GAME_END');
    expect(room.startMatch(host.playerId).ok).toBe(true);
    expect(room.getPlayer(late.data.playerId)?.isSpectator).toBe(false);
    expect(latestState(events).activePlayerCount).toBe(3);
    room.dispose();
  });

  it('продолжает матч, если рисующий вернулся на итоговой фазе раунда', () => {
    const { room, events } = createTestRoom();
    const players = addPlayers(room, ['Хост', 'Гость']);
    const { drawer } = startAndChoose(room, events);
    expect(players).toHaveLength(2);

    expect(room.disconnectPlayer(drawer.playerId).ok).toBe(true);
    room.advanceTime(10_100);
    expect(latestState(events).phase).toBe('ROUND_END');

    room.resumePlayer(drawer, 'socket-returned');
    room.advanceTime(1_100);
    expect(latestState(events).phase).toBe('WORD_SELECTION');
    room.dispose();
  });

  it('завершает раунд без очков рисующего после таймаута отключения', () => {
    const { room, events } = createTestRoom();
    const players = addPlayers(room, ['Хост', 'Гость', 'Третий']);
    const { drawer, word } = startAndChoose(room, events);
    const guesser = players.find((player) => player.playerId !== drawer.playerId);
    if (!guesser) throw new Error('Угадывающий не найден');

    room.advanceTime(700);
    expect(room.submitGuess(guesser.playerId, word)).toMatchObject({ ok: true, data: 'correct' });
    expect(room.getPlayer(drawer.playerId)?.score).toBe(20);
    expect(room.disconnectPlayer(drawer.playerId).ok).toBe(true);
    room.advanceTime(10_100);

    const state = latestState(events);
    expect(state.phase).toBe('ROUND_END');
    expect(state.result?.drawerDisconnected).toBe(true);
    expect(room.getPlayer(drawer.playerId)?.score).toBe(0);
    expect(room.getPlayer(guesser.playerId)?.score).toBe(100);
    room.dispose();
  });

  it('очищает холст для повторного матча', () => {
    const { room, events } = createTestRoom();
    const players = addPlayers(room, ['Хост', 'Гость']);
    const { drawer } = startAndChoose(room, events);
    expect(room.beginStroke(drawer.playerId, strokePayload).ok).toBe(true);
    expect(room.getPublicState(true).strokes).toHaveLength(1);

    const guesser = players.find((player) => player.playerId !== drawer.playerId);
    if (!guesser) throw new Error('Угадывающий не найден');
    const secret = latestPrivate<{ word: string }>(events, drawer.playerId, SERVER_EVENTS.wordSecret).word;
    room.advanceTime(700);
    expect(room.submitGuess(guesser.playerId, secret)).toMatchObject({ ok: true, data: 'correct' });
    room.advanceTime(1_100);
    expect(latestState(events).phase).toBe('WORD_SELECTION');
    for (let round = 2; round <= 6; round += 1) {
      room.advanceTime(1_100);
      expect(latestState(events).phase).toBe('DRAWING');
      room.advanceTime(2_100);
      expect(latestState(events).phase).toBe('ROUND_END');
      room.advanceTime(1_100);
    }
    expect(latestState(events).phase).toBe('GAME_END');

    const host = players.find((player) => player.isHost) ?? players[0];
    expect(room.startMatch(host.playerId).ok).toBe(true);
    expect(latestState(events).phase).toBe('WORD_SELECTION');
    expect(latestState(events).strokes).toHaveLength(0);
    room.dispose();
  });

  it('назначает одинаковое первое место при равных очках', () => {
    const { room, events } = createTestRoom();
    const players = addPlayers(room, ['Хост', 'Гость']);
    const host = players.find((player) => player.isHost);
    if (!host) throw new Error('Хост не найден');
    expect(room.startMatch(host.playerId).ok).toBe(true);
    for (let round = 1; round <= 6; round += 1) {
      room.advanceTime(1_100);
      room.advanceTime(2_100);
      room.advanceTime(1_100);
      expect(latestState(events).phase).toBe(round === 6 ? 'GAME_END' : 'WORD_SELECTION');
    }
    const state = latestState(events);
    expect(state.phase).toBe('GAME_END');
    expect(state.players.filter((player) => !player.isSpectator).map((player) => player.place)).toEqual([1, 1]);
    expect(state.winners).toHaveLength(2);
    room.dispose();
  });
});
