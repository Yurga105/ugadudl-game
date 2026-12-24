import { useEffect, useRef } from 'react';
import { Crown, Home, Play, Trophy } from 'lucide-react';
import type { PublicRoomState, WordOption } from '../../shared/types';
import { formatSeconds } from '../lib/format';
import { Avatar } from './Avatar';

interface SelectionPanelProps {
  isDrawer: boolean;
  options: WordOption[];
  remainingMs: number;
  onSelect: (wordId: string) => void;
}

export function SelectionPanel({ isDrawer, options, remainingMs, onSelect }: SelectionPanelProps) {
  if (!isDrawer) {
    return (
      <div className="round-overlay">
        <div className="overlay-card">
          <span className="overlay-kicker">Подготовка</span>
          <h2>Игрок выбирает слово</h2>
          <div className="selection-dots" aria-hidden="true"><span /><span /><span /></div>
        </div>
      </div>
    );
  }

  return (
    <div className="round-overlay">
      <div className="overlay-card selection-card">
        <span className="overlay-kicker">Выберите слово · {formatSeconds(remainingMs)}</span>
        <h2>Ваш ход</h2>
        <div className="word-options">
          {options.map((option) => (
            <button className="word-option" type="button" key={option.id} data-testid="word-option" onClick={() => onSelect(option.id)}>
              <strong>{option.answer}</strong>
              <span>{option.category} · сложность {option.difficulty}</span>
            </button>
          ))}
        </div>
        <p className="hint">Если не выбрать, слово определится автоматически.</p>
      </div>
    </div>
  );
}

export function RoundEndPanel({ room }: { room: PublicRoomState }) {
  const result = room.result;
  if (!result) return null;
  const entries = room.players.filter((player) => (result.scoreDeltas[player.playerId] ?? 0) !== 0);

  return (
    <div className="round-overlay">
      <div className="overlay-card result-card">
        <span className="overlay-kicker">Раунд {result.roundNumber} завершён</span>
        <h2>Загаданное слово: <mark>{result.word}</mark></h2>
        <p className="result-category">Категория: {result.category}</p>
        {result.drawerDisconnected && <p className="form-error">Рисующий отключился, очки за свой ход он не получает.</p>}
        <div className="result-columns">
          <div>
            <h3>Угадали</h3>
            {result.guessed.length > 0 ? (
              <ul className="result-list">
                {result.guessed.map((guess) => (
                  <li key={guess.playerId}><span>{guess.nickname}</span><strong>+{guess.points}</strong></li>
                ))}
              </ul>
            ) : (
              <p className="hint">Никто не угадал.</p>
            )}
          </div>
          <div>
            <h3>Изменение очков</h3>
            <ul className="result-list">
              {entries.map((player) => (
                <li key={player.playerId}><span>{player.nickname}</span><strong>+{result.scoreDeltas[player.playerId]}</strong></li>
              ))}
              {entries.length === 0 && <li><span>Очки не начислены</span><strong>0</strong></li>}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}

function Confetti() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    const colors = ['#B8F35A', '#8B5CF6', '#55C2FF', '#FF6B6B', '#FACC15'];
    const pieces = Array.from({ length: 90 }, () => ({
      x: Math.random() * rect.width,
      y: -20 - Math.random() * rect.height,
      size: 4 + Math.random() * 6,
      speed: 2 + Math.random() * 4,
      rotate: Math.random() * Math.PI,
      color: colors[Math.floor(Math.random() * colors.length)],
    }));
    let frame = 0;
    let animation = 0;
    const draw = () => {
      frame += 1;
      context.clearRect(0, 0, rect.width, rect.height);
      for (const piece of pieces) {
        piece.y += piece.speed;
        piece.rotate += 0.08;
        context.save();
        context.translate(piece.x, piece.y);
        context.rotate(piece.rotate);
        context.fillStyle = piece.color;
        context.fillRect(-piece.size / 2, -piece.size / 2, piece.size, piece.size * 0.55);
        context.restore();
      }
      if (frame < 160) animation = requestAnimationFrame(draw);
    };
    animation = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(animation);
  }, []);

  return <canvas ref={canvasRef} className="confetti" aria-hidden="true" />;
}

interface GameEndPanelProps {
  room: PublicRoomState;
  selfId: string;
  busy: boolean;
  onPlayAgain: () => void;
  onReturnLobby: () => void;
}

export function GameEndPanel({ room, selfId, busy, onPlayAgain, onReturnLobby }: GameEndPanelProps) {
  const ranked = room.players
    .filter((player) => !player.isSpectator)
    .sort((left, right) => right.score - left.score || (left.place ?? 99) - (right.place ?? 99));
  const me = room.players.find((player) => player.playerId === selfId);
  const winnerText = room.winners.length > 0 ? room.winners.join(', ') : 'Победитель не определён';

  return (
    <div className="round-overlay game-end-overlay">
      <Confetti />
      <div className="overlay-card game-end-card">
        <span className="overlay-kicker">Матч завершён</span>
        <h2 data-testid="winner-names"><Trophy size={28} aria-hidden="true" /> {winnerText}</h2>
        <p className="result-category">Рисуй. Угадывай. Побеждай.</p>

        <div className="final-rating" aria-label="Итоговый рейтинг">
          {ranked.map((player) => (
            <article className="final-row" key={player.playerId}>
              <span className="final-place">{player.place}</span>
              <Avatar name={player.nickname} index={player.avatarIndex} size="sm" />
              <div className="rating-info">
                <strong>{player.nickname}</strong>
                <span>Угадано слов: {player.wordsGuessed} · Рисовал: {player.roundsDrawn}</span>
              </div>
              {player.isHost && <Crown size={16} aria-label="Хост" />}
              <strong className="rating-score">{player.score}</strong>
            </article>
          ))}
        </div>

        <div className="game-end-actions">
          {me?.isHost && (
            <button className="btn btn-primary" type="button" disabled={busy} onClick={onPlayAgain}>
              <Play size={18} aria-hidden="true" />
              Сыграть ещё раз
            </button>
          )}
          <button className="btn btn-secondary" type="button" disabled={busy} onClick={onReturnLobby}>
            <Home size={18} aria-hidden="true" />
            Выйти в комнату
          </button>
        </div>
      </div>
    </div>
  );
}
