import React, { useEffect, useRef } from 'react';
import { CanonicalCuboid, TransformSE3 } from '../core/types';
import {
  composeSE3,
  computeCuboidCorners,
  invertSE3,
  transformPointSE3,
} from '../core/math3d';

import { SimulatorOverlayMode } from './ThreeLidarCanvas';

interface CameraProjectionViewProps {
  cuboids: CanonicalCuboid[];
  sourceCuboids?: CanonicalCuboid[];
  egoPose?: TransformSE3;
  cameraEgoPose?: TransformSE3;
  lidarCalibration?: TransformSE3;
  cameraCalibration?: TransformSE3;
  kittiGroundZ?: number;
  selectedObjectId: string | null;
  overlayMode: SimulatorOverlayMode;
  isolateSelected: boolean;
}

const EDGES: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 0],
  [4, 5], [5, 6], [6, 7], [7, 4],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

const FRONT_FACE: [number, number][] = [
  [0, 1], [1, 5], [5, 4], [4, 0],
];

export const CameraProjectionView: React.FC<CameraProjectionViewProps> = ({
  cuboids,
  sourceCuboids,
  egoPose,
  cameraEgoPose,
  lidarCalibration,
  cameraCalibration,
  kittiGroundZ,
  selectedObjectId,
  overlayMode,
  isolateSelected,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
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

    // Simulated twilight road camera backdrop
    const skyGrad = ctx.createLinearGradient(0, 0, 0, h * 0.52);
    skyGrad.addColorStop(0, '#0b1220');
    skyGrad.addColorStop(1, '#1e293b');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, w, h * 0.52);

    const roadGrad = ctx.createLinearGradient(0, h * 0.52, 0, h);
    roadGrad.addColorStop(0, '#1e293b');
    roadGrad.addColorStop(1, '#090d16');
    ctx.fillStyle = roadGrad;
    ctx.fillRect(0, h * 0.52, w, h * 0.48);

    // Horizon & perspective lane lines
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h * 0.52);
    ctx.lineTo(w, h * 0.52);
    ctx.stroke();

    // Pinhole intrinsics scaled to canvas (16:9 FOV ~ 68 deg)
    const fx = w * 0.78;
    const fy = w * 0.78;
    const cx = w * 0.5;
    const cy = h * 0.52;

    const projectCamPoint = (pCam: [number, number, number]): [number, number] | null => {
      if (pCam[2] <= 0.4) return null; // Behind camera near-plane
      return [cx + (fx * pCam[0]) / pCam[2], cy + (fy * pCam[1]) / pCam[2]];
    };

    const lidarToCam: TransformSE3 | null =
      lidarCalibration && cameraCalibration
        ? egoPose && cameraEgoPose
          ? composeSE3(
              invertSE3(composeSE3(cameraEgoPose, cameraCalibration)),
              composeSE3(egoPose, lidarCalibration)
            )
          : composeSE3(invertSE3(cameraCalibration), lidarCalibration)
        : null;

    if (!lidarToCam || !cameraCalibration) {
      ctx.font = '11px "Plus Jakarta Sans", sans-serif';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText('Thiếu cameraCalibration để chiếu 3D → CAM_FRONT', 14, 24);
      return;
    }

    // Draw perspective road lane markings on ground in Ego chassis coords ([d, laneY, 0] with +X_ego forward)
    const egoToCam: TransformSE3 =
      egoPose && cameraEgoPose
        ? composeSE3(invertSE3(composeSE3(cameraEgoPose, cameraCalibration)), egoPose)
        : invertSE3(cameraCalibration);

    ctx.strokeStyle = 'rgba(226, 232, 240, 0.22)';
    ctx.setLineDash([8, 8]);
    [-1.85, 1.85].forEach((laneY) => {
      ctx.beginPath();
      let started = false;
      for (let d = 4; d <= 45; d += 2) {
        const pc = kittiGroundZ === undefined
          ? transformPointSE3(egoToCam, [d, laneY, 0])
          : transformPointSE3(lidarToCam, [d, laneY, kittiGroundZ]);
        const px = projectCamPoint(pc);
        if (!px) continue;
        if (!started) {
          ctx.moveTo(px[0], px[1]);
          started = true;
        } else {
          ctx.lineTo(px[0], px[1]);
        }
      }
      ctx.stroke();
    });
    ctx.setLineDash([]);

    const drawBoxInCam = (
      cuboid: CanonicalCuboid,
      color: string,
      dashed: boolean,
      isSel: boolean,
      dimmed: boolean
    ) => {
      const cornersLidar = computeCuboidCorners(
        cuboid.center,
        cuboid.dimensions,
        cuboid.rotation
      );
      const camPts = cornersLidar.map((pt) => transformPointSE3(lidarToCam, pt));
      const imgPts = camPts.map(projectCamPoint);

      if (imgPts.every((p) => p === null)) return;

      ctx.save();
      ctx.globalAlpha = dimmed ? 0.2 : 1.0;
      ctx.strokeStyle = color;
      ctx.lineWidth = dashed ? (isSel ? 2.2 : 1.5) : isSel ? 2.6 : 1.6;
      if (dashed) ctx.setLineDash([7, 5]);

      EDGES.forEach(([a, b]) => {
        const pa = imgPts[a];
        const pb = imgPts[b];
        if (!pa || !pb) return;
        ctx.beginPath();
        ctx.moveTo(pa[0], pa[1]);
        ctx.lineTo(pb[0], pb[1]);
        ctx.stroke();
      });

      if (!dashed && !dimmed) {
        ctx.strokeStyle = 'rgba(255,255,255,0.45)';
        ctx.lineWidth = 1;
        FRONT_FACE.forEach(([a, b]) => {
          const pa = imgPts[a];
          const pb = imgPts[b];
          if (!pa || !pb) return;
          ctx.beginPath();
          ctx.moveTo(pa[0], pa[1]);
          ctx.lineTo(pb[0], pb[1]);
          ctx.stroke();
        });
        if (imgPts[0] && imgPts[5] && imgPts[1] && imgPts[4]) {
          ctx.beginPath();
          ctx.moveTo(imgPts[0][0], imgPts[0][1]);
          ctx.lineTo(imgPts[5][0], imgPts[5][1]);
          ctx.moveTo(imgPts[1][0], imgPts[1][1]);
          ctx.lineTo(imgPts[4][0], imgPts[4][1]);
          ctx.stroke();
        }

        const anchor = imgPts[0] ?? imgPts[1] ?? imgPts[2] ?? imgPts[3];
        if (anchor) {
          ctx.font = '10px "JetBrains Mono", monospace';
          ctx.fillStyle = color;
          ctx.fillText(
            `${cuboid.sourceLabel} #${String(cuboid.objectId.value)}`,
            anchor[0],
            Math.max(14, anchor[1] - 5)
          );
        }
      }

      if (dashed && isSel) {
        ctx.setLineDash([]);
        imgPts.forEach((pt) => {
          if (!pt) return;
          ctx.fillStyle = '#090d16';
          ctx.fillRect(pt[0] - 3, pt[1] - 3, 6, 6);
          ctx.fillStyle = color;
          ctx.fillRect(pt[0] - 2, pt[1] - 2, 4, 4);
        });
      }
      ctx.restore();
    };

    if (overlayMode === 'both' || overlayMode === 'app') {
      cuboids.forEach((c) => {
        const isSel = selectedObjectId === String(c.objectId.value);
        const dimmed = isolateSelected && !isSel;
        const appColor = isSel ? '#22d3ee' : '#38bdf8';
        drawBoxInCam(c, appColor, false, isSel, dimmed);
      });
    }

    if ((overlayMode === 'both' || overlayMode === 'source') && sourceCuboids) {
      sourceCuboids.forEach((c) => {
        const isSel = selectedObjectId === String(c.objectId.value);
        if (isolateSelected && !isSel && overlayMode === 'both') return;
        drawBoxInCam(
          c,
          '#ff4d94',
          overlayMode === 'both',
          isSel,
          isolateSelected && !isSel
        );
      });
    }

    ctx.font = '600 11px "JetBrains Mono", monospace';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText('CAM_FRONT (Chiếu phối cảnh qua Calibration)', 10, 18);

    if (overlayMode === 'both') {
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.fillStyle = '#22d3ee';
      ctx.fillText('■ Đích', w - 104, 18);
      ctx.fillStyle = '#ff4d94';
      ctx.fillText('┄ Gốc', w - 50, 18);
    }
  }, [
    cuboids,
    sourceCuboids,
    egoPose,
    cameraEgoPose,
    lidarCalibration,
    cameraCalibration,
    kittiGroundZ,
    selectedObjectId,
    overlayMode,
    isolateSelected,
  ]);

  return (
    <div className="w-full h-full rounded-xl overflow-hidden border border-white/[0.08] bg-[#080D17]">
      <canvas ref={canvasRef} className="w-full h-full block" />
    </div>
  );
};
