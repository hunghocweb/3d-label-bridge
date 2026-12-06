import { fromCanonicalClass, toCanonicalClass } from '../classMapping';
import {
  Mat3,
  invertSE3,
  mat3Mul,
  mat3MulVec,
  mat3ToQuat,
  projectCamOrientationToKittiYaw,
  reconstructCamOrientationFromKittiYaw,
  roundNumber,
} from '../math3d';
import {
  CanonicalCuboid,
  CanonicalFrame,
  CanonicalScene,
  DiagnosticIssue,
  KittiIgnoredRegion,
  KittiTrackingMedia,
  QuatWXYZ,
  TransformSE3,
} from '../types';

export interface KittiTrackingRow {
  frame: number;
  trackId: number;
  type: string;
  truncated: number;
  occluded: number;
  alpha: number;
  bbox: [number, number, number, number];
  /** [height, width, length] */
  dimensionsHWL: [number, number, number];
  /** Bottom-center [x, y_bottom, z] in camera coords */
  locationBottom: [number, number, number];
  rotationY: number;
}

export interface ParsedKittiCalib {
  /** 3x4 left color projection matrix P2 */
  P2?: number[];
  projections?: Record<string, number[]>;
  /** 3x3 rectifying rotation R_rect (cam0 unrect -> cam0 rect) */
  R_rect: Mat3;
  /** Raw Velodyne -> Cam0 transform */
  Tr_velo_cam: TransformSE3;
  /** Combined Velodyne -> Rectified Cam0 transform: R_rect * Tr_velo_cam */
  veloToCamRect: TransformSE3;
}

const VALID_KITTI_LABELS = new Set([
  'Car',
  'Van',
  'Truck',
  'Tram',
  'Pedestrian',
  'Person_sitting',
  'Cyclist',
  'Misc',
]);

/**
 * Parse real KITTI Tracking calibration TXT (e.g., calib/0000.txt) containing P2, R_rect / R0_rect, and Tr_velo_cam / Tr_velo_to_cam.
 * Computes exact T_velo_to_cam_rect = [R_rect | 0; 0 1] * Tr_velo_cam.
 */
export function parseKittiCalibTxt(rawCalib: string): {
  calib?: ParsedKittiCalib;
  errors: DiagnosticIssue[];
} {
  const errors: DiagnosticIssue[] = [];
  const entries = new Map<string, number[]>();

  rawCalib
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'))
    .forEach((line) => {
      const colonIdx = line.indexOf(':');
      const spaceIdx = line.search(/\s+/);
      const splitIdx = colonIdx !== -1 ? colonIdx : spaceIdx;
      if (splitIdx === -1) return;
      const key = line.slice(0, splitIdx).trim();
      const nums = line
        .slice(splitIdx + 1)
        .trim()
        .split(/\s+/)
        .map(Number)
        .filter((n) => Number.isFinite(n));
      entries.set(key, nums);
    });

  const rectArr = entries.get('R_rect') ?? entries.get('R0_rect');
  const veloArr = entries.get('Tr_velo_cam') ?? entries.get('Tr_velo_to_cam');
  const p2Arr = entries.get('P2');

  if (!veloArr || veloArr.length < 12) {
    errors.push({
      code: 'INVALID_KITTI_CALIB',
      message: 'Thiếu ma trận Tr_velo_cam / Tr_velo_to_cam hợp lệ (12 phần tử) trong tệp calib KITTI.',
    });
    return { errors };
  }

  const R_rect: Mat3 =
    rectArr && rectArr.length >= 9
      ? [
          [rectArr[0], rectArr[1], rectArr[2]],
          [rectArr[3], rectArr[4], rectArr[5]],
          [rectArr[6], rectArr[7], rectArr[8]],
        ]
      : [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ];

  const R_velo: Mat3 = [
    [veloArr[0], veloArr[1], veloArr[2]],
    [veloArr[4], veloArr[5], veloArr[6]],
    [veloArr[8], veloArr[9], veloArr[10]],
  ];
  const t_velo: [number, number, number] = [veloArr[3], veloArr[7], veloArr[11]];

  const R_combined = mat3Mul(R_rect, R_velo);
  const t_combined = mat3MulVec(R_rect, t_velo);

  return {
    calib: {
      P2: p2Arr && p2Arr.length >= 12 ? p2Arr.slice(0, 12) : undefined,
      projections: Object.fromEntries(
        [0, 1, 2, 3].flatMap((id) => {
          const matrix = entries.get(`P${id}`) ?? entries.get(`P_rect_0${id}`);
          return matrix?.length === 12 ? [[`image_0${id}`, matrix]] : [];
        })
      ),
      R_rect,
      Tr_velo_cam: {
        translation: t_velo,
        rotation: mat3ToQuat(R_velo),
      },
      veloToCamRect: {
        translation: t_combined,
        rotation: mat3ToQuat(R_combined),
      },
    },
    errors,
  };
}

