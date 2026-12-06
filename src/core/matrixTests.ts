import {
  convertDataset,
  EIGHT_REQUIRED_ROUTES,
  FORMAT_LABELS,
  runRoundTrip,
} from './converter';
import { buildCvatUploadPackage } from './formats/cvatDatumaro';
import { parseKittiCalibTxt } from './formats/kittiTracking';
import { build3dBatUploadPackage } from './formats/openlabel3dbat';
import { NuScenesBundle } from './formats/nuscenes';
import { convertPcdBinToPcd } from './pcdConverter';
import { eulerXYZToQuat, quatMul, normalizeQuat, Q_KITTI_CAM_TO_LIDAR, yawZToQuat } from './math3d';
import {
  FAULT_DUPLICATE_ID_CVAT,
  getSampleInputForFormat,
  NUSCENES_MINI_CALIBRATION,
} from './sampleData';
import { FormatId } from './types';

export interface MatrixRouteResult {
  routeLabel: string;
  sourceFormat: FormatId;
  targetFormat: FormatId;
  forwardOk: boolean;
  roundTripOk: boolean;
  evaluatedCount: number;
  idExactRate: number;
  maxCenterErrorM: number;
  maxDimErrorM: number;
  maxCornerErrorM: number;
  maxRotErrorRad: number;
  maxTargetProjRad: number;
  durationMs: number;
  notes: string;
}

export interface EdgeCaseTestResult {
  id: string;
  name: string;
  category: 'geometry' | 'identity' | 'error_handling';
  passed: boolean;
  detail: string;
}

export interface FullMatrixSuiteReport {
  ranAt: string;
  routes: MatrixRouteResult[];
  edgeCases: EdgeCaseTestResult[];
  allRoutesPassed: boolean;
  allEdgeCasesPassed: boolean;
}

const FIXTURE_KITTI_DONTCARE_AND_VAN = [
  '0 -1 DontCare -1 -1 -10 174.30 100.00 221.50 280.00 -1 -1 -1 -1000 -1000 -1000 -10',
  '0 -1 DontCare -1 -1 -10 50.00 160.00 95.00 210.00 -1000 -1000 -1000 -1000 -1000 -1000 -10',
  '0 1 Van 0 0 -1.55 600.1 170.2 710.4 250.8 1.980000 2.040000 5.120000 2.150000 1.680000 18.400000 -1.490000',
  '0 2 Cyclist 0 1 0.14 310.0 165.0 365.0 235.0 1.640000 0.660000 1.820000 -4.120000 1.560000 14.200000 0.080000',
  '0 3 Pedestrian 0 0 1.51 815.0 160.0 855.0 242.0 1.740000 0.680000 0.720000 4.050000 1.590000 11.500000 1.560000',
].join('\n');

const FIXTURE_NUSCENES_90DEG_ASYNC: NuScenesBundle = {
  scene: {
    token: 'scene_rot90_async',
    name: 'scene-rot90-async',
    first_sample_token: 'smp_async_01',
    nbr_samples: 1,
  },
  samples: [
    {
      token: 'smp_async_01',
      timestamp: 1532402927647951,
      scene_token: 'scene_rot90_async',
      prev: '',
      next: '',
    },
  ],
  ego_poses: [
    {
      token: 'ego_lidar_t0',
      timestamp: 1532402927647951,
      translation: [411.3039, 1180.8904, 0.0],
      rotation: yawZToQuat(0.42),
    },
    {
      token: 'ego_cam_t1',
      timestamp: 1532402927662951,
      translation: [411.6539, 1181.0204, 0.01],
      rotation: yawZToQuat(0.432),
    },
  ],
  calibrated_sensors: [
    {
      token: 'calib_lidar_90',
      channel: 'LIDAR_TOP',
      translation: [0.9437, 0.0, 1.8402],
      // Real nuScenes mini LIDAR_TOP ~ -90 deg rotation about Z
      rotation: [0.7078, -0.0065, 0.0106, -0.7063],
    },
    {
      token: 'calib_cam_front',
      channel: 'CAM_FRONT',
      translation: [1.722, 0.015, 1.494],
      rotation: normalizeQuat(quatMul(eulerXYZToQuat(0.005, 0.01, -0.008), Q_KITTI_CAM_TO_LIDAR)),
    },
  ],
  sample_data: [
    {
      token: 'sd_l_async',
      sample_token: 'smp_async_01',
      ego_pose_token: 'ego_lidar_t0',
      calibrated_sensor_token: 'calib_lidar_90',
      channel: 'LIDAR_TOP',
      timestamp: 1532402927647951,
    },
    {
      token: 'sd_c_async',
      sample_token: 'smp_async_01',
      ego_pose_token: 'ego_cam_t1',
      calibrated_sensor_token: 'calib_cam_front',
      channel: 'CAM_FRONT',
      timestamp: 1532402927662951,
    },
  ],
  categories: [{ token: 'cat_car', name: 'vehicle.car' }],
  instances: [{ token: 'inst_async_van', category_token: 'cat_car' }],
  sample_annotations: [
    {
      token: 'ann_async_1',
      sample_token: 'smp_async_01',
      instance_token: 'inst_async_van',
      translation: [428.65, 1188.42, 0.88],
      size: [1.96, 4.78, 1.56],
      rotation: eulerXYZToQuat(0.03, -0.05, 0.45),
      velocity: [6.0, 2.5, 0.0],
    },
  ],
};

