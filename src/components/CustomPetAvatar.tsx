import React, { useEffect, useRef, useState } from 'react';
import type { ConnectionState } from '../types/electron';

interface CustomPetAvatarProps {
  src: string;
  shape: 'auto' | 'circle';
  connectionState: ConnectionState;
  audioLevel: number;
  isUserSpeaking: boolean;
  isVisionActive: boolean;
  onPetClick: () => void;
  onPetDizzy: () => void;
  onWheelScale: (delta: number) => void;
  onContextMenu: (e: React.MouseEvent) => void;
  onHoverChange: (hovering: boolean) => void;
  onImageError: () => void;
}

export const CustomPetAvatar: React.FC<CustomPetAvatarProps> = ({
  src,
  shape,
  connectionState,
  audioLevel,
  isUserSpeaking,
  isVisionActive,
  onPetClick,
  onPetDizzy,
  onWheelScale,
  onContextMenu,
  onHoverChange,
  onImageError,
}) => {
  const [clickAnim, setClickAnim] = useState<'none' | 'pop' | 'dizzy'>('none');
  const animTimerRef = useRef<number | null>(null);
  const pokeTimestampsRef = useRef<number[]>([]);
  const dragRef = useRef({
    dragging: false,
    moved: false,
    startScreenX: 0,
    startScreenY: 0,
  });

  useEffect(() => () => {
    if (animTimerRef.current !== null) window.clearTimeout(animTimerRef.current);
    if (dragRef.current.dragging) window.mosspuff?.endWindowDrag();
  }, []);

  const triggerClickAnim = (kind: 'pop' | 'dizzy', ms: number) => {
    setClickAnim(kind);
    if (animTimerRef.current) window.clearTimeout(animTimerRef.current);
    animTimerRef.current = window.setTimeout(() => setClickAnim('none'), ms);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    window.mosspuff?.setIgnoreMouseEvents(false);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unavailable
    }
    dragRef.current = {
      dragging: true,
      moved: false,
      startScreenX: e.screenX,
      startScreenY: e.screenY,
    };
    window.mosspuff?.startWindowDrag();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.dragging) return;
    if ((e.buttons & 1) === 0) {
      dragRef.current.dragging = false;
      window.mosspuff?.endWindowDrag();
      return;
    }
    if (
      Math.abs(e.screenX - dragRef.current.startScreenX) > 4 ||
      Math.abs(e.screenY - dragRef.current.startScreenY) > 4
    ) {
      dragRef.current.moved = true;
    }
    window.mosspuff?.moveWindowDrag();
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.dragging) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    window.mosspuff?.endWindowDrag();
    const wasMoved = dragRef.current.moved;
    dragRef.current.dragging = false;

    if (!wasMoved) {
      const now = performance.now();
      const nextPokes = [...pokeTimestampsRef.current.filter((ts) => now - ts < 1600), now];
      pokeTimestampsRef.current = nextPokes;
      if (nextPokes.length >= 4) {
        pokeTimestampsRef.current = [];
        triggerClickAnim('dizzy', 900);
        onPetDizzy();
      } else {
        triggerClickAnim('pop', 280);
        onPetClick();
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (e.deltaY === 0) return;
    const step = e.deltaY < 0 ? 0.06 : -0.06;
    onWheelScale(step);
  };

  const clampedAudio = Math.max(0, Math.min(1, audioLevel));
  const speakScale = 1 + clampedAudio * 0.085;
  const speakLift = -clampedAudio * 7;

  return (
    <div
      className={`custom-pet-stage ${connectionState === 'paused' ? 'is-paused' : ''} ${isUserSpeaking ? 'is-listening' : ''} ${isVisionActive ? 'is-vision' : ''}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onLostPointerCapture={() => {
        if (dragRef.current.dragging) {
          dragRef.current.dragging = false;
          window.mosspuff?.endWindowDrag();
        }
      }}
      onWheel={handleWheel}
      onContextMenu={onContextMenu}
      onMouseEnter={() => {
        window.mosspuff?.setIgnoreMouseEvents(false);
        onHoverChange(true);
      }}
      onMouseLeave={() => onHoverChange(false)}
    >
      <div
        className={`custom-pet-bob ${clickAnim === 'pop' ? 'anim-pop' : ''} ${clickAnim === 'dizzy' ? 'anim-dizzy' : ''}`}
      >
        <div
          className={`custom-pet-frame shape-${shape}`}
          style={{
            transform: `translateY(${speakLift.toFixed(1)}px) scale(${speakScale.toFixed(3)})`,
          }}
        >
          <img
            src={src}
            alt="Custom Pet"
            className="custom-pet-img"
            draggable={false}
            onLoad={() => window.mosspuff?.notifyRendererReady()}
            onError={onImageError}
          />
        </div>
      </div>
      <div
        className="custom-pet-shadow"
        style={{
          transform: `scaleX(${(1 - clampedAudio * 0.1).toFixed(3)})`,
        }}
      />
    </div>
  );
};
