import React, { useEffect, useRef, useState } from 'react';
import { CanonicalCuboid, TransformSE3 } from '../core/types';
import {
  computeCuboidCorners,
  quatInv,
  quatRotateVec,
} from '../core/math3d';
import { generateSyntheticLidarCloud } from '../core/simulatorLoader';

import { SimulatorOverlayMode } from './ThreeLidarCanvas';

interface OrthoTriViewProps {
  cuboid?: CanonicalCuboid;
  sourceCuboid?: CanonicalCuboid;
  allCuboids: CanonicalCuboid[];
  frameIndex: number;
  overlayMode: SimulatorOverlayMode;
  lidarCalibration?: TransformSE3;
}

type PlaneAxis = 'top' | 'side' | 'front';

const EDGES: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 0],
  [4, 5], [5, 6], [6, 7], [7, 4],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

export const OrthoTriView: React.FC<OrthoTriViewProps> = ({
  cuboid,
  sourceCuboid,
  allCuboids,
  frameIndex,
  overlayMode,
  lidarCalibration,
}) => {
  const topRef = useRef<HTMLCanvasElement | null>(null);
  const sideRef = useRef<HTMLCanvasElement | null>(null);
  const frontRef = useRef<HTMLCanvasElement | null>(null);
  const [resizeTick, setResizeTick] = useState(0);

  useEffect(() => {
    const els = [topRef.current, sideRef.current, frontRef.current].filter(Boolean) as HTMLElement[];
    if (els.length === 0) return;
    const ro = new ResizeObserver(() => setResizeTick((t) => t + 1));
    els.forEach((el) => ro.observe(el));
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const cloud = generateSyntheticLidarCloud(allCuboids, frameIndex, lidarCalibration);

    const drawPane = (
      canvas: HTMLCanvasElement | null,
      plane: PlaneAxis,
      title: string,
      axesLabel: string,
      showLegend: boolean
    ) => {
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w <= 0 || h <= 0) return;
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.scale(dpr, dpr);

      ctx.fillStyle = '#0a101d';
      ctx.fillRect(0, 0, w, h);

      const refCuboid =
        overlayMode === 'source' ? sourceCuboid ?? cuboid : cuboid ?? sourceCuboid;

      if (!refCuboid) {
        ctx.font = '12px "Plus Jakarta Sans", sans-serif';
        ctx.fillStyle = '#64748b';
        ctx.fillText('Chọn 1 hộp 3D để xem 3 mặt chiếu', 14, h / 2);
        return;
      }

      const maxDim = Math.max(
        refCuboid.dimensions.length,
        refCuboid.dimensions.width,
        refCuboid.dimensions.height,
        2.5
      );
      const scale = Math.min(w, h) / (maxDim * 1.9);
      const invQ = quatInv(refCuboid.rotation);

      const toLocal = (pt: [number, number, number]): [number, number, number] => {
        const d: [number, number, number] = [
          pt[0] - refCuboid.center[0],
          pt[1] - refCuboid.center[1],
          pt[2] - refCuboid.center[2],
        ];
        return quatRotateVec(invQ, d);
      };

      const project2D = (localPt: [number, number, number]): [number, number] => {
        if (plane === 'top') {
          return [w / 2 + localPt[0] * scale, h / 2 - localPt[1] * scale];
        }
        if (plane === 'side') {
          return [w / 2 + localPt[0] * scale, h / 2 - localPt[2] * scale];
        }
        return [w / 2 - localPt[1] * scale, h / 2 - localPt[2] * scale];
      };

      // Subtle crosshair
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(w / 2, 0);
      ctx.lineTo(w / 2, h);
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();

      // Local LiDAR points near this cuboid
      const rangeLimit = maxDim * 1.3;
      ctx.fillStyle = 'rgba(250, 204, 21, 0.5)';
      for (let i = 0; i < cloud.count; i++) {
        const wx = cloud.positions[i * 3];
        const wy = cloud.positions[i * 3 + 1];
        const wz = cloud.positions[i * 3 + 2];
        if (
          Math.abs(wx - refCuboid.center[0]) > rangeLimit ||
          Math.abs(wy - refCuboid.center[1]) > rangeLimit ||
          Math.abs(wz - refCuboid.center[2]) > rangeLimit
        ) {
          continue;
        }
        const lp = toLocal([wx, wy, wz]);
        const [px, py] = project2D(lp);
        ctx.fillRect(px - 1, py - 1, 2, 2);
      }

      const drawWire = (
        target: CanonicalCuboid,
        color: string,
        dashed: boolean,
        drawCorners: boolean
      ) => {
        const corners = computeCuboidCorners(
          target.center,
          target.dimensions,
          target.rotation
        ).map((c) => project2D(toLocal(c)));

        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = dashed ? 2.1 : 2.5;
        if (dashed) ctx.setLineDash([7, 5]);
        EDGES.forEach(([a, b]) => {
          ctx.beginPath();
          ctx.moveTo(corners[a][0], corners[a][1]);
          ctx.lineTo(corners[b][0], corners[b][1]);
          ctx.stroke();
        });

        // Heading tick on +X front face for Top & Side views
        if (!dashed && (plane === 'top' || plane === 'side')) {
          const c0 = project2D([0, 0, 0]);
          const cf = project2D([target.dimensions.length * 0.68, 0, 0]);
          ctx.setLineDash([]);
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(c0[0], c0[1]);
          ctx.lineTo(cf[0], cf[1]);
          ctx.stroke();
        }

        // Corner markers for source overlay so exact vertex match is unmistakable
        if (drawCorners) {
          ctx.setLineDash([]);
          corners.forEach(([px, py]) => {
            ctx.fillStyle = '#0a101d';
            ctx.fillRect(px - 3.5, py - 3.5, 7, 7);
            ctx.fillStyle = color;
            ctx.fillRect(px - 2.5, py - 2.5, 5, 5);
          });
        }
        ctx.restore();
      };

      if ((overlayMode === 'both' || overlayMode === 'app') && cuboid) {
        drawWire(cuboid, '#22d3ee', false, false);
      }
      if ((overlayMode === 'both' || overlayMode === 'source') && sourceCuboid) {
        drawWire(sourceCuboid, '#ff4d94', overlayMode === 'both', true);
      }

      // Pane Header
      ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText(title, 10, 18);
      ctx.font = '11px "JetBrains Mono", monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(axesLabel, 10, h - 10);

      if (showLegend && overlayMode === 'both') {
        ctx.font = '11px "JetBrains Mono", monospace';
        ctx.fillStyle = '#22d3ee';
        ctx.fillText('■ Đích', w - 106, 17);
        ctx.fillStyle = '#ff4d94';
        ctx.fillText('┄ Gốc', w - 50, 17);
      }

      // Miniature RGB axis triad in bottom-right matching LiDAR convention
      const axOriginX = plane === 'front' ? w - 16 : w - 34;
      const axOriginY = h - 14;
      const drawMiniAxis = (dx: number, dy: number, color: string, label: string) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(axOriginX, axOriginY);
        ctx.lineTo(axOriginX + dx, axOriginY + dy);
        ctx.stroke();
        ctx.font = '700 9px "JetBrains Mono", monospace';
        ctx.fillStyle = color;
        ctx.fillText(
          label,
          dx < 0 ? axOriginX + dx - 8 : dx > 0 ? axOriginX + dx + 3 : axOriginX - 3,
          dy < 0 ? axOriginY + dy - 4 : axOriginY + 3
        );
      };
      if (plane === 'top') {
        drawMiniAxis(16, 0, '#f87171', 'X');
        drawMiniAxis(0, -16, '#4ade80', 'Y');
      } else if (plane === 'side') {
        drawMiniAxis(16, 0, '#f87171', 'X');
        drawMiniAxis(0, -16, '#60a5fa', 'Z');
      } else {
        drawMiniAxis(-16, 0, '#4ade80', 'Y');
        drawMiniAxis(0, -16, '#60a5fa', 'Z');
      }
    };

    const dimRef = overlayMode === 'source' ? sourceCuboid ?? cuboid : cuboid;
    drawPane(topRef.current, 'top', 'Nhìn từ trên (BEV)', `Dài=${dimRef?.dimensions.length.toFixed(2) ?? '-'}m · Rộng=${dimRef?.dimensions.width.toFixed(2) ?? '-'}m`, true);
    drawPane(sideRef.current, 'side', 'Nhìn ngang hông', `Dài=${dimRef?.dimensions.length.toFixed(2) ?? '-'}m · Cao=${dimRef?.dimensions.height.toFixed(2) ?? '-'}m`, false);
    drawPane(frontRef.current, 'front', 'Nhìn chính diện', `Rộng=${dimRef?.dimensions.width.toFixed(2) ?? '-'}m · Cao=${dimRef?.dimensions.height.toFixed(2) ?? '-'}m`, false);
  }, [cuboid, sourceCuboid, allCuboids, frameIndex, overlayMode, lidarCalibration, resizeTick]);

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 h-full">
      <div className="rounded-xl overflow-hidden border border-white/[0.08] bg-[#080D17]">
        <canvas ref={topRef} className="w-full h-full block" />
      </div>
      <div className="rounded-xl overflow-hidden border border-white/[0.08] bg-[#080D17]">
        <canvas ref={sideRef} className="w-full h-full block" />
      </div>
      <div className="rounded-xl overflow-hidden border border-white/[0.08] bg-[#080D17]">
        <canvas ref={frontRef} className="w-full h-full block" />
      </div>
    </div>
  );
};
