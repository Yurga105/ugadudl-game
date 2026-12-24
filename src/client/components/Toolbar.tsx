import { Brush, Eraser, Trash2, Undo2 } from 'lucide-react';
import { BRUSH_SIZES, PALETTE } from '../../shared/game';
import type { DrawingTool } from '../../shared/types';

interface ToolbarProps {
  tool: DrawingTool;
  color: string;
  brushSize: number;
  canUndo: boolean;
  onToolChange: (tool: DrawingTool) => void;
  onColorChange: (color: string) => void;
  onSizeChange: (size: number) => void;
  onUndo: () => void;
  onClear: () => void;
}

export function Toolbar({
  tool,
  color,
  brushSize,
  canUndo,
  onToolChange,
  onColorChange,
  onSizeChange,
  onUndo,
  onClear,
}: ToolbarProps) {
  return (
    <div className="toolbar" aria-label="Инструменты рисования">
      <div className="tool-group" role="group" aria-label="Инструмент">
        <button
          type="button"
          className={`tool-btn${tool === 'brush' ? ' active' : ''}`}
          aria-pressed={tool === 'brush'}
          aria-label="Кисть"
          onClick={() => onToolChange('brush')}
        >
          <Brush size={20} aria-hidden="true" />
          <span>Кисть</span>
        </button>
        <button
          type="button"
          className={`tool-btn${tool === 'eraser' ? ' active' : ''}`}
          aria-pressed={tool === 'eraser'}
          aria-label="Ластик"
          onClick={() => onToolChange('eraser')}
        >
          <Eraser size={20} aria-hidden="true" />
          <span>Ластик</span>
        </button>
      </div>

      <div className="palette" role="group" aria-label="Цвет кисти">
        {PALETTE.map((item) => (
          <button
            type="button"
            key={item}
            className={`color-btn${color === item ? ' active' : ''}`}
            style={{ backgroundColor: item }}
            aria-label={`Цвет ${item}`}
            aria-pressed={color === item}
            onClick={() => onColorChange(item)}
          />
        ))}
      </div>

      <div className="size-group" role="group" aria-label="Размер кисти">
        {BRUSH_SIZES.map((size) => (
          <button
            type="button"
            key={size}
            className={`size-btn${brushSize === size ? ' active' : ''}`}
            aria-label={`Размер кисти ${size} пикселей`}
            aria-pressed={brushSize === size}
            onClick={() => onSizeChange(size)}
          >
            <span style={{ width: Math.min(20, size), height: Math.min(20, size) }} />
          </button>
        ))}
      </div>

      <div className="tool-group" role="group" aria-label="Действия с холстом">
        <button type="button" className="tool-btn" aria-label="Отменить последний штрих" disabled={!canUndo} onClick={onUndo}>
          <Undo2 size={20} aria-hidden="true" />
          <span>Отменить</span>
        </button>
        <button type="button" className="tool-btn tool-danger" aria-label="Очистить холст" onClick={onClear}>
          <Trash2 size={20} aria-hidden="true" />
          <span>Очистить</span>
        </button>
      </div>
    </div>
  );
}
