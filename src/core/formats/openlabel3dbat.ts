import { fromCanonicalClass, toCanonicalClass } from '../classMapping';
import { normalizeQuat, roundNumber } from '../math3d';
import {
  CanonicalCuboid,
  CanonicalFrame,
  CanonicalScene,
  DiagnosticIssue,
  QuatWXYZ,
  TransformSE3,
} from '../types';

export interface OpenLabelCuboid {
  name: string;
  /** [x, y, z, qx, qy, qz, qw, length, width, height] */
  val: [number, number, number, number, number, number, number, number, number, number];
  attributes?: {
    text?: { name: string; val: string }[];
    num?: { name: string; val: number }[];
    boolean?: { name: string; val: boolean }[];
  };
}

export interface OpenLabelFrameObject {
  object_data: {
    cuboid?: OpenLabelCuboid[];
  };
}

export interface OpenLabelDataset {
  openlabel: {
    metadata: {
      schema_version: string;
      scene_id?: string;
    };
    coordinate_systems?: Record<
      string,
      {
        type: string;
        parent?: string;
        pose_wrt_parent?: {
          translation: [number, number, number];
          quaternion: [number, number, number, number]; // [qx, qy, qz, qw]
        };
      }
    >;
    objects?: Record<
      string,
      {
        name: string;
        type: string;
      }
    >;
    frames: Record<
      string,
      {
        frame_properties?: {
          timestamp?: number;
          ego_pose?: TransformSE3;
          lidar_calibration?: TransformSE3;
          camera_calibration?: TransformSE3;
        };
        objects: Record<string, OpenLabelFrameObject>;
      }
    >;
  };
}

