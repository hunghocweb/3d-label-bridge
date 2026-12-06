import { fromCanonicalClass, toCanonicalClass } from '../classMapping';
import {
  composeSE3,
  invertSE3,
  normalizeQuat,
  quatMul,
  roundNumber,
  transformPointSE3,
} from '../math3d';
import {
  CanonicalCuboid,
  CanonicalFrame,
  CanonicalScene,
  DiagnosticIssue,
  QuatWXYZ,
  TransformSE3,
} from '../types';

export interface NuScenesBundle {
  scene: {
    token: string;
    name: string;
    first_sample_token: string;
    nbr_samples: number;
  };
  samples: {
    token: string;
    timestamp: number;
    scene_token: string;
    prev: string;
    next: string;
  }[];
  ego_poses: {
    token: string;
    timestamp: number;
    translation: [number, number, number];
    rotation: [number, number, number, number]; // [w, x, y, z]
  }[];
  calibrated_sensors: {
    token: string;
    channel: string;
    translation: [number, number, number];
    rotation: [number, number, number, number]; // [w, x, y, z]
    camera_intrinsic?: number[][];
  }[];
  sample_data: {
    token: string;
    sample_token: string;
    ego_pose_token: string;
    calibrated_sensor_token: string;
    channel: string;
    filename?: string;
    timestamp: number;
  }[];
  categories: {
    token: string;
    name: string;
  }[];
  instances: {
    token: string;
    category_token: string;
  }[];
  sample_annotations: {
    token: string;
    sample_token: string;
    instance_token: string;
    translation: [number, number, number];
    /** nuScenes size order: [width, length, height] */
    size: [number, number, number];
    /** nuScenes rotation: [w, x, y, z] in global frame */
    rotation: [number, number, number, number];
    num_lidar_pts?: number;
    num_radar_pts?: number;
    velocity?: [number, number, number];
  }[];
}