const FIXTURE_KITTI_CALIB_TXT = [
  'P2: 7.215377e+02 0.000000e+00 6.095593e+02 4.485728e+01 0.000000e+00 7.215377e+02 1.728540e+02 2.163791e-01 0.000000e+00 0.000000e+00 1.000000e+00 2.745884e-03',
  'R_rect 9.999239e-01 9.837760e-03 -7.445048e-03 -9.869795e-03 9.999421e-01 -4.278459e-03 7.402527e-03 4.351614e-03 9.999631e-01',
  'Tr_velo_cam 7.533745e-03 -9.999714e-01 -6.166020e-04 -4.069766e-03 1.480249e-02 7.280733e-04 -9.998902e-01 -7.631618e-02 9.998621e-01 7.523790e-03 1.480755e-02 -2.717806e-01',
].join('\n');

function computeEdgeCases(): EdgeCaseTestResult[] {
  const edgeCases: EdgeCaseTestResult[] = [];

  // 1. Asymmetric box + angled calibration + non-zero pitch/roll residual (nuScenes -> KITTI -> nuScenes)
  const nuToKitti = runRoundTrip(
    getSampleInputForFormat('nuscenes'),
    'nuscenes',
    'kitti_tracking',
    { decimalPrecision: 6 }
  );
  const rampTruck = nuToKitti.comparisons.find((c) => c.sourceObjectId === '00042');
  edgeCases.push({
    id: 'EC01',
    name: 'Hộp bất đối xứng, số 0 đầu ("00042") & phần dư roll/pitch R_res',
    category: 'geometry',
    passed: Boolean(
      rampTruck &&
        rampTruck.passed &&
        rampTruck.restoredObjectId === '00042' &&
        rampTruck.restoredObjectIdType === 'string' &&
        rampTruck.targetProjectionDeltaRad > 0.01 &&
        rampTruck.restoredRotErrorRad < 1e-4 &&
        rampTruck.maxCornerErrorM <= 1e-4
    ),
    detail: rampTruck
      ? `ID="${rampTruck.restoredObjectId}" (${rampTruck.restoredObjectIdType}) · Δ8Đỉnh=${rampTruck.maxCornerErrorM.toExponential(2)} m · Chiếu đích=${rampTruck.targetProjectionDeltaRad.toFixed(4)} rad · Sau R_res=${rampTruck.restoredRotErrorRad.toExponential(2)} rad`
      : 'Không tìm thấy bản ghi kiểm thử 00042',
  });

  // 2. Boundary yaw near +-pi and -q equivalence
  const nearPiPed = nuToKitti.comparisons.find((c) => c.sourceObjectId === 'ped_a81d90f');
  const negQuatMoto = nuToKitti.comparisons.find((c) => c.sourceObjectId === 'moto_3c91f2');
  edgeCases.push({
    id: 'EC02',
    name: 'Góc biên ±π và đẳng trị quaternion q / -q',
    category: 'geometry',
    passed: Boolean(nearPiPed?.passed && negQuatMoto?.passed),
    detail: `ped_a81d90f rotErr=${nearPiPed?.restoredRotErrorRad.toExponential(2)} rad · moto_3c91f2 (-q) rotErr=${negQuatMoto?.restoredRotErrorRad.toExponential(2)} rad`,
  });

  // 3. String + Numeric ID type distinction across CVAT <-> KITTI
  const cvatToKitti = runRoundTrip(
    getSampleInputForFormat('cvat_datumaro'),
    'cvat_datumaro',
    'kitti_tracking',
    { decimalPrecision: 6, calibrationProfile: NUSCENES_MINI_CALIBRATION }
  );
  const strTrack = cvatToKitti.comparisons.find((c) => c.sourceObjectId === '00017');
  const numTrack = cvatToKitti.comparisons.find((c) => c.sourceObjectId === '7');
  edgeCases.push({
    id: 'EC03',
    name: 'Phân biệt kiểu ID chuỗi ("00017") và số nguyên (7) qua KITTI',
    category: 'identity',
    passed: Boolean(
      strTrack?.idExactMatch &&
        strTrack.restoredObjectIdType === 'string' &&
        numTrack?.idExactMatch &&
        numTrack.restoredObjectIdType === 'number'
    ),
    detail: `str="${strTrack?.restoredObjectId}" (${strTrack?.restoredObjectIdType}) · num=${numTrack?.restoredObjectId} (${numTrack?.restoredObjectIdType})`,
  });

  // 4. Reject missing calibration (do NOT silently assume identity)
  const missingCalibRes = convertDataset(
    getSampleInputForFormat('kitti_tracking'),
    'kitti_tracking',
    'nuscenes',
    { decimalPrecision: 6 } // intentionally omit calibrationProfile
  );
  edgeCases.push({
    id: 'EC04',
    name: 'Từ chối khi thiếu calibration/ego_pose (không giả định đơn vị)',
    category: 'error_handling',
    passed:
      !missingCalibRes.ok &&
      missingCalibRes.accounting.errors.some((e) => e.code.includes('MISSING')),
    detail:
      missingCalibRes.accounting.errors[0]?.message ?? 'Không phát hiện lỗi thiếu calibration',
  });

  // 5. Reject tampered / mismatched metadata digest on round-trip
  const tamperedRt = runRoundTrip(
    getSampleInputForFormat('nuscenes'),
    'nuscenes',
    'kitti_tracking',
    { decimalPrecision: 6, tamperMetadata: 'digest' }
  );
  edgeCases.push({
    id: 'EC05',
    name: 'Từ chối metadata sai gói (payload digest mismatch)',
    category: 'error_handling',
    passed:
      !tamperedRt.ok &&
      tamperedRt.errors.some((e) => e.code === 'METADATA_DIGEST_MISMATCH'),
    detail: tamperedRt.errors[0]?.message ?? 'Không phát hiện metadata sai gói',
  });

  // 6. Reject duplicate ID within same scene/frame
  const dupIdRes = convertDataset(
    FAULT_DUPLICATE_ID_CVAT,
    'cvat_datumaro',
    'nuscenes',
    { calibrationProfile: NUSCENES_MINI_CALIBRATION }
  );
  edgeCases.push({
    id: 'EC06',
    name: 'Từ chối trùng ID vật thể trong cùng scene/frame',
    category: 'error_handling',
    passed:
      !dupIdRes.ok &&
      dupIdRes.accounting.errors.some((e) => e.code === 'DUPLICATE_OBJECT_ID'),
    detail: dupIdRes.accounting.errors[0]?.message ?? 'Không phát hiện trùng ID',
  });

  // 7. KITTI real-style DontCare (-1 duplicate IDs) + Van/Cyclist/Pedestrian round-trip
  const dontCareRt = runRoundTrip(
    FIXTURE_KITTI_DONTCARE_AND_VAN,
    'kitti_tracking',
    'cvat_datumaro',
    { decimalPrecision: 6, calibrationProfile: NUSCENES_MINI_CALIBRATION }
  );
  const restoredIgnoredCount =
    dontCareRt.backward?.targetIr?.frames[0]?.ignoredRegions?.length ?? 0;
  const vanRow = dontCareRt.comparisons.find((c) => c.sourceLabel === 'Van');
  edgeCases.push({
    id: 'EC07',
    name: 'KITTI thực tế: 2 dòng DontCare (-1) + Van/Cyclist/Pedestrian không lỗi trùng ID',
    category: 'identity',
    passed: Boolean(
      dontCareRt.ok &&
        dontCareRt.comparisons.length === 3 &&
        restoredIgnoredCount === 2 &&
        vanRow?.restoredLabel === 'Van' &&
        dontCareRt.summary.maxCornerErrorM <= 1e-4
    ),
    detail: `Tracked=${dontCareRt.comparisons.length}/3 · DontCare giữ=${restoredIgnoredCount}/2 · Van→${vanRow?.restoredLabel} · Max8Đỉnh=${dontCareRt.summary.maxCornerErrorM.toExponential(2)} m`,
  });

  // 8. nuScenes -90° LIDAR_TOP rotation + asynchronous CAM_FRONT ego_pose
  const asyncRt = runRoundTrip(
    JSON.stringify(FIXTURE_NUSCENES_90DEG_ASYNC),
    'nuscenes',
    'kitti_tracking',
    { decimalPrecision: 6 }
  );
  edgeCases.push({
    id: 'EC08',
    name: 'nuScenes LIDAR_TOP lệch -90° [0.7078,...] + camera khác ego_pose theo timestamp',
    category: 'geometry',
    passed: Boolean(
      asyncRt.ok &&
        asyncRt.summary.maxCornerErrorM <= 1e-4 &&
        asyncRt.summary.maxRotErrorRad <= 1e-4
    ),
    detail: `Max8Đỉnh=${asyncRt.summary.maxCornerErrorM.toExponential(2)} m · MaxGóc=${asyncRt.summary.maxRotErrorRad.toExponential(2)} rad`,
  });

  // 9. Reject internal tampering of rotationResidualQuat inside metadata.json
  const residualTamperRt = runRoundTrip(
    getSampleInputForFormat('nuscenes'),
    'nuscenes',
    'kitti_tracking',
    { decimalPrecision: 6, tamperMetadata: 'residual' }
  );
  edgeCases.push({
    id: 'EC09',
    name: 'Từ chối metadata bị sửa ngầm R_res bên trong (METADATA_CORRUPTED)',
    category: 'error_handling',
    passed:
      !residualTamperRt.ok &&
      residualTamperRt.errors.some((e) => e.code === 'METADATA_CORRUPTED'),
    detail: residualTamperRt.errors[0]?.message ?? 'Không phát hiện sửa ngầm rotationResidualQuat',
  });

  // 10. Parse real KITTI calib TXT (R_rect x Tr_velo_cam + P2)
  const calibParsed = parseKittiCalibTxt(FIXTURE_KITTI_CALIB_TXT);
  const qNorm = calibParsed.calib
    ? Math.hypot(...calibParsed.calib.veloToCamRect.rotation)
    : 0;
  edgeCases.push({
    id: 'EC10',
    name: 'Giải mã calib KITTI thực (R_rect × Tr_velo_cam & P2)',
    category: 'geometry',
    passed: Boolean(
      calibParsed.calib &&
        calibParsed.errors.length === 0 &&
        calibParsed.calib.P2?.length === 12 &&
        Math.abs(qNorm - 1) < 1e-6
    ),
    detail: calibParsed.calib
      ? `|q_velo_cam_rect|=${qNorm.toFixed(6)} · t=[${calibParsed.calib.veloToCamRect.translation.map((v) => v.toFixed(4)).join(', ')}] · P2=12`
      : calibParsed.errors[0]?.message ?? 'Lỗi calib',
  });

  // 11. Real CVAT upload package schema compliance (Labels Raw + Datumaro default.json)
  const nuToCvat = convertDataset(
    getSampleInputForFormat('nuscenes'),
    'nuscenes',
    'cvat_datumaro',
    { decimalPrecision: 6 }
  );
  const cvatPkg = nuToCvat.ok && nuToCvat.files[0]
    ? buildCvatUploadPackage(nuToCvat.files[0].content, nuToCvat.targetIr?.frames ?? [], 5)
    : null;
  let cvatSchemaOk = false;
  let cvatSchemaDetail = 'Không tạo được gói CVAT';
  if (cvatPkg) {
    const rawLabels = JSON.parse(cvatPkg.labelsRawJson) as Array<Record<string, unknown>>;
    const dmJson = JSON.parse(cvatPkg.datumaroDefaultJson) as {
      info?: Record<string, unknown>;
      categories?: { label?: { labels?: unknown[] } };
      items?: Array<{
        id?: string;
        point_cloud?: { path?: string };
        annotations?: Array<{
          type?: string;
          position?: number[];
          rotation?: number[];
          scale?: number[];
          attributes?: { track_id?: unknown };
        }>;
      }>;
    };
    const labelsOk =
      Array.isArray(rawLabels) &&
      rawLabels.length > 0 &&
      rawLabels.every(
        (l) => typeof l.name === 'string' && l.type === 'any' && Array.isArray(l.attributes)
      );
    const infoOk = Boolean(dmJson.info && Object.keys(dmJson.info).length === 0);
    const itemsList = dmJson.items ?? [];
    const annsOk =
      itemsList.length > 0 &&
      itemsList.every(
        (it) =>
          typeof it.id === 'string' &&
          typeof it.point_cloud?.path === 'string' &&
          Array.isArray(it.annotations) &&
          it.annotations.every(
            (a) =>
              a.type === 'cuboid_3d' &&
              a.position?.length === 3 &&
              a.rotation?.length === 3 &&
              a.scale?.length === 3 &&
              (a.attributes?.track_id === undefined ||
                (typeof a.attributes.track_id === 'number' &&
                  Number.isInteger(a.attributes.track_id)))
          )
      );
    cvatSchemaOk = labelsOk && infoOk && annsOk;
    cvatSchemaDetail = `infoKeys=${Object.keys(dmJson.info ?? {}).length} · labels=${rawLabels.length} · items=${itemsList.length} · annsValid=${annsOk}`;
  }
  edgeCases.push({
    id: 'EC11',
    name: 'Gói xuất CVAT 3D thật: info={} rỗng, Labels Raw chuẩn & track_id nguyên',
    category: 'identity',
    passed: cvatSchemaOk,
    detail: cvatSchemaDetail,
  });

  // 12. 3D-BAT ASCII .pcd + OpenLABEL export package check
  const nuTo3dBat = convertDataset(
    getSampleInputForFormat('nuscenes'),
    'nuscenes',
    '3dbat_openlabel',
    { decimalPrecision: 6 }
  );
  const batPkg = nuTo3dBat.ok && nuTo3dBat.files[0]
    ? build3dBatUploadPackage(nuTo3dBat.files[0].content, nuTo3dBat.targetIr?.frames ?? [], 5)
    : null;
  const dummyBin = new Uint8Array(20 * 2);
  const dv = new DataView(dummyBin.buffer);
  dv.setFloat32(0, 1.5, true);
  dv.setFloat32(4, -2.0, true);
  dv.setFloat32(8, 0.25, true);
  dv.setFloat32(12, 12.0, true);
  dv.setFloat32(16, 0.0, true);
  dv.setFloat32(20, 3.0, true);
  dv.setFloat32(24, 4.0, true);
  dv.setFloat32(28, -0.5, true);
  dv.setFloat32(32, 20.0, true);
  dv.setFloat32(36, 1.0, true);
  const asciiPcdText = new TextDecoder().decode(convertPcdBinToPcd(dummyBin, 'ascii'));
  const asciiOk =
    asciiPcdText.includes('DATA ascii') &&
    asciiPcdText.includes('POINTS 2') &&
    asciiPcdText.includes('1.500000 -2.000000 0.250000');
  const batJson = batPkg ? JSON.parse(batPkg.openlabelJson) : null;
  const batFramesOk = Boolean(batJson?.openlabel?.frames?.['0']?.objects);
  edgeCases.push({
    id: 'EC12',
    name: 'Gói xuất 3D-BAT thật: ASCII .pcd v0.7 & OpenLABEL 10-phần tử theo scene',
    category: 'geometry',
    passed: Boolean(batPkg && asciiOk && batFramesOk),
    detail: `asciiPcd=${asciiOk} · frames=${batPkg?.includedFrames ?? 0} · scene=${batPkg?.sceneName ?? '-'}`,
  });

  return edgeCases;
}