export function readOpenLabel3dBat(
  rawText: string,
  externalCalib?: {
    egoPose?: TransformSE3;
    lidarCalibration?: TransformSE3;
    cameraCalibration?: TransformSE3;
  }
): { scene?: CanonicalScene; errors: DiagnosticIssue[]; warnings: DiagnosticIssue[] } {
  const errors: DiagnosticIssue[] = [];
  const warnings: DiagnosticIssue[] = [];

  let parsed: OpenLabelDataset;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    errors.push({ code: 'INVALID_JSON', message: 'Không thể phân tích JSON 3D-BAT OpenLABEL.' });
    return { errors, warnings };
  }

  const root = parsed?.openlabel;
  if (!root || !root.frames || typeof root.frames !== 'object') {
    errors.push({
      code: 'INVALID_SCHEMA',
      message: 'Thiếu trường bắt buộc openlabel.frames trong tệp 3D-BAT OpenLABEL.',
    });
    return { errors, warnings };
  }

  const sceneId = root.metadata?.scene_id ?? '3dbat_scene_001';
  const frames: CanonicalFrame[] = [];

  const frameEntries = Object.entries(root.frames).sort((a, b) => Number(a[0]) - Number(b[0]));

  frameEntries.forEach(([frameKey, frameData], idx) => {
    const frameIndex = Number.isFinite(Number(frameKey)) ? Number(frameKey) : idx;
    const frameId = frameKey;
    const cuboids: CanonicalCuboid[] = [];
    const seenIds = new Set<string>();

    Object.entries(frameData.objects || {}).forEach(([objId, objEntry], objIdx) => {
      const cuboidList = objEntry.object_data?.cuboid;
      if (!Array.isArray(cuboidList) || cuboidList.length === 0) return;

      const c = cuboidList[0];
      if (!Array.isArray(c.val) || c.val.length < 10) {
        errors.push({
          code: 'MALFORMED_CUBOID',
          message: `Cuboid của đối tượng "${objId}" tại frame ${frameId} không đủ 10 phần tử OpenLABEL.`,
          sceneId,
          frameId,
          objectId: objId,
        });
        return;
      }

      if (seenIds.has(objId)) {
        errors.push({
          code: 'DUPLICATE_OBJECT_ID',
          message: `Trùng object ID "${objId}" trong frame ${frameId}.`,
          sceneId,
          frameId,
          objectId: objId,
        });
        return;
      }
      seenIds.add(objId);

      const rawLabel = root.objects?.[objId]?.type ?? c.name ?? 'OTHER';
      const { canonical, exactKnown } = toCanonicalClass(rawLabel);
      if (!exactKnown) {
        warnings.push({
          code: 'UNKNOWN_CLASS',
          message: `Lớp "${rawLabel}" không có trong bảng chuẩn, quy về "other".`,
          sceneId,
          frameId,
          objectId: objId,
        });
      }

      // OpenLABEL quaternion order is [qx, qy, qz, qw] -> Canonical [qw, qx, qy, qz]
      const [x, y, z, qx, qy, qz, qw, l, w, h] = c.val;
      const qCanonical: QuatWXYZ = normalizeQuat([qw, qx, qy, qz]);

      const attrs: Record<string, string | number | boolean> = {};
      c.attributes?.text?.forEach((t) => {
        attrs[t.name] = t.val;
      });
      c.attributes?.num?.forEach((n) => {
        attrs[n.name] = n.val;
      });
      c.attributes?.boolean?.forEach((b) => {
        attrs[b.name] = b.val;
      });

      const rawAnnotId = attrs.annotation_id;
      const hasAnnotId = rawAnnotId !== undefined && rawAnnotId !== '';

      cuboids.push({
        recordKey: `${sceneId}::${frameId}::${objIdx}`,
        objectId: {
          value: objId,
          valueType: 'string',
          sourceField: 'openlabel.frames.objects.<key>',
        },
        annotationId: hasAnnotId
          ? {
              value: rawAnnotId as string | number,
              valueType: typeof rawAnnotId === 'number' ? 'number' : 'string',
              sourceField: 'cuboid.attributes.annotation_id',
            }
          : {
              value: `${frameId}_${objId}`,
              valueType: 'string',
              sourceField: 'frame_object_composite',
              synthetic: true,
            },
        label: canonical,
        sourceLabel: rawLabel,
        center: [x, y, z],
        dimensions: {
          length: l,
          width: w,
          height: h,
        },
        rotation: qCanonical,
        coordinateFrame: 'lidar',
        attributes: Object.keys(attrs).length > 0 ? attrs : undefined,
      });
    });

    frames.push({
      frameId,
      frameIndex,
      timestamp: frameData.frame_properties?.timestamp,
      egoPose: frameData.frame_properties?.ego_pose ?? externalCalib?.egoPose,
      lidarCalibration: frameData.frame_properties?.lidar_calibration ?? externalCalib?.lidarCalibration,
      cameraCalibration: frameData.frame_properties?.camera_calibration ?? externalCalib?.cameraCalibration,
      cuboids,
    });
  });

  if (errors.length > 0) {
    return { errors, warnings };
  }

  return {
    scene: {
      sceneId,
      sourceFormat: '3dbat_openlabel',
      coordinateFrame: 'lidar',
      calibrationSource: 'user_provided',
      frames,
    },
    errors,
    warnings,
  };
}

