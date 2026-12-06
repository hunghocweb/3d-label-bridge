import JSZip from 'jszip';
import { convertDataset, transformSceneCoordinateFrame } from './converter';
import { invertSE3, quatRotateVec, transformPointSE3 } from './math3d';
import { NUSCENES_MINI_CALIBRATION } from './sampleData';
import {
  CalibrationProfile,
  CanonicalCuboid,
  CanonicalScene,
  ConversionResult,
  FormatId,
  KittiTrackingMedia,
  TransformSE3,
} from './types';

export type SimulatorAppMode = 'cvat3d' | '3dbat';

export interface LoadedSimulationData {
  ok: boolean;
  detectedFormat: FormatId;
  targetApp: SimulatorAppMode;
  targetFormat: FormatId;
  conversion: ConversionResult;
  /** Original input normalized to LiDAR frame (for ground-truth overlay comparison) */
  sourceLidarScene?: CanonicalScene;
  /** Target format parsed back & normalized to LiDAR frame (what CVAT 3D / 3D-BAT actually sees!) */
  appLidarScene?: CanonicalScene;
  /** Target raw text payload (Datumaro JSON or OpenLABEL JSON) */
  appPayloadText: string;
  errorMessage?: string;
}

export function detectFormatFromText(rawText: string): FormatId | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const obj = JSON.parse(trimmed);
      if (obj?.openlabel?.frames) return '3dbat_openlabel';
      if (Array.isArray(obj?.items) && obj?.categories?.label) return 'cvat_datumaro';
      if (obj?.scene && Array.isArray(obj?.sample_annotations) && Array.isArray(obj?.samples)) {
        return 'nuscenes';
      }
    } catch {
      return null;
    }
    return null;
  }

  // Check KITTI Tracking line format (>= 17 whitespace-separated fields, first two integers)
  const firstLine = trimmed.split(/\r?\n/).find((l) => l.trim().length > 0 && !l.trim().startsWith('#'));
  if (firstLine) {
    const parts = firstLine.trim().split(/\s+/);
    if (parts.length >= 17 && /^-?\d+$/.test(parts[0]) && /^-?\d+$/.test(parts[1])) {
      return 'kitti_tracking';
    }
  }
  return null;
}

export async function extractZipForSimulator(file: File): Promise<{
  rawText: string;
  sidecarJson?: string;
  detectedFormat?: FormatId;
}> {
  const zip = await JSZip.loadAsync(file);
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  const metaName = names.find((n) => n.endsWith('metadata.json'));
  const payloadName = names.find(
    (n) => n !== metaName && (n.endsWith('.json') || n.endsWith('.txt'))
  );
  if (!payloadName) {
    throw new Error('Gói ZIP không chứa tệp nhãn .json hoặc .txt.');
  }
  const rawText = await zip.files[payloadName].async('string');
  const sidecarJson = metaName ? await zip.files[metaName].async('string') : undefined;
  const detectedFormat = detectFormatFromText(rawText) ?? undefined;
  return { rawText, sidecarJson, detectedFormat };
}

