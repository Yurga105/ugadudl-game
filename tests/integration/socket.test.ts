import { createServer, type Server as HttpServer } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as createClient, type Socket } from 'socket.io-client';
import { TEST_GAME_OVERRIDES } from '../../src/shared/game';
import type {
  Ack,
  ChatMessage,
  JoinRoomData,
  PublicRoomState,
  ResumeRoomData,
  Stroke,
  StrokePoint,
} from '../../src/shared/types';
import { CLIENT_EVENTS, SERVER_EVENTS } from '../../src/shared/types';
import { createExpressApp } from '../../src/server/app';
import { attachGameServer, type RunningGameServer } from '../../src/server/game-server';
import { request, RequestError } from '../../src/client/lib/socket';

function emitWithAck<T>(socket: Socket, event: string, payload?: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Таймаут события ${event}`)), 4_000);
    const callback = (error: Error | null, response: Ack<T>) => {
      clearTimeout(timer);
      if (error) reject(error);
      else if (!response) reject(new Error(`Пустой ответ сервера на ${event}`));
      else if (response.ok) resolve(response.data);
      else reject(new Error(response.error.message));
    };
    if (payload === undefined) socket.timeout(4_000).emit(event, callback);
    else socket.timeout(4_000).emit(event, payload, callback);
  });
}

function waitForEvent<T>(
  socket: Socket,
  event: string,
  predicate: (payload: T) => boolean = () => true,
  timeoutMs = 4_000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Событие ${event} не получено`));
    }, timeoutMs);
    const handler = (payload: T) => {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    };
    socket.on(event, handler);
  });
}

