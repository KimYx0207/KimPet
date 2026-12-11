import React, { useEffect, useMemo, useRef } from 'react';
import type { ConnectionState, PetExpression } from '../types/electron';
import type { PetTheme } from '../config/presets';
import {
  EXPRESSION_RECIPES,
  type ExpressionRecipe,
  type EyeShape,
  type EyelidMask,
  type MouthStyle,
} from '../config/expressions';

export type CharacterMode = 'devil' | 'angel' | 'classic';

interface FluffPetCanvasProps {
  visible?: boolean;
  theme: PetTheme;
  characterMode: CharacterMode;
  bodyStyle: 'fluff' | 'smooth';
  expression: PetExpression;
  connectionState: ConnectionState;
  audioLevel: number;
  isUserSpeaking: boolean;
  isVisionActive: boolean;
  onPetClick: () => void;
  onPetDizzy: () => void;
  onWheelScale: (delta: number) => void;
  onContextMenu: (e: React.MouseEvent) => void;
  onHoverChange: (hovering: boolean) => void;
}

interface SleekTuft {
  angle: number;
  length: number;
  halfWidth: number;
  droop: number;
  phase: number;
}

const CANVAS_W = 300;
const CANVAS_H = 258;
const BODY_RX = 58;
const BODY_RY = 62;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates dense, sleek, tapered vector fur locks around the perimeter
 * inspired by clean cartoon devil/angel fluff-balls (smooth body interior, zero noisy texture).
 */
function generateSleekFurLocks(): SleekTuft[] {
  const rand = mulberry32(771210);
  const count = 112;
  const locks: SleekTuft[] = [];

  for (let i = 0; i < count; i++) {
    const step = (Math.PI * 2) / count;
    const angle = i * step + (rand() - 0.5) * step * 0.45;
    // Slightly fuller & fluffier crown and cheeks
    const isTop = Math.sin(angle) < -0.55;
    const isSide = Math.abs(Math.cos(angle)) > 0.65;
    const baseLen = isTop ? 9.5 + rand() * 5.5 : isSide ? 8.0 + rand() * 5.0 : 6.5 + rand() * 4.0;
    // Natural gravity-swept fur direction on sides
    const sideSign = Math.cos(angle) >= 0 ? 1 : -1;
    const droop = isSide ? sideSign * (0.14 + rand() * 0.14) : (rand() - 0.5) * 0.25;

    locks.push({
      angle,
      length: baseLen,
      halfWidth: 2.3 + rand() * 1.4,
      droop,
      phase: rand() * Math.PI * 2,
    });
  }
  return locks;
}

