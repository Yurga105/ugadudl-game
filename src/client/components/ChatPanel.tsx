import { useEffect, useRef, useState, type FormEvent } from 'react';
import { SendHorizontal } from 'lucide-react';
import { MAX_CHAT_LENGTH } from '../../shared/game';
import type { ChatMessage } from '../../shared/types';
import { formatTime } from '../lib/format';

interface ChatPanelProps {
  messages: ChatMessage[];
  canSend: boolean;
  disabledReason?: string;
  onSend: (text: string) => void;
}

export function ChatPanel({ messages, canSend, disabledReason, onSend }: ChatPanelProps) {
  const [text, setText] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const shouldStickRef = useRef(true);

  useEffect(() => {
    const list = listRef.current;
    if (!list || !shouldStickRef.current) return;
    list.scrollTop = list.scrollHeight;
  }, [messages]);

  function handleScroll() {
    const list = listRef.current;
    if (!list) return;
    shouldStickRef.current = list.scrollHeight - list.scrollTop - list.clientHeight < 48;
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const value = text.trim();
    if (!value || !canSend) return;
    onSend(value);
    setText('');
    shouldStickRef.current = true;
  }

  return (
    <aside className="chat-panel" aria-label="Чат предположений">
      <div className="panel-heading">
        <h2>Чат</h2>
        <span>Предположения</span>
      </div>
      <div className="chat-messages" ref={listRef} onScroll={handleScroll} aria-live="polite">
        {messages.map((message) => (
          <article className={`chat-message chat-${message.kind}`} key={message.id}>
            <div className="chat-meta">
              {message.authorName && <strong>{message.authorName}</strong>}
              <time dateTime={new Date(message.createdAt).toISOString()}>{formatTime(message.createdAt)}</time>
            </div>
            <p>{message.text}</p>
          </article>
        ))}
        {messages.length === 0 && <p className="chat-empty">Здесь появятся предположения и события раунда.</p>}
      </div>
      <form className="chat-form" onSubmit={handleSubmit}>
        <label className="visually-hidden" htmlFor="guess-input">Ваше предположение</label>
        <input
          id="guess-input"
          value={text}
          maxLength={MAX_CHAT_LENGTH}
          placeholder={canSend ? 'Ваше предположение' : disabledReason ?? 'Чат недоступен'}
          disabled={!canSend}
          onChange={(event) => setText(event.target.value)}
        />
        <button className="btn btn-icon" type="submit" disabled={!canSend || !text.trim()} aria-label="Отправить предположение">
          <SendHorizontal size={19} aria-hidden="true" />
        </button>
      </form>
    </aside>
  );
}