export function readKittiTracking(
  rawText: string,
  externalCalib?: {
    egoPose?: TransformSE3;
    cameraEgoPose?: TransformSE3;
    lidarCalibration?: TransformSE3;
    cameraCalibration?: TransformSE3;
  },
  residualMap?: Map<string, QuatWXYZ>,
  media?: KittiTrackingMedia
): { scene?: CanonicalScene; errors: DiagnosticIssue[]; warnings: DiagnosticIssue[] } {
  const errors: DiagnosticIssue[] = [];
  const warnings: DiagnosticIssue[] = [];

  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  const mediaFrameNumbers = [
    ...Object.keys(media?.camerasByFrame ?? {}),
    ...Object.keys(media?.lidarByFrame ?? {}),
  ].map(Number);
  if (lines.length === 0 && mediaFrameNumbers.length === 0) {
    errors.push({
      code: 'EMPTY_KITTI_FILE',
      message: 'Tệp KITTI Tracking không có bản ghi hợp lệ nào.',
    });
    return { errors, warnings };
  }

  const sceneId = `kitti_seq_${media?.sequenceId ?? '0000'}`;
  const parsedCalib = media?.calibrationText ? parseKittiCalibTxt(media.calibrationText) : undefined;
  const actualCalib = parsedCalib?.calib;
  if (parsedCalib) warnings.push(...parsedCalib.errors);
  const lidarCalibration: TransformSE3 | undefined = actualCalib
    ? { translation: [0, 0, 0], rotation: [1, 0, 0, 0] }
    : externalCalib?.lidarCalibration;
  const cameraCalibration = actualCalib
    ? invertSE3(actualCalib.veloToCamRect)
    : externalCalib?.cameraCalibration;
  const frameMap = new Map<number, CanonicalCuboid[]>();
  const ignoredByFrame = new Map<number, KittiIgnoredRegion[]>();
  const seenPerFrame = new Map<number, Set<number>>();
  let dontCareCount = 0;

  lines.forEach((line, lineIdx) => {
    const parts = line.split(/\s+/);
    if (parts.length < 17) {
      errors.push({
        code: 'INVALID_KITTI_COLUMNS',
        message: `Dòng ${lineIdx + 1} KITTI Tracking chỉ có ${parts.length} cột (cần tối thiểu 17 cột).`,
        sceneId,
      });
      return;
    }

    const frameNum = Number(parts[0]);
    const trackId = Number(parts[1]);
    const rawType = parts[2];

    if (!Number.isInteger(frameNum) || !Number.isInteger(trackId)) {
      errors.push({
        code: 'INVALID_KITTI_NUMBER',
        message: `Dòng ${lineIdx + 1} có frame hoặc track_id không phải số nguyên hợp lệ.`,
        sceneId,
      });
      return;
    }

    const frameId = `frame_${String(frameNum).padStart(6, '0')}`;

    // 1. Check DontCare BEFORE validating track_id >= 0, 3D dimensions, or uniqueness
    if (rawType === 'DontCare') {
      dontCareCount++;
      const bx1 = Number(parts[6]);
      const by1 = Number(parts[7]);
      const bx2 = Number(parts[8]);
      const by2 = Number(parts[9]);
      const bbox: [number, number, number, number] = [
        Number.isFinite(bx1) ? bx1 : 0,
        Number.isFinite(by1) ? by1 : 0,
        Number.isFinite(bx2) ? bx2 : 0,
        Number.isFinite(by2) ? by2 : 0,
      ];
      if (!ignoredByFrame.has(frameNum)) {
        ignoredByFrame.set(frameNum, []);
      }
      ignoredByFrame.get(frameNum)!.push({
        frameId,
        frameIndex: frameNum,
        rawLine: line,
        bbox,
      });
      return;
    }

    // 2. Enforce track_id >= 0 and uniqueness strictly for tracked non-DontCare objects
    if (trackId < 0) {
      errors.push({
        code: 'INVALID_KITTI_TRACK_ID',
        message: `Dòng ${lineIdx + 1} (loại "${rawType}") có track_id âm (${trackId}); chỉ DontCare được phép dùng track_id = -1.`,
        sceneId,
        frameId,
        objectId: String(trackId),
      });
      return;
    }

    if (!seenPerFrame.has(frameNum)) {
      seenPerFrame.set(frameNum, new Set());
    }
    const frameSeen = seenPerFrame.get(frameNum)!;
    if (frameSeen.has(trackId)) {
      errors.push({
        code: 'DUPLICATE_TRACK_ID',
        message: `Trùng track_id ${trackId} trong frame ${frameNum} (sequence ${sceneId}).`,
        sceneId,
        frameId,
        objectId: String(trackId),
      });
      return;
    }
    frameSeen.add(trackId);

    const truncated = Number(parts[3]);
    const occluded = Number(parts[4]);
    const alpha = Number(parts[5]);
    const h = Number(parts[10]);
    const w = Number(parts[11]);
    const l = Number(parts[12]);
    const x = Number(parts[13]);
    const yBottom = Number(parts[14]);
    const z = Number(parts[15]);
    const ry = Number(parts[16]);

    if ([h, w, l, x, yBottom, z, ry].some((v) => !Number.isFinite(v))) {
      errors.push({
        code: 'INVALID_KITTI_NUMBER',
        message: `Dòng ${lineIdx + 1} chứa giá trị kích thước hoặc tọa độ 3D không hợp lệ.`,
        sceneId,
        frameId,
      });
      return;
    }

    const { canonical, exactKnown } = toCanonicalClass(rawType);
    if (!exactKnown) {
      warnings.push({
        code: 'UNKNOWN_CLASS',
        message: `Lớp KITTI "${rawType}" không có trong bảng ánh xạ, quy về "other".`,
        sceneId,
        frameId,
      });
    }

    // Bottom-center in camera coords (+Y down) -> geometric center: y_center = y_bottom - h/2
    const yCenter = yBottom - h / 2;
    const residualKeyScoped = `${sceneId}::${frameId}::${trackId}`;
    const residualKeyShort = `${frameId}::${trackId}`;
    const qRes = residualMap?.get(residualKeyScoped) ?? residualMap?.get(residualKeyShort);
    const qCam = reconstructCamOrientationFromKittiYaw(ry, qRes);

    const cuboid: CanonicalCuboid = {
      recordKey: `${sceneId}::${frameId}::${lineIdx}`,
      objectId: {
        value: trackId,
        valueType: 'number',
        sourceField: 'kitti.track_id',
        synthetic: false,
      },
      annotationId: {
        value: `${frameNum}_${trackId}`,
        valueType: 'string',
        sourceField: 'kitti_frame_track_composite',
        synthetic: true,
      },
      label: canonical,
      sourceLabel: rawType,
      center: [x, yCenter, z],
      dimensions: {
        length: l,
        width: w,
        height: h,
      },
      rotation: qCam,
      coordinateFrame: 'camera',
      attributes: {
        truncated,
        occluded,
        alpha,
        target_track_id: trackId,
      },
    };

    if (!frameMap.has(frameNum)) {
      frameMap.set(frameNum, []);
    }
    frameMap.get(frameNum)!.push(cuboid);
  });

  if (dontCareCount > 0) {
    warnings.push({
      code: 'SKIPPED_DONTCARE',
      message: `Đã tách riêng ${dontCareCount} vùng DontCare (giữ bbox 2D trong ignoredRegions, bỏ qua kiểm tra kích thước 3D & trùng ID).`,
      sceneId,
    });
  }

  if (errors.length > 0) {
    return { errors, warnings };
  }

  const allFrameNums = Array.from(
    new Set([...frameMap.keys(), ...ignoredByFrame.keys(), ...mediaFrameNumbers])
  ).sort((a, b) => a - b);

  const frames: CanonicalFrame[] = allFrameNums.map((frameNum) => {
    const ignored = ignoredByFrame.get(frameNum);
    const cameraViews = media?.camerasByFrame[frameNum]?.map(({ channel, filename }) => {
      const projection = actualCalib?.projections?.[channel];
      return {
        channel,
        filename,
        calibration: cameraCalibration ?? { translation: [0, 0, 0], rotation: [1, 0, 0, 0] } as TransformSE3,
        projection,
        imageOnly: !projection,
      };
    });
    return {
      frameId: `frame_${String(frameNum).padStart(6, '0')}`,
      frameIndex: frameNum,
      egoPose: externalCalib?.egoPose,
      cameraEgoPose: externalCalib?.cameraEgoPose,
      lidarCalibration,
      cameraCalibration,
      lidarFilename: media?.lidarByFrame?.[frameNum],
      ...(cameraViews?.length ? { cameraViews, cameraFilename: cameraViews.find((v) => v.channel === 'image_02')?.filename ?? cameraViews[0].filename } : {}),
      cuboids: frameMap.get(frameNum) ?? [],
      ...(ignored && ignored.length > 0 ? { ignoredRegions: ignored } : {}),
    };
  });

  return {
    scene: {
      sceneId,
      sourceFormat: 'kitti_tracking',
      coordinateFrame: 'camera',
      calibrationSource: 'user_provided',
      frames,
    },
    errors,
    warnings,
  };
}