export const FluffPetCanvas: React.FC<FluffPetCanvasProps> = ({
  visible = true,
  theme,
  characterMode,
  bodyStyle,
  expression,
  connectionState,
  audioLevel,
  isUserSpeaking,
  isVisionActive,
  onPetClick,
  onPetDizzy,
  onWheelScale,
  onContextMenu,
  onHoverChange,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const notifiedReadyRef = useRef(false);
  const locks = useMemo(() => generateSleekFurLocks(), []);

  const propsRef = useRef({
    theme,
    characterMode,
    bodyStyle,
    expression,
    connectionState,
    audioLevel,
    isUserSpeaking,
    isVisionActive,
  });
  propsRef.current = {
    theme,
    characterMode,
    bodyStyle,
    expression,
    connectionState,
    audioLevel,
    isUserSpeaking,
    isVisionActive,
  };

  const animRef = useRef({
    squashX: 1,
    squashY: 1,
    velX: 0,
    velY: 0,
    tilt: 0,
    tiltVel: 0,
    dragBiasX: 0,
    dragBiasY: 0,
    lookX: 0,
    lookY: 0,
    targetLookX: 0,
    targetLookY: 0,
    blinkProgress: 0,
    nextBlinkAt: performance.now() + 2600,
    smoothAudio: 0,
    curLeftScale: 1,
    curRightScale: 1,
    curLidAmt: 0,
    curBrowLift: 0,
    curBrowTilt: 0,
    curBristle: 0,
    curHeadTilt: 0,
    pokeTimestamps: [] as number[],
  });

  const dragRef = useRef({
    dragging: false,
    moved: false,
    lastScreenX: 0,
    lastScreenY: 0,
    startScreenX: 0,
    startScreenY: 0,
  });

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    const pollCursor = async () => {
      if (!alive || !window.mosspuff) return;
      try {
        const [cursor, bounds] = await Promise.all([
          window.mosspuff.getCursorScreenPoint(),
          window.mosspuff.getWindowBounds(),
        ]);
        if (!alive) return;
        const cx = bounds.x + bounds.width / 2;
        const cy = bounds.y + 300;
        const dx = cursor.x - cx;
        const dy = cursor.y - cy;
        const dist = Math.hypot(dx, dy) || 1;
        const clamped = Math.min(dist, 280) / 280;
        animRef.current.targetLookX = (dx / dist) * clamped;
        animRef.current.targetLookY = (dy / dist) * clamped;
      } catch {
        // ignore
      }
    };
    const timer = window.setInterval(pollCursor, 95);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [visible]);

  useEffect(() => {
    // The native window waits for its first painted frame before showing itself.
    // Allow that single readiness frame even if startup visibility is false.
    if (!visible && notifiedReadyRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = CANVAS_W * dpr;
    canvas.height = CANVAS_H * dpr;

    let rafId = 0;

    const render = (now: number) => {
      const {
        theme: curTheme,
        characterMode: mode,
        bodyStyle: curBodyStyle,
        expression: curExp,
        connectionState: conn,
        audioLevel: rawAudio,
        isUserSpeaking: userTalk,
        isVisionActive: visionOn,
      } = propsRef.current;

      const recipe = EXPRESSION_RECIPES[curExp] ?? EXPRESSION_RECIPES.idle;
      const a = animRef.current;
      const t = now * 0.001;

      a.smoothAudio += (rawAudio - a.smoothAudio) * 0.28;

      const lerp = (cur: number, target: number, k = 0.16) => cur + (target - cur) * k;
      a.curLeftScale = lerp(a.curLeftScale, recipe.leftScale ?? 1);
      a.curRightScale = lerp(a.curRightScale, recipe.rightScale ?? 1);
      a.curLidAmt = lerp(a.curLidAmt, recipe.eyelidAmount ?? 0);
      a.curBrowLift = lerp(a.curBrowLift, recipe.browLift ?? 0);
      a.curBrowTilt = lerp(a.curBrowTilt, recipe.browTilt ?? 0);
      a.curBristle = lerp(a.curBristle, recipe.furBristle ?? 0, 0.2);
      a.curHeadTilt = lerp(a.curHeadTilt, recipe.headTilt ?? 0, 0.12);

      a.dragBiasX *= 0.84;
      a.dragBiasY *= 0.84;

      const targetScaleX =
        1 +
        Math.sin(t * 2.2) * 0.016 +
        (curExp === 'talk' ? a.smoothAudio * 0.075 : 0) +
        a.curBristle * 0.035;
      const targetScaleY =
        1 -
        Math.sin(t * 2.2) * 0.016 +
        (curExp === 'talk' ? a.smoothAudio * 0.06 : 0) +
        a.curBristle * 0.035;

      a.velX = (a.velX + (targetScaleX - a.squashX) * 0.16) * 0.74;
      a.velY = (a.velY + (targetScaleY - a.squashY) * 0.16) * 0.74;
      a.squashX += a.velX;
      a.squashY += a.velY;

      a.tiltVel = (a.tiltVel + (a.curHeadTilt - a.tilt) * 0.14) * 0.76;
      a.tilt += a.tiltVel;

      const visionScan = curExp === 'screen_watch' ? Math.sin(t * 2.0) * 0.55 : 0;
      const desiredX =
        recipe.lookBiasX !== undefined
          ? recipe.lookBiasX
          : curExp === 'screen_watch'
            ? visionScan
            : a.targetLookX * 0.7;
      const desiredY =
        recipe.lookBiasY !== undefined ? recipe.lookBiasY : a.targetLookY * 0.6;
      a.lookX += (desiredX - a.lookX) * 0.14;
      a.lookY += (desiredY - a.lookY) * 0.14;

      if (now >= a.nextBlinkAt) {
        a.blinkProgress += 0.28;
        if (a.blinkProgress >= Math.PI) {
          a.blinkProgress = 0;
          a.nextBlinkAt = now + 2500 + Math.random() * 3400;
        }
      }
      const blinkAmt = Math.sin(a.blinkProgress);

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);

      const cx = CANVAS_W / 2;
      const floatY =
        curExp === 'nap'
          ? Math.sin(t * 1.1) * 2 + 5
          : Math.sin(t * 2.3) * 4.2 - a.smoothAudio * 5.5;
      const cy = 144 + floatY;

      // 1. Soft minimal ground shadow
      ctx.save();
      const shadowScale = 1 - floatY * 0.012;
      const shadowGrad = ctx.createRadialGradient(cx, 232, 4, cx, 232, 52 * shadowScale);
      shadowGrad.addColorStop(0, 'rgba(15, 18, 28, 0.22)');
      shadowGrad.addColorStop(1, 'rgba(15, 18, 28, 0)');
      ctx.fillStyle = shadowGrad;
      ctx.beginPath();
      ctx.ellipse(cx, 232, 52 * shadowScale, 9 * shadowScale, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Effective palette: Devil = sleek jet-black, Angel = snowy-white, Classic = selected theme
      const isAngel = mode === 'angel';
      const isDevil = mode === 'devil';
      const furMain = isAngel ? '#FFFFFF' : isDevil ? '#121217' : curTheme.furCore;
      const furSoft = isAngel ? '#F2F6FC' : isDevil ? '#22222B' : curTheme.furMid;
      const furRim = isAngel ? '#DCE5F2' : furMain;

      // 2. Transform into character local space
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(a.tilt);
      ctx.scale(a.squashX, a.squashY);

      // 2a. Back accessories (wings & devil tail)
      const wingFlap =
        Math.sin(t * (curExp === 'talk' || curExp === 'beam' ? 8.5 : 3.6)) *
        (0.14 + a.smoothAudio * 0.18);

      if (isDevil) {
        drawDevilTail(ctx, t, a.smoothAudio);
        drawDevilWings(ctx, wingFlap);
      } else if (isAngel) {
        drawAngelWings(ctx, wingFlap);
      }

      // 2b. Clean fluffy cartoon body (pear-round silhouette + sleek tapered locks)
      drawCartoonBody(
        ctx,
        locks,
        furMain,
        furSoft,
        furRim,
        isAngel,
        curBodyStyle,
        t,
        a.curBristle,
        a.smoothAudio,
        a.dragBiasX,
        a.dragBiasY
      );

      // 2c. Head accessories (devil horns or floating golden angel halo)
      if (isDevil) {
        drawDevilHorns(ctx);
      } else if (isAngel) {
        drawAngelHalo(ctx, t);
      }

      // 2d. 5-channel luminous cartoon face (auto-adapted for dark devil vs snowy angel)
      const baseEyeColor = isAngel
        ? '#1F293B'
        : recipe.eyeTint || curTheme.eyeColor;
      const maskColor = isAngel ? '#F9FBFF' : furMain;
      const showPulseRings =
        recipe.glyph === 'pulse_rings' ||
        (conn === 'connected' && (userTalk || curExp === 'talk'));

      drawLuminousFace(ctx, {
        theme: curTheme,
        recipe,
        eyeColor: baseEyeColor,
        maskColor,
        isAngel,
        t,
        lookX: a.lookX,
        lookY: a.lookY,
        blinkAmt,
        leftScale: a.curLeftScale,
        rightScale: a.curRightScale,
        lidAmt: a.curLidAmt,
        browLift: a.curBrowLift,
        browTilt: a.curBrowTilt,
        audioLevel: a.smoothAudio,
        showPulseRings,
        visionOn,
      });

      ctx.restore();
      ctx.restore();

      if (!notifiedReadyRef.current) {
        notifiedReadyRef.current = true;
        window.mosspuff?.notifyRendererReady();
      }

      if (visible) rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(rafId);
  }, [locks, visible]);

  // Ensure drag ALWAYS stops cleanly on mouseup/pointerup/blur even on focusable:false overlay
  useEffect(() => {
    const finishGlobalDrag = () => {
      if (!dragRef.current.dragging) return;
      dragRef.current.dragging = false;
      window.mosspuff?.endWindowDrag();
    };
    window.addEventListener('pointerup', finishGlobalDrag);
    window.addEventListener('mouseup', finishGlobalDrag);
    window.addEventListener('blur', finishGlobalDrag);
    return () => {
      finishGlobalDrag();
      window.removeEventListener('pointerup', finishGlobalDrag);
      window.removeEventListener('mouseup', finishGlobalDrag);
      window.removeEventListener('blur', finishGlobalDrag);
    };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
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
      lastScreenX: e.screenX,
      lastScreenY: e.screenY,
      startScreenX: e.screenX,
      startScreenY: e.screenY,
    };
    window.mosspuff?.startWindowDrag();
    animRef.current.velX += 0.04;
    animRef.current.velY -= 0.05;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.dragging) return;
    if ((e.buttons & 1) === 0) {
      dragRef.current.dragging = false;
      window.mosspuff?.endWindowDrag();
      return;
    }
    const dx = e.screenX - dragRef.current.lastScreenX;
    const dy = e.screenY - dragRef.current.lastScreenY;
    dragRef.current.lastScreenX = e.screenX;
    dragRef.current.lastScreenY = e.screenY;

    if (
      Math.abs(e.screenX - dragRef.current.startScreenX) > 4 ||
      Math.abs(e.screenY - dragRef.current.startScreenY) > 4
    ) {
      dragRef.current.moved = true;
    }

    if (dx !== 0 || dy !== 0) {
      window.mosspuff?.moveWindowDrag();
      animRef.current.tiltVel += Math.max(-0.07, Math.min(0.07, -dx * 0.004));
      animRef.current.dragBiasX = Math.max(-7, Math.min(7, -dx * 0.22));
      animRef.current.dragBiasY = Math.max(-7, Math.min(7, -dy * 0.22));
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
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
      const a = animRef.current;
      a.velX += 0.085;
      a.velY -= 0.1;

      const now = performance.now();
      a.pokeTimestamps = [...a.pokeTimestamps.filter((ts) => now - ts < 1600), now];
      if (a.pokeTimestamps.length >= 4) {
        a.pokeTimestamps = [];
        onPetDizzy();
      } else {
        onPetClick();
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    if (e.deltaY === 0) return;
    const step = e.deltaY < 0 ? 0.06 : -0.06;
    onWheelScale(step);
  };

  return (
    <canvas
      ref={canvasRef}
      style={{ width: CANVAS_W, height: CANVAS_H }}
      className="pet-canvas"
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
    />
  );
};

// ---------------- Devil & Angel Accessories ----------------

function drawDevilHorns(ctx: CanvasRenderingContext2D) {
  for (const side of [-1, 1] as const) {
    ctx.save();
    ctx.scale(side, 1);

    const grad = ctx.createLinearGradient(26, -78, 36, -46);
    grad.addColorStop(0, '#FF4D4D');
    grad.addColorStop(0.6, '#E02424');
    grad.addColorStop(1, '#991B1B');

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(22, -52);
    ctx.bezierCurveTo(32, -62, 42, -74, 34, -84);
    ctx.bezierCurveTo(47, -76, 48, -56, 36, -45);
    ctx.closePath();
    ctx.fill();

    // Subtle crisp cartoon highlight on horn curve
    ctx.strokeStyle = 'rgba(255, 196, 196, 0.55)';
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(31, -60);
    ctx.quadraticCurveTo(39, -68, 36, -77);
    ctx.stroke();

    ctx.restore();
  }
}

function drawDevilWings(ctx: CanvasRenderingContext2D, flap: number) {
  for (const side of [-1, 1] as const) {
    ctx.save();
    ctx.scale(side, 1);
    ctx.translate(54, -10);
    ctx.rotate(-0.18 + flap);

    const grad = ctx.createLinearGradient(0, -16, 46, 10);
    grad.addColorStop(0, '#DC2626');
    grad.addColorStop(0.65, '#EF4444');
    grad.addColorStop(1, '#B91C1C');

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, 2);
    ctx.quadraticCurveTo(22, -24, 48, -20);
    ctx.quadraticCurveTo(38, -6, 42, 3);
    ctx.quadraticCurveTo(30, -1, 26, 9);
    ctx.quadraticCurveTo(16, 3, 10, 12);
    ctx.quadraticCurveTo(4, 7, 0, 10);
    ctx.closePath();
    ctx.fill();

    // Crisp wing vein accents
    ctx.strokeStyle = '#991B1B';
    ctx.lineWidth = 1.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(2, 2);
    ctx.quadraticCurveTo(22, -16, 44, -17);
    ctx.moveTo(8, 3);
    ctx.quadraticCurveTo(22, -4, 36, 0);
    ctx.stroke();

    ctx.restore();
  }
}

function drawDevilTail(ctx: CanvasRenderingContext2D, t: number, audioLevel: number) {
  ctx.save();
  const wag = Math.sin(t * (3.2 + audioLevel * 5)) * 7;

  ctx.strokeStyle = '#DC2626';
  ctx.lineWidth = 4.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-48, 42);
  ctx.bezierCurveTo(-72, 48, -74, 24 + wag * 0.4, -90, 26 + wag);
  ctx.quadraticCurveTo(-104, 28 + wag, -108, 14 + wag * 1.1);
  ctx.stroke();

  // Sharp little devil arrowhead tip
  const tx = -108;
  const ty = 14 + wag * 1.1;
  ctx.translate(tx, ty);
  ctx.rotate(-0.65 + wag * 0.03);
  ctx.fillStyle = '#EF4444';
  ctx.beginPath();
  ctx.moveTo(0, -10);
  ctx.lineTo(7, 5);
  ctx.lineTo(0, 1.5);
  ctx.lineTo(-7, 5);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

function drawAngelHalo(ctx: CanvasRenderingContext2D, t: number) {
  ctx.save();
  const bob = Math.sin(t * 2.6) * 3.0;
  ctx.translate(0, -82 + bob);

  // Warm golden glow
  ctx.shadowColor = 'rgba(250, 204, 21, 0.72)';
  ctx.shadowBlur = 12;

  const grad = ctx.createLinearGradient(-24, -6, 24, 6);
  grad.addColorStop(0, '#FDE047');
  grad.addColorStop(0.5, '#FACC15');
  grad.addColorStop(1, '#EAB308');

  ctx.strokeStyle = grad;
  ctx.lineWidth = 5.2;
  ctx.beginPath();
  ctx.ellipse(0, 0, 23, 6.8, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.ellipse(0, -0.8, 21, 5.4, 0, Math.PI * 1.1, Math.PI * 1.9);
  ctx.stroke();

  ctx.restore();
}

function drawAngelWings(ctx: CanvasRenderingContext2D, flap: number) {
  for (const side of [-1, 1] as const) {
    ctx.save();
    ctx.scale(side, 1);
    ctx.translate(54, -8);
    ctx.rotate(-0.1 + flap * 0.9);

    ctx.shadowColor = 'rgba(125, 211, 252, 0.45)';
    ctx.shadowBlur = 8;

    const grad = ctx.createLinearGradient(0, -18, 44, 24);
    grad.addColorStop(0, '#E0F4FF');
    grad.addColorStop(0.55, '#A7DCFA');
    grad.addColorStop(1, '#7CC6F2');

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, -4);
    ctx.bezierCurveTo(18, -24, 42, -16, 44, -2);
    ctx.bezierCurveTo(46, 7, 36, 14, 34, 15);
    ctx.bezierCurveTo(36, 22, 26, 26, 22, 22);
    ctx.bezierCurveTo(21, 30, 10, 30, 6, 22);
    ctx.bezierCurveTo(1, 24, -2, 16, 0, 10);
    ctx.closePath();
    ctx.fill();

    // Soft feather accent lines
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.lineWidth = 1.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(10, 2);
    ctx.quadraticCurveTo(24, 2, 34, 7);
    ctx.moveTo(8, 10);
    ctx.quadraticCurveTo(18, 12, 24, 17);
    ctx.stroke();

    ctx.restore();
  }
}

// ---------------- Clean Sleek Fluff Ball Body ----------------

function drawCartoonBody(
  ctx: CanvasRenderingContext2D,
  locks: SleekTuft[],
  furMain: string,
  furSoft: string,
  furRim: string,
  isAngel: boolean,
  bodyStyle: 'fluff' | 'smooth',
  t: number,
  bristle: number,
  audioLevel: number,
  dragBiasX: number,
  dragBiasY: number
) {
  ctx.save();

  // For snowy white angel, add a subtle cool drop shadow so it stands out cleanly on white apps too
  if (isAngel) {
    ctx.shadowColor = 'rgba(130, 158, 195, 0.34)';
    ctx.shadowBlur = 12;
    ctx.shadowOffsetY = 2;
  }

  // Soft slightly pear-shaped body gradient (zero noisy inner lines)
  const grad = ctx.createRadialGradient(-16, -24, 10, 0, 14, BODY_RY + 20);
  grad.addColorStop(0, furSoft);
  grad.addColorStop(0.7, furMain);
  grad.addColorStop(1, furRim);
  ctx.fillStyle = grad;

  if (bodyStyle === 'fluff') {
    for (let i = 0; i < locks.length; i++) {
      const lk = locks[i];
      const sway = Math.sin(t * 2.1 + lk.phase) * 0.045;
      const ang = lk.angle + sway;
      const len = lk.length * (1 + bristle * 0.42 + audioLevel * 0.1);

      // Subtle cute pear-chubby contour (slightly wider bottom cheeks)
      const pearBoost = Math.sin(lk.angle) > 0 ? Math.sin(lk.angle) * 5.5 : 0;
      const rx = BODY_RX + pearBoost;
      const ry = BODY_RY;

      const bx = Math.cos(lk.angle) * (rx - 3.5);
      const by = Math.sin(lk.angle) * (ry - 3.5);

      const perp = lk.angle + Math.PI / 2;
      const lx = bx + Math.cos(perp) * lk.halfWidth;
      const ly = by + Math.sin(perp) * lk.halfWidth;
      const rx2 = bx - Math.cos(perp) * lk.halfWidth;
      const ry2 = by - Math.sin(perp) * lk.halfWidth;

      const tipAng = ang + lk.droop;
      const tx = Math.cos(tipAng) * (rx + len) + dragBiasX * 0.3;
      const ty = Math.sin(tipAng) * (ry + len) + dragBiasY * 0.3;

      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.quadraticCurveTo(tx, ty, rx2, ry2);
      ctx.closePath();
      ctx.fill();
    }
  }

  // Smooth plump pear-round core (fills seamlessly over lock bases)
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.beginPath();
  ctx.moveTo(0, -BODY_RY);
  ctx.bezierCurveTo(BODY_RX * 0.92, -BODY_RY, BODY_RX + 6, -BODY_RY * 0.12, BODY_RX + 4, BODY_RY * 0.35);
  ctx.bezierCurveTo(BODY_RX + 1, BODY_RY * 0.92, BODY_RX * 0.55, BODY_RY + 2, 0, BODY_RY + 2);
  ctx.bezierCurveTo(-BODY_RX * 0.55, BODY_RY + 2, -(BODY_RX + 1), BODY_RY * 0.92, -(BODY_RX + 4), BODY_RY * 0.35);
  ctx.bezierCurveTo(-(BODY_RX + 6), -BODY_RY * 0.12, -BODY_RX * 0.92, -BODY_RY, 0, -BODY_RY);
  ctx.closePath();
  ctx.fill();

  // Gentle soft top sheen (very clean & minimal)
  const sheen = ctx.createRadialGradient(-18, -28, 4, -14, -22, 34);
  sheen.addColorStop(0, isAngel ? 'rgba(255, 255, 255, 0.95)' : 'rgba(255, 255, 255, 0.08)');
  sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = sheen;
  ctx.fill();

  ctx.restore();
}

// ---------------- 5-Channel Luminous Cartoon Face ----------------

interface FaceDrawParams {
  theme: PetTheme;
  recipe: ExpressionRecipe;
  eyeColor: string;
  maskColor: string;
  isAngel: boolean;
  t: number;
  lookX: number;
  lookY: number;
  blinkAmt: number;
  leftScale: number;
  rightScale: number;
  lidAmt: number;
  browLift: number;
  browTilt: number;
  audioLevel: number;
  showPulseRings: boolean;
  visionOn: boolean;
}

function drawLuminousFace(ctx: CanvasRenderingContext2D, p: FaceDrawParams) {
  const {
    theme,
    recipe,
    eyeColor,
    maskColor,
    isAngel,
    t,
    lookX,
    lookY,
    blinkAmt,
    leftScale,
    rightScale,
    lidAmt,
    browLift,
    browTilt,
    audioLevel,
    showPulseRings,
    visionOn,
  } = p;

  const faceOffsetX = lookX * 6.5;
  const faceOffsetY = lookY * 4.5;
  const eyeSpacing = 23.5;
  const eyeY = -6 + faceOffsetY;
  const baseEyeR = 15.8;

  const leftX = -eyeSpacing + faceOffsetX;
  const rightX = eyeSpacing + faceOffsetX;

  ctx.save();

  // 1. Warm optical glow halo behind eyes (or soft sky-blue halo on Angel)
  const haloColor = isAngel ? '#7DD3FC' : eyeColor;
  const glowRadius = 32 + audioLevel * 10;
  for (const ex of [leftX, rightX]) {
    const glow = ctx.createRadialGradient(ex, eyeY, 5, ex, eyeY, glowRadius);
    glow.addColorStop(0, hexWithAlpha(haloColor, isAngel ? 0.22 : 0.28));
    glow.addColorStop(0.58, hexWithAlpha(haloColor, 0.08));
    glow.addColorStop(1, hexWithAlpha(haloColor, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(ex, eyeY, glowRadius, 0, Math.PI * 2);
    ctx.fill();
  }

  // 2. Concentric voice/vision pulse rings
  if (showPulseRings || recipe.glyph === 'vision_rings' || visionOn) {
    const ringColor =
      recipe.glyph === 'vision_rings' || visionOn
        ? theme.accent
        : isAngel
          ? '#38BDF8'
          : eyeColor;
    const pulseAmt = showPulseRings ? 0.35 + audioLevel * 0.65 : 0.38;
    ctx.save();
    for (const ex of [leftX, rightX]) {
      for (let rIdx = 0; rIdx < 2; rIdx++) {
        const wave = (t * 0.65 + rIdx * 0.5) % 1;
        const rad = baseEyeR + 4 + wave * (14 + audioLevel * 8);
        const alpha = (1 - wave) * 0.38 * pulseAmt;
        ctx.strokeStyle = hexWithAlpha(ringColor, alpha);
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(ex, eyeY, rad, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // 3. Soft rosy blush (always gently visible on Angel, or on blush expressions)
  if (isAngel || recipe.glyph === 'blush') {
    const blushAlpha = recipe.glyph === 'blush' ? 0.48 : 0.28;
    for (const bx of [leftX - 8, rightX + 8]) {
      const bGrad = ctx.createRadialGradient(bx, eyeY + 17, 1, bx, eyeY + 17, 11.5);
      bGrad.addColorStop(0, hexWithAlpha(theme.cheek, blushAlpha));
      bGrad.addColorStop(1, hexWithAlpha(theme.cheek, 0));
      ctx.fillStyle = bGrad;
      ctx.beginPath();
      ctx.ellipse(bx, eyeY + 17, 11.5, 6.8, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 4. Flat luminous eyes
  drawSingleEye(ctx, {
    x: leftX,
    y: eyeY,
    r: baseEyeR * leftScale,
    shape: recipe.leftEye,
    eyelid: recipe.eyelid ?? 'none',
    lidAmt,
    blinkAmt,
    side: -1,
    color: eyeColor,
    maskColor,
    t,
  });

  drawSingleEye(ctx, {
    x: rightX,
    y: eyeY,
    r: baseEyeR * rightScale,
    shape: recipe.rightEye,
    eyelid: recipe.eyelid ?? 'none',
    lidAmt,
    blinkAmt,
    side: 1,
    color: eyeColor,
    maskColor,
    t,
  });

  // 5. Minimalist floating curved eyebrows
  if (recipe.showBrows !== false) {
    drawBrows(ctx, leftX, rightX, eyeY - 22 + browLift, browTilt, eyeColor);
  }

  // 6. Minimalist round-cap mouth
  drawMinimalMouth(
    ctx,
    faceOffsetX * 0.7,
    20 + faceOffsetY * 0.65,
    recipe.mouth,
    audioLevel,
    eyeColor,
    t
  );

  // 7. Flat low-saturation micro-glyphs
  drawFaceGlyph(ctx, recipe.glyph ?? 'none', theme, eyeColor, t);

  ctx.restore();
}

function drawSingleEye(
  ctx: CanvasRenderingContext2D,
  opts: {
    x: number;
    y: number;
    r: number;
    shape: EyeShape;
    eyelid: EyelidMask;
    lidAmt: number;
    blinkAmt: number;
    side: -1 | 1;
    color: string;
    maskColor: string;
    t: number;
  }
) {
  const { x, y, r, shape, eyelid, lidAmt, blinkAmt, side, color, maskColor, t } = opts;

  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.shadowColor = hexWithAlpha(color, 0.35);
  ctx.shadowBlur = 7;

  if (shape === 'crescent_up') {
    ctx.lineWidth = 5.6;
    ctx.beginPath();
    ctx.moveTo(-r * 0.82, r * 0.25);
    ctx.quadraticCurveTo(0, -r * 0.88, r * 0.82, r * 0.25);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (shape === 'crescent_down') {
    ctx.lineWidth = 4.2;
    ctx.beginPath();
    ctx.moveTo(-r * 0.74, -r * 0.14);
    ctx.quadraticCurveTo(0, r * 0.64, r * 0.74, -r * 0.14);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (shape === 'line') {
    ctx.lineWidth = 4.6;
    ctx.beginPath();
    ctx.moveTo(-r * 0.76, 0);
    ctx.lineTo(r * 0.76, 0);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (shape === 'chevron') {
    ctx.lineWidth = 4.8;
    ctx.beginPath();
    ctx.moveTo(side * r * 0.54, -r * 0.48);
    ctx.lineTo(-side * r * 0.4, 0);
    ctx.lineTo(side * r * 0.54, r * 0.48);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (shape === 'spiral') {
    ctx.lineWidth = 3.2;
    ctx.rotate(t * 4.5 * side);
    ctx.beginPath();
    for (let a = 0; a < Math.PI * 4.2; a += 0.2) {
      const sr = (a / (Math.PI * 4.2)) * r * 0.9;
      const px = Math.cos(a) * sr;
      const py = Math.sin(a) * sr;
      if (a === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (shape === 'heart') {
    const pulse = 1 + Math.sin(t * 5) * 0.06;
    ctx.scale(pulse, pulse);
    const s = r * 0.9;
    ctx.beginPath();
    ctx.moveTo(0, s * 0.82);
    ctx.bezierCurveTo(-s * 1.15, s * 0.12, -s * 1.05, -s * 0.92, 0, -s * 0.28);
    ctx.bezierCurveTo(s * 1.05, -s * 0.92, s * 1.15, s * 0.12, 0, s * 0.82);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    return;
  }

  if (shape === 'star4') {
    const pulse = 1 + Math.sin(t * 6 + side) * 0.08;
    ctx.scale(pulse, pulse);
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const rad = i % 2 === 0 ? r * 1.02 : r * 0.34;
      const ang = (i * Math.PI) / 4;
      const px = Math.cos(ang) * rad;
      const py = Math.sin(ang) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    return;
  }

  const openY = Math.max(0.08, 1 - blinkAmt * 0.92);
  ctx.scale(1, openY);

  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  if (eyelid !== 'none' && lidAmt > 0.02) {
    ctx.shadowBlur = 0;
    ctx.fillStyle = maskColor;
    const h = r * 2 * lidAmt;

    ctx.save();
    if (eyelid === 'top_flat') {
      ctx.fillRect(-r - 2, -r - 2, r * 2 + 4, h + 2);
    } else if (eyelid === 'bottom_flat') {
      ctx.fillRect(-r - 2, r - h, r * 2 + 4, h + 2);
    } else if (eyelid === 'slant_in') {
      ctx.rotate(side * -0.28);
      ctx.fillRect(-r - 4, -r - 4, r * 2 + 8, h + 4);
    } else if (eyelid === 'slant_out') {
      ctx.rotate(side * 0.28);
      ctx.fillRect(-r - 4, -r - 4, r * 2 + 8, h + 4);
    }
    ctx.restore();
  }

  ctx.restore();
}

function drawBrows(
  ctx: CanvasRenderingContext2D,
  leftX: number,
  rightX: number,
  y: number,
  tilt: number,
  color: string
) {
  ctx.save();
  ctx.strokeStyle = hexWithAlpha(color, 0.85);
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.shadowColor = hexWithAlpha(color, 0.28);
  ctx.shadowBlur = 4;

  for (const [bx, side] of [
    [leftX, -1],
    [rightX, 1],
  ] as const) {
    ctx.save();
    ctx.translate(bx, y);
    ctx.rotate(-side * tilt);
    ctx.beginPath();
    ctx.moveTo(-9.5, 2.0);
    ctx.quadraticCurveTo(0, -2.8, 9.5, 2.0);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

function drawMinimalMouth(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  style: MouthStyle,
  audioLevel: number,
  color: string,
  t: number
) {
  if (style === 'none') return;

  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.8;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.shadowColor = hexWithAlpha(color, 0.28);
  ctx.shadowBlur = 4;

  if (audioLevel > 0.045 && (style === 'open_smile' || style === 'smile' || style === 'dot')) {
    const open = Math.min(1, audioLevel * 3.1);
    const mw = 5.5 + open * 5.5;
    const mh = 3.2 + open * 7.8;
    ctx.beginPath();
    ctx.ellipse(0, 1, mw, mh, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  switch (style) {
    case 'dot': {
      ctx.beginPath();
      ctx.arc(0, 1, 2.8, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'smile': {
      ctx.beginPath();
      ctx.moveTo(-6.8, -1);
      ctx.quadraticCurveTo(0, 4.8, 6.8, -1);
      ctx.stroke();
      break;
    }
    case 'open_smile': {
      ctx.beginPath();
      ctx.moveTo(-7.8, -1.5);
      ctx.quadraticCurveTo(0, 8.6, 7.8, -1.5);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'open_o': {
      ctx.beginPath();
      ctx.ellipse(0, 1, 4.0, 5.2, 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    case 'flat': {
      ctx.beginPath();
      ctx.moveTo(-6.5, 1);
      ctx.lineTo(6.5, 1);
      ctx.stroke();
      break;
    }
    case 'frown': {
      ctx.beginPath();
      ctx.moveTo(-6.5, 3.2);
      ctx.quadraticCurveTo(0, -2.2, 6.5, 3.2);
      ctx.stroke();
      break;
    }
    case 'wavy': {
      ctx.beginPath();
      ctx.moveTo(-7.2, 1.5);
      ctx.quadraticCurveTo(-3.6, -1.8, 0, 1.5);
      ctx.quadraticCurveTo(3.6, 4.8, 7.2, 1.5);
      ctx.stroke();
      break;
    }
    case 'cat': {
      ctx.beginPath();
      ctx.moveTo(-7.6, 0);
      ctx.quadraticCurveTo(-3.8, 4.6, 0, 0.5);
      ctx.quadraticCurveTo(3.8, 4.6, 7.6, 0);
      ctx.stroke();
      break;
    }
    case 'dots3': {
      for (let i = -1; i <= 1; i++) {
        const bounce = Math.sin(t * 5.2 - i * 0.9) * 2.0;
        ctx.beginPath();
        ctx.arc(i * 6.0, 1 + bounce, 2.0, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    default:
      break;
  }

  ctx.restore();
}

function drawFaceGlyph(
  ctx: CanvasRenderingContext2D,
  glyph: string,
  theme: PetTheme,
  eyeColor: string,
  t: number
) {
  if (glyph === 'none' || glyph === 'blush' || glyph === 'pulse_rings' || glyph === 'vision_rings') {
    return;
  }

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (glyph === 'zzz') {
    ctx.fillStyle = hexWithAlpha(eyeColor, 0.85);
    ctx.font = '700 13px "Segoe UI", sans-serif';
    for (let i = 0; i < 3; i++) {
      const cycle = (t * 0.45 + i * 0.33) % 1;
      ctx.globalAlpha = Math.sin(cycle * Math.PI) * 0.85;
      ctx.fillText('z', 44 + cycle * 16, -42 - cycle * 24);
    }
  } else if (glyph === 'spark') {
    const scale = 0.85 + Math.sin(t * 6) * 0.18;
    ctx.translate(48, -48);
    ctx.scale(scale, scale);
    ctx.fillStyle = '#F7E19C';
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const rad = i % 2 === 0 ? 9.5 : 3;
      const ang = (i * Math.PI) / 4;
      const px = Math.cos(ang) * rad;
      const py = Math.sin(ang) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  } else if (glyph === 'bang') {
    ctx.fillStyle = '#F28B82';
    ctx.font = '800 21px "Segoe UI", sans-serif';
    ctx.fillText('!', 48, -38 + Math.sin(t * 20) * 1.5);
  } else if (glyph === 'question') {
    ctx.fillStyle = eyeColor;
    ctx.font = '700 18px "Segoe UI", sans-serif';
    ctx.fillText('?', 48, -40 + Math.sin(t * 3.5) * 2);
  } else if (glyph === 'tear') {
    const drop = (t * 22) % 15;
    ctx.fillStyle = '#7CC3F7';
    for (const tx of [-28, 28]) {
      ctx.beginPath();
      ctx.arc(tx, 12 + drop, 3.0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (glyph === 'sweat') {
    ctx.fillStyle = '#8CC8F7';
    ctx.beginPath();
    ctx.moveTo(42, -32);
    ctx.quadraticCurveTo(47, -23, 42, -19);
    ctx.quadraticCurveTo(37, -23, 42, -32);
    ctx.fill();
  } else if (glyph === 'check') {
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(42, -44);
    ctx.lineTo(48, -38);
    ctx.lineTo(59, -51);
    ctx.stroke();
  } else if (glyph === 'warn') {
    ctx.strokeStyle = '#F5C469';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(48, -54);
    ctx.lineTo(58, -36);
    ctx.lineTo(38, -36);
    ctx.closePath();
    ctx.stroke();
  } else if (glyph === 'code') {
    ctx.fillStyle = '#9CE5B8';
    ctx.font = '700 13px ui-monospace, monospace';
    ctx.fillText('</>', 38, -44 + Math.sin(t * 4) * 1.5);
  }

  ctx.restore();
}

function hexWithAlpha(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}