export function loadSampleIntoAppSimulator(
  rawText: string,
  targetApp: SimulatorAppMode,
  explicitSourceFormat?: FormatId | 'auto',
  sidecarMetadataJson?: string,
  calibProfile: CalibrationProfile = NUSCENES_MINI_CALIBRATION,
  kittiTrackingMedia?: KittiTrackingMedia
): LoadedSimulationData {
  const detectedFormat =
    explicitSourceFormat && explicitSourceFormat !== 'auto'
      ? explicitSourceFormat
      : kittiTrackingMedia ? 'kitti_tracking' : detectFormatFromText(rawText);

  if (!detectedFormat) {
    return {
      ok: false,
      detectedFormat: 'cvat_datumaro',
      targetApp,
      targetFormat: targetApp === 'cvat3d' ? 'cvat_datumaro' : '3dbat_openlabel',
      conversion: {
        ok: false,
        sourceFormat: 'cvat_datumaro',
        targetFormat: targetApp === 'cvat3d' ? 'cvat_datumaro' : '3dbat_openlabel',
        files: [],
        accounting: {
          totalInput: 0,
          converted: 0,
          rejected: 0,
          simplified: 0,
          preservedViaMetadata: 0,
          warnings: [],
          errors: [
            {
              code: 'UNRECOGNIZED_FORMAT',
              message:
                'Không tự nhận diện được định dạng đầu vào. Hãy kiểm tra JSON (nuScenes / CVAT / OpenLABEL) hoặc TXT (KITTI Tracking).',
            },
          ],
          fieldDisposition: [],
        },
        durationMs: 0,
      },
      appPayloadText: '',
      errorMessage:
        'Không nhận diện được định dạng tệp. Vui lòng chọn đúng định dạng nguồn hoặc kiểm tra nội dung.',
    };
  }

  const targetFormat: FormatId = targetApp === 'cvat3d' ? 'cvat_datumaro' : '3dbat_openlabel';

  // Convert arbitrary input -> target app format (CVAT 3D or 3D-BAT)
  const conversion = convertDataset(rawText, detectedFormat, targetFormat, {
    kittiTrackingMedia,
    decimalPrecision: 6,
    calibrationProfile: calibProfile,
    sidecarMetadataJson,
  });

  if (!conversion.ok || !conversion.sourceIr || conversion.files.length === 0) {
    return {
      ok: false,
      detectedFormat,
      targetApp,
      targetFormat,
      conversion,
      appPayloadText: '',
      errorMessage:
        conversion.accounting.errors[0]?.message ?? 'Không thể nạp mẫu vào môi trường mô phỏng.',
    };
  }

  // Re-parse the generated target payload independently (simulating the real CVAT 3D / 3D-BAT reader!)
  const appPayloadText = conversion.files[0].content;
  const appSidecarText = conversion.files[1]?.content;
  const reimport = convertDataset(appPayloadText, targetFormat, targetFormat, {
    decimalPrecision: 6,
    calibrationProfile: calibProfile,
    sidecarMetadataJson: appSidecarText,
  });

  const sourceLidarRes = transformSceneCoordinateFrame(
    conversion.sourceIr,
    'lidar',
    calibProfile
  );
  const appLidarRes = reimport.sourceIr
    ? transformSceneCoordinateFrame(reimport.sourceIr, 'lidar', calibProfile)
    : undefined;

  return {
    ok: true,
    detectedFormat,
    targetApp,
    targetFormat,
    conversion,
    sourceLidarScene: sourceLidarRes.scene,
    appLidarScene: appLidarRes?.scene ?? conversion.targetIr,
    appPayloadText,
  };
}

/**
 * Deterministic PRNG for procedural LiDAR point cloud generation
 */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const EGO_MODEL_LIDAR_X = 0.94;
export const EGO_MODEL_LIDAR_HEIGHT = 1.84;

export function estimateKittiGroundZ(scene?: CanonicalScene): number | undefined {
  if (scene?.sourceFormat !== 'kitti_tracking' || scene.coordinateFrame !== 'lidar') return;
  const calibration = scene.frames[0]?.lidarCalibration;
  if (
    !calibration || calibration.translation.some((value) => value !== 0) ||
    calibration.rotation.slice(1).some((value) => value !== 0)
  ) return;

  // The KITTI file gives camera-to-LiDAR calibration, but no road height for the display model.
  const groundSamples: number[] = [];
  for (const frame of scene.frames) {
    for (const { center, dimensions, rotation } of frame.cuboids) {
      if (Math.hypot(center[0], center[1]) > 30) continue;
      const localUp = quatRotateVec(rotation, [0, 0, 1]);
      const bottomZ = center[2] - localUp[2] * dimensions.height / 2;
      if (bottomZ < 0) groundSamples.push(bottomZ);
    }
  }
  groundSamples.sort((a, b) => a - b);
  const mid = Math.floor(groundSamples.length / 2);
  if (!groundSamples.length) return -EGO_MODEL_LIDAR_HEIGHT;
  return groundSamples.length % 2 ? groundSamples[mid] : (groundSamples[mid - 1] + groundSamples[mid]) / 2;
}

export function getEgoDisplayPose(lidarCalibration?: TransformSE3, kittiGroundZ?: number): TransformSE3 {
  return kittiGroundZ === undefined
    ? invertSE3(lidarCalibration ?? NUSCENES_MINI_CALIBRATION.lidarCalibration!)
    : { translation: [-EGO_MODEL_LIDAR_X, 0, kittiGroundZ], rotation: [1, 0, 0, 0] };
}

