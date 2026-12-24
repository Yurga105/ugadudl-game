import { getInitials } from '../lib/format';

const AVATAR_COLORS = ['#B8F35A', '#8B5CF6', '#55C2FF', '#FF8A6B', '#FACC15', '#14B8A6', '#EC4899', '#A78BFA'];

interface AvatarProps {
  name: string;
  index: number;
  size?: 'sm' | 'md' | 'lg';
  disconnected?: boolean;
}

export function Avatar({ name, index, size = 'md', disconnected = false }: AvatarProps) {
  const color = AVATAR_COLORS[Math.abs(index) % AVATAR_COLORS.length];
  return (
    <span
      className={`avatar avatar-${size}${disconnected ? ' avatar-offline' : ''}`}
      style={{ backgroundColor: color }}
      aria-hidden="true"
    >
      {getInitials(name)}
    </span>
  );
}