export function runAlgorithmEdgeCaseBenchmarks(): EdgeCaseTestResult[] {
  return computeEdgeCases();
}

export function runFullVerificationSuite(): FullMatrixSuiteReport {
  const routes: MatrixRouteResult[] = EIGHT_REQUIRED_ROUTES.map((route) => {
    const rawInput = getSampleInputForFormat(route.source);
    const t0 = performance.now();
    const rt = runRoundTrip(rawInput, route.source, route.target, {
      decimalPrecision: 6,
      calibrationProfile: NUSCENES_MINI_CALIBRATION,
    });
    const elapsed = performance.now() - t0;

    const idRate =
      rt.summary.totalEvaluated > 0
        ? (rt.summary.idExactMatchCount / rt.summary.totalEvaluated) * 100
        : 0;

    return {
      routeLabel: route.label,
      sourceFormat: route.source,
      targetFormat: route.target,
      forwardOk: rt.forward.ok,
      roundTripOk: rt.ok,
      evaluatedCount: rt.summary.totalEvaluated,
      idExactRate: idRate,
      maxCenterErrorM: rt.summary.maxCenterErrorM,
      maxDimErrorM: rt.summary.maxDimErrorM,
      maxCornerErrorM: rt.summary.maxCornerErrorM,
      maxRotErrorRad: rt.summary.maxRotErrorRad,
      maxTargetProjRad: rt.summary.maxTargetProjectionDeltaRad,
      durationMs: elapsed,
      notes: rt.ok
        ? 'Đạt ngưỡng hình học & khôi phục 100% ID'
        : rt.errors[0]?.message ?? 'Chưa đạt ngưỡng nghiệm thu',
    };
  });

  const edgeCases = computeEdgeCases();

  return {
    ranAt: new Date().toISOString(),
    routes,
    edgeCases,
    allRoutesPassed: routes.every((r) => r.forwardOk && r.roundTripOk),
    allEdgeCasesPassed: edgeCases.every((e) => e.passed),
  };
}

