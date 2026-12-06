import JSZip from 'jszip';
import {
  CalibrationProfile,
  CanonicalCuboid,
  CanonicalFrame,
  CanonicalScene,
  ConversionOutputFile,
  ConversionResult,
  ConvertOptions,
  CoordinateFrame,
  DiagnosticIssue,
  FieldDisposition,
  FormatId,
  ObjectComparisonRow,
  QuatWXYZ,
  RoundTripReport,
  SidecarFrameCalibration,
  SidecarMetadata,
  SidecarRecordEntry,
  TransformSE3,
} from './types';
import {
  composeSE3,
  computeCuboidCorners,
  computeDigest,
  invertSE3,
  normalizeQuat,
  quatAngularDistance,
  quatMul,
  transformPointSE3,
} from './math3d';
import { readCvatDatumaro, writeCvatDatumaro } from './formats/cvatDatumaro';
import { readOpenLabel3dBat, writeOpenLabel3dBat } from './formats/openlabel3dbat';
import {
  globalToLidarCuboid,
  lidarToGlobalCuboid,
  readNuScenes,
  writeNuScenes,
} from './formats/nuscenes';
import {
  KittiWriteRecordMeta,
  readKittiTracking,
  writeKittiTracking,
} from './formats/kittiTracking';
import { fromCanonicalClass } from './classMapping';

export const FORMAT_LABELS: Record<FormatId, string> = {
  cvat_datumaro: 'CVAT 3D (Datumaro)',
  '3dbat_openlabel': '3D-BAT (OpenLABEL)',
  nuscenes: 'nuScenes (GT)',
  kitti_tracking: 'KITTI Tracking',
};

export const TARGET_COORDINATE_FRAME: Record<FormatId, CoordinateFrame> = {
  cvat_datumaro: 'lidar',
  '3dbat_openlabel': 'lidar',
  nuscenes: 'global',
  kitti_tracking: 'camera',
};

export const EIGHT_REQUIRED_ROUTES: { source: FormatId; target: FormatId; label: string }[] = [
  { source: 'cvat_datumaro', target: 'nuscenes', label: 'CVAT 3D → nuScenes' },
  { source: 'nuscenes', target: 'cvat_datumaro', label: 'nuScenes → CVAT 3D' },
  { source: 'cvat_datumaro', target: 'kitti_tracking', label: 'CVAT 3D → KITTI Tracking' },
  { source: 'kitti_tracking', target: 'cvat_datumaro', label: 'KITTI Tracking → CVAT 3D' },
  { source: '3dbat_openlabel', target: 'nuscenes', label: '3D-BAT → nuScenes' },
  { source: 'nuscenes', target: '3dbat_openlabel', label: 'nuScenes → 3D-BAT' },
  { source: '3dbat_openlabel', target: 'kitti_tracking', label: '3D-BAT → KITTI Tracking' },
  { source: 'kitti_tracking', target: '3dbat_openlabel', label: 'KITTI Tracking → 3D-BAT' },
];

function getFrameCalib(
  frame: CanonicalFrame,
  fallback?: CalibrationProfile
): {
  egoPose?: TransformSE3;
  cameraEgoPose?: TransformSE3;
  lidarCalibration?: TransformSE3;
  cameraCalibration?: TransformSE3;
} {
  const egoPose = frame.egoPose ?? fallback?.egoPose;
  return {
    egoPose,
    cameraEgoPose: frame.cameraEgoPose ?? fallback?.cameraEgoPose ?? egoPose,
    lidarCalibration: frame.lidarCalibration ?? fallback?.lidarCalibration,
    cameraCalibration: frame.cameraCalibration ?? fallback?.cameraCalibration,
  };
}

function computeMetadataDigest(meta: Omit<SidecarMetadata, 'metadataDigest'>): string {
  return computeDigest(
    JSON.stringify({
      schemaVersion: meta.schemaVersion,
      packageId: meta.packageId,
      payloadDigest: meta.payloadDigest,
      sourceFormat: meta.sourceFormat,
      targetFormat: meta.targetFormat,
      createdAt: meta.createdAt,
      calibrationSource: meta.calibrationSource,
      frameCalibrations: meta.frameCalibrations,
      records: meta.records,
      ignoredRegions: meta.ignoredRegions ?? [],
    })
  );
}

/**
 * Transform scene cuboids between coordinate frames (global <-> lidar <-> camera)
 * without ever silently assuming identity matrices when required transforms are missing.
 */
