import React, { useEffect, useRef, useState } from 'react';
import { CanonicalCuboid, CanonicalScene, FrameCameraView, TransformSE3 } from '../core/types';
import {
  composeSE3,
  computeCuboidCorners,
  invertSE3,
  quatRotateVec,
  quatToYawZ,
  transformPointSE3,
} from '../core/math3d';
import { transformSceneCoordinateFrame } from '../core/converter';
import { NUSCENES_MINI_CALIBRATION } from '../core/sampleData';
import { extractCameraImageInWorker } from '../core/workerImportClient';

interface Viewport3DProps {
  sourceIr?: CanonicalScene;
  targetIr?: CanonicalScene;
  selectedObjectId?: string | null;
  onSelectObject?: (objId: string | null) => void;
  currentFrameIndex?: number;
  onFrameIndexChange?: (frame: number) => void;
  initialViewMode?: 'bev' | 'iso3d' | 'camera';
}

const BOX_EDGES: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 0], // top face
  [4, 5], [5, 6], [6, 7], [7, 4], // bottom face
  [0, 4], [1, 5], [2, 6], [3, 7], // verticals
];

const FRONT_FACE_EDGES: [number, number][] = [
  [0, 1], [1, 5], [5, 4], [4, 0],
];

const SIX_CAM_ORDER = [
  'CAM_FRONT_LEFT',
  'CAM_FRONT',
  'CAM_FRONT_RIGHT',
  'CAM_BACK_LEFT',
  'CAM_BACK',
  'CAM_BACK_RIGHT',
] as const;

const CLASS_STROKE_COLORS: Record<string, string> = {
  car: '#38bdf8',
  truck: '#f59e0b',
  bus: '#a855f7',
  trailer: '#f97316',
  construction: '#eab308',
  pedestrian: '#f43f5e',
  cyclist: '#22c55e',
  motorcycle: '#10b981',
  barrier: '#94a3b8',
  traffic_cone: '#fbbf24',
  pushable_pullable: '#ec4899',
  bicycle_rack: '#14b8a6',
  animal: '#fb7185',
  other: '#64748b',
};

const SHORT_CLASS_LABEL: Record<string, string> = {
  car: 'CAR',
  truck: 'TRK',
  bus: 'BUS',
  trailer: 'TRL',
  construction: 'CON',
  pedestrian: 'PED',
  cyclist: 'CYC',
  motorcycle: 'MOTO',
  barrier: 'BAR',
  traffic_cone: 'CONE',
  pushable_pullable: 'OBJ',
  bicycle_rack: 'RACK',
  animal: 'ANM',
  other: 'OTH',
};

function clipSegmentToNearZ(
  a: [number, number, number],
  b: [number, number, number],
  zMin = 0.35
): [[number, number, number], [number, number, number]] | null {
  const az = a[2];
  const bz = b[2];
  if (az < zMin && bz < zMin) return null;
  if (az >= zMin && bz >= zMin) return [a, b];
  const t = (zMin - az) / (bz - az);
  const mid: [number, number, number] = [
    a[0] + t * (b[0] - a[0]),
    a[1] + t * (b[1] - a[1]),
    zMin,
  ];
  return az < zMin ? [mid, b] : [a, mid];
}