export function readNuScenes(rawText: string): {
  scene?: CanonicalScene;
  errors: DiagnosticIssue[];
  warnings: DiagnosticIssue[];
} {
  const errors: DiagnosticIssue[] = [];
  const warnings: DiagnosticIssue[] = [];

  let bundle: NuScenesBundle;
  try {
    bundle = JSON.parse(rawText);
  } catch {
    errors.push({ code: 'INVALID_JSON', message: 'Không thể phân tích JSON gói dữ liệu nuScenes.' });
    return { errors, warnings };
  }

  if (
    !bundle?.scene ||
    !Array.isArray(bundle.samples) ||
    !Array.isArray(bundle.sample_annotations) ||
    !Array.isArray(bundle.ego_poses) ||
    !Array.isArray(bundle.calibrated_sensors) ||
    !Array.isArray(bundle.sample_data)
  ) {
    errors.push({
      code: 'INVALID_SCHEMA',
      message:
        'Thiếu bảng nuScenes bắt buộc (scene, samples, sample_data, ego_poses, calibrated_sensors, sample_annotations).',
    });
    return { errors, warnings };
  }

  const sceneId = bundle.scene.name || bundle.scene.token;
  const egoPoseByToken = new Map(bundle.ego_poses.map((e) => [e.token, e]));
  const calibByToken = new Map(bundle.calibrated_sensors.map((c) => [c.token, c]));
  const catByToken = new Map((bundle.categories || []).map((c) => [c.token, c.name]));
  const instByToken = new Map((bundle.instances || []).map((i) => [i.token, i]));

  const sortedSamples = [...bundle.samples].sort((a, b) => a.timestamp - b.timestamp);
  const frames: CanonicalFrame[] = [];

  sortedSamples.forEach((sample, idx) => {
    const lidarSd = bundle.sample_data.find(
      (sd) => sd.sample_token === sample.token && sd.channel === 'LIDAR_TOP'
    );
    const camSd = bundle.sample_data.find(
      (sd) => sd.sample_token === sample.token && sd.channel === 'CAM_FRONT'
    );

    if (!lidarSd) {
      errors.push({
        code: 'MISSING_SAMPLE_DATA',
        message: `Sample "${sample.token}" thiếu sample_data LIDAR_TOP.`,
        sceneId,
        frameId: sample.token,
      });
      return;
    }

    const egoRaw = egoPoseByToken.get(lidarSd.ego_pose_token);
    const lidarCalibRaw = calibByToken.get(lidarSd.calibrated_sensor_token);
    const camCalibRaw = camSd ? calibByToken.get(camSd.calibrated_sensor_token) : undefined;
    const camEgoRaw = camSd ? egoPoseByToken.get(camSd.ego_pose_token) : undefined;

    if (!egoRaw || !lidarCalibRaw) {
      errors.push({
        code: 'MISSING_CALIBRATION_OR_POSE',
        message: `Thiếu ego_pose hoặc calibrated_sensor cho sample "${sample.token}". Không tự giả định biến đổi đơn vị.`,
        sceneId,
        frameId: sample.token,
      });
      return;
    }

    if (camSd && !camEgoRaw) {
      errors.push({
        code: 'MISSING_CALIBRATION_OR_POSE',
        message: `Thiếu ego_pose cho CAM_FRONT tại sample "${sample.token}". Không tự giả định cùng thời điểm với LiDAR.`,
        sceneId,
        frameId: sample.token,
      });
      return;
    }

    const egoPose: TransformSE3 = {
      translation: egoRaw.translation,
      rotation: normalizeQuat(egoRaw.rotation),
    };
    const cameraEgoPose: TransformSE3 | undefined = camEgoRaw
      ? {
          translation: camEgoRaw.translation,
          rotation: normalizeQuat(camEgoRaw.rotation),
        }
      : undefined;
    const lidarCalibration: TransformSE3 = {
      translation: lidarCalibRaw.translation,
      rotation: normalizeQuat(lidarCalibRaw.rotation),
    };
    const cameraCalibration: TransformSE3 | undefined = camCalibRaw
      ? {
          translation: camCalibRaw.translation,
          rotation: normalizeQuat(camCalibRaw.rotation),
        }
      : undefined;

    const anns = bundle.sample_annotations.filter((a) => a.sample_token === sample.token);
    const seenInstances = new Set<string>();
    const cuboids: CanonicalCuboid[] = [];

    anns.forEach((ann, annIdx) => {
      if (seenInstances.has(ann.instance_token)) {
        errors.push({
          code: 'DUPLICATE_INSTANCE_TOKEN',
          message: `Trùng instance_token "${ann.instance_token}" trong sample "${sample.token}".`,
          sceneId,
          frameId: sample.token,
          objectId: ann.instance_token,
        });
        return;
      }
      seenInstances.add(ann.instance_token);

      const inst = instByToken.get(ann.instance_token);
      const rawLabel = (inst ? catByToken.get(inst.category_token) : undefined) ?? 'vehicle.car';
      const { canonical, exactKnown } = toCanonicalClass(rawLabel);
      if (!exactKnown) {
        warnings.push({
          code: 'UNKNOWN_CLASS',
          message: `Category "${rawLabel}" chưa có trong bảng chuẩn, quy về "other".`,
          sceneId,
          frameId: sample.token,
          objectId: ann.instance_token,
        });
      }

      // nuScenes size is [width, length, height]
      const [width, length, height] = ann.size;
      cuboids.push({
        recordKey: `${sceneId}::${sample.token}::${annIdx}`,
        objectId: {
          value: ann.instance_token,
          valueType: 'string',
          sourceField: 'sample_annotation.instance_token',
        },
        annotationId: {
          value: ann.token,
          valueType: 'string',
          sourceField: 'sample_annotation.token',
        },
        label: canonical,
        sourceLabel: rawLabel,
        center: [ann.translation[0], ann.translation[1], ann.translation[2]],
        dimensions: {
          length,
          width,
          height,
        },
        rotation: normalizeQuat(ann.rotation),
        coordinateFrame: 'global',
        velocity: ann.velocity,
        attributes: {
          ...(ann.num_lidar_pts !== undefined ? { num_lidar_pts: ann.num_lidar_pts } : {}),
          ...(ann.num_radar_pts !== undefined ? { num_radar_pts: ann.num_radar_pts } : {}),
        },
      });
    });

    const cameraViews = bundle.sample_data
      .filter((sd) => sd.sample_token === sample.token && sd.channel.startsWith('CAM_'))
      .map((sd) => {
        const cCalib = calibByToken.get(sd.calibrated_sensor_token);
        if (!cCalib) return null;
        const cEgo = egoPoseByToken.get(sd.ego_pose_token);
        return {
          channel: sd.channel,
          ...(sd.filename ? { filename: sd.filename } : {}),
          ...(cEgo
            ? {
                egoPose: {
                  translation: cEgo.translation,
                  rotation: normalizeQuat(cEgo.rotation),
                },
              }
            : {}),
          calibration: {
            translation: cCalib.translation,
            rotation: normalizeQuat(cCalib.rotation),
          },
          ...(cCalib.camera_intrinsic ? { intrinsic: cCalib.camera_intrinsic } : {}),
        };
      })
      .filter((v): v is NonNullable<typeof v> => v !== null);

    frames.push({
      frameId: sample.token,
      frameIndex: idx,
      timestamp: sample.timestamp,
      egoPose,
      ...(cameraEgoPose ? { cameraEgoPose } : {}),
      lidarCalibration,
      cameraCalibration,
      ...(lidarSd.filename ? { lidarFilename: lidarSd.filename } : {}),
      ...(camSd?.filename ? { cameraFilename: camSd.filename } : {}),
      ...(camCalibRaw?.camera_intrinsic ? { cameraIntrinsic: camCalibRaw.camera_intrinsic } : {}),
      ...(cameraViews.length > 0 ? { cameraViews } : {}),
      cuboids,
    });
  });

  if (errors.length > 0) {
    return { errors, warnings };
  }

  return {
    scene: {
      sceneId,
      sourceFormat: 'nuscenes',
      coordinateFrame: 'global',
      calibrationSource: 'real_nuscenes',
      frames,
    },
    errors,
    warnings,
  };
}

