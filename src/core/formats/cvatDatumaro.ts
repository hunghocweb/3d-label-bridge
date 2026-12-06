import { fromCanonicalClass, toCanonicalClass } from '../classMapping';
import {
  eulerXYZToQuat,
  normalizeQuat,
  quatToEulerXYZ,
  roundNumber,
} from '../math3d';
import {
  CanonicalCuboid,
  CanonicalFrame,
  CanonicalScene,
  DiagnosticIssue,
  TransformSE3,
} from '../types';

export interface DatumaroAnnotation {
  id: number | string;
  type: 'cuboid_3d';
  label_id: number;
  position: [number, number, number];
  rotation: [number, number, number]; // Euler XYZ in radians
  scale: [number, number, number]; // [length, width, height] in LiDAR frame
  attributes?: Record<string, string | number | boolean>;
}

export interface DatumaroItem {
  id: string;
  attr?: {
    frame?: number;
    scene_id?: string;
    timestamp?: number;
    ego_pose?: TransformSE3;
    lidar_calibration?: TransformSE3;
    camera_calibration?: TransformSE3;
  };
  annotations: DatumaroAnnotation[];
}

export interface DatumaroDataset {
  info?: Record<string, unknown>;
  categories: {
    label: {
      labels: { name: string }[];
    };
  };
  items: DatumaroItem[];
}

export function readCvatDatumaro(
  rawText: string,
  externalCalib?: {
    egoPose?: TransformSE3;
    lidarCalibration?: TransformSE3;
    cameraCalibration?: TransformSE3;
  }
): { scene?: CanonicalScene; errors: DiagnosticIssue[]; warnings: DiagnosticIssue[] } {
  const errors: DiagnosticIssue[] = [];
  const warnings: DiagnosticIssue[] = [];

  let parsed: DatumaroDataset;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    errors.push({ code: 'INVALID_JSON', message: 'Không thể phân tích JSON CVAT Datumaro 3D.' });
    return { errors, warnings };
  }

  if (!parsed || !Array.isArray(parsed.items) || !parsed.categories?.label?.labels) {
    errors.push({
      code: 'INVALID_SCHEMA',
      message: 'Thiếu trường bắt buộc categories.label.labels hoặc items trong CVAT Datumaro 3D.',
    });
    return { errors, warnings };
  }

  const labelNames = parsed.categories.label.labels.map((l) => l.name);
  const frames: CanonicalFrame[] = [];
  let sceneId = 'cvat_scene_001';

  parsed.items.forEach((item, idx) => {
    const frameIndex = typeof item.attr?.frame === 'number' ? item.attr.frame : idx;
    if (item.attr?.scene_id) sceneId = String(item.attr.scene_id);
    const frameId = item.id || `frame_${String(frameIndex).padStart(4, '0')}`;

    const seenTrackIds = new Set<string>();
    const cuboids: CanonicalCuboid[] = [];

    (item.annotations || []).forEach((ann, annIdx) => {
      if (ann.type !== 'cuboid_3d') {
        warnings.push({
          code: 'SKIPPED_NON_CUBOID',
          message: `Bỏ qua annotation không phải cuboid_3d (${String(ann.type)}).`,
          sceneId,
          frameId,
        });
        return;
      }

      if (
        !Array.isArray(ann.position) ||
        ann.position.length !== 3 ||
        !Array.isArray(ann.rotation) ||
        ann.rotation.length !== 3 ||
        !Array.isArray(ann.scale) ||
        ann.scale.length !== 3
      ) {
        errors.push({
          code: 'MALFORMED_CUBOID',
          message: `Annotation #${annIdx} thiếu position/rotation/scale hợp lệ.`,
          sceneId,
          frameId,
        });
        return;
      }

      const rawLabel = labelNames[ann.label_id] ?? 'other';
      const { canonical, exactKnown } = toCanonicalClass(rawLabel);
      if (!exactKnown) {
        warnings.push({
          code: 'UNKNOWN_CLASS',
          message: `Lớp nguồn "${rawLabel}" không có trong bảng ánh xạ chuẩn, quy về "other".`,
          sceneId,
          frameId,
        });
      }

      const trackVal = ann.attributes?.track_id;
      const hasTrack = trackVal !== undefined && trackVal !== null && trackVal !== '';
      const objectValue = hasTrack ? (trackVal as string | number) : ann.id;
      const valueType: 'string' | 'number' = typeof objectValue === 'number' ? 'number' : 'string';
      const idKey = `${valueType}:${String(objectValue)}`;

      if (seenTrackIds.has(idKey)) {
        errors.push({
          code: 'DUPLICATE_OBJECT_ID',
          message: `Trùng ID vật thể "${String(objectValue)}" trong cùng frame "${frameId}".`,
          sceneId,
          frameId,
          objectId: String(objectValue),
        });
        return;
      }
      seenTrackIds.add(idKey);

      const q = normalizeQuat(eulerXYZToQuat(ann.rotation[0], ann.rotation[1], ann.rotation[2]));
      const annIdType: 'string' | 'number' = typeof ann.id === 'number' ? 'number' : 'string';

      cuboids.push({
        recordKey: `${sceneId}::${frameId}::${annIdx}`,
        objectId: {
          value: objectValue,
          valueType,
          sourceField: hasTrack ? 'attributes.track_id' : 'id',
        },
        annotationId: {
          value: ann.id,
          valueType: annIdType,
          sourceField: 'id',
        },
        label: canonical,
        sourceLabel: rawLabel,
        center: [ann.position[0], ann.position[1], ann.position[2]],
        dimensions: {
          length: ann.scale[0],
          width: ann.scale[1],
          height: ann.scale[2],
        },
        rotation: q,
        coordinateFrame: 'lidar',
        attributes: ann.attributes ? { ...ann.attributes } : undefined,
      });
    });

    frames.push({
      frameId,
      frameIndex,
      timestamp: item.attr?.timestamp,
      egoPose: item.attr?.ego_pose ?? externalCalib?.egoPose,
      lidarCalibration: item.attr?.lidar_calibration ?? externalCalib?.lidarCalibration,
      cameraCalibration: item.attr?.camera_calibration ?? externalCalib?.cameraCalibration,
      cuboids,
    });
  });

  if (errors.length > 0) {
    return { errors, warnings };
  }

  return {
    scene: {
      sceneId,
      sourceFormat: 'cvat_datumaro',
      coordinateFrame: 'lidar',
      calibrationSource:
        frames.some((f) => f.egoPose && f.lidarCalibration) ? 'user_provided' : 'user_provided',
      frames: frames.sort((a, b) => a.frameIndex - b.frameIndex),
    },
    errors,
    warnings,
  };
}