/**
 * Run all 8 required bidirectional routes directly on the user's REAL uploaded dataset
 * (by projecting the real dataset into all 4 formats first via Canonical IR, then round-tripping each route).
 */
export function runMatrixOnRealDataset(
  userRawInput: string,
  userSourceFormat: FormatId
): FullMatrixSuiteReport {
  const baseFormats: FormatId[] = [
    'nuscenes',
    'cvat_datumaro',
    '3dbat_openlabel',
    'kitti_tracking',
  ];
  const basePayloads = new Map<FormatId, { ok: boolean; text: string; err?: string }>();

  for (const fmt of baseFormats) {
    if (fmt === userSourceFormat) {
      basePayloads.set(fmt, { ok: true, text: userRawInput });
    } else {
      const conv = convertDataset(userRawInput, userSourceFormat, fmt, {
        decimalPrecision: 6,
        calibrationProfile: NUSCENES_MINI_CALIBRATION,
        cameraPoseSync: 'lidar_timestamp',
      });
      if (conv.ok && conv.files[0]) {
        basePayloads.set(fmt, { ok: true, text: conv.files[0].content });
      } else {
        basePayloads.set(fmt, {
          ok: false,
          text: '',
          err: conv.accounting.errors[0]?.message ?? 'Không thể chuẩn hóa dữ liệu nguồn.',
        });
      }
    }
  }

  const routes: MatrixRouteResult[] = EIGHT_REQUIRED_ROUTES.map((route) => {
    const srcPayload = basePayloads.get(route.source);
    if (!srcPayload || !srcPayload.ok) {
      return {
        routeLabel: route.label,
        sourceFormat: route.source,
        targetFormat: route.target,
        forwardOk: false,
        roundTripOk: false,
        evaluatedCount: 0,
        idExactRate: 0,
        maxCenterErrorM: 0,
        maxDimErrorM: 0,
        maxCornerErrorM: 0,
        maxRotErrorRad: 0,
        maxTargetProjRad: 0,
        durationMs: 0,
        notes: srcPayload?.err ?? 'Không có dữ liệu nguồn hợp lệ.',
      };
    }

    const t0 = performance.now();
    const rt = runRoundTrip(srcPayload.text, route.source, route.target, {
      decimalPrecision: 6,
      calibrationProfile: NUSCENES_MINI_CALIBRATION,
      cameraPoseSync: 'lidar_timestamp',
    });
    const elapsed = performance.now() - t0;

    const idRate =
      rt.summary.totalEvaluated > 0
        ? (rt.summary.idExactMatchCount / rt.summary.totalEvaluated) * 100
        : 0;

    return {
      routeLabel: route.label,
      sourceFormat: route.source,
      targetFormat: route.target,
      forwardOk: rt.forward.ok,
      roundTripOk: rt.ok,
      evaluatedCount: rt.summary.totalEvaluated,
      idExactRate: idRate,
      maxCenterErrorM: rt.summary.maxCenterErrorM,
      maxDimErrorM: rt.summary.maxDimErrorM,
      maxCornerErrorM: rt.summary.maxCornerErrorM,
      maxRotErrorRad: rt.summary.maxRotErrorRad,
      maxTargetProjRad: rt.summary.maxTargetProjectionDeltaRad,
      durationMs: elapsed,
      notes: rt.ok
        ? 'Đạt ngưỡng hình học & khôi phục 100% ID'
        : rt.errors[0]?.message ?? 'Chưa đạt ngưỡng nghiệm thu',
    };
  });

  return {
    ranAt: new Date().toISOString(),
    routes,
    edgeCases: [],
    allRoutesPassed: routes.every((r) => r.forwardOk && r.roundTripOk),
    allEdgeCasesPassed: true,
  };
}

export { FORMAT_LABELS };
