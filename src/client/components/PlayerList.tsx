import { Check, Crown, Eye } from 'lucide-react';
import type { GamePhase, PlayerSummary } from '../../shared/types';
import { Avatar } from './Avatar';

interface PlayerListProps {
  players: PlayerSummary[];
  phase: GamePhase;
}

export function PlayerList({ players, phase }: PlayerListProps) {
  const active = players
    .filter((player) => !player.isSpectator)
    .sort((left, right) => right.score - left.score || Number(right.connected) - Number(left.connected));
  const spectators = players.filter((player) => player.isSpectator);

  return (
    <aside className="player-panel" aria-label="Рейтинг игроков">
      <div className="panel-heading">
        <h2>Игроки</h2>
        {phase !== 'LOBBY' && <span>Очки</span>}
      </div>
      <div className="player-list">
        {active.map((player, index) => (
          <article className={`rating-row${player.connected ? '' : ' rating-row-offline'}`} key={player.playerId}>
            <span className="rating-place">{phase === 'GAME_END' && player.place !== null ? player.place : index + 1}</span>
            <Avatar name={player.nickname} index={player.avatarIndex} size="sm" disconnected={!player.connected} />
            <div className="rating-info">
              <strong>{player.nickname}</strong>
              <span>
                {player.isHost && <Crown size={13} aria-label="Хост" />}
                {player.connected ? 'онлайн' : 'отключён'}
              </span>
            </div>
            {player.guessedThisRound && phase === 'DRAWING' && <Check className="guessed-icon" size={18} aria-label="Угадал" />}
            <div className="rating-score">
              <strong>{player.score}</strong>
              {player.lastDelta > 0 && <span className="score-delta">+{player.lastDelta}</span>}
            </div>
          </article>
        ))}
      </div>
      {spectators.length > 0 && (
        <div className="spectator-list">
          <h3><Eye size={15} aria-hidden="true" /> Наблюдатели</h3>
          {spectators.map((player) => (
            <span key={player.playerId}>{player.nickname}</span>
          ))}
        </div>
      )}
    </aside>
  );
}