function waitForEventFromAny<T>(
  sockets: Socket[],
  event: string,
  predicate: (payload: T) => boolean = () => true,
  timeoutMs = 4_000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      for (const socket of sockets) socket.off(event, handler);
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Событие ${event} не получено`));
    }, timeoutMs);
    const handler = (payload: T) => {
      if (!predicate(payload)) return;
      cleanup();
      resolve(payload);
    };
    for (const socket of sockets) socket.on(event, handler);
  });
}

async function expectRequestError(socket: Socket, event: string, payload: unknown, code: string): Promise<void> {
  (globalThis as { window?: unknown }).window = {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
  };
  try {
    await request(socket, event, payload);
    throw new Error(`Ожидалась ошибка ${code} для события ${event}`);
  } catch (error) {
    if (!(error instanceof RequestError)) throw error;
    expect(error.code).toBe(code);
  } finally {
    (globalThis as { window?: unknown }).window = undefined;
  }
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

describe('интеграционный сценарий двух клиентов', () => {
  let httpServer: HttpServer;
  let gameServer: RunningGameServer;
  let baseUrl: string;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    httpServer = createServer(createExpressApp());
    gameServer = attachGameServer(httpServer, { durations: TEST_GAME_OVERRIDES, roundsPerPlayer: 1 });
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const address = httpServer.address();
    if (!address || typeof address === 'string') throw new Error('Сервер не запустился');
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    for (const socket of sockets.splice(0)) socket.disconnect();
    await gameServer.close();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  });

  function connect(): Socket {
    const socket = createClient(baseUrl, { transports: ['websocket'] });
    sockets.push(socket);
    return socket;
  }

  it('проводит матч, синхронизирует холст и не раскрывает секретное слово', async () => {
    const drawer = connect();
    const guesser = connect();
    await Promise.all([
      waitForEvent(drawer, 'connect'),
      waitForEvent(guesser, 'connect'),
    ]);

    const drawerJoin = await emitWithAck<JoinRoomData>(drawer, CLIENT_EVENTS.createRoom, { nickname: 'Рисовальщик' });
    expect(drawerJoin.room.code).toMatch(/^[A-Z2-9]{6}$/);
    expect(drawerJoin.sessionToken.length).toBeGreaterThan(20);

    const guesserJoin = await emitWithAck<JoinRoomData>(guesser, CLIENT_EVENTS.joinRoom, {
      nickname: 'Гость',
      code: drawerJoin.room.code,
    });
    expect(guesserJoin.room.phase).toBe('LOBBY');

    const guesserStates: PublicRoomState[] = [];
    const guesserSecretEvents: { word: string }[] = [];

    const firstRoundStatePromise = waitForEvent<PublicRoomState>(
      drawer,
      SERVER_EVENTS.roomState,
      (state) => state.phase === 'WORD_SELECTION' && state.drawerId !== null,
    );
    const optionsPromise = waitForEventFromAny<{ options: { id: string; answer: string }[] }>(
      [drawer, guesser],
      SERVER_EVENTS.wordOptions,
      ({ options }) => options.length === 3,
    );

    (globalThis as { window?: unknown }).window = {
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
    };
    try {
      await request(drawer, CLIENT_EVENTS.startGame);
    } finally {
      (globalThis as { window?: unknown }).window = undefined;
    }

    const firstRoundState = await firstRoundStatePromise;
    const participants = [
      { socket: drawer, join: drawerJoin, nickname: 'Рисовальщик' },
      { socket: guesser, join: guesserJoin, nickname: 'Гость' },
    ] as const;
    const roundDrawer = participants.find(({ join }) => join.playerId === firstRoundState.drawerId);
    const roundGuesser = participants.find(({ join }) => join.playerId !== firstRoundState.drawerId);
    if (!roundDrawer || !roundGuesser) throw new Error('Не определён рисующий первого раунда');

    roundGuesser.socket.on(SERVER_EVENTS.roomState, (state: PublicRoomState) => guesserStates.push(state));
    roundGuesser.socket.on(SERVER_EVENTS.wordSecret, (payload: { word: string }) => guesserSecretEvents.push(payload));

    const optionsEvent = await optionsPromise;
    const secretPromise = waitForEvent<{ word: string }>(roundDrawer.socket, SERVER_EVENTS.wordSecret);
    await emitWithAck(roundDrawer.socket, CLIENT_EVENTS.selectWord, { wordId: optionsEvent.options[0].id });
    const secretWord = (await secretPromise).word;
    expect(secretWord.length).toBeGreaterThan(1);

    const strokeId = crypto.randomUUID();
    const strokeBeganPromise = waitForEvent<{ stroke: Stroke }>(
      roundGuesser.socket,
      SERVER_EVENTS.strokeBegan,
      ({ stroke }) => stroke.id === strokeId,
    );
    await emitWithAck<Stroke>(roundDrawer.socket, CLIENT_EVENTS.beginStroke, {
      clientStrokeId: strokeId,
      color: '#111827',
      size: 8,
      tool: 'brush',
      points: [{ x: 0.15, y: 0.2 }],
    });
    await strokeBeganPromise;

    const drawerDisconnectedPromise = waitForEvent<{ message: ChatMessage }>(
      roundGuesser.socket,
      SERVER_EVENTS.chatPublic,
      ({ message }) => message.text === `${roundDrawer.nickname} отключился`,
    );
    roundDrawer.socket.disconnect();
    await drawerDisconnectedPromise;

    const reconnectedDrawer = connect();
    const reconnectedSecret = waitForEvent<{ word: string }>(reconnectedDrawer, SERVER_EVENTS.wordSecret);
    await waitForEvent(reconnectedDrawer, 'connect');
    const resumed = await emitWithAck<ResumeRoomData>(reconnectedDrawer, CLIENT_EVENTS.resume, {
      sessionToken: roundDrawer.join.sessionToken,
    });
    expect(resumed.playerId).toBe(roundDrawer.join.playerId);
    expect(resumed.room.phase).toBe('DRAWING');
    expect(resumed.room.strokes).toHaveLength(1);
    expect(await reconnectedSecret).toMatchObject({ word: secretWord });
    expect(resumed).not.toHaveProperty('sessionToken');

    await expectRequestError(reconnectedDrawer, CLIENT_EVENTS.beginStroke, {
      clientStrokeId: 'malformed-stroke',
      color: '#111827',
      size: 8,
      tool: 'brush',
      points: null,
    }, 'INVALID_INPUT');
    await expectRequestError(reconnectedDrawer, CLIENT_EVENTS.strokePoints, {
      strokeId,
      points: null,
    }, 'INVALID_INPUT');

    const pointsPromise = waitForEvent<{ points: StrokePoint[] }>(
      roundGuesser.socket,
      SERVER_EVENTS.strokePoints,
      ({ points }) => points.length === 1 && points[0].x === 0.35,
    );
    await emitWithAck(reconnectedDrawer, CLIENT_EVENTS.strokePoints, {
      strokeId,
      points: [{ x: 0.35, y: 0.45 } satisfies StrokePoint],
    });
    await pointsPromise;

    const wrongMessage = 'абсолютно неверное предположение';
    const wrongChat = waitForEvent<{ message: ChatMessage }>(
      roundGuesser.socket,
      SERVER_EVENTS.chatPublic,
      ({ message }) => message.text === wrongMessage,
    );
    await emitWithAck(roundGuesser.socket, CLIENT_EVENTS.sendChat, { text: wrongMessage });
    expect((await wrongChat).message.kind).toBe('message');

    await delay(700);
    const correctNotice = waitForEvent<{ message: string }>(roundGuesser.socket, SERVER_EVENTS.guessCorrect);
    const correctChat = waitForEvent<{ message: ChatMessage }>(
      roundGuesser.socket,
      SERVER_EVENTS.chatPublic,
      ({ message }) => message.kind === 'correct',
    );
    const finalStatePromise = new Promise<PublicRoomState>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Финал матча не получен')), 25_000);
      const handler = (state: PublicRoomState) => {
        if (state.phase !== 'GAME_END') return;
        clearTimeout(timer);
        roundGuesser.socket.off(SERVER_EVENTS.roomState, handler);
        resolve(state);
      };
      roundGuesser.socket.on(SERVER_EVENTS.roomState, handler);
    });
    await emitWithAck(roundGuesser.socket, CLIENT_EVENTS.sendChat, { text: secretWord });
    expect((await correctNotice).message).toContain('Верно');
    expect((await correctChat).message.text).not.toContain(secretWord);

    const finalState = await finalStatePromise;

    expect(finalState.winners).toEqual([roundGuesser.nickname]);
    expect(finalState.players.find((player) => player.playerId === roundGuesser.join.playerId)?.score).toBe(100);
    expect(finalState.players.find((player) => player.playerId === roundDrawer.join.playerId)?.score).toBe(20);
    expect(guesserSecretEvents.filter((payload) => payload.word === secretWord)).toHaveLength(0);
    for (const state of guesserStates.filter((candidate) => candidate.phase === 'DRAWING' && candidate.roundNumber === 1)) {
      expect(state.result).toBeNull();
      expect(JSON.stringify(state)).not.toContain(secretWord);
      expect(JSON.stringify(state)).not.toContain('sessionToken');
    }

    const rematchStatePromise = waitForEvent<PublicRoomState>(
      roundGuesser.socket,
      SERVER_EVENTS.roomState,
      (state) => state.phase === 'WORD_SELECTION' && state.roundNumber === 1,
    );
    (globalThis as { window?: unknown }).window = {
      setTimeout: globalThis.setTimeout,
      clearTimeout: globalThis.clearTimeout,
    };
    try {
      await request(roundGuesser.socket, CLIENT_EVENTS.playAgain);
    } finally {
      (globalThis as { window?: unknown }).window = undefined;
    }
    const rematchState = await rematchStatePromise;
    expect(rematchState.totalRounds).toBe(2);
  }, 30_000);
});