export interface KittiWriteRecordMeta {
  recordKey: string;
  frameId: string;
  targetIndex: number;
  targetTrackId: number;
  residualQuat: QuatWXYZ;
  projectionAngleRad: number;
  nearVerticalHeading: boolean;
  lossyClassMerge: boolean;
}

export function writeKittiTracking(
  irInCamera: CanonicalScene,
  decimals = 6,
  preserveOriginalLabels?: Map<string, string>,
  extraIgnoredRegions?: KittiIgnoredRegion[]
): { text: string; recordMeta: KittiWriteRecordMeta[] } {
  const lines: string[] = [];
  const recordMeta: KittiWriteRecordMeta[] = [];

  // Deterministic integer track ID mapping per unique objectId across the scene
  const objKeyToTrackId = new Map<string, number>();
  let nextTrackId = 1;

  const resolveTrackId = (cuboid: CanonicalCuboid): number => {
    const key = `${cuboid.objectId.valueType}:${String(cuboid.objectId.value)}`;
    const existing = objKeyToTrackId.get(key);
    if (existing !== undefined) return existing;

    const assigned = nextTrackId++;
    objKeyToTrackId.set(key, assigned);
    return assigned;
  };

  irInCamera.frames.forEach((frame) => {
    const frameIgnored =
      frame.ignoredRegions && frame.ignoredRegions.length > 0
        ? frame.ignoredRegions
        : (extraIgnoredRegions ?? []).filter((r) => r.frameIndex === frame.frameIndex);

    frameIgnored.forEach((ig) => {
      if (ig.rawLine) {
        lines.push(ig.rawLine);
      } else {
        lines.push(
          `${frame.frameIndex} -1 DontCare -1 -1 -10 ${ig.bbox.map((v) => v.toFixed(2)).join(' ')} -1 -1 -1 -1000 -1000 -1000 -10`
        );
      }
    });

    frame.cuboids.forEach((cuboid, idx) => {
      const trackId = resolveTrackId(cuboid);
      const restoredClass = preserveOriginalLabels?.get(cuboid.recordKey);
      const canUseRestored = restoredClass !== undefined && VALID_KITTI_LABELS.has(restoredClass);
      const mapped = fromCanonicalClass(cuboid.label, 'kitti_tracking');
      const targetLabel = canUseRestored ? restoredClass : mapped.targetLabel;
      const lossyMerge = canUseRestored ? false : mapped.lossyMerge;

      const { rySerialized, residualQuat, projectionAngleRad, nearVerticalHeading } =
        projectCamOrientationToKittiYaw(cuboid.rotation, decimals);

      // Geometric center -> bottom-center of upright KITTI box (+Y down): y_bottom = y_center + h/2
      const x = roundNumber(cuboid.center[0], decimals);
      const yBottom = roundNumber(cuboid.center[1] + cuboid.dimensions.height / 2, decimals);
      const z = roundNumber(cuboid.center[2], decimals);
      const h = roundNumber(cuboid.dimensions.height, decimals);
      const w = roundNumber(cuboid.dimensions.width, decimals);
      const l = roundNumber(cuboid.dimensions.length, decimals);

      // Missing 2D / occlusion / truncation policy: use KITTI unknown sentinel (-1) rather than fabricating measurements
      const truncated = typeof cuboid.attributes?.truncated === 'number' ? cuboid.attributes.truncated : -1;
      const occluded = typeof cuboid.attributes?.occluded === 'number' ? cuboid.attributes.occluded : -1;
      const alpha =
        typeof cuboid.attributes?.alpha === 'number'
          ? roundNumber(cuboid.attributes.alpha, decimals)
          : roundNumber(rySerialized - Math.atan2(cuboid.center[0], cuboid.center[2]), decimals);

      const line = [
        frame.frameIndex,
        trackId,
        targetLabel,
        truncated,
        occluded,
        alpha.toFixed(decimals),
        '-1.00',
        '-1.00',
        '-1.00',
        '-1.00',
        h.toFixed(decimals),
        w.toFixed(decimals),
        l.toFixed(decimals),
        x.toFixed(decimals),
        yBottom.toFixed(decimals),
        z.toFixed(decimals),
        rySerialized.toFixed(decimals),
      ].join(' ');

      lines.push(line);
      recordMeta.push({
        recordKey: cuboid.recordKey,
        frameId: `frame_${String(frame.frameIndex).padStart(6, '0')}`,
        targetIndex: idx,
        targetTrackId: trackId,
        residualQuat,
        projectionAngleRad,
        nearVerticalHeading,
        lossyClassMerge: lossyMerge,
      });
    });
  });

  return {
    text: lines.join('\n') + '\n',
    recordMeta,
  };
}