export function transformSceneCoordinateFrame(
  scene: CanonicalScene,
  targetCoord: CoordinateFrame,
  fallbackCalib?: CalibrationProfile,
  cameraPoseSync: 'camera_timestamp' | 'lidar_timestamp' = 'camera_timestamp'
): { scene?: CanonicalScene; errors: DiagnosticIssue[] } {
  const errors: DiagnosticIssue[] = [];
  if (scene.coordinateFrame === targetCoord) {
    // Still attach calibration if available for downstream metadata
    const frames = scene.frames.map((f) => {
      const c = getFrameCalib(f, fallbackCalib);
      return { ...f, ...c };
    });
    return { scene: { ...scene, frames }, errors };
  }

  const transformedFrames: CanonicalFrame[] = [];

  for (const frame of scene.frames) {
    const rawCalib = getFrameCalib(frame, fallbackCalib);
    const egoPose = rawCalib.egoPose;
    const cameraEgoPose =
      targetCoord === 'camera' && cameraPoseSync === 'lidar_timestamp' && egoPose
        ? egoPose
        : rawCalib.cameraEgoPose;
    const lidarCalibration = rawCalib.lidarCalibration;
    const cameraCalibration = rawCalib.cameraCalibration;
    const needGlobal = scene.coordinateFrame === 'global' || targetCoord === 'global';
    const needCamera = scene.coordinateFrame === 'camera' || targetCoord === 'camera';

    if (!lidarCalibration) {
      errors.push({
        code: 'MISSING_LIDAR_CALIBRATION',
        message: `Thiếu lidarCalibration cho frame "${frame.frameId}". Chính sách yêu cầu từ chối thay vì giả định ma trận đơn vị.`,
        sceneId: scene.sceneId,
        frameId: frame.frameId,
      });
      continue;
    }
    if (needGlobal && !egoPose) {
      errors.push({
        code: 'MISSING_EGO_POSE',
        message: `Thiếu egoPose cho frame "${frame.frameId}" khi chuyển hệ Global.`,
        sceneId: scene.sceneId,
        frameId: frame.frameId,
      });
      continue;
    }
    if (needCamera && !cameraCalibration) {
      errors.push({
        code: 'MISSING_CAMERA_CALIBRATION',
        message: `Thiếu cameraCalibration cho frame "${frame.frameId}" khi chuyển hệ Camera KITTI.`,
        sceneId: scene.sceneId,
        frameId: frame.frameId,
      });
      continue;
    }

    const newCuboids: CanonicalCuboid[] = frame.cuboids.map((cuboid) => {
      let center = cuboid.center;
      let rotation = cuboid.rotation;
      let currentCoord = cuboid.coordinateFrame;
      const camEgo = cameraEgoPose ?? egoPose;

      // Step 1: Normalize to LiDAR frame if not already LiDAR
      if (currentCoord === 'global') {
        const res = globalToLidarCuboid(center, rotation, egoPose!, lidarCalibration);
        center = res.center;
        rotation = res.rotation;
        currentCoord = 'lidar';
      } else if (currentCoord === 'camera') {
        const camToLidar =
          egoPose && camEgo
            ? composeSE3(
                invertSE3(composeSE3(egoPose, lidarCalibration)),
                composeSE3(camEgo, cameraCalibration!)
              )
            : composeSE3(invertSE3(lidarCalibration), cameraCalibration!);
        center = transformPointSE3(camToLidar, center);
        rotation = normalizeQuat(quatMul(camToLidar.rotation, rotation));
        currentCoord = 'lidar';
      }

      // Step 2: Convert from LiDAR frame to targetCoord
      if (targetCoord === 'global') {
        const res = lidarToGlobalCuboid(center, rotation, egoPose!, lidarCalibration);
        center = res.center;
        rotation = res.rotation;
      } else if (targetCoord === 'camera') {
        const lidarToCam =
          egoPose && camEgo
            ? composeSE3(
                invertSE3(composeSE3(camEgo, cameraCalibration!)),
                composeSE3(egoPose, lidarCalibration)
              )
            : composeSE3(invertSE3(cameraCalibration!), lidarCalibration);
        center = transformPointSE3(lidarToCam, center);
        rotation = normalizeQuat(quatMul(lidarToCam.rotation, rotation));
      }

      return {
        ...cuboid,
        center,
        rotation,
        coordinateFrame: targetCoord,
      };
    });

    transformedFrames.push({
      ...frame,
      egoPose,
      cameraEgoPose,
      lidarCalibration,
      cameraCalibration,
      cuboids: newCuboids,
    });
  }

  if (errors.length > 0) {
    return { errors };
  }

  return {
    scene: {
      ...scene,
      coordinateFrame: targetCoord,
      frames: transformedFrames,
    },
    errors,
  };
}

function buildFieldDisposition(
  sourceFormat: FormatId,
  targetFormat: FormatId
): FieldDisposition[] {
  const isTargetKitti = targetFormat === 'kitti_tracking';
  const isSourceNuScenes = sourceFormat === 'nuscenes';

  return [
    {
      field: 'Tâm hộp (x, y, z)',
      status: 'direct',
      note: isTargetKitti
        ? 'Đổi sang hệ camera và quy về tâm đáy (y + h/2).'
        : 'Đổi trực tiếp sang hệ tọa độ đích.',
    },
    {
      field: 'Kích thước (l, w, h)',
      status: 'direct',
      note:
        targetFormat === 'nuscenes'
          ? 'Ánh xạ chuẩn sang thứ tự [width, length, height].'
          : isTargetKitti
            ? 'Ánh xạ chuẩn sang thứ tự [height, width, length].'
            : 'Giữ nguyên thứ tự [length, width, height].',
    },
    {
      field: 'Hướng quay 3D',
      status: isTargetKitti ? 'metadata' : 'direct',
      note: isTargetKitti
        ? 'Nhãn chuẩn lưu yaw (rotation_y); phần dư R_res = P⁻¹·R lưu trong metadata.'
        : 'Biểu diễn đầy đủ bằng quaternion hoặc Euler XYZ.',
    },
    {
      field: 'ID vật thể & ID bản ghi',
      status: isTargetKitti || sourceFormat === 'nuscenes' ? 'metadata' : 'direct',
      note: isTargetKitti
        ? 'KITTI dùng track_id số nguyên; giá trị và kiểu ID gốc lưu 100% trong metadata.'
        : 'Giữ ID nguồn kèm ánh xạ instance_token / annotation token trong metadata.',
    },
    {
      field: 'Lớp (Class / Category)',
      status: isTargetKitti ? 'metadata' : 'direct',
      note: isTargetKitti
        ? 'Các lớp gộp (Trailer, Motorcycle, Barrier...) giữ lớp gốc qua metadata.'
        : 'Ánh xạ 1-1 qua bảng lớp chuẩn.',
    },
    {
      field: 'Velocity / Thuộc tính phụ',
      status: isSourceNuScenes && targetFormat !== 'nuscenes' ? 'metadata' : 'direct',
      note:
        isSourceNuScenes && targetFormat !== 'nuscenes'
          ? 'Định dạng đích không có trường velocity; lưu bổ sung trong metadata.'
          : 'Các trường 2D/occlusion không có ở nguồn đặt sentinel -1 (không bịa số đo).',
    },
  ];
}