export const Viewport3D: React.FC<Viewport3DProps> = ({
  sourceIr,
  targetIr,
  selectedObjectId,
  onSelectObject,
  currentFrameIndex,
  onFrameIndexChange,
  initialViewMode = 'bev',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [viewMode, setViewMode] = useState<'bev' | 'iso3d' | 'camera'>(initialViewMode);
  const [selectedCamChannel, setSelectedCamChannel] = useState<string>('ALL_6');
  const [localFrameIndex, setLocalFrameIndex] = useState(0);
  const frameIndex = currentFrameIndex ?? localFrameIndex;
  const setFrameIndex = onFrameIndexChange ?? setLocalFrameIndex;
  const [showOverlay, setShowOverlay] = useState<'both' | 'source' | 'target'>('both');
  const [yawOrbit, setYawOrbit] = useState(-0.65);
  const [pitchOrbit, setPitchOrbit] = useState(0.55);
  const [zoom, setZoom] = useState(9.2);
  const [resizeTick, setResizeTick] = useState(0);
  const [loadedCamImgs, setLoadedCamImgs] = useState<Record<string, HTMLImageElement>>({});
  const [camStatusNote, setCamStatusNote] = useState<string | null>(null);
  const dragRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });

  // Trigger redraw on responsive container size changes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ro = new ResizeObserver(() => setResizeTick((t) => t + 1));
    ro.observe(canvas);
    return () => ro.disconnect();
  }, []);

  // Normalize both sourceIr and targetIr into LiDAR frame so geometric alignment is directly comparable
  const sourceLidar = React.useMemo(() => {
    if (!sourceIr) return undefined;
    if (sourceIr.coordinateFrame === 'lidar') return sourceIr;
    return transformSceneCoordinateFrame(sourceIr, 'lidar', NUSCENES_MINI_CALIBRATION).scene;
  }, [sourceIr]);

  const targetLidar = React.useMemo(() => {
    if (!targetIr) return undefined;
    if (targetIr.coordinateFrame === 'lidar') return targetIr;
    return transformSceneCoordinateFrame(targetIr, 'lidar', NUSCENES_MINI_CALIBRATION).scene;
  }, [targetIr]);

  const frames = sourceLidar?.frames ?? targetLidar?.frames ?? [];
  const safeFrameIdx = Math.min(frameIndex, Math.max(0, frames.length - 1));

  useEffect(() => {
    if (frameIndex >= frames.length && frames.length > 0) {
      setFrameIndex(0);
    }
  }, [frames.length, frameIndex, setFrameIndex]);

  const sourceFrame = sourceLidar?.frames[safeFrameIdx];
  const activeFrame = sourceIr?.sourceFormat === 'kitti_tracking'
    ? sourceFrame
    : targetLidar?.frames[safeFrameIdx] ?? sourceFrame;
  const srcCuboids = sourceLidar?.frames[safeFrameIdx]?.cuboids ?? [];
  const tgtCuboids = targetLidar?.frames[safeFrameIdx]?.cuboids ?? [];

  const availableCamViews: FrameCameraView[] = React.useMemo(() => {
    if (activeFrame?.cameraViews && activeFrame.cameraViews.length > 0) {
      const byCh = new Map(activeFrame.cameraViews.map((v) => [v.channel, v]));
      const ordered: FrameCameraView[] = [];
      for (const ch of SIX_CAM_ORDER) {
        const v = byCh.get(ch);
        if (v) ordered.push(v);
      }
      for (const v of activeFrame.cameraViews) {
        if (!SIX_CAM_ORDER.includes(v.channel as (typeof SIX_CAM_ORDER)[number])) {
          ordered.push(v);
        }
      }
      return ordered;
    }
    if (activeFrame?.cameraCalibration || NUSCENES_MINI_CALIBRATION.cameraCalibration) {
      return [
        {
          channel: 'CAM_FRONT',
          filename: activeFrame?.cameraFilename,
          egoPose: activeFrame?.cameraEgoPose ?? activeFrame?.egoPose,
          calibration: (activeFrame?.cameraCalibration ??
            NUSCENES_MINI_CALIBRATION.cameraCalibration)!,
          intrinsic: activeFrame?.cameraIntrinsic,
        },
      ];
    }
    return [];
  }, [activeFrame]);

  useEffect(() => {
    if (selectedCamChannel !== 'ALL_6' && !availableCamViews.some((view) => view.channel === selectedCamChannel)) {
      setSelectedCamChannel('ALL_6');
    }
  }, [availableCamViews, selectedCamChannel]);

  // Fetch all available camera JPEGs lazily when user opens Camera view
  useEffect(() => {
    if (viewMode !== 'camera') return;
    const viewsWithFiles = availableCamViews.filter((v) => Boolean(v.filename));
    if (viewsWithFiles.length === 0) {
      setLoadedCamImgs({});
      setCamStatusNote(
        sourceIr?.sourceFormat === 'kitti_tracking'
          ? 'Không có ảnh cho frame này. Hãy nạp cùng thư mục/ZIP có label_02 và image_02 của sequence KITTI.'
          : 'Không có ảnh cho frame này. Hãy nạp thư mục/ZIP nuScenes chứa samples/CAM_*.'
      );
      return;
    }

    let cancelled = false;
    const objectUrls: string[] = [];
    setLoadedCamImgs({});
    setCamStatusNote(`Đang tải ${viewsWithFiles.length} ảnh camera...`);

    Promise.allSettled(
      viewsWithFiles.map(async (view) => {
        const url = await extractCameraImageInWorker(view.filename!);
        if (cancelled) {
          URL.revokeObjectURL(url);
          return { channel: view.channel, img: null };
        }
        objectUrls.push(url);
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Image decode failed'));
          el.src = url;
        });
        return { channel: view.channel, img };
      })
    ).then((results) => {
      if (cancelled) return;
      const map: Record<string, HTMLImageElement> = {};
      let okCount = 0;
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value.img) {
          map[r.value.channel] = r.value.img;
          okCount++;
        }
      }
      setLoadedCamImgs(map);
      if (okCount === 0) {
        setCamStatusNote(
          'Không đọc được ảnh camera của frame này từ dữ liệu đã nạp.'
        );
      } else {
        setCamStatusNote(null);
      }
    });

    return () => {
      cancelled = true;
      objectUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [viewMode, availableCamViews, sourceIr?.sourceFormat]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width <= 0 || height <= 0) return;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);

    if (viewMode === 'camera') {
      ctx.fillStyle = '#070b12';
      ctx.fillRect(0, 0, width, height);

      const egoPose = activeFrame?.egoPose ?? NUSCENES_MINI_CALIBRATION.egoPose;
      const lidarCalib =
        activeFrame?.lidarCalibration ?? NUSCENES_MINI_CALIBRATION.lidarCalibration;

      const viewsToRender =
        selectedCamChannel === 'ALL_6'
          ? availableCamViews
          : availableCamViews.filter((v) => v.channel === selectedCamChannel);

      if (viewsToRender.length === 0 || !lidarCalib) {
        ctx.font = '12px "Plus Jakarta Sans", sans-serif';
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText('Thiếu cameraCalibration để chiếu 3D → Camera', 16, 28);
        return;
      }

      const isGrid = selectedCamChannel === 'ALL_6' && viewsToRender.length > 1;
      const cols = isGrid ? Math.min(3, viewsToRender.length) : 1;
      const rows = isGrid ? Math.ceil(viewsToRender.length / cols) : 1;
      const gap = isGrid ? 4 : 0;
      const cellW = (width - gap * (cols - 1)) / cols;
      const cellH = (height - gap * (rows - 1)) / rows;

      viewsToRender.forEach((camView, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const rx = col * (cellW + gap);
        const ry = row * (cellH + gap);

        ctx.save();
        ctx.beginPath();
        ctx.rect(rx, ry, cellW, cellH);
        ctx.clip();

        const img = loadedCamImgs[camView.channel];
        const natW = img?.naturalWidth || 1600;
        const natH = img?.naturalHeight || 900;
        const scale = Math.min(cellW / natW, cellH / natH);
        const drawW = natW * scale;
        const drawH = natH * scale;
        const drawX = rx + (cellW - drawW) / 2;
        const drawY = ry + (cellH - drawH) / 2;

        if (img) {
          ctx.drawImage(img, drawX, drawY, drawW, drawH);
        } else {
          ctx.fillStyle = '#0d1320';
          ctx.fillRect(drawX, drawY, drawW, drawH);
        }

        const camEgoPose = camView.egoPose ?? egoPose;
        const lidarToCam: TransformSE3 =
          egoPose && camEgoPose
            ? composeSE3(
                invertSE3(composeSE3(camEgoPose, camView.calibration)),
                composeSE3(egoPose, lidarCalib)
              )
            : composeSE3(invertSE3(camView.calibration), lidarCalib);

        const K = camView.intrinsic;
        const fx = (K?.[0]?.[0] ?? 1266.4172) * scale;
        const fy = (K?.[1]?.[1] ?? 1266.4172) * scale;
        const cx = drawX + (K?.[0]?.[2] ?? natW * 0.51) * scale;
        const cy = drawY + (K?.[1]?.[2] ?? natH * 0.546) * scale;

        const projPx = (pCam: [number, number, number]): [number, number] | null => {
          if (pCam[2] <= 0.3) return null;
          if (camView.projection) {
            const [x, y, z] = pCam;
            const p = camView.projection;
            const depth = p[8] * x + p[9] * y + p[10] * z + p[11];
            if (depth <= 0) return null;
            return [
              drawX + (p[0] * x + p[1] * y + p[2] * z + p[3]) * scale / depth,
              drawY + (p[4] * x + p[5] * y + p[6] * z + p[7]) * scale / depth,
            ];
          }
          return [cx + (fx * pCam[0]) / pCam[2], cy + (fy * pCam[1]) / pCam[2]];
        };

        const drawSegCam = (a: [number, number, number], b: [number, number, number]) => {
          const clipped = clipSegmentToNearZ(a, b, 0.35);
          if (!clipped) return;
          const pa = projPx(clipped[0]);
          const pb = projPx(clipped[1]);
          if (!pa || !pb) return;
          ctx.beginPath();
          ctx.moveTo(pa[0], pa[1]);
          ctx.lineTo(pb[0], pb[1]);
          ctx.stroke();
        };

        const drawCamCuboid = (
          cuboid: CanonicalCuboid,
          color: string,
          dashed: boolean,
          showLabel: boolean
        ) => {
          const isSelected = selectedObjectId === String(cuboid.objectId.value);
          const cornersLidar = computeCuboidCorners(cuboid.center, cuboid.dimensions, cuboid.rotation);
          const camPts = cornersLidar.map((pt) => transformPointSE3(lidarToCam, pt));
          if (camPts.every((p) => p[2] < 0.35)) return;

          ctx.save();
          ctx.strokeStyle = color;
          ctx.lineWidth = isSelected ? (isGrid ? 2.1 : 2.8) : dashed ? 1.2 : isGrid ? 1.3 : 1.9;
          if (dashed) ctx.setLineDash([5, 3]);

          BOX_EDGES.forEach(([i, j]) => drawSegCam(camPts[i], camPts[j]));

          if (!dashed) {
            ctx.setLineDash([]);
            ctx.strokeStyle = '#facc15';
            ctx.lineWidth = isSelected ? 2 : isGrid ? 1.1 : 1.6;
            FRONT_FACE_EDGES.forEach(([i, j]) => drawSegCam(camPts[i], camPts[j]));
            drawSegCam(camPts[0], camPts[5]);
            drawSegCam(camPts[1], camPts[4]);

            const centerCam = transformPointSE3(lidarToCam, cuboid.center);
            const frontVec = quatRotateVec(cuboid.rotation, [cuboid.dimensions.length * 0.72, 0, 0]);
            const tipCam = transformPointSE3(lidarToCam, [
              cuboid.center[0] + frontVec[0],
              cuboid.center[1] + frontVec[1],
              cuboid.center[2] + frontVec[2],
            ]);
            ctx.strokeStyle = '#facc15';
            ctx.lineWidth = isGrid ? 1.5 : 2.2;
            drawSegCam(centerCam, tipCam);

            if (showLabel && !isGrid) {
              const topAnchor = projPx(camPts[0]) ?? projPx(camPts[1]) ?? projPx(centerCam);
              if (topAnchor) {
                ctx.font = '600 10px "JetBrains Mono", monospace';
                const shortCls = SHORT_CLASS_LABEL[cuboid.label] ?? 'OBJ';
                const tag = `${shortCls} #${String(cuboid.objectId.value).slice(0, 5)}`;
                const tw = ctx.measureText(tag).width;
                ctx.fillStyle = 'rgba(7, 11, 18, 0.84)';
                ctx.beginPath();
                ctx.roundRect(topAnchor[0] - 3, Math.max(ry + 24, topAnchor[1] - 15), tw + 8, 15, 4);
                ctx.fill();
                ctx.fillStyle = '#fde047';
                ctx.fillText(tag, topAnchor[0] + 1, Math.max(ry + 35, topAnchor[1] - 4));
              }
            }
          }
          ctx.restore();
        };

        if (!camView.imageOnly && (showOverlay === 'both' || showOverlay === 'source')) {
          srcCuboids.forEach((c) => drawCamCuboid(c, '#22d3ee', false, true));
        }
        if (!camView.imageOnly && (showOverlay === 'both' || showOverlay === 'target')) {
          tgtCuboids.forEach((c) =>
            drawCamCuboid(c, '#f472b6', showOverlay === 'both', showOverlay === 'target')
          );
        }

        ctx.font = '600 10px "JetBrains Mono", monospace';
        const badgeText = camView.channel;
        const bw = ctx.measureText(badgeText).width;
        ctx.fillStyle = 'rgba(7, 11, 18, 0.82)';
        ctx.beginPath();
        ctx.roundRect(rx + 6, ry + 6, bw + 12, 18, 5);
        ctx.fill();
        ctx.fillStyle = '#e2e8f0';
        ctx.fillText(badgeText, rx + 12, ry + 18.5);

        ctx.restore();
      });
      return;
    }

    // Dribbble Obsidian Spatial BEV / Iso3D Background
    const bgGrad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.65,
      20,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.78
    );
    bgGrad.addColorStop(0, '#0d1526');
    bgGrad.addColorStop(1, '#060a12');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    const activeLidarCalib =
      activeFrame?.lidarCalibration ?? NUSCENES_MINI_CALIBRATION.lidarCalibration;
    const egoToLidar = activeLidarCalib ? invertSE3(activeLidarCalib) : undefined;
    const egoFwdLidar = egoToLidar
      ? quatRotateVec(egoToLidar.rotation, [1, 0, 0])
      : ([1, 0, 0] as [number, number, number]);

    const cx = width * (0.5 - 0.16 * egoFwdLidar[0]);
    const cy = height * (0.54 + 0.24 * egoFwdLidar[1]);

    const project = (p: [number, number, number]): [number, number] => {
      if (viewMode === 'bev') {
        return [cx + p[0] * zoom, cy - p[1] * zoom];
      }
      const cosY = Math.cos(yawOrbit);
      const sinY = Math.sin(yawOrbit);
      const cosP = Math.cos(pitchOrbit);
      const sinP = Math.sin(pitchOrbit);

      const x1 = p[0] * cosY - p[1] * sinY;
      const y1 = p[0] * sinY + p[1] * cosY;
      const z1 = p[2];

      const y2 = y1 * cosP - z1 * sinP;
      const z2 = y1 * sinP + z1 * cosP;

      return [width * 0.5 + x1 * zoom, height * 0.56 - z2 * zoom + y2 * zoom * 0.15];
    };

    // Edge-to-edge full viewport metric grid (never leaves blank side margins!)
    const gridZ = egoToLidar ? egoToLidar.translation[2] : -1.84;
    if (viewMode === 'bev') {
      const minWorldX = Math.floor((0 - cx) / zoom / 5) * 5 - 5;
      const maxWorldX = Math.ceil((width - cx) / zoom / 5) * 5 + 5;
      const minWorldY = Math.floor((cy - height) / zoom / 5) * 5 - 5;
      const maxWorldY = Math.ceil(cy / zoom / 5) * 5 + 5;

      for (let gx = minWorldX; gx <= maxWorldX; gx += 5) {
        const px = cx + gx * zoom;
        ctx.strokeStyle = gx % 20 === 0 ? 'rgba(56, 189, 248, 0.10)' : 'rgba(148, 163, 184, 0.055)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(px, 0);
        ctx.lineTo(px, height);
        ctx.stroke();
      }
      for (let gy = minWorldY; gy <= maxWorldY; gy += 5) {
        const py = cy - gy * zoom;
        ctx.strokeStyle = gy % 20 === 0 ? 'rgba(56, 189, 248, 0.10)' : 'rgba(148, 163, 184, 0.055)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, py);
        ctx.lineTo(width, py);
        ctx.stroke();
      }

      // Radar Concentric Range Rings (10m, 20m, 30m, 40m) around LiDAR origin
      const oOrigin = project([0, 0, gridZ]);
      [10, 20, 30, 40].forEach((rMeters, idx) => {
        ctx.save();
        ctx.strokeStyle = idx === 0 ? 'rgba(34, 211, 238, 0.22)' : 'rgba(148, 163, 184, 0.12)';
        ctx.lineWidth = 1;
        if (idx > 0) ctx.setLineDash([4, 6]);
        ctx.beginPath();
        ctx.arc(oOrigin[0], oOrigin[1], rMeters * zoom, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = '500 9.5px "JetBrains Mono", monospace';
        ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
        ctx.fillText(`${rMeters}m`, oOrigin[0] + rMeters * zoom * 0.707 + 3, oOrigin[1] - rMeters * zoom * 0.707);
        ctx.restore();
      });
    } else {
      for (let g = -60; g <= 80; g += 5) {
        ctx.strokeStyle = g % 20 === 0 ? 'rgba(56, 189, 248, 0.12)' : 'rgba(148, 163, 184, 0.06)';
        ctx.lineWidth = 1;
        const a = project([g, -60, gridZ]);
        const b = project([g, 80, gridZ]);
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.stroke();
        const c = project([-60, g, gridZ]);
        const d = project([80, g, gridZ]);
        ctx.beginPath();
        ctx.moveTo(c[0], c[1]);
        ctx.lineTo(d[0], d[1]);
        ctx.stroke();
      }
    }

    // Draw Sculpted Ego Vehicle Chassis & Forward Perception Corridor using invertSE3(lidarCalibration)
    if (egoToLidar) {
      // Subtle translucent forward corridor ahead of Ego
      const corridorLocal: [number, number, number][] = [
        [3.4, 1.05, 0.02],
        [15.0, 1.4, 0.02],
        [15.0, -1.4, 0.02],
        [3.4, -1.05, 0.02],
      ];
      const corrPts = corridorLocal.map((pt) => project(transformPointSE3(egoToLidar, pt)));
      const pStart = project(transformPointSE3(egoToLidar, [3.4, 0, 0.02]));
      const pEnd = project(transformPointSE3(egoToLidar, [15.0, 0, 0.02]));
      const corrGrad = ctx.createLinearGradient(pStart[0], pStart[1], pEnd[0], pEnd[1]);
      corrGrad.addColorStop(0, 'rgba(34, 211, 238, 0.16)');
      corrGrad.addColorStop(1, 'rgba(34, 211, 238, 0.0)');
      ctx.save();
      ctx.fillStyle = corrGrad;
      ctx.beginPath();
      ctx.moveTo(corrPts[0][0], corrPts[0][1]);
      for (let i = 1; i < corrPts.length; i++) ctx.lineTo(corrPts[i][0], corrPts[i][1]);
      ctx.closePath();
      ctx.fill();

      // Ego tapered fastback body outline in Ego coords
      const egoContourLocal: [number, number, number][] = [
        [-0.82, 0.76, 0.5],
        [-0.65, 0.92, 0.5],
        [2.95, 0.92, 0.5],
        [3.42, 0.72, 0.5],
        [3.42, -0.72, 0.5],
        [2.95, -0.92, 0.5],
        [-0.65, -0.92, 0.5],
        [-0.82, -0.76, 0.5],
      ];
      const egoPts = egoContourLocal.map((pt) => project(transformPointSE3(egoToLidar, pt)));
      ctx.fillStyle = 'rgba(30, 41, 59, 0.92)';
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.85)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(egoPts[0][0], egoPts[0][1]);
      for (let i = 1; i < egoPts.length; i++) ctx.lineTo(egoPts[i][0], egoPts[i][1]);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Tinted panoramic windshield/roof inside Ego contour
      const cabinLocal: [number, number, number][] = [
        [-0.35, 0.68, 1.3],
        [2.05, 0.68, 1.3],
        [2.05, -0.68, 1.3],
        [-0.35, -0.68, 1.3],
      ];
      const cabPts = cabinLocal.map((pt) => project(transformPointSE3(egoToLidar, pt)));
      ctx.fillStyle = 'rgba(9, 13, 22, 0.9)';
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cabPts[0][0], cabPts[0][1]);
      for (let i = 1; i < cabPts.length; i++) ctx.lineTo(cabPts[i][0], cabPts[i][1]);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Front cyan DRL strip on Ego bumper
      const drlL = project(transformPointSE3(egoToLidar, [3.42, 0.68, 0.65]));
      const drlR = project(transformPointSE3(egoToLidar, [3.42, -0.68, 0.65]));
      ctx.strokeStyle = '#67e8f9';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(drlL[0], drlL[1]);
      ctx.lineTo(drlR[0], drlR[1]);
      ctx.stroke();

      // Ego forward nose arrow (+X_ego)
      const pNoseBase = project(transformPointSE3(egoToLidar, [1.8, 0, 0.5]));
      const pNoseTip = project(transformPointSE3(egoToLidar, [4.65, 0, 0.5]));
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pNoseBase[0], pNoseBase[1]);
      ctx.lineTo(pNoseTip[0], pNoseTip[1]);
      ctx.stroke();
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.arc(pNoseTip[0], pNoseTip[1], 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Draw LiDAR origin axes (X Red, Y Green, Z Blue)
    const o = project([0, 0, 0]);
    const axX = project([3.1, 0, 0]);
    const axY = project([0, 3.1, 0]);
    const axZ = project([0, 0, 2.2]);

    ctx.lineWidth = 2;
    ctx.font = '700 10.5px "JetBrains Mono", monospace';
    ctx.strokeStyle = '#ef4444';
    ctx.beginPath();
    ctx.moveTo(o[0], o[1]);
    ctx.lineTo(axX[0], axX[1]);
    ctx.stroke();
    ctx.fillStyle = '#f87171';
    ctx.fillText('X', axX[0] + 4, axX[1] + 4);

    ctx.strokeStyle = '#22c55e';
    ctx.beginPath();
    ctx.moveTo(o[0], o[1]);
    ctx.lineTo(axY[0], axY[1]);
    ctx.stroke();
    ctx.fillStyle = '#4ade80';
    ctx.fillText('Y', axY[0] + 4, axY[1] - 3);

    if (viewMode === 'iso3d') {
      ctx.strokeStyle = '#3b82f6';
      ctx.beginPath();
      ctx.moveTo(o[0], o[1]);
      ctx.lineTo(axZ[0], axZ[1]);
      ctx.stroke();
      ctx.fillStyle = '#60a5fa';
      ctx.fillText('Z', axZ[0] + 4, axZ[1] - 2);
    }

    // LiDAR sensor turret dot
    ctx.fillStyle = '#22d3ee';
    ctx.beginPath();
    ctx.arc(o[0], o[1], 3.2, 0, Math.PI * 2);
    ctx.fill();

    // Smart label placement rects to prevent overlapping text tags
    const placedLabels: { x: number; y: number; w: number; h: number }[] = [];
    const pendingTags: {
      px: number;
      py: number;
      text: string;
      accentColor: string;
      isSelected: boolean;
    }[] = [];

    const drawCuboid = (
      cuboid: CanonicalCuboid,
      strokeColor: string,
      dashed: boolean,
      queueLabel: boolean
    ) => {
      const isSelected = selectedObjectId === String(cuboid.objectId.value);
      const corners = computeCuboidCorners(cuboid.center, cuboid.dimensions, cuboid.rotation);
      const pts = corners.map(project);

      ctx.save();
      if (isSelected && !dashed) {
        ctx.shadowColor = strokeColor;
        ctx.shadowBlur = 10;
      }
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = isSelected ? (dashed ? 2.1 : 2.6) : dashed ? 1.5 : 1.75;
      if (dashed) ctx.setLineDash([5, 4]);

      if (viewMode === 'bev') {
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        ctx.lineTo(pts[1][0], pts[1][1]);
        ctx.lineTo(pts[2][0], pts[2][1]);
        ctx.lineTo(pts[3][0], pts[3][1]);
        ctx.closePath();
        if (!dashed) {
          ctx.fillStyle = isSelected ? 'rgba(34, 211, 238, 0.18)' : 'rgba(56, 189, 248, 0.08)';
          ctx.fill();
        }
        ctx.stroke();
      } else {
        BOX_EDGES.forEach(([i, j]) => {
          ctx.beginPath();
          ctx.moveTo(pts[i][0], pts[i][1]);
          ctx.lineTo(pts[j][0], pts[j][1]);
          ctx.stroke();
        });
      }

      if (dashed) {
        ctx.setLineDash([]);
        const count = viewMode === 'bev' ? 4 : 8;
        for (let k = 0; k < count; k++) {
          ctx.fillStyle = '#070b12';
          ctx.fillRect(pts[k][0] - 2.5, pts[k][1] - 2.5, 5, 5);
          ctx.fillStyle = strokeColor;
          ctx.fillRect(pts[k][0] - 1.5, pts[k][1] - 1.5, 3, 3);
        }
      }

      // Draw crisp Heading Arrow from box center toward front (+local X)
      ctx.setLineDash([]);
      const frontVec = quatRotateVec(cuboid.rotation, [cuboid.dimensions.length * 0.66, 0, 0]);
      const pCenter = project(cuboid.center);
      const pFront = project([
        cuboid.center[0] + frontVec[0],
        cuboid.center[1] + frontVec[1],
        cuboid.center[2] + frontVec[2],
      ]);
      ctx.strokeStyle = dashed ? strokeColor : '#e0f2fe';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(pCenter[0], pCenter[1]);
      ctx.lineTo(pFront[0], pFront[1]);
      ctx.stroke();

      ctx.fillStyle = strokeColor;
      ctx.beginPath();
      ctx.arc(pFront[0], pFront[1], 2.8, 0, Math.PI * 2);
      ctx.fill();

      if (queueLabel) {
        const shortCls = SHORT_CLASS_LABEL[cuboid.label] ?? 'OBJ';
        const shortId = String(cuboid.objectId.value).slice(0, 6);
        const yawDeg = ((quatToYawZ(cuboid.rotation) * 180) / Math.PI).toFixed(0);
        pendingTags.push({
          px: pCenter[0] + 10,
          py: pCenter[1] - 12,
          text: `${shortCls} #${shortId} · ${yawDeg}°`,
          accentColor: strokeColor,
          isSelected,
        });
      }
      ctx.restore();
    };

    if (showOverlay === 'both' || showOverlay === 'source') {
      srcCuboids.forEach((c) => {
        const color = CLASS_STROKE_COLORS[c.label] ?? '#22d3ee';
        drawCuboid(c, color, false, true);
      });
    }
    if (showOverlay === 'both' || showOverlay === 'target') {
      tgtCuboids.forEach((c) =>
        drawCuboid(c, '#f472b6', showOverlay === 'both', showOverlay === 'target')
      );
    }

    // Draw clean non-overlapping pill tags
    ctx.font = '600 10px "JetBrains Mono", monospace';
    pendingTags.forEach((tag) => {
      const tw = ctx.measureText(tag.text).width;
      const pillW = tw + 12;
      const pillH = 18;
      let tx = Math.max(8, Math.min(width - pillW - 8, tag.px));
      let ty = Math.max(8, Math.min(height - pillH - 36, tag.py));

      // Simple iterative vertical/horizontal de-overlap
      for (let attempt = 0; attempt < 6; attempt++) {
        const collides = placedLabels.some(
          (r) =>
            tx < r.x + r.w + 4 &&
            tx + pillW + 4 > r.x &&
            ty < r.y + r.h + 3 &&
            ty + pillH + 3 > r.y
        );
        if (!collides) break;
        if (attempt % 2 === 0) {
          ty += pillH + 4;
        } else {
          ty -= (pillH + 4) * (attempt + 1);
        }
        ty = Math.max(8, Math.min(height - pillH - 36, ty));
      }

      placedLabels.push({ x: tx, y: ty, w: pillW, h: pillH });

      ctx.save();
      ctx.fillStyle = tag.isSelected ? 'rgba(34, 211, 238, 0.94)' : 'rgba(7, 11, 18, 0.86)';
      ctx.strokeStyle = tag.isSelected ? '#cffafe' : tag.accentColor;
      ctx.lineWidth = tag.isSelected ? 1.5 : 1;
      ctx.beginPath();
      ctx.roundRect(tx, ty, pillW, pillH, 5);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = tag.isSelected ? '#042f2e' : '#f1f5f9';
      ctx.fillText(tag.text, tx + 6, ty + 12.5);
      ctx.restore();
    });
  }, [
    srcCuboids,
    tgtCuboids,
    activeFrame,
    availableCamViews,
    loadedCamImgs,
    selectedCamChannel,
    viewMode,
    showOverlay,
    yawOrbit,
    pitchOrbit,
    zoom,
    selectedObjectId,
    resizeTick,
  ]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    if (viewMode === 'camera') {
      if (selectedCamChannel === 'ALL_6' && availableCamViews.length > 1) {
        const cols = Math.min(3, availableCamViews.length);
        const rows = Math.ceil(availableCamViews.length / cols);
        const col = Math.min(cols - 1, Math.floor((mx / rect.width) * cols));
        const row = Math.min(rows - 1, Math.floor((my / rect.height) * rows));
        const clicked = availableCamViews[row * cols + col];
        if (clicked) setSelectedCamChannel(clicked.channel);
      } else if (availableCamViews.length > 1) {
        setSelectedCamChannel('ALL_6');
      }
      return;
    }

    if (!onSelectObject || srcCuboids.length === 0) return;
    const activeLidarCalib =
      activeFrame?.lidarCalibration ?? NUSCENES_MINI_CALIBRATION.lidarCalibration;
    const egoFwdLidar = activeLidarCalib
      ? quatRotateVec(invertSE3(activeLidarCalib).rotation, [1, 0, 0])
      : ([1, 0, 0] as [number, number, number]);
    const cx = canvas.clientWidth * (0.5 - 0.16 * egoFwdLidar[0]);
    const cy = canvas.clientHeight * (0.54 + 0.24 * egoFwdLidar[1]);

    let closestId: string | null = null;
    let bestDist = 28;
    srcCuboids.forEach((c) => {
      const px =
        viewMode === 'bev'
          ? cx + c.center[0] * zoom
          : canvas.clientWidth * 0.5 +
            (c.center[0] * Math.cos(yawOrbit) - c.center[1] * Math.sin(yawOrbit)) * zoom;
      const py =
        viewMode === 'bev'
          ? cy - c.center[1] * zoom
          : canvas.clientHeight * 0.56 - c.center[2] * zoom;
      const d = Math.hypot(mx - px, my - py);
      if (d < bestDist) {
        bestDist = d;
        closestId = String(c.objectId.value);
      }
    });
    onSelectObject(closestId);
  };

  const selectedCuboid = srcCuboids.find(
    (c) => String(c.objectId.value) === selectedObjectId
  );

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="text-sm font-bold text-slate-900">
            Xem trước hình học &amp; Ảnh Camera
          </span>
          <div className="flex items-center gap-3 text-xs text-slate-600">
            <span className="flex items-center gap-1.5">
              <span className="inline-block w-3 h-0.5 bg-sky-500" /> Nguồn
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block w-3 h-0.5 border-b-2 border-dashed border-pink-500" /> Đích
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {frames.length > 1 && (
            <select
              value={safeFrameIdx}
              onChange={(e) => setFrameIndex(Number(e.target.value))}
              className="text-xs font-mono border border-slate-200 rounded-lg px-2.5 py-1.5 bg-slate-50 text-slate-900"
            >
              {frames.map((f, idx) => (
                <option key={f.frameId} value={idx}>
                  Frame {f.frameIndex} ({f.cuboids.length} hộp)
                </option>
              ))}
            </select>
          )}

          {viewMode === 'camera' && availableCamViews.length > 1 && (
            <select
              value={selectedCamChannel}
              onChange={(e) => setSelectedCamChannel(e.target.value)}
              className="text-xs font-mono border border-slate-200 rounded-lg px-2.5 py-1.5 bg-slate-50 text-slate-900"
            >
              <option value="ALL_6">Tất cả camera</option>
              {availableCamViews.map((cv) => (
                <option key={cv.channel} value={cv.channel}>
                  {cv.channel}
                </option>
              ))}
            </select>
          )}

          <div className="flex items-center p-0.5 bg-slate-100 rounded-lg text-xs">
            <button
              type="button"
              onClick={() => setViewMode('bev')}
              className={`px-3 py-1.5 rounded-md font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                viewMode === 'bev'
                  ? 'bg-white text-slate-900 font-semibold shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Từ trên (BEV)
            </button>
            <button
              type="button"
              onClick={() => setViewMode('iso3d')}
              className={`px-3 py-1.5 rounded-md font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                viewMode === 'iso3d'
                  ? 'bg-white text-slate-900 font-semibold shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Khung 3D
            </button>
            <button
              type="button"
              onClick={() => setViewMode('camera')}
              className={`px-3 py-1.5 rounded-md font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                viewMode === 'camera'
                  ? 'bg-white text-slate-900 font-semibold shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Ảnh Camera ({availableCamViews.length > 1 ? `${availableCamViews.length} góc` : '1 góc'})
            </button>
          </div>

          <div className="flex items-center p-0.5 bg-slate-100 rounded-lg text-xs">
            {(['both', 'source', 'target'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setShowOverlay(mode)}
                className={`px-2.5 py-1.5 rounded-md font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  showOverlay === mode
                    ? 'bg-white text-slate-900 font-semibold shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {mode === 'both' ? 'Chồng cả 2' : mode === 'source' ? 'Chỉ nguồn' : 'Chỉ đích'}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div
        className={`relative bg-[#0E1524] ${viewMode === 'camera' ? 'h-[430px]' : 'h-[370px]'}`}
      >
        <canvas
          ref={canvasRef}
          onClick={handleCanvasClick}
          onMouseDown={(e) => {
            dragRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
          }}
          onMouseMove={(e) => {
            if (!dragRef.current.active || viewMode !== 'iso3d') return;
            const dx = e.clientX - dragRef.current.lastX;
            const dy = e.clientY - dragRef.current.lastY;
            dragRef.current.lastX = e.clientX;
            dragRef.current.lastY = e.clientY;
            setYawOrbit((v) => v + dx * 0.01);
            setPitchOrbit((v) => Math.max(0.05, Math.min(1.4, v + dy * 0.01)));
          }}
          onMouseUp={() => {
            dragRef.current.active = false;
          }}
          onMouseLeave={() => {
            dragRef.current.active = false;
          }}
          onWheel={(e) => {
            if (viewMode === 'camera') return;
            e.preventDefault();
            setZoom((z) => Math.max(4, Math.min(35, z - e.deltaY * 0.01)));
          }}
          className={`w-full h-full block ${viewMode === 'camera' ? 'cursor-pointer' : 'cursor-crosshair'}`}
        />

        <div className="absolute bottom-3 left-3 text-[11px] font-mono text-slate-200 bg-slate-950/75 backdrop-blur-md px-3 py-1.5 rounded-lg border border-white/10">
          {viewMode === 'camera'
            ? camStatusNote ??
              (availableCamViews.some((view) => view.imageOnly)
                ? 'Camera thiếu hiệu chuẩn chỉ hiển thị ảnh, không chiếu hộp 3D.'
                : 'Mặt vàng dấu X + mũi tên = Đầu xe (+X) · Bấm ô cam để phóng to')
            : viewMode === 'iso3d'
              ? 'Kéo chuột để xoay 3D · Cuộn để phóng to · Bấm vào hộp để xem thông số'
              : 'Bấm vào tâm hộp để kiểm tra · Cuộn để thu phóng'}
        </div>
      </div>

      {selectedCuboid && (
        <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs font-mono text-slate-700 tabular-nums">
          <span className="font-semibold text-blue-700">
            ID: {String(selectedCuboid.objectId.value)} ({selectedCuboid.objectId.valueType})
          </span>
          <span>Lớp: {selectedCuboid.sourceLabel}</span>
          <span>
            Tâm: [{selectedCuboid.center.map((v) => v.toFixed(3)).join(', ')}] m
          </span>
          <span>
            L×W×H: {selectedCuboid.dimensions.length.toFixed(3)} ×{' '}
            {selectedCuboid.dimensions.width.toFixed(3)} ×{' '}
            {selectedCuboid.dimensions.height.toFixed(3)} m
          </span>
          <span>
            Yaw: {((quatToYawZ(selectedCuboid.rotation) * 180) / Math.PI).toFixed(2)}°
          </span>
        </div>
      )}
    </div>
  );
};