export function writeNuScenes(
  irInGlobal: CanonicalScene,
  decimals = 6,
  preserveOriginalLabels?: Map<string, string>
): { dataset: NuScenesBundle; text: string } {
  const sceneToken = `scene_${irInGlobal.sceneId.replace(/[^a-zA-Z0-9_]/g, '_')}`;
  const samples: NuScenesBundle['samples'] = [];
  const egoPoses: NuScenesBundle['ego_poses'] = [];
  const calibratedSensors: NuScenesBundle['calibrated_sensors'] = [];
  const sampleData: NuScenesBundle['sample_data'] = [];
  const categories: NuScenesBundle['categories'] = [];
  const instances: NuScenesBundle['instances'] = [];
  const sampleAnnotations: NuScenesBundle['sample_annotations'] = [];

  const catTokenByName = new Map<string, string>();
  const instTokenByObjKey = new Map<string, string>();

  const getCategoryToken = (name: string): string => {
    const existing = catTokenByName.get(name);
    if (existing) return existing;
    const tok = `cat_${String(catTokenByName.size + 1).padStart(4, '0')}`;
    catTokenByName.set(name, tok);
    categories.push({ token: tok, name });
    return tok;
  };

  let lidarCalibCounter = 1;
  let camCalibCounter = 1;
  let annFallbackCounter = 1;

  const calibDecimals = Math.max(decimals, 10);

  irInGlobal.frames.forEach((frame, idx) => {
    const sampleToken = frame.frameId || `sample_${String(idx).padStart(4, '0')}`;
    const timestamp = frame.timestamp ?? 1532402927647951 + idx * 500000;

    samples.push({
      token: sampleToken,
      timestamp,
      scene_token: sceneToken,
      prev: idx > 0 ? irInGlobal.frames[idx - 1].frameId : '',
      next: idx < irInGlobal.frames.length - 1 ? irInGlobal.frames[idx + 1].frameId : '',
    });

    const egoPose = frame.egoPose!;
    const egoPoseToken = `ego_pose_${idx}`;
    egoPoses.push({
      token: egoPoseToken,
      timestamp,
      translation: [
        roundNumber(egoPose.translation[0], calibDecimals),
        roundNumber(egoPose.translation[1], calibDecimals),
        roundNumber(egoPose.translation[2], calibDecimals),
      ],
      rotation: [
        roundNumber(egoPose.rotation[0], calibDecimals),
        roundNumber(egoPose.rotation[1], calibDecimals),
        roundNumber(egoPose.rotation[2], calibDecimals),
        roundNumber(egoPose.rotation[3], calibDecimals),
      ],
    });

    const lidarCalib = frame.lidarCalibration!;
    const lidarCalibToken = `calib_lidar_${lidarCalibCounter++}`;
    calibratedSensors.push({
      token: lidarCalibToken,
      channel: 'LIDAR_TOP',
      translation: [
        roundNumber(lidarCalib.translation[0], calibDecimals),
        roundNumber(lidarCalib.translation[1], calibDecimals),
        roundNumber(lidarCalib.translation[2], calibDecimals),
      ],
      rotation: [
        roundNumber(lidarCalib.rotation[0], calibDecimals),
        roundNumber(lidarCalib.rotation[1], calibDecimals),
        roundNumber(lidarCalib.rotation[2], calibDecimals),
        roundNumber(lidarCalib.rotation[3], calibDecimals),
      ],
    });

    sampleData.push({
      token: `sd_lidar_${idx}`,
      sample_token: sampleToken,
      ego_pose_token: egoPoseToken,
      calibrated_sensor_token: lidarCalibToken,
      channel: 'LIDAR_TOP',
      timestamp,
    });

    if (frame.cameraCalibration) {
      let camEgoPoseToken = egoPoseToken;
      if (frame.cameraEgoPose) {
        camEgoPoseToken = `ego_pose_cam_${idx}`;
        egoPoses.push({
          token: camEgoPoseToken,
          timestamp,
          translation: [
            roundNumber(frame.cameraEgoPose.translation[0], calibDecimals),
            roundNumber(frame.cameraEgoPose.translation[1], calibDecimals),
            roundNumber(frame.cameraEgoPose.translation[2], calibDecimals),
          ],
          rotation: [
            roundNumber(frame.cameraEgoPose.rotation[0], calibDecimals),
            roundNumber(frame.cameraEgoPose.rotation[1], calibDecimals),
            roundNumber(frame.cameraEgoPose.rotation[2], calibDecimals),
            roundNumber(frame.cameraEgoPose.rotation[3], calibDecimals),
          ],
        });
      }

      const camCalibToken = `calib_cam_${camCalibCounter++}`;
      calibratedSensors.push({
        token: camCalibToken,
        channel: 'CAM_FRONT',
        translation: [
          roundNumber(frame.cameraCalibration.translation[0], calibDecimals),
          roundNumber(frame.cameraCalibration.translation[1], calibDecimals),
          roundNumber(frame.cameraCalibration.translation[2], calibDecimals),
        ],
        rotation: [
          roundNumber(frame.cameraCalibration.rotation[0], calibDecimals),
          roundNumber(frame.cameraCalibration.rotation[1], calibDecimals),
          roundNumber(frame.cameraCalibration.rotation[2], calibDecimals),
          roundNumber(frame.cameraCalibration.rotation[3], calibDecimals),
        ],
      });
      sampleData.push({
        token: `sd_cam_${idx}`,
        sample_token: sampleToken,
        ego_pose_token: camEgoPoseToken,
        calibrated_sensor_token: camCalibToken,
        channel: 'CAM_FRONT',
        timestamp,
      });
    }

    frame.cuboids.forEach((cuboid) => {
      const restoredClass = preserveOriginalLabels?.get(cuboid.recordKey);
      const targetCategory = restoredClass ?? fromCanonicalClass(cuboid.label, 'nuscenes').targetLabel;
      const catToken = getCategoryToken(targetCategory);

      const objLookup = `${cuboid.objectId.valueType}:${String(cuboid.objectId.value)}`;
      let instToken = instTokenByObjKey.get(objLookup);
      if (!instToken) {
        instToken =
          cuboid.objectId.valueType === 'string' && String(cuboid.objectId.value).length > 0
            ? String(cuboid.objectId.value)
            : `inst_${String(cuboid.objectId.value)}`;
        instTokenByObjKey.set(objLookup, instToken);
        instances.push({
          token: instToken,
          category_token: catToken,
        });
      }

      const annToken =
        cuboid.annotationId && !cuboid.annotationId.synthetic
          ? String(cuboid.annotationId.value)
          : `ann_${String(annFallbackCounter++).padStart(6, '0')}`;

      const q = normalizeQuat(cuboid.rotation);

      sampleAnnotations.push({
        token: annToken,
        sample_token: sampleToken,
        instance_token: instToken,
        translation: [
          roundNumber(cuboid.center[0], decimals),
          roundNumber(cuboid.center[1], decimals),
          roundNumber(cuboid.center[2], decimals),
        ],
        // nuScenes size order: [width, length, height]
        size: [
          roundNumber(cuboid.dimensions.width, decimals),
          roundNumber(cuboid.dimensions.length, decimals),
          roundNumber(cuboid.dimensions.height, decimals),
        ],
        rotation: [
          roundNumber(q[0], decimals),
          roundNumber(q[1], decimals),
          roundNumber(q[2], decimals),
          roundNumber(q[3], decimals),
        ],
        ...(cuboid.velocity ? { velocity: cuboid.velocity } : {}),
      });
    });
  });

  const dataset: NuScenesBundle = {
    scene: {
      token: sceneToken,
      name: irInGlobal.sceneId,
      first_sample_token: samples[0]?.token ?? '',
      nbr_samples: samples.length,
    },
    samples,
    ego_poses: egoPoses,
    calibrated_sensors: calibratedSensors,
    sample_data: sampleData,
    categories,
    instances,
    sample_annotations: sampleAnnotations,
  };

  return {
    dataset,
    text: JSON.stringify(dataset, null, 2),
  };
}

/** Transform cuboid from global frame to lidar frame using egoPose and lidarCalibration */
export function globalToLidarCuboid(
  centerGlobal: [number, number, number],
  rotGlobal: QuatWXYZ,
  egoPose: TransformSE3,
  lidarCalib: TransformSE3
): { center: [number, number, number]; rotation: QuatWXYZ } {
  const lidarToGlobal = composeSE3(egoPose, lidarCalib);
  const globalToLidar = invertSE3(lidarToGlobal);
  return {
    center: transformPointSE3(globalToLidar, centerGlobal),
    rotation: normalizeQuat(quatMul(globalToLidar.rotation, rotGlobal)),
  };
}

/** Transform cuboid from lidar frame to global frame using egoPose and lidarCalibration */
export function lidarToGlobalCuboid(
  centerLidar: [number, number, number],
  rotLidar: QuatWXYZ,
  egoPose: TransformSE3,
  lidarCalib: TransformSE3
): { center: [number, number, number]; rotation: QuatWXYZ } {
  const lidarToGlobal = composeSE3(egoPose, lidarCalib);
  return {
    center: transformPointSE3(lidarToGlobal, centerLidar),
    rotation: normalizeQuat(quatMul(lidarToGlobal.rotation, rotLidar)),
  };
}