export function convertDataset(
  rawInput: string,
  sourceFormat: FormatId,
  targetFormat: FormatId,
  options: ConvertOptions = {}
): ConversionResult {
  const t0 = performance.now();
  const decimals = options.decimalPrecision ?? 6;
  const errors: DiagnosticIssue[] = [];
  const warnings: DiagnosticIssue[] = [];

  // Parse optional sidecar metadata for reverse / round-trip restoration
  let parsedSidecar: SidecarMetadata | undefined;
  const useMetadata = options.useMetadataForReverse !== false;

  if (useMetadata && options.sidecarMetadataJson && options.sidecarMetadataJson.trim().length > 0) {
    try {
      parsedSidecar = JSON.parse(options.sidecarMetadataJson) as SidecarMetadata;
    } catch {
      errors.push({
        code: 'INVALID_METADATA_JSON',
        message: 'Metadata đi kèm không phải JSON hợp lệ.',
      });
      return {
        ok: false,
        sourceFormat,
        targetFormat,
        files: [],
        accounting: {
          totalInput: 0,
          converted: 0,
          rejected: 0,
          simplified: 0,
          preservedViaMetadata: 0,
          warnings,
          errors,
          fieldDisposition: buildFieldDisposition(sourceFormat, targetFormat),
        },
        durationMs: performance.now() - t0,
      };
    }

    // Integrity check 1: verify payload digest matches input payload
    const actualDigest = computeDigest(rawInput);
    if (parsedSidecar.payloadDigest && parsedSidecar.payloadDigest !== actualDigest) {
      errors.push({
        code: 'METADATA_DIGEST_MISMATCH',
        message: `Metadata không khớp gói dữ liệu đầu vào (digest ${parsedSidecar.payloadDigest} != ${actualDigest}). Từ chối khôi phục mù.`,
      });
      return {
        ok: false,
        sourceFormat,
        targetFormat,
        files: [],
        accounting: {
          totalInput: 0,
          converted: 0,
          rejected: 0,
          simplified: 0,
          preservedViaMetadata: 0,
          warnings,
          errors,
          fieldDisposition: buildFieldDisposition(sourceFormat, targetFormat),
        },
        durationMs: performance.now() - t0,
      };
    }

    // Integrity check 2: verify metadata internal contents against metadataDigest
    if (parsedSidecar.metadataDigest) {
      const expectedMetaDigest = computeMetadataDigest(parsedSidecar);
      if (parsedSidecar.metadataDigest !== expectedMetaDigest) {
        errors.push({
          code: 'METADATA_CORRUPTED',
          message: `Nội dung metadata đã bị chỉnh sửa hoặc hư hỏng (metadataDigest ${parsedSidecar.metadataDigest} != ${expectedMetaDigest}). Từ chối khôi phục R_res/ID.`,
        });
        return {
          ok: false,
          sourceFormat,
          targetFormat,
          files: [],
          accounting: {
            totalInput: 0,
            converted: 0,
            rejected: 0,
            simplified: 0,
            preservedViaMetadata: 0,
            warnings,
            errors,
            fieldDisposition: buildFieldDisposition(sourceFormat, targetFormat),
          },
          durationMs: performance.now() - t0,
        };
      }
    }

    if (parsedSidecar.targetFormat && parsedSidecar.targetFormat !== sourceFormat) {
      errors.push({
        code: 'METADATA_FORMAT_MISMATCH',
        message: `Metadata thuộc định dạng đích "${parsedSidecar.targetFormat}", không khớp đầu vào hiện tại "${sourceFormat}".`,
      });
      return {
        ok: false,
        sourceFormat,
        targetFormat,
        files: [],
        accounting: {
          totalInput: 0,
          converted: 0,
          rejected: 0,
          simplified: 0,
          preservedViaMetadata: 0,
          warnings,
          errors,
          fieldDisposition: buildFieldDisposition(sourceFormat, targetFormat),
        },
        durationMs: performance.now() - t0,
      };
    }
  }

  // Build residual rotation lookup keyed cleanly by (sceneId, frameId, trackId)
  const kittiResidualMap = new Map<string, QuatWXYZ>();
  if (sourceFormat === 'kitti_tracking' && parsedSidecar) {
    const distinctScenes = new Set(parsedSidecar.records.map((r) => r.sceneId));
    parsedSidecar.records.forEach((rec) => {
      if (rec.rotationResidualQuat) {
        const tfId = rec.targetFrameId ?? rec.frameId;
        kittiResidualMap.set(`${rec.sceneId}::${tfId}::${rec.targetTrackId}`, rec.rotationResidualQuat);
        if (distinctScenes.size <= 1) {
          kittiResidualMap.set(`${tfId}::${rec.targetTrackId}`, rec.rotationResidualQuat);
        }
      }
    });
  }

  // Step 1: Read source format into Canonical IR
  // When sidecar metadata is present, defer fallback calibrationProfile until after per-frame sidecar calibrations are restored
  const readFallbackCalib = parsedSidecar ? undefined : options.calibrationProfile;
  let readOut: { scene?: CanonicalScene; errors: DiagnosticIssue[]; warnings: DiagnosticIssue[] };
  switch (sourceFormat) {
    case 'cvat_datumaro':
      readOut = readCvatDatumaro(rawInput, readFallbackCalib);
      break;
    case '3dbat_openlabel':
      readOut = readOpenLabel3dBat(rawInput, readFallbackCalib);
      break;
    case 'nuscenes':
      readOut = readNuScenes(rawInput);
      break;
    case 'kitti_tracking':
      readOut = readKittiTracking(rawInput, readFallbackCalib, kittiResidualMap, options.kittiTrackingMedia);
      break;
  }

  warnings.push(...readOut.warnings);
  if (readOut.errors.length > 0 || !readOut.scene) {
    errors.push(...readOut.errors);
    return {
      ok: false,
      sourceFormat,
      targetFormat,
      files: [],
      accounting: {
        totalInput: 0,
        converted: 0,
        rejected: 0,
        simplified: 0,
        preservedViaMetadata: 0,
        warnings,
        errors,
        fieldDisposition: buildFieldDisposition(sourceFormat, targetFormat),
      },
      durationMs: performance.now() - t0,
    };
  }

  let sourceIr = readOut.scene;

  // Apply sidecar calibration & ID/label restoration if provided
  const restoredOriginalLabelMap = new Map<string, string>();
  if (parsedSidecar) {
    const restoredSceneId = parsedSidecar.frameCalibrations[0]?.sceneId ?? sourceIr.sceneId;
    const calibByFrameId = new Map<string, SidecarFrameCalibration>();
    const calibByFrameIndex = new Map<string, SidecarFrameCalibration>();
    parsedSidecar.frameCalibrations.forEach((fc) => {
      calibByFrameId.set(`${fc.sceneId}::${fc.frameId}`, fc);
      if (fc.targetFrameId) calibByFrameId.set(`${fc.sceneId}::${fc.targetFrameId}`, fc);
      calibByFrameIndex.set(`${fc.sceneId}::${fc.frameIndex}`, fc);
    });

    const recordByComposite = new Map<string, SidecarRecordEntry>();
    parsedSidecar.records.forEach((rec) => {
      const tfId = rec.targetFrameId ?? rec.frameId;
      recordByComposite.set(`${rec.sceneId}::${tfId}::${String(rec.targetTrackId)}`, rec);
      recordByComposite.set(`${rec.sceneId}::${rec.frameId}::${String(rec.targetTrackId)}`, rec);
    });

    sourceIr = {
      ...sourceIr,
      sceneId: restoredSceneId,
      calibrationSource: parsedSidecar.calibrationSource,
      frames: sourceIr.frames.map((frame) => {
        const fc =
          calibByFrameId.get(`${restoredSceneId}::${frame.frameId}`) ??
          calibByFrameIndex.get(`${restoredSceneId}::${frame.frameIndex}`);
        const ignoredForFrame = (parsedSidecar.ignoredRegions ?? []).filter(
          (ig) => ig.frameIndex === frame.frameIndex || ig.frameId === frame.frameId
        );
        return {
          ...frame,
          frameId: fc?.frameId ?? frame.frameId,
          timestamp: frame.timestamp ?? fc?.timestamp,
          egoPose: frame.egoPose ?? fc?.egoPose,
          cameraEgoPose: frame.cameraEgoPose ?? fc?.cameraEgoPose,
          lidarCalibration: frame.lidarCalibration ?? fc?.lidarCalibration,
          cameraCalibration: frame.cameraCalibration ?? fc?.cameraCalibration,
          ...(ignoredForFrame.length > 0 && (!frame.ignoredRegions || frame.ignoredRegions.length === 0)
            ? { ignoredRegions: ignoredForFrame }
            : {}),
          cuboids: frame.cuboids.map((cuboid) => {
            const lookupKey = `${restoredSceneId}::${frame.frameId}::${String(cuboid.objectId.value)}`;
            const rec = recordByComposite.get(lookupKey);
            if (!rec) return cuboid;
            restoredOriginalLabelMap.set(cuboid.recordKey, rec.originalLabel);
            return {
              ...cuboid,
              objectId: rec.originalObjectId,
              annotationId: rec.originalAnnotationId ?? cuboid.annotationId,
              sourceLabel: rec.originalLabel,
              velocity: rec.originalVelocity ?? cuboid.velocity,
              attributes: rec.originalAttributes ?? cuboid.attributes,
            };
          }),
        };
      }),
    };
  }

  const totalInput = sourceIr.frames.reduce((sum, f) => sum + f.cuboids.length, 0);

  // Step 2: Transform coordinate frame to target format frame
  const targetCoord = TARGET_COORDINATE_FRAME[targetFormat];
  const tfOut = transformSceneCoordinateFrame(
    sourceIr,
    targetCoord,
    options.calibrationProfile,
    options.cameraPoseSync ?? 'camera_timestamp'
  );
  if (tfOut.errors.length > 0 || !tfOut.scene) {
    errors.push(...tfOut.errors);
    return {
      ok: false,
      sourceFormat,
      targetFormat,
      sourceIr,
      files: [],
      accounting: {
        totalInput,
        converted: 0,
        rejected: totalInput,
        simplified: 0,
        preservedViaMetadata: 0,
        warnings,
        errors,
        fieldDisposition: buildFieldDisposition(sourceFormat, targetFormat),
      },
      durationMs: performance.now() - t0,
    };
  }

  const targetIr = tfOut.scene;

  // Step 3: Write target format & build sidecar metadata
  const files: ConversionOutputFile[] = [];
  const sidecarRecords: SidecarRecordEntry[] = [];
  let simplifiedCount = 0;
  let preservedMetadataCount = 0;

  let primaryPayloadText = '';
  let primaryFilename = '';
  let primaryMime = 'application/json';

  if (targetFormat === 'cvat_datumaro') {
    const out = writeCvatDatumaro(targetIr, decimals, restoredOriginalLabelMap);
    primaryPayloadText = out.text;
    primaryFilename = 'cvat_datumaro_3d.json';
    targetIr.frames.forEach((frame) => {
      frame.cuboids.forEach((cuboid, idx) => {
        const lossNotes: string[] = [];
        if (cuboid.velocity) lossNotes.push('velocity_stored_in_metadata');
        if (cuboid.annotationId && cuboid.annotationId.valueType === 'string') {
          lossNotes.push('string_annotation_token_preserved');
        }
        if (lossNotes.length > 0) preservedMetadataCount++;
        sidecarRecords.push({
          sceneId: targetIr.sceneId,
          frameId: frame.frameId,
          targetIndex: idx,
          targetTrackId: cuboid.objectId.value,
          targetAnnotationId: cuboid.annotationId?.value,
          originalObjectId: cuboid.objectId,
          originalAnnotationId: cuboid.annotationId,
          originalLabel: cuboid.sourceLabel,
          sourceCoordinateFrame: sourceIr.coordinateFrame,
          lossNotes,
          originalVelocity: cuboid.velocity,
          originalAttributes: cuboid.attributes,
        });
      });
    });
  } else if (targetFormat === '3dbat_openlabel') {
    const out = writeOpenLabel3dBat(targetIr, decimals, restoredOriginalLabelMap);
    primaryPayloadText = out.text;
    primaryFilename = '3dbat_openlabel.json';
    targetIr.frames.forEach((frame) => {
      frame.cuboids.forEach((cuboid, idx) => {
        const lossNotes: string[] = [];
        if (cuboid.velocity) lossNotes.push('velocity_stored_in_metadata');
        if (cuboid.annotationId) lossNotes.push('annotation_id_preserved');
        if (lossNotes.length > 0) preservedMetadataCount++;
        sidecarRecords.push({
          sceneId: targetIr.sceneId,
          frameId: frame.frameId,
          targetFrameId: String(frame.frameIndex),
          targetIndex: idx,
          targetTrackId: String(cuboid.objectId.value),
          targetAnnotationId: cuboid.annotationId?.value,
          originalObjectId: cuboid.objectId,
          originalAnnotationId: cuboid.annotationId,
          originalLabel: cuboid.sourceLabel,
          sourceCoordinateFrame: sourceIr.coordinateFrame,
          lossNotes,
          originalVelocity: cuboid.velocity,
          originalAttributes: cuboid.attributes,
        });
      });
    });
  } else if (targetFormat === 'nuscenes') {
    const out = writeNuScenes(targetIr, decimals, restoredOriginalLabelMap);
    primaryPayloadText = out.text;
    primaryFilename = 'nuscenes_scene_bundle.json';
    targetIr.frames.forEach((frame) => {
      frame.cuboids.forEach((cuboid, idx) => {
        const lossNotes: string[] = [];
        if (cuboid.objectId.valueType === 'number') {
          lossNotes.push('numeric_id_type_preserved');
          preservedMetadataCount++;
        }
        const targetInstToken =
          cuboid.objectId.valueType === 'string' && String(cuboid.objectId.value).length > 0
            ? String(cuboid.objectId.value)
            : `inst_${String(cuboid.objectId.value)}`;
        sidecarRecords.push({
          sceneId: targetIr.sceneId,
          frameId: frame.frameId,
          targetFrameId: frame.frameId,
          targetIndex: idx,
          targetTrackId: targetInstToken,
          targetAnnotationId: cuboid.annotationId?.value,
          originalObjectId: cuboid.objectId,
          originalAnnotationId: cuboid.annotationId,
          originalLabel: cuboid.sourceLabel,
          sourceCoordinateFrame: sourceIr.coordinateFrame,
          lossNotes,
          originalVelocity: cuboid.velocity,
          originalAttributes: cuboid.attributes,
        });
      });
    });
  } else if (targetFormat === 'kitti_tracking') {
    const out = writeKittiTracking(
      targetIr,
      decimals,
      restoredOriginalLabelMap,
      parsedSidecar?.ignoredRegions
    );
    primaryPayloadText = out.text;
    primaryFilename = 'kitti_label_02.txt';
    primaryMime = 'text/plain';

    const metaByKey = new Map<string, KittiWriteRecordMeta>();
    out.recordMeta.forEach((m) => metaByKey.set(m.recordKey, m));

    targetIr.frames.forEach((frame) => {
      frame.cuboids.forEach((cuboid) => {
        const km = metaByKey.get(cuboid.recordKey)!;
        const lossNotes: string[] = ['yaw_only_projection'];
        if (km.projectionAngleRad > 1e-4) {
          lossNotes.push(`roll_pitch_residual_${km.projectionAngleRad.toFixed(4)}rad`);
        }
        if (km.lossyClassMerge) {
          lossNotes.push('class_merged_to_kitti');
        }
        if (cuboid.objectId.valueType === 'string') {
          lossNotes.push('string_id_mapped_to_int');
        }
        if (km.nearVerticalHeading) {
          warnings.push({
            code: 'NEAR_VERTICAL_HEADING',
            message: `Vật thể "${String(cuboid.objectId.value)}" có hướng đầu gần thẳng đứng khiến yaw bất định; đã lưu toàn bộ hướng qua R_res.`,
            sceneId: targetIr.sceneId,
            frameId: frame.frameId,
            objectId: String(cuboid.objectId.value),
          });
        }
        simplifiedCount++;
        preservedMetadataCount++;

        sidecarRecords.push({
          sceneId: targetIr.sceneId,
          frameId: frame.frameId,
          targetFrameId: km.frameId,
          targetIndex: km.targetIndex,
          targetTrackId: km.targetTrackId,
          originalObjectId: cuboid.objectId,
          originalAnnotationId: cuboid.annotationId,
          originalLabel: cuboid.sourceLabel,
          sourceCoordinateFrame: sourceIr.coordinateFrame,
          rotationResidualQuat: km.residualQuat,
          projectionAngleRad: km.projectionAngleRad,
          lossNotes,
          originalVelocity: cuboid.velocity,
          originalAttributes: cuboid.attributes,
        });
      });
    });
  }

  const allIgnoredRegions = targetIr.frames.flatMap((f) => f.ignoredRegions ?? []);
  const payloadDigest = computeDigest(primaryPayloadText);
  const metadataBase: Omit<SidecarMetadata, 'metadataDigest'> = {
    schemaVersion: '1.0.0',
    packageId: `pkg_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    payloadDigest,
    sourceFormat,
    targetFormat,
    createdAt: new Date().toISOString(),
    calibrationSource: sourceIr.calibrationSource,
    frameCalibrations: targetIr.frames.map((f) => ({
      sceneId: targetIr.sceneId,
      frameId: f.frameId,
      targetFrameId:
        targetFormat === 'kitti_tracking'
          ? `frame_${String(f.frameIndex).padStart(6, '0')}`
          : targetFormat === '3dbat_openlabel'
            ? String(f.frameIndex)
            : f.frameId,
      frameIndex: f.frameIndex,
      timestamp: f.timestamp,
      egoPose: f.egoPose,
      cameraEgoPose: f.cameraEgoPose,
      lidarCalibration: f.lidarCalibration,
      cameraCalibration: f.cameraCalibration,
    })),
    records: sidecarRecords,
    ...(allIgnoredRegions.length > 0 ? { ignoredRegions: allIgnoredRegions } : {}),
  };
  const metadata: SidecarMetadata = {
    ...metadataBase,
    metadataDigest: computeMetadataDigest(metadataBase),
  };

  files.push({
    filename: primaryFilename,
    content: primaryPayloadText,
    mimeType: primaryMime,
  });
  files.push({
    filename: 'metadata.json',
    content: JSON.stringify(metadata, null, 2),
    mimeType: 'application/json',
  });

  const convertedCount = targetIr.frames.reduce((sum, f) => sum + f.cuboids.length, 0);

  return {
    ok: true,
    sourceFormat,
    targetFormat,
    sourceIr,
    targetIr,
    files,
    metadata,
    accounting: {
      totalInput,
      converted: convertedCount,
      rejected: totalInput - convertedCount,
      simplified: simplifiedCount,
      preservedViaMetadata: preservedMetadataCount,
      warnings,
      errors,
      fieldDisposition: buildFieldDisposition(sourceFormat, targetFormat),
    },
    durationMs: performance.now() - t0,
  };
}

export async function exportResultAsZip(result: ConversionResult): Promise<Blob> {
  const zip = new JSZip();
  result.files.forEach((f) => {
    zip.file(f.filename, f.content);
  });
  return zip.generateAsync({ type: 'blob' });
}

export async function exportCvatDatumaroZip(datumaroDefaultJson: string): Promise<Blob> {
  const zip = new JSZip();
  zip.file('annotations/default.json', datumaroDefaultJson);
  return zip.generateAsync({ type: 'blob' });
}

/**
 * Execute A -> B -> A' Round-Trip and compare A vs A' using independent corner + quaternion + ID checks.
 */
export function runRoundTrip(
  rawInput: string,
  sourceFormat: FormatId,
  targetFormat: FormatId,
  options: ConvertOptions & { tamperMetadata?: boolean | 'digest' | 'residual' } = {}
): RoundTripReport {
  const thresholds = {
    positionM: 0.0001,
    dimensionM: 0.0001,
    cornerM: 0.0001,
    rotationRad: 0.0001,
  };

  const forward = convertDataset(rawInput, sourceFormat, targetFormat, options);
  if (!forward.ok || !forward.sourceIr || !forward.metadata) {
    return {
      ok: false,
      forward,
      comparisons: [],
      summary: {
        totalEvaluated: 0,
        fullPassCount: 0,
        idExactMatchCount: 0,
        maxCenterErrorM: 0,
        p95CenterErrorM: 0,
        meanCenterErrorM: 0,
        maxDimErrorM: 0,
        maxCornerErrorM: 0,
        maxRotErrorRad: 0,
        maxTargetProjectionDeltaRad: 0,
        thresholds,
      },
      errors: forward.accounting.errors,
    };
  }

  const targetPayload = forward.files[0].content;
  let sidecarStr: string | undefined = forward.files[1].content;
  if (options.useMetadataForReverse === false) {
    sidecarStr = undefined;
  } else if (options.tamperMetadata === 'residual') {
    const tamperedRecords = forward.metadata.records.map((r, i) =>
      i === 0
        ? {
            ...r,
            rotationResidualQuat: [0.996195, 0.087156, 0, 0] as QuatWXYZ,
          }
        : r
    );
    const tampered = { ...forward.metadata, records: tamperedRecords };
    sidecarStr = JSON.stringify(tampered);
  } else if (options.tamperMetadata) {
    const tampered = { ...forward.metadata, payloadDigest: 'fnv1a64:00000000deadbeef' };
    sidecarStr = JSON.stringify(tampered);
  }

  const backward = convertDataset(targetPayload, targetFormat, sourceFormat, {
    ...options,
    sidecarMetadataJson: sidecarStr,
  });

  if (!backward.ok || !backward.targetIr) {
    return {
      ok: false,
      forward,
      backward,
      comparisons: [],
      summary: {
        totalEvaluated: 0,
        fullPassCount: 0,
        idExactMatchCount: 0,
        maxCenterErrorM: 0,
        p95CenterErrorM: 0,
        meanCenterErrorM: 0,
        maxDimErrorM: 0,
        maxCornerErrorM: 0,
        maxRotErrorRad: 0,
        maxTargetProjectionDeltaRad: 0,
        thresholds,
      },
      errors: backward.accounting.errors,
    };
  }

  const comparisons: ObjectComparisonRow[] = [];
  const srcFrames = forward.sourceIr.frames;
  const dstFrames = backward.targetIr.frames;

  const sidecarByKey = new Map<string, SidecarRecordEntry>();
  forward.metadata.records.forEach((r) => {
    sidecarByKey.set(`${r.sceneId}::${r.frameId}::${r.targetIndex}`, r);
  });

  const dstFrameById = new Map<string, CanonicalFrame>();
  const dstFrameByIndex = new Map<number, CanonicalFrame>();
  dstFrames.forEach((f) => {
    dstFrameById.set(f.frameId, f);
    dstFrameByIndex.set(f.frameIndex, f);
  });

  srcFrames.forEach((sf, fIdx) => {
    const df =
      dstFrameById.get(sf.frameId) ??
      dstFrameByIndex.get(sf.frameIndex) ??
      (sf.cuboids.length > 0 ? dstFrames[fIdx] : undefined);
    const usedDstIndices = new Set<number>();

    sf.cuboids.forEach((sc, cIdx) => {
      let matchedDstIdx = -1;
      if (df) {
        const direct = df.cuboids[cIdx];
        if (
          direct &&
          !usedDstIndices.has(cIdx) &&
          direct.objectId.value === sc.objectId.value &&
          direct.objectId.valueType === sc.objectId.valueType
        ) {
          matchedDstIdx = cIdx;
        } else {
          matchedDstIdx = df.cuboids.findIndex(
            (cand, idx) =>
              !usedDstIndices.has(idx) &&
              cand.objectId.value === sc.objectId.value &&
              cand.objectId.valueType === sc.objectId.valueType
          );
          if (matchedDstIdx === -1 && direct && !usedDstIndices.has(cIdx)) {
            matchedDstIdx = cIdx;
          }
        }
      }
      if (matchedDstIdx !== -1) usedDstIndices.add(matchedDstIdx);
      const dc = matchedDstIdx !== -1 && df ? df.cuboids[matchedDstIdx] : undefined;
      const targetCuboid = forward.targetIr?.frames[fIdx]?.cuboids[cIdx];
      const rec = sidecarByKey.get(`${forward.sourceIr!.sceneId}::${sf.frameId}::${cIdx}`);

      if (!dc) {
        comparisons.push({
          sceneId: forward.sourceIr!.sceneId,
          frameId: sf.frameId,
          sourceObjectId: String(sc.objectId.value),
          sourceObjectIdType: sc.objectId.valueType,
          targetTrackId: targetCuboid ? String(targetCuboid.objectId.value) : '-',
          restoredObjectId: 'MISSING',
          restoredObjectIdType: 'string',
          idExactMatch: false,
          annotationIdMatch: false,
          sourceLabel: sc.sourceLabel,
          restoredLabel: 'MISSING',
          classMatch: false,
          centerErrorM: Infinity,
          maxDimErrorM: Infinity,
          maxCornerErrorM: Infinity,
          targetProjectionDeltaRad: rec?.projectionAngleRad ?? 0,
          restoredRotErrorRad: Infinity,
          passed: false,
          notes: ['Thiếu bản ghi sau round-trip'],
        });
        return;
      }

      const idExactMatch =
        sc.objectId.value === dc.objectId.value &&
        sc.objectId.valueType === dc.objectId.valueType;

      const annotationIdMatch =
        !sc.annotationId || sc.annotationId.synthetic
          ? true
          : dc.annotationId !== undefined &&
            sc.annotationId.value === dc.annotationId.value &&
            sc.annotationId.valueType === dc.annotationId.valueType;

      const classMatch =
        sc.sourceLabel === dc.sourceLabel ||
        fromCanonicalClass(sc.label, sourceFormat).targetLabel === dc.sourceLabel;

      const centerErrorM = Math.hypot(
        sc.center[0] - dc.center[0],
        sc.center[1] - dc.center[1],
        sc.center[2] - dc.center[2]
      );

      const maxDimErrorM = Math.max(
        Math.abs(sc.dimensions.length - dc.dimensions.length),
        Math.abs(sc.dimensions.width - dc.dimensions.width),
        Math.abs(sc.dimensions.height - dc.dimensions.height)
      );

      const srcCorners = computeCuboidCorners(sc.center, sc.dimensions, sc.rotation);
      const dstCorners = computeCuboidCorners(dc.center, dc.dimensions, dc.rotation);
      let maxCornerErrorM = 0;
      for (let i = 0; i < 8; i++) {
        const d = Math.hypot(
          srcCorners[i][0] - dstCorners[i][0],
          srcCorners[i][1] - dstCorners[i][1],
          srcCorners[i][2] - dstCorners[i][2]
        );
        if (d > maxCornerErrorM) maxCornerErrorM = d;
      }

      const restoredRotErrorRad = quatAngularDistance(sc.rotation, dc.rotation);
      const targetProjectionDeltaRad = rec?.projectionAngleRad ?? 0;

      const passed =
        idExactMatch &&
        annotationIdMatch &&
        classMatch &&
        centerErrorM <= thresholds.positionM &&
        maxDimErrorM <= thresholds.dimensionM &&
        maxCornerErrorM <= thresholds.cornerM &&
        restoredRotErrorRad <= thresholds.rotationRad;

      comparisons.push({
        sceneId: forward.sourceIr!.sceneId,
        frameId: sf.frameId,
        sourceObjectId: String(sc.objectId.value),
        sourceObjectIdType: sc.objectId.valueType,
        targetTrackId: targetCuboid ? String(targetCuboid.objectId.value) : '-',
        restoredObjectId: String(dc.objectId.value),
        restoredObjectIdType: dc.objectId.valueType,
        idExactMatch,
        annotationIdMatch,
        sourceLabel: sc.sourceLabel,
        restoredLabel: dc.sourceLabel,
        classMatch,
        centerErrorM,
        maxDimErrorM,
        maxCornerErrorM,
        targetProjectionDeltaRad,
        restoredRotErrorRad,
        passed,
        notes: rec?.lossNotes ?? [],
      });
    });
  });

  const centerErrors = comparisons.map((c) => c.centerErrorM).sort((a, b) => a - b);
  const p95Idx = Math.min(centerErrors.length - 1, Math.floor(centerErrors.length * 0.95));
  const meanCenter =
    centerErrors.length > 0
      ? centerErrors.reduce((s, v) => s + v, 0) / centerErrors.length
      : 0;

  return {
    ok: comparisons.length > 0 && comparisons.every((c) => c.passed),
    forward,
    backward,
    comparisons,
    summary: {
      totalEvaluated: comparisons.length,
      fullPassCount: comparisons.filter((c) => c.passed).length,
      idExactMatchCount: comparisons.filter((c) => c.idExactMatch && c.annotationIdMatch).length,
      maxCenterErrorM: centerErrors.length > 0 ? centerErrors[centerErrors.length - 1] : 0,
      p95CenterErrorM: centerErrors.length > 0 ? centerErrors[p95Idx] : 0,
      meanCenterErrorM: meanCenter,
      maxDimErrorM: Math.max(0, ...comparisons.map((c) => c.maxDimErrorM)),
      maxCornerErrorM: Math.max(0, ...comparisons.map((c) => c.maxCornerErrorM)),
      maxRotErrorRad: Math.max(0, ...comparisons.map((c) => c.restoredRotErrorRad)),
      maxTargetProjectionDeltaRad: Math.max(
        0,
        ...comparisons.map((c) => c.targetProjectionDeltaRad)
      ),
      thresholds,
    },
    errors: [],
  };
}
