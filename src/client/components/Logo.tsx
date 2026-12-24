import { PencilLine } from 'lucide-react';

interface LogoProps {
  compact?: boolean;
}

export function Logo({ compact = false }: LogoProps) {
  return (
    <div className={`logo${compact ? ' logo-compact' : ''}`} aria-label="УгаДудл">
      <span className="logo-icon" aria-hidden="true">
        <PencilLine size={compact ? 18 : 26} strokeWidth={2.4} />
      </span>
      <span className="logo-word">
        <span className="logo-part">Уга</span>
        <span className="logo-part logo-accent">Дудл</span>
      </span>
      {!compact && <span className="logo-squiggle" aria-hidden="true" />}
    </div>
  );
}
