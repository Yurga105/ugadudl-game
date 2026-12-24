import { useCallback, useEffect, useRef } from 'react';
import type { Socket } from 'socket.io-client';
import { CANVAS_ASPECT_RATIO } from '../../shared/game';
import type { DrawingTool, PublicRoomState, Stroke, StrokePoint } from '../../shared/types';
import { CLIENT_EVENTS, SERVER_EVENTS } from '../../shared/types';
import { request } from '../lib/socket';

interface DrawingBoardProps {
  socket: Socket | null;
  room: PublicRoomState;
  canDraw: boolean;
  tool: DrawingTool;
  color: string;
  brushSize: number;
  onError: (message: string) => void;
}

interface ActiveStroke {
  stroke: Stroke;
  sentIndex: number;
  flushTimer: number | null;
}

function cloneStrokes(strokes: Stroke[]): Stroke[] {
  return strokes.map((stroke) => ({ ...stroke, points: [...stroke.points] }));
}

function sameTail(points: StrokePoint[], suffix: StrokePoint[]): boolean {
  if (suffix.length === 0 || suffix.length > points.length) return false;
  const offset = points.length - suffix.length;
  return suffix.every((point, index) => points[offset + index].x === point.x && points[offset + index].y === point.y);
}

export function DrawingBoard({ socket, room, canDraw, tool, color, brushSize, onError }: DrawingBoardProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const strokesRef = useRef<Stroke[]>([]);
  const activeRef = useRef<ActiveStroke | null>(null);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const rect = wrap.getBoundingClientRect();
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    const context = canvas.getContext('2d');
    if (!context) return;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);
    context.fillStyle = '#FFFEF8';
    context.fillRect(0, 0, width, height);
    context.lineCap = 'round';
    context.lineJoin = 'round';

    for (const stroke of strokesRef.current) {
      context.globalCompositeOperation = stroke.tool === 'eraser' ? 'destination-out' : 'source-over';
      context.strokeStyle = stroke.color;
      context.fillStyle = stroke.color;
      context.lineWidth = stroke.size;
      if (stroke.points.length === 1) {
        const point = stroke.points[0];
        context.beginPath();
        context.arc(point.x * width, point.y * height, stroke.size / 2, 0, Math.PI * 2);
        context.fill();
        continue;
      }
      context.beginPath();
      stroke.points.forEach((point, index) => {
        const x = point.x * width;
        const y = point.y * height;
        if (index === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      });
      context.stroke();
    }
    context.globalCompositeOperation = 'source-over';
  }, []);

  useEffect(() => {
    if (!activeRef.current) {
      strokesRef.current = cloneStrokes(room.strokes);
      redraw();
    }
  }, [room.code, room.roundNumber, room.strokes, redraw]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const observer = new ResizeObserver(() => redraw());
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [redraw]);

  useEffect(() => {
    if (!socket) return;
    const handleBegan = ({ stroke }: { stroke: Stroke }) => {
      const index = strokesRef.current.findIndex((candidate) => candidate.id === stroke.id);
      if (index >= 0) strokesRef.current[index] = { ...stroke, points: [...stroke.points] };
      else strokesRef.current.push({ ...stroke, points: [...stroke.points] });
      redraw();
    };
    const handlePoints = ({ strokeId, points }: { strokeId: string; points: StrokePoint[] }) => {
      const stroke = strokesRef.current.find((candidate) => candidate.id === strokeId);
      if (!stroke) return;
      if (activeRef.current?.stroke.id === strokeId && sameTail(stroke.points, points)) return;
      stroke.points.push(...points);
      redraw();
    };
    const handleUndone = ({ strokeId }: { strokeId: string }) => {
      strokesRef.current = strokesRef.current.filter((stroke) => stroke.id !== strokeId);
      redraw();
    };
    const handleCleared = () => {
      strokesRef.current = [];
      redraw();
    };

    socket.on(SERVER_EVENTS.strokeBegan, handleBegan);
    socket.on(SERVER_EVENTS.strokePoints, handlePoints);
    socket.on(SERVER_EVENTS.strokeUndone, handleUndone);
    socket.on(SERVER_EVENTS.canvasCleared, handleCleared);
    return () => {
      socket.off(SERVER_EVENTS.strokeBegan, handleBegan);
      socket.off(SERVER_EVENTS.strokePoints, handlePoints);
      socket.off(SERVER_EVENTS.strokeUndone, handleUndone);
      socket.off(SERVER_EVENTS.canvasCleared, handleCleared);
    };
  }, [socket, redraw]);

  function getPoint(event: React.PointerEvent<HTMLCanvasElement>): StrokePoint {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
    };
  }

  function flush(active: ActiveStroke) {
    if (active.flushTimer !== null) {
      window.clearTimeout(active.flushTimer);
      active.flushTimer = null;
    }
    const points = active.stroke.points.slice(active.sentIndex);
    if (points.length === 0 || !socket) return;
    active.sentIndex = active.stroke.points.length;
    request(socket, CLIENT_EVENTS.strokePoints, { strokeId: active.stroke.id, points })
      .catch(() => onError('Не удалось отправить штрих'));
  }

  function handlePointerDown(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!canDraw || !socket || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = getPoint(event);
    const stroke: Stroke = {
      id: crypto.randomUUID(),
      playerId: 'local',
      color,
      size: brushSize,
      tool,
      points: [point],
    };
    strokesRef.current.push(stroke);
    activeRef.current = { stroke, sentIndex: 1, flushTimer: null };
    redraw();
    request(socket, CLIENT_EVENTS.beginStroke, {
      clientStrokeId: stroke.id,
      color,
      size: brushSize,
      tool,
      points: [point],
    }).catch(() => {
      strokesRef.current = strokesRef.current.filter((candidate) => candidate.id !== stroke.id);
      if (activeRef.current?.stroke.id === stroke.id) activeRef.current = null;
      redraw();
      onError('Сейчас нельзя рисовать');
    });
  }

  function handlePointerMove(event: React.PointerEvent<HTMLCanvasElement>) {
    const active = activeRef.current;
    if (!active || !canDraw) return;
    event.preventDefault();
    active.stroke.points.push(getPoint(event));
    redraw();
    if (active.flushTimer === null) {
      active.flushTimer = window.setTimeout(() => {
        if (activeRef.current) flush(activeRef.current);
      }, 24);
    }
  }

  function finishStroke(event: React.PointerEvent<HTMLCanvasElement>) {
    const active = activeRef.current;
    if (!active) return;
    event.preventDefault();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    active.stroke.points.push(getPoint(event));
    flush(active);
    activeRef.current = null;
    redraw();
  }

  return (
    <div className="canvas-wrap" ref={wrapRef} style={{ aspectRatio: `${CANVAS_ASPECT_RATIO}` }}>
      <canvas
        ref={canvasRef}
        data-testid="drawing-canvas"
        className={canDraw ? `canvas drawable tool-${tool}` : 'canvas'}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishStroke}
        onPointerCancel={finishStroke}
        aria-label="Игровой холст"
      />
      {!canDraw && (
        <div className="canvas-viewer-label">
          {room.drawerName ? `Сейчас рисует ${room.drawerName}` : 'Холст'}
        </div>
      )}
    </div>
  );
}
