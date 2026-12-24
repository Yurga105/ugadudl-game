import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import type {
  ChatMessage,
  JoinRoomData,
  PublicRoomState,
  ResumeRoomData,
  ViewerRoomState,
  WordOption,
} from '../shared/types';
import { CLIENT_EVENTS, SERVER_EVENTS } from '../shared/types';
import { GameScreen } from './components/GameScreen';
import { Home } from './components/Home';
import { Lobby } from './components/Lobby';
import { gameAudio } from './lib/audio';
import { createSocket, request, RequestError } from './lib/socket';
import { useCountdown } from './lib/useCountdown';

const SESSION_KEY = 'ugadudl-session-token';

function toViewerState(state: PublicRoomState, playerId: string): ViewerRoomState {
  const player = state.players.find((candidate) => candidate.playerId === playerId);
  return {
    ...state,
    playerId,
    isSpectator: player?.isSpectator ?? false,
    hasGuessed: player?.guessedThisRound ?? false,
  };
}

function getInitialRoomCode(): string {
  const code = new URLSearchParams(window.location.search).get('room');
  return code ? code.toUpperCase() : '';
}

export default function App() {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [room, setRoom] = useState<ViewerRoomState | null>(null);
  const [selfId, setSelfId] = useState('');
  const [wordOptions, setWordOptions] = useState<WordOption[]>([]);
  const [secretWord, setSecretWord] = useState<string | null>(null);
  const [homeError, setHomeError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [connected, setConnected] = useState(false);
  const [muted, setMuted] = useState(gameAudio.muted);
  const initialCode = useMemo(getInitialRoomCode, []);
  const selfIdRef = useRef('');
  const previousPhaseRef = useRef<string>('');
  const previousRoundRef = useRef<string>('');
  const lastTickSecondRef = useRef(-1);
  const remainingMs = useCountdown(room?.endsAt ?? null);

  const showNotice = useCallback((message: string) => {
    setNotice(message);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 3_200);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const unlock = () => gameAudio.unlock();
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  useEffect(() => {
    const storedToken = localStorage.getItem(SESSION_KEY);
    const nextSocket = createSocket(storedToken);
    setSocket(nextSocket);

    const resumeSession = async () => {
      if (!storedToken) return;
      try {
        const data = await request<ResumeRoomData>(nextSocket, CLIENT_EVENTS.resume, { sessionToken: storedToken });
        selfIdRef.current = data.playerId;
        setSelfId(data.playerId);
        setRoom(data.room);
        setWordOptions([]);
        setSecretWord(null);
      } catch (error) {
        if (error instanceof RequestError && error.code === 'SESSION_NOT_FOUND') {
          localStorage.removeItem(SESSION_KEY);
        }
      }
    };

    const handleState = (state: PublicRoomState) => {
      setRoom((previous) => {
        const playerId = selfIdRef.current || previous?.playerId || '';
        return toViewerState(state, playerId);
      });
    };
    const handleChat = ({ message }: { message: ChatMessage }) => {
      setRoom((previous) => {
        if (!previous || previous.chat.some((candidate) => candidate.id === message.id)) return previous;
        return { ...previous, chat: [...previous.chat, message] };
      });
    };
    const handleOptions = ({ options }: { options: WordOption[] }) => setWordOptions(options);
    const handleSecret = ({ word }: { word: string }) => setSecretWord(word);
    const handleCorrect = ({ message }: { message: string }) => {
      gameAudio.correct();
      showNotice(message);
    };
    const handleHint = ({ message }: { message: string }) => showNotice(message);

    nextSocket.on('connect', () => {
      setConnected(true);
      void resumeSession();
    });
    nextSocket.on('disconnect', () => {
      setConnected(false);
      if (selfIdRef.current) showNotice('Соединение потеряно. Переподключаемся...');
    });
    nextSocket.on('connect_error', () => {
      setHomeError('Сервер недоступен. Проверьте, запущен ли УгаДудл.');
    });
    nextSocket.on(SERVER_EVENTS.roomState, handleState);
    nextSocket.on(SERVER_EVENTS.chatPublic, handleChat);
    nextSocket.on(SERVER_EVENTS.wordOptions, handleOptions);
    nextSocket.on(SERVER_EVENTS.wordSecret, handleSecret);
    nextSocket.on(SERVER_EVENTS.guessCorrect, handleCorrect);
    nextSocket.on(SERVER_EVENTS.guessHint, handleHint);

    return () => {
      nextSocket.off(SERVER_EVENTS.roomState, handleState);
      nextSocket.off(SERVER_EVENTS.chatPublic, handleChat);
      nextSocket.off(SERVER_EVENTS.wordOptions, handleOptions);
      nextSocket.off(SERVER_EVENTS.wordSecret, handleSecret);
      nextSocket.off(SERVER_EVENTS.guessCorrect, handleCorrect);
      nextSocket.off(SERVER_EVENTS.guessHint, handleHint);
      nextSocket.disconnect();
      setSocket(null);
    };
  }, [showNotice]);

  useEffect(() => {
    if (!room) return;
    const phaseKey = room.phase;
    const roundKey = `${room.roundNumber}:${room.drawerId ?? ''}`;
    if (previousPhaseRef.current !== phaseKey) {
      if (phaseKey === 'WORD_SELECTION') {
        setSecretWord(null);
      }
      if (phaseKey === 'DRAWING') {
        setWordOptions([]);
      }
      if (phaseKey === 'ROUND_END' || phaseKey === 'GAME_END') {
        setSecretWord(null);
        setWordOptions([]);
      }
      if (phaseKey === 'DRAWING') gameAudio.turnStart();
      if (phaseKey === 'GAME_END') gameAudio.win();
      previousPhaseRef.current = phaseKey;
    }
    if (previousRoundRef.current && previousRoundRef.current !== roundKey && room.phase === 'DRAWING') {
      gameAudio.turnStart();
    }
    previousRoundRef.current = roundKey;
  }, [room]);

  useEffect(() => {
    if (room?.phase !== 'DRAWING' || remainingMs <= 0 || remainingMs > 10_000) {
      lastTickSecondRef.current = -1;
      return;
    }
    const second = Math.ceil(remainingMs / 1000);
    if (second !== lastTickSecondRef.current) {
      lastTickSecondRef.current = second;
      gameAudio.tick();
    }
  }, [room?.phase, remainingMs]);

  function applyJoinData(data: JoinRoomData) {
    selfIdRef.current = data.playerId;
    setSelfId(data.playerId);
    setRoom(data.room);
    setWordOptions([]);
    setSecretWord(null);
    setHomeError(null);
    if (data.room.phase !== 'LOBBY' && data.room.isSpectator) {
      showNotice('Матч уже идёт. Вы наблюдатель до следующего матча.');
    }
  }

  async function handleCreate(nickname: string) {
    if (!socket || !connected) {
      setHomeError('Сервер недоступен');
      return;
    }
    setBusy(true);
    setHomeError(null);
    try {
      const data = await request<JoinRoomData>(socket, CLIENT_EVENTS.createRoom, { nickname });
      localStorage.setItem(SESSION_KEY, data.sessionToken);
      applyJoinData(data);
    } catch (error) {
      setHomeError(error instanceof Error ? error.message : 'Не удалось создать комнату');
    } finally {
      setBusy(false);
    }
  }

  async function handleJoin(nickname: string, code: string) {
    if (!socket || !connected) {
      setHomeError('Сервер недоступен');
      return;
    }
    setBusy(true);
    setHomeError(null);
    try {
      const data = await request<JoinRoomData>(socket, CLIENT_EVENTS.joinRoom, { nickname, code });
      localStorage.setItem(SESSION_KEY, data.sessionToken);
      applyJoinData(data);
    } catch (error) {
      setHomeError(error instanceof Error ? error.message : 'Не удалось присоединиться');
    } finally {
      setBusy(false);
    }
  }

  async function perform(event: string, successMessage?: string) {
    if (!socket) return;
    setBusy(true);
    try {
      await request(socket, event);
      if (successMessage) showNotice(successMessage);
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'Действие недоступно');
    } finally {
      setBusy(false);
    }
  }

  async function handleLeave() {
    await perform(CLIENT_EVENTS.leaveRoom);
    localStorage.removeItem(SESSION_KEY);
    selfIdRef.current = '';
    setSelfId('');
    setRoom(null);
    setSecretWord(null);
    setWordOptions([]);
    window.history.replaceState(null, '', window.location.pathname);
  }


  async function handleSendChat(text: string) {
    if (!socket) return;
    try {
      await request(socket, CLIENT_EVENTS.sendChat, { text });
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'Не удалось отправить сообщение');
    }
  }

  async function handleSelectWord(wordId: string) {
    if (!socket) return;
    try {
      await request(socket, CLIENT_EVENTS.selectWord, { wordId });
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'Не удалось выбрать слово');
    }
  }

  function handleToggleMute() {
    const nextMuted = !muted;
    gameAudio.setMuted(nextMuted);
    setMuted(nextMuted);
  }

  if (!room) {
    return (
      <>
        {!connected && <div className="connection-banner" role="status">Подключение к серверу...</div>}
        <Home
          busy={busy || !connected}
          error={homeError}
          initialCode={initialCode}
          onCreate={handleCreate}
          onJoin={handleJoin}
        />
      </>
    );
  }

  if (room.phase === 'LOBBY') {
    return (
      <>
        {!connected && <div className="connection-banner" role="alert">Соединение потеряно. Переподключаемся...</div>}
        <Lobby room={room} playerId={selfId} busy={busy} onStart={() => void perform(CLIENT_EVENTS.startGame)} onLeave={() => void handleLeave()} />
      </>
    );
  }

  return (
    <>
      {!connected && <div className="connection-banner" role="alert">Соединение потеряно. Переподключаемся...</div>}
      <GameScreen
        socket={socket}
        room={room}
        selfId={selfId}
        chatMessages={room.chat}
        wordOptions={wordOptions}
        secretWord={secretWord}
        busy={busy}
        notice={notice}
        muted={muted}
        onSendChat={(text) => void handleSendChat(text)}
        onSelectWord={(wordId) => void handleSelectWord(wordId)}
        onToggleMute={handleToggleMute}
        onExit={() => void handleLeave()}
        onPlayAgain={() => void perform(CLIENT_EVENTS.playAgain)}
        onReturnLobby={() => void perform(CLIENT_EVENTS.returnLobby)}
        onNotice={showNotice}
      />
    </>
  );
}