export function writeOpenLabel3dBat(
  irInLidar: CanonicalScene,
  decimals = 6,
  preserveOriginalLabels?: Map<string, string>
): { dataset: OpenLabelDataset; text: string } {
  const objectsDict: Record<string, { name: string; type: string }> = {};
  const framesDict: OpenLabelDataset['openlabel']['frames'] = {};

  irInLidar.frames.forEach((frame) => {
    const frameKey = String(frame.frameIndex);
    const frameObjects: Record<string, OpenLabelFrameObject> = {};

    frame.cuboids.forEach((cuboid) => {
      const objKey = String(cuboid.objectId.value);
      const restoredLabel = preserveOriginalLabels?.get(cuboid.recordKey);
      const targetType = restoredLabel ?? fromCanonicalClass(cuboid.label, '3dbat_openlabel').targetLabel;

      if (!objectsDict[objKey]) {
        objectsDict[objKey] = {
          name: `${targetType}_${objKey}`,
          type: targetType,
        };
      }

      const [qw, qx, qy, qz] = normalizeQuat(cuboid.rotation);

      const textAttrs: { name: string; val: string }[] = [];
      if (cuboid.annotationId && !cuboid.annotationId.synthetic) {
        textAttrs.push({
          name: 'annotation_id',
          val: String(cuboid.annotationId.value),
        });
      }

      frameObjects[objKey] = {
        object_data: {
          cuboid: [
            {
              name: 'bbox3d',
              val: [
                roundNumber(cuboid.center[0], decimals),
                roundNumber(cuboid.center[1], decimals),
                roundNumber(cuboid.center[2], decimals),
                roundNumber(qx, decimals),
                roundNumber(qy, decimals),
                roundNumber(qz, decimals),
                roundNumber(qw, decimals),
                roundNumber(cuboid.dimensions.length, decimals),
                roundNumber(cuboid.dimensions.width, decimals),
                roundNumber(cuboid.dimensions.height, decimals),
              ],
              ...(textAttrs.length > 0 ? { attributes: { text: textAttrs } } : {}),
            },
          ],
        },
      };
    });

    framesDict[frameKey] = {
      frame_properties: {
        ...(frame.timestamp !== undefined ? { timestamp: frame.timestamp } : {}),
        ...(frame.egoPose ? { ego_pose: frame.egoPose } : {}),
        ...(frame.lidarCalibration ? { lidar_calibration: frame.lidarCalibration } : {}),
        ...(frame.cameraCalibration ? { camera_calibration: frame.cameraCalibration } : {}),
      },
      objects: frameObjects,
    };
  });

  const dataset: OpenLabelDataset = {
    openlabel: {
      metadata: {
        schema_version: '1.0.0',
        scene_id: irInLidar.sceneId,
      },
      coordinate_systems: {
        lidar_top: {
          type: 'sensor_cs',
          parent: 'ego',
        },
      },
      objects: objectsDict,
      frames: framesDict,
    },
  };

  return {
    dataset,
    text: JSON.stringify(dataset, null, 2),
  };
}

export interface ThreeDBatUploadPackage {
  sceneName: string;
  openlabelJson: string;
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
 * Generates a ready-to-drop dataset package for 3D-BAT (walzimmer/3d-bat):
 * - openlabelJson: OpenLABEL 1.0 JSON matching the sliced frame indices (0, 1, ...)
 * - frameSpecs: ASCII .pcd + 6-camera frame source paths under input/nuscenes/<sceneName>/
 */
export function build3dBatUploadPackage(
  openLabelJsonText: string,
  targetFrames: {
    frameIndex: number;
    lidarFilename?: string;
    cameraFilename?: string;
    cameraViews?: { channel: string; filename?: string }[];
  }[],
  maxFrames?: number
): ThreeDBatUploadPackage {
  const parsed = JSON.parse(openLabelJsonText) as OpenLabelDataset;
  const root = parsed.openlabel;
  const rawSceneName = (root.metadata?.scene_id ?? 'scene_001')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 48);
  const sceneName = rawSceneName || 'scene_001';

  const frameEntries = Object.entries(root.frames ?? {}).sort(
    (a, b) => Number(a[0]) - Number(b[0])
  );
  const limit =
    maxFrames && maxFrames > 0 ? Math.min(maxFrames, frameEntries.length) : frameEntries.length;
  const slicedEntries = frameEntries.slice(0, limit);

  const slicedFrames: OpenLabelDataset['openlabel']['frames'] = {};
  const usedObjectKeys = new Set<string>();
  const frameSpecs: ThreeDBatUploadPackage['frameSpecs'] = [];

  slicedEntries.forEach(([, frameData], idx) => {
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

    Object.keys(frameData.objects ?? {}).forEach((objKey) => usedObjectKeys.add(objKey));
    slicedFrames[String(idx)] = frameData;
  });

  const slicedObjects: Record<string, { name: string; type: string }> = {};
  for (const objKey of usedObjectKeys) {
    if (root.objects?.[objKey]) {
      slicedObjects[objKey] = root.objects[objKey];
    }
  }

  const slicedDataset: OpenLabelDataset = {
    openlabel: {
      ...root,
      objects: slicedObjects,
      frames: slicedFrames,
    },
  };

  return {
    sceneName,
    openlabelJson: JSON.stringify(slicedDataset, null, 2),
    totalFrames: frameEntries.length,
    includedFrames: slicedEntries.length,
    frameSpecs,
  };
}