export function writeCvatDatumaro(
  irInLidar: CanonicalScene,
  decimals = 6,
  preserveOriginalLabels?: Map<string, string>
): { dataset: DatumaroDataset; text: string } {
  const labelSet: string[] = [];
  const labelToId = new Map<string, number>();

  const getLabelId = (name: string): number => {
    const existing = labelToId.get(name);
    if (existing !== undefined) return existing;
    const id = labelSet.length;
    labelSet.push(name);
    labelToId.set(name, id);
    return id;
  };

  let nextNumericAnnId = 1;
  const items: DatumaroItem[] = irInLidar.frames.map((frame) => {
    const annotations: DatumaroAnnotation[] = frame.cuboids.map((cuboid, idx) => {
      const restoredClass = preserveOriginalLabels?.get(cuboid.recordKey);
      const targetLabel = restoredClass ?? fromCanonicalClass(cuboid.label, 'cvat_datumaro').targetLabel;
      const labelId = getLabelId(targetLabel);
      const [rx, ry, rz] = quatToEulerXYZ(cuboid.rotation);

      const annId =
        cuboid.annotationId !== undefined && typeof cuboid.annotationId.value === 'number'
          ? cuboid.annotationId.value
          : cuboid.annotationId !== undefined && /^\d+$/.test(String(cuboid.annotationId.value))
            ? Number(cuboid.annotationId.value)
            : nextNumericAnnId++;

      const trackAttr: string | number = cuboid.objectId.value;
      const attrs: Record<string, string | number | boolean> = {
        ...(cuboid.attributes ?? {}),
        track_id: trackAttr,
        keyframe: true,
      };
      if (idx >= 0 && cuboid.annotationId) {
        attrs.source_annotation_id = String(cuboid.annotationId.value);
      }

      return {
        id: annId,
        type: 'cuboid_3d',
        label_id: labelId,
        position: [
          roundNumber(cuboid.center[0], decimals),
          roundNumber(cuboid.center[1], decimals),
          roundNumber(cuboid.center[2], decimals),
        ],
        rotation: [
          roundNumber(rx, decimals),
          roundNumber(ry, decimals),
          roundNumber(rz, decimals),
        ],
        scale: [
          roundNumber(cuboid.dimensions.length, decimals),
          roundNumber(cuboid.dimensions.width, decimals),
          roundNumber(cuboid.dimensions.height, decimals),
        ],
        attributes: attrs,
      };
    });

    return {
      id: frame.frameId,
      attr: {
        frame: frame.frameIndex,
        scene_id: irInLidar.sceneId,
        ...(frame.timestamp !== undefined ? { timestamp: frame.timestamp } : {}),
        ...(frame.egoPose ? { ego_pose: frame.egoPose } : {}),
        ...(frame.lidarCalibration ? { lidar_calibration: frame.lidarCalibration } : {}),
        ...(frame.cameraCalibration ? { camera_calibration: frame.cameraCalibration } : {}),
      },
      annotations,
    };
  });

  const dataset: DatumaroDataset = {
    info: {
      format: 'datumaro_3d_cvat',
      coordinate_system: 'lidar_x_forward_y_left_z_up',
    },
    categories: {
      label: {
        labels: labelSet.map((name) => ({ name })),
      },
    },
    items,
  };

  return {
    dataset,
    text: JSON.stringify(dataset, null, 2),
  };
}