/**
 * Generates synthetic LiDAR point cloud in LiDAR coordinates
 * grounded around the ego vehicle (using lidarCalibration when available) and surface-sampled from the frame's cuboids.
 * Returns flat Float32Arrays in LiDAR coords: positions [x,y,z,...] and colors [r,g,b,...].
 */
export function generateSyntheticLidarCloud(
  cuboids: CanonicalCuboid[],
  frameIndex: number,
  lidarCalibration?: TransformSE3
): { positions: Float32Array; colors: Float32Array; count: number } {
  const rand = mulberry32(1337 + frameIndex * 97);
  const pts: number[] = [];
  const cols: number[] = [];

  const groundZ = lidarCalibration ? invertSE3(lidarCalibration).translation[2] : -1.84;

  // 1. Concentric LiDAR rings on ground road plane (16-64 beam style)
  for (let r = 3.5; r <= 48; r += 1.25) {
    const angularSteps = Math.floor(Math.max(48, r * 6));
    for (let i = 0; i < angularSteps; i++) {
      const theta = (i / angularSteps) * Math.PI * 2 + (rand() - 0.5) * 0.015;
      const rr = r + (rand() - 0.5) * 0.14;
      const x = rr * Math.cos(theta);
      const y = rr * Math.sin(theta);
      // Slight road crown + curb bump outside |y_ego| > 7.5 parallel to Ego heading
      const lateralEgo = lidarCalibration
        ? transformPointSE3(lidarCalibration, [x, y, groundZ])[1]
        : y;
      const curb = Math.abs(lateralEgo) > 7.5 ? 0.16 : 0;
      const z = groundZ + curb + (rand() - 0.5) * 0.03;

      pts.push(x, y, z);
      // Cool slate-teal ground color
      const t = Math.min(1, rr / 48);
      cols.push(0.18 + 0.1 * (1 - t), 0.36 + 0.18 * (1 - t), 0.48 + 0.15 * (1 - t));
    }
  }

  // 2. Dense object surface scan points sampled on each cuboid's faces (facing sensor + roof)
  cuboids.forEach((c) => {
    const hl = c.dimensions.length / 2;
    const hw = c.dimensions.width / 2;
    const hh = c.dimensions.height / 2;
    const dist = Math.hypot(c.center[0], c.center[1]);
    const density = Math.max(85, Math.min(260, Math.floor(3200 / Math.max(6, dist))));

    for (let i = 0; i < density; i++) {
      const facePick = rand();
      let lx = 0;
      let ly = 0;
      let lz = 0;

      if (facePick < 0.3) {
        // Roof / upper body
        lx = (rand() * 2 - 1) * hl * 0.88;
        ly = (rand() * 2 - 1) * hw * 0.92;
        lz = hh * (0.78 + rand() * 0.22);
      } else if (facePick < 0.65) {
        // Left or Right side wall
        const side = rand() < 0.5 ? 1 : -1;
        lx = (rand() * 2 - 1) * hl * 0.96;
        ly = side * hw * (0.96 + (rand() - 0.5) * 0.04);
        lz = (rand() * 1.75 - 0.85) * hh;
      } else {
        // Front or Rear bumper/windshield
        const end = rand() < 0.5 ? 1 : -1;
        lx = end * hl * (0.96 + (rand() - 0.5) * 0.04);
        ly = (rand() * 2 - 1) * hw * 0.94;
        lz = (rand() * 1.7 - 0.85) * hh;
      }

      const rotated = quatRotateVec(c.rotation, [lx, ly, lz]);
      const wx = c.center[0] + rotated[0];
      const wy = c.center[1] + rotated[1];
      const wz = c.center[2] + rotated[2];

      pts.push(wx, wy, wz);
      // Bright intensity yellow-amber-cyan by height above ground
      const hNorm = Math.max(0, Math.min(1, (wz - groundZ) / 2.8));
      cols.push(0.95, 0.55 + hNorm * 0.4, 0.15 + (1 - hNorm) * 0.25);
    }
  });

  return {
    positions: new Float32Array(pts),
    colors: new Float32Array(cols),
    count: pts.length / 3,
  };
}