export interface CvatUploadPackage {
  labelsRawJson: string;
  datumaroDefaultJson: string;
  totalFrames: number;
  includedFrames: number;
  frameSpecs: {
    frameIndex: number;
    pcdFilename: string;
    sourceLidarPath?: string;
    sourceCameraPath?: string;
    cameraSources?: { channel: string; path: string }[];
  }[];
}

/**
 * Generates ready-to-upload payloads for real CVAT (app.cvat.ai):
 * - labelsRawJson: [{"name": "...", "type": "any", "attributes": []}, ...] for Task creation -> Labels -> Raw
 * - datumaroDefaultJson: annotations/default.json inside ZIP for Upload annotations -> Datumaro 3D 1.0
 */
export function buildCvatUploadPackage(
  cvatJsonText: string,
  targetFrames: {
    frameIndex: number;
    lidarFilename?: string;
    cameraFilename?: string;
    cameraViews?: { channel: string; filename?: string }[];
  }[],
  maxFrames?: number
): CvatUploadPackage {
  const parsed = JSON.parse(cvatJsonText) as DatumaroDataset;
  const allItems = parsed.items ?? [];
  const limit =
    maxFrames && maxFrames > 0 ? Math.min(maxFrames, allItems.length) : allItems.length;
  const slicedItems = allItems.slice(0, limit);

  const labelNames = (parsed.categories?.label?.labels ?? []).map((l) => l.name);
  const labelsRaw = labelNames.map((name) => ({
    name,
    type: 'any',
    attributes: [] as unknown[],
  }));

  // CVAT expects integer track_id values when building tracks; map string instance tokens deterministically
  const trackTokenToInt = new Map<string, number>();
  let nextTrackInt = 1;
  const resolveCvatTrackId = (rawTrack: string | number | boolean | undefined): number | undefined => {
    if (rawTrack === undefined || rawTrack === null || rawTrack === '' || typeof rawTrack === 'boolean') {
      return undefined;
    }
    if (typeof rawTrack === 'number' && Number.isInteger(rawTrack) && rawTrack >= 0) {
      return rawTrack;
    }
    const key = String(rawTrack);
    const existing = trackTokenToInt.get(key);
    if (existing !== undefined) return existing;
    const assigned = nextTrackInt++;
    trackTokenToInt.set(key, assigned);
    return assigned;
  };

  const frameSpecs: CvatUploadPackage['frameSpecs'] = [];
  const cvatItems = slicedItems.map((item, idx) => {
    const stem = String(idx).padStart(6, '0');
    const pcdFilename = `${stem}.pcd`;
    const frameMeta = targetFrames[idx];
    const cameraSources = (frameMeta?.cameraViews ?? [])
      .filter((cv): cv is { channel: string; filename: string } => Boolean(cv.filename))
      .map((cv) => ({ channel: cv.channel, path: cv.filename }));
    if (cameraSources.length === 0 && frameMeta?.cameraFilename) {
      cameraSources.push({ channel: 'CAM_FRONT', path: frameMeta.cameraFilename });
    }

    frameSpecs.push({
      frameIndex: frameMeta?.frameIndex ?? idx,
      pcdFilename,
      sourceLidarPath: frameMeta?.lidarFilename,
      sourceCameraPath: frameMeta?.cameraFilename,
      cameraSources,
    });

    return {
      id: stem,
      point_cloud: {
        path: cameraSources.length > 0 ? `pointcloud/${pcdFilename}` : pcdFilename,
      },
      annotations: (item.annotations ?? []).map((ann, annIdx) => {
        const cvatTrackId = resolveCvatTrackId(ann.attributes?.track_id);
        return {
          id: typeof ann.id === 'number' && Number.isInteger(ann.id) && ann.id >= 0 ? ann.id : annIdx,
          type: 'cuboid_3d',
          label_id: ann.label_id,
          group: 0,
          attributes: {
            ...(cvatTrackId !== undefined ? { track_id: cvatTrackId } : {}),
            occluded: false,
          },
          position: ann.position,
          rotation: ann.rotation,
          scale: ann.scale,
        };
      }),
    };
  });

  const datumaroDefault = {
    info: {},
    categories: {
      label: {
        labels: labelNames.map((name) => ({
          name,
          parent: '',
          attributes: [] as string[],
        })),
        attributes: ['occluded'],
      },
    },
    items: cvatItems,
  };

  return {
    labelsRawJson: JSON.stringify(labelsRaw),
    datumaroDefaultJson: JSON.stringify(datumaroDefault, null, 2),
    totalFrames: allItems.length,
    includedFrames: slicedItems.length,
    frameSpecs,
  };
}

