// Direct raw nuScenes ZIP / ZIP64 (>4GB) converter for N1-03B Chrome/Edge Extension.
// Extracts ONLY JSON tables + requested .pcd.bin/6-Cam slices via File.slice(),
// producing both CVAT Datumaro 3D and 3D-BAT OpenLABEL bundles.

import { buildStoreZipBytes } from './zipStore.js';

function round6(v) {
  return Math.round(v * 1e6) / 1e6;
}

function normalizeQuat(q) {
  const [w, x, y, z] = q;
  const n = Math.hypot(w, x, y, z);
  return n < 1e-12 ? [1, 0, 0, 0] : [w / n, x / n, y / n, z / n];
}

function quatMul(a, b) {
  const [aw, ax, ay, az] = a;
  const [bw, bx, by, bz] = b;
  return [
    aw * bw - ax * bx - ay * by - az * bz,
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
  ];
}

function quatInv(q) {
  const [w, x, y, z] = normalizeQuat(q);
  return [w, -x, -y, -z];
}

function quatRotateVec(q, v) {
  const nq = normalizeQuat(q);
  const res = quatMul(quatMul(nq, [0, v[0], v[1], v[2]]), quatInv(nq));
  return [res[1], res[2], res[3]];
}

function invertSE3(se3) {
  const invR = quatInv(se3.rotation);
  return {
    rotation: invR,
    translation: quatRotateVec(invR, [-se3.translation[0], -se3.translation[1], -se3.translation[2]]),
  };
}

function composeSE3(a, b) {
  const rot = normalizeQuat(quatMul(a.rotation, b.rotation));
  const rp = quatRotateVec(a.rotation, b.translation);
  return {
    rotation: rot,
    translation: [rp[0] + a.translation[0], rp[1] + a.translation[1], rp[2] + a.translation[2]],
  };
}

function transformPointSE3(se3, p) {
  const rp = quatRotateVec(se3.rotation, p);
  return [rp[0] + se3.translation[0], rp[1] + se3.translation[1], rp[2] + se3.translation[2]];
}

function quatToEulerXYZ(q) {
  const [w, x, y, z] = normalizeQuat(q);
  const rx = Math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y));
  const sinp = 2 * (w * y - z * x);
  const ry = Math.abs(sinp) >= 1 ? Math.sign(sinp) * (Math.PI / 2) : Math.asin(sinp);
  const rz = Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
  return [rx, ry, rz];
}

const CANONICAL_CLASSES = [
  { cvat: 'car', openlabel: 'CAR' },
  { cvat: 'truck', openlabel: 'TRUCK' },
  { cvat: 'bus', openlabel: 'BUS' },
  { cvat: 'trailer', openlabel: 'TRAILER' },
  { cvat: 'construction', openlabel: 'CONSTRUCTION' },
  { cvat: 'pedestrian', openlabel: 'PEDESTRIAN' },
  { cvat: 'cyclist', openlabel: 'BICYCLE' },
  { cvat: 'motorcycle', openlabel: 'MOTORCYCLE' },
  { cvat: 'barrier', openlabel: 'BARRIER' },
  { cvat: 'traffic_cone', openlabel: 'TRAFFIC_CONE' },
  { cvat: 'pushable_pullable', openlabel: 'PUSHABLE_PULLABLE' },
  { cvat: 'bicycle_rack', openlabel: 'BICYCLE_RACK' },
  { cvat: 'animal', openlabel: 'ANIMAL' },
  { cvat: 'other', openlabel: 'OTHER' },
];

const CVAT_CLASS_INDEX = new Map(CANONICAL_CLASSES.map((c, idx) => [c.cvat, idx]));

function mapNuScenesCategory(rawLabel) {
  const norm = String(rawLabel || '').trim().toLowerCase();
  if (norm === 'vehicle.car' || norm === 'car' || norm === 'vehicle.emergency.police') return CANONICAL_CLASSES[0];
  if (norm === 'vehicle.truck' || norm === 'truck' || norm === 'vehicle.emergency.ambulance') return CANONICAL_CLASSES[1];
  if (norm.startsWith('vehicle.bus') || norm === 'bus') return CANONICAL_CLASSES[2];
  if (norm === 'vehicle.trailer' || norm === 'trailer') return CANONICAL_CLASSES[3];
  if (norm === 'vehicle.construction' || norm === 'construction') return CANONICAL_CLASSES[4];
  if (norm.startsWith('human.pedestrian') || norm === 'pedestrian') return CANONICAL_CLASSES[5];
  if (norm === 'vehicle.bicycle' || norm === 'bicycle' || norm === 'cyclist') return CANONICAL_CLASSES[6];
  if (norm === 'vehicle.motorcycle' || norm === 'motorcycle') return CANONICAL_CLASSES[7];
  if (norm === 'movable_object.barrier' || norm === 'barrier') return CANONICAL_CLASSES[8];
  if (norm === 'movable_object.trafficcone' || norm === 'traffic_cone') return CANONICAL_CLASSES[9];
  if (norm === 'movable_object.pushable_pullable') return CANONICAL_CLASSES[10];
  if (norm === 'static_object.bicycle_rack') return CANONICAL_CLASSES[11];
  if (norm === 'animal') return CANONICAL_CLASSES[12];
  return CANONICAL_CLASSES[13];
}

function normalizePathKey(p) {
  return String(p || '').replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
}

function findEntry(sourcePath, byPath, byBase) {
  const norm = normalizePathKey(sourcePath);
  const direct = byPath.get(norm);
  if (direct) return direct;
  for (const [k, entry] of byPath) {
    if (k.endsWith(`/${norm}`) || k === norm) return entry;
  }
  const base = norm.split('/').pop() || '';
  return byBase.get(base);
}

export function convertPcdBinToPcd(binBytes, format = 'binary', pointStride) {
  const totalFloats = Math.floor(binBytes.byteLength / 4);
  if (totalFloats === 0) throw new Error('Tệp .pcd.bin rỗng.');
  const stride = pointStride ?? (binBytes.byteLength % 20 === 0 ? 5 : binBytes.byteLength % 16 === 0 ? 4 : 5);
  const rawCount = Math.floor(totalFloats / stride);
  const inView = new DataView(binBytes.buffer, binBytes.byteOffset, binBytes.byteLength);
  const packed = new Float32Array(rawCount * 4);
  let validCount = 0;

  for (let i = 0; i < rawCount; i++) {
    const base = i * stride * 4;
    const x = inView.getFloat32(base, true);
    const y = inView.getFloat32(base + 4, true);
    const z = inView.getFloat32(base + 8, true);
    const intensity = inView.getFloat32(base + 12, true);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    const out = validCount * 4;
    packed[out] = x;
    packed[out + 1] = y;
    packed[out + 2] = z;
    packed[out + 3] = Number.isFinite(intensity) ? intensity : 0;
    validCount++;
  }

  const headerText =
    `# .PCD v0.7 - Point Cloud Data file format\n` +
    `VERSION 0.7\nFIELDS x y z intensity\nSIZE 4 4 4 4\nTYPE F F F F\nCOUNT 1 1 1 1\n` +
    `WIDTH ${validCount}\nHEIGHT 1\nVIEWPOINT 0 0 0 1 0 0 0\nPOINTS ${validCount}\nDATA ${format}\n`;
  const encoder = new TextEncoder();
  const headerBytes = encoder.encode(headerText);

  if (format === 'ascii') {
    const lines = [];
    for (let i = 0; i < validCount; i++) {
      const b = i * 4;
      lines.push(`${packed[b].toFixed(6)} ${packed[b + 1].toFixed(6)} ${packed[b + 2].toFixed(6)} ${packed[b + 3].toFixed(3)}`);
    }
    const body = encoder.encode(lines.join('\n') + (validCount > 0 ? '\n' : ''));
    const out = new Uint8Array(headerBytes.byteLength + body.byteLength);
    out.set(headerBytes, 0);
    out.set(body, headerBytes.byteLength);
    return out;
  }

  const bodyLen = validCount * 16;
  const out = new Uint8Array(headerBytes.byteLength + bodyLen);
  out.set(headerBytes, 0);
  out.set(new Uint8Array(packed.buffer, 0, bodyLen), headerBytes.byteLength);
  return out;
}

const REQUIRED_TABLES = [
  'scene.json',
  'sample.json',
  'sample_data.json',
  'ego_pose.json',
  'calibrated_sensor.json',
  'category.json',
  'instance.json',
  'sample_annotation.json',
];

const CAM_CHANNEL_RE = /(^|[\\/])cam_(front|front_left|front_right|back|back_left|back_right)([\\/]|_)/i;

export async function indexNuScenesZipForExtension(zipFile, entries, extractBytesFn, onStatus) {
  const tableEntries = new Map();
  const pcdByPath = new Map();
  const pcdByBase = new Map();
  const imgByPath = new Map();
  const imgByBase = new Map();

  for (const e of entries) {
    const lower = e.filename.toLowerCase();
    if (lower.startsWith('__macosx/')) continue;
    const base = lower.split('/').pop() || '';
    if (REQUIRED_TABLES.includes(base) || base === 'sensor.json') {
      if (!tableEntries.has(base)) tableEntries.set(base, e);
      continue;
    }
    if (lower.endsWith('.pcd.bin')) {
      const norm = normalizePathKey(e.filename);
      pcdByPath.set(norm, e);
      if (base) pcdByBase.set(base, e);
      continue;
    }
    if ((lower.endsWith('.jpg') || lower.endsWith('.jpeg') || lower.endsWith('.png')) && CAM_CHANNEL_RE.test(lower)) {
      const norm = normalizePathKey(e.filename);
      imgByPath.set(norm, e);
      if (base) imgByBase.set(base, e);
    }
  }

  for (const req of REQUIRED_TABLES) {
    if (!tableEntries.has(req)) {
      throw new Error(`Thiếu bảng nuScenes "${req}" trong tệp ZIP.`);
    }
  }

  const decoder = new TextDecoder('utf-8');
  const parsedTables = {};
  const list = Array.from(tableEntries.entries());
  for (let i = 0; i < list.length; i++) {
    const [base, entry] = list[i];
    onStatus?.(`Đang giải nén bảng nuScenes ${i + 1}/${list.length}: ${base}...`);
    const bytes = await extractBytesFn(zipFile, entry, 500 * 1024 * 1024);
    parsedTables[base] = JSON.parse(decoder.decode(bytes));
  }

  onStatus?.('Đang lập chỉ mục scene và cuboid nuScenes...');

  const samplesByScene = new Map();
  for (const s of parsedTables['sample.json']) {
    let arr = samplesByScene.get(s.scene_token);
    if (!arr) {
      arr = [];
      samplesByScene.set(s.scene_token, arr);
    }
    arr.push(s);
  }

  const sampleDataBySample = new Map();
  for (const sd of parsedTables['sample_data.json']) {
    if (sd.is_key_frame === false) continue;
    let arr = sampleDataBySample.get(sd.sample_token);
    if (!arr) {
      arr = [];
      sampleDataBySample.set(sd.sample_token, arr);
    }
    arr.push(sd);
  }

  const annotationsBySample = new Map();
  for (const ann of parsedTables['sample_annotation.json']) {
    let arr = annotationsBySample.get(ann.sample_token);
    if (!arr) {
      arr = [];
      annotationsBySample.set(ann.sample_token, arr);
    }
    arr.push(ann);
  }

  const egoPoseByToken = new Map(parsedTables['ego_pose.json'].map((e) => [e.token, e]));
  const calibByToken = new Map(parsedTables['calibrated_sensor.json'].map((c) => [c.token, c]));
  const sensorChannelByToken = new Map((parsedTables['sensor.json'] || []).map((s) => [s.token, s.channel]));
  const instanceByToken = new Map(parsedTables['instance.json'].map((i) => [i.token, i]));
  const categoryByToken = new Map(parsedTables['category.json'].map((c) => [c.token, c.name]));

  return {
    zipFile,
    scenes: parsedTables['scene.json'],
    samplesByScene,
    sampleDataBySample,
    annotationsBySample,
    egoPoseByToken,
    calibByToken,
    sensorChannelByToken,
    instanceByToken,
    categoryByToken,
    pcdByPath,
    pcdByBase,
    imgByPath,
    imgByBase,
  };
}

export async function buildExtensionBundleFromNuScenesScene(
  indexed,
  sceneToken,
  maxMediaFrames,
  extractBytesFn,
  uint8ToBase64Fn,
  onStatus
) {
  const scene = indexed.scenes.find((s) => s.token === sceneToken) || indexed.scenes[0];
  if (!scene) throw new Error('Không tìm thấy scene hợp lệ trong scene.json.');

  const sceneName = scene.name || scene.token;
  const samples = [...(indexed.samplesByScene.get(scene.token) || [])].sort(
    (a, b) => a.timestamp - b.timestamp
  );

  const trackTokenToInt = new Map();
  let nextTrackInt = 1;
  const cvatItems = [];
  const openlabelObjects = {};
  const openlabelFrames = {};
  const frameSpecs = [];
  let totalCuboids = 0;

  for (let frameIdx = 0; frameIdx < samples.length; frameIdx++) {
    const sample = samples[frameIdx];
    const sds = indexed.sampleDataBySample.get(sample.token) || [];

    const resolveChannel = (sd) => {
      const cs = indexed.calibByToken.get(sd.calibrated_sensor_token);
      return (
        sd.channel ||
        cs?.channel ||
        (cs?.sensor_token ? indexed.sensorChannelByToken.get(cs.sensor_token) : undefined) ||
        (sd.filename?.includes('LIDAR_TOP')
          ? 'LIDAR_TOP'
          : sd.filename?.match(/\/(CAM_[A-Z_]+)\//)?.[1] || '')
      );
    };

    const lidarSd = sds.find((sd) => resolveChannel(sd) === 'LIDAR_TOP');
    if (!lidarSd) continue;

    const egoRaw = indexed.egoPoseByToken.get(lidarSd.ego_pose_token);
    const calibRaw = indexed.calibByToken.get(lidarSd.calibrated_sensor_token);
    if (!egoRaw || !calibRaw) continue;

    const egoPose = { translation: egoRaw.translation, rotation: normalizeQuat(egoRaw.rotation) };
    const lidarCalib = { translation: calibRaw.translation, rotation: normalizeQuat(calibRaw.rotation) };
    const worldToLidar = composeSE3(invertSE3(lidarCalib), invertSE3(egoPose));

    const cameraSources = [];
    for (const sd of sds) {
      const ch = resolveChannel(sd);
      if (ch.startsWith('CAM_') && sd.filename) {
        cameraSources.push({ channel: ch, path: sd.filename });
      }
    }

    const stem = String(frameIdx).padStart(6, '0');
    frameSpecs.push({
      frameIndex: frameIdx,
      pcdFilename: `${stem}.pcd`,
      sourceLidarPath: lidarSd.filename,
      cameraSources,
    });

    const anns = indexed.annotationsBySample.get(sample.token) || [];
    const datumaroAnns = [];
    const olFrameObjects = {};

    for (const ann of anns) {
      const inst = indexed.instanceByToken.get(ann.instance_token);
      const rawCat = inst ? indexed.categoryByToken.get(inst.category_token) : 'vehicle.car';
      const mapped = mapNuScenesCategory(rawCat);
      const [width, length, height] = ann.size;

      const centerLidar = transformPointSE3(worldToLidar, ann.translation);
      const rotLidar = normalizeQuat(quatMul(worldToLidar.rotation, normalizeQuat(ann.rotation)));
      const [rx, ry, rz] = quatToEulerXYZ(rotLidar);

      let trackInt = trackTokenToInt.get(ann.instance_token);
      if (!trackInt) {
        trackInt = nextTrackInt++;
        trackTokenToInt.set(ann.instance_token, trackInt);
      }

      datumaroAnns.push({
        id: datumaroAnns.length + 1,
        type: 'cuboid_3d',
        label_id: CVAT_CLASS_INDEX.get(mapped.cvat) ?? 13,
        position: [round6(centerLidar[0]), round6(centerLidar[1]), round6(centerLidar[2])],
        rotation: [round6(rx), round6(ry), round6(rz)],
        scale: [round6(length), round6(width), round6(height)],
        attributes: {
          track_id: trackInt,
        },
      });

      const objKey = String(ann.instance_token);
      if (!openlabelObjects[objKey]) {
        openlabelObjects[objKey] = { name: `${mapped.openlabel}_${objKey}`, type: mapped.openlabel };
      }
      const [qw, qx, qy, qz] = rotLidar;
      olFrameObjects[objKey] = {
        object_data: {
          cuboid: [
            {
              name: 'bbox3d',
              val: [
                round6(centerLidar[0]),
                round6(centerLidar[1]),
                round6(centerLidar[2]),
                round6(qx),
                round6(qy),
                round6(qz),
                round6(qw),
                round6(length),
                round6(width),
                round6(height),
              ],
            },
          ],
        },
      };
      totalCuboids++;
    }

    cvatItems.push({
      id: stem,
      attr: { frame: frameIdx },
      point_cloud: { path: `${stem}.pcd` },
      annotations: datumaroAnns,
    });

    openlabelFrames[String(frameIdx)] = {
      frame_properties: { timestamp: sample.timestamp },
      objects: olFrameObjects,
    };
  }

  const mediaLimit = maxMediaFrames > 0 ? Math.min(maxMediaFrames, cvatItems.length) : cvatItems.length;
  const slicedCvatItems = cvatItems.slice(0, mediaLimit);
  const slicedOlFrames = {};
  for (let i = 0; i < mediaLimit; i++) {
    if (openlabelFrames[String(i)]) slicedOlFrames[String(i)] = openlabelFrames[String(i)];
  }

  const cvatLabelsRaw = CANONICAL_CLASSES.map((c) => ({ name: c.cvat, type: 'any', attributes: [] }));
  const datumaroDataset = {
    info: { format: 'datumaro_3d_cvat', coordinate_system: 'lidar_x_forward_y_left_z_up' },
    categories: { label: { labels: CANONICAL_CLASSES.map((c) => ({ name: c.cvat })) } },
    items: slicedCvatItems,
  };
  const openlabelDataset = {
    openlabel: {
      metadata: { schema_version: '1.0.0', scene_id: sceneName },
      coordinate_systems: { lidar_top: { type: 'sensor_cs', parent: 'ego' } },
      objects: openlabelObjects,
      frames: slicedOlFrames,
    },
  };

  const openlabelJson = JSON.stringify(openlabelDataset, null, 2);
  let cvatMediaZipBytes;
  let threeDBatZipBytes;

  // Build full-scene .PCD + 6-Cam ZIP whenever point clouds exist inside the archive
  const mediaSpecs = frameSpecs.slice(0, mediaLimit);
  const packMediaCount = mediaSpecs.length;
  if (indexed.pcdByPath.size > 0 && packMediaCount > 0) {
    const cvatMediaEntries = [];
    const batMediaEntries = [
      {
        name: `input/nuscenes/${sceneName}/annotations/${sceneName}.json`,
        data: openlabelJson,
      },
    ];

    for (let i = 0; i < packMediaCount; i++) {
      const spec = mediaSpecs[i];
      if (!spec.sourceLidarPath) continue;
      const pcdEntry = findEntry(spec.sourceLidarPath, indexed.pcdByPath, indexed.pcdByBase);
      if (!pcdEntry) continue;

      onStatus?.(`Đang chuyển đổi .pcd.bin + 6-Cam (${i + 1}/${packMediaCount}): ${spec.pcdFilename}...`);
      const binBytes = await extractBytesFn(indexed.zipFile, pcdEntry, 100 * 1024 * 1024);
      const binPcd = convertPcdBinToPcd(binBytes, 'binary');
      const asciiPcd = convertPcdBinToPcd(binBytes, 'ascii');
      const stem = spec.pcdFilename.replace(/\.pcd$/i, '');

      const hasCams = spec.cameraSources.length > 0;
      if (hasCams) {
        cvatMediaEntries.push({ name: `pointcloud/${spec.pcdFilename}`, data: binPcd });
      } else {
        cvatMediaEntries.push({ name: spec.pcdFilename, data: binPcd });
      }
      batMediaEntries.push({ name: `input/nuscenes/${sceneName}/pointclouds/${spec.pcdFilename}`, data: asciiPcd });

      for (const cam of spec.cameraSources) {
        const imgEntry = findEntry(cam.path, indexed.imgByPath, indexed.imgByBase);
        if (imgEntry) {
          const imgBytes = await extractBytesFn(indexed.zipFile, imgEntry, 50 * 1024 * 1024);
          const ext = cam.path.toLowerCase().endsWith('.png') ? 'png' : 'jpg';
          cvatMediaEntries.push({ name: `related_images/${stem}_pcd/${cam.channel}.${ext}`, data: imgBytes });
          batMediaEntries.push({ name: `input/nuscenes/${sceneName}/images/${cam.channel}/${stem}.${ext}`, data: imgBytes });
        }
      }
    }

    if (cvatMediaEntries.length > 0) {
      onStatus?.(`Đang nén toàn bộ ${packMediaCount} frame .PCD + ảnh 6-Cam cho Extension...`);
      cvatMediaZipBytes = buildStoreZipBytes(cvatMediaEntries);
      threeDBatZipBytes = buildStoreZipBytes(batMediaEntries);
    }
  }

  return {
    sceneName,
    sourceFormat: 'nuscenes',
    targetFormat: 'cvat_datumaro',
    frameCount: slicedCvatItems.length,
    cuboidCount: slicedCvatItems.reduce((s, it) => s + it.annotations.length, 0) || totalCuboids,
    cvatLabelsRawJson: JSON.stringify(cvatLabelsRaw),
    cvatDatumaroDefaultJson: JSON.stringify(datumaroDataset, null, 2),
    openlabelJson,
    ...(cvatMediaZipBytes ? { cvatMediaZipBytes } : {}),
    ...(threeDBatZipBytes ? { threeDBatZipBytes } : {}),
    syncedAt: new Date().toISOString(),
  };
}

export function indexKittiTrackingZip(entries) {
  const sequences = new Map();
  const lidarBySequence = new Map();
  const camerasBySequence = new Map();
  const paths = new Map();

  for (const entry of entries) {
    const path = normalizePathKey(entry.filename);
    if (path.startsWith('__macosx/')) continue;
    paths.set(path, entry);
    const label = path.match(/^(.*\/)?label_02\/(\d+)\.txt$/);
    if (label) {
      const [, root = '', id] = label;
      sequences.set(root + id, { name: `kitti_${id}`, token: root + id, root, id, label: entry });
      continue;
    }

    const lidar = path.match(/^(.*\/)?velodyne\/(\d+)\/(\d+)\.bin$/);
    if (lidar) {
      const [, root = '', id, frame] = lidar;
      const key = root + id;
      if (!lidarBySequence.has(key)) lidarBySequence.set(key, new Map());
      lidarBySequence.get(key).set(Number(frame), entry);
      continue;
    }

    const camera = path.match(/^(.*\/)?(image_0[0-3])\/(\d+)\/(\d+)\.(png|jpe?g)$/);
    if (camera) {
      const [, root = '', channel, id, frame, extension] = camera;
      const key = root + id;
      if (!camerasBySequence.has(key)) camerasBySequence.set(key, new Map());
      const frames = camerasBySequence.get(key);
      const frameNumber = Number(frame);
      if (!frames.has(frameNumber)) frames.set(frameNumber, new Map());
      frames.get(frameNumber).set(channel, { channel, extension, entry });
    }
  }

  return [...sequences.values()].map((sequence) => ({
    ...sequence,
    calib: paths.get(`${sequence.root}calib/${sequence.id}.txt`),
    lidar: lidarBySequence.get(sequence.token) ?? new Map(),
    cameras: camerasBySequence.get(sequence.token) ?? new Map(),
  }));
}

function parseKittiCalibration(text, filename) {
  const fields = new Map();
  for (const line of text.split(/\r?\n/)) {
    const [key, ...values] = line.trim().split(/[:\s]+/);
    fields.set(key, values.map(Number));
  }
  const velo = fields.get('Tr_velo_cam') ?? fields.get('Tr_velo_to_cam');
  const rect = fields.get('R_rect') ?? fields.get('R0_rect') ?? [1, 0, 0, 0, 1, 0, 0, 0, 1];
  if (velo?.length !== 12 || rect.length !== 9 || ![...velo, ...rect].every(Number.isFinite)) {
    throw new Error(`Ma trận hiệu chuẩn KITTI không hợp lệ trong "${filename}".`);
  }

  const veloToCamera = [velo.slice(0, 4), velo.slice(4, 8), velo.slice(8, 12)];
  const rectified = [0, 3, 6].map((offset) =>
    [0, 1, 2, 3].map((col) =>
      veloToCamera.reduce((sum, row, axis) => sum + rect[offset + axis] * row[col], 0)
    )
  );
  const [[r00, r01, r02, tx], [r10, r11, r12, ty], [r20, r21, r22, tz]] = rectified;
  // The calibrated camera rotation maps LiDAR into rectified camera coordinates.
  const trace = r00 + r11 + r22;
  const rotation = trace > 0
    ? [1 + trace, r21 - r12, r02 - r20, r10 - r01]
    : r00 > r11 && r00 > r22
      ? [r21 - r12, 1 + r00 - r11 - r22, r01 + r10, r02 + r20]
      : r11 > r22
        ? [r02 - r20, r01 + r10, 1 + r11 - r00 - r22, r12 + r21]
        : [r10 - r01, r02 + r20, r12 + r21, 1 + r22 - r00 - r11];
  return invertSE3({ translation: [tx, ty, tz], rotation });
}

const KITTI_CLASS_ALIASES = new Map([
  ['van', 'car'],
  ['tram', 'bus'],
  ['person_sitting', 'pedestrian'],
]);

export async function buildExtensionBundleFromKittiSequence(zipFile, sequence, extractBytes, onStatus) {
  const { name: sceneName, calib, label, lidar, cameras } = sequence;
  if (!calib) throw new Error(`Sequence ${sceneName} thiếu tệp calib/${sequence.id}.txt.`);
  if (!lidar.size) throw new Error(`Sequence ${sceneName} thiếu LiDAR trong velodyne/${sequence.id}/.`);
  const decoder = new TextDecoder();
  const cameraToLidar = parseKittiCalibration(decoder.decode(await extractBytes(zipFile, calib)), calib.filename);
  const labelText = decoder.decode(await extractBytes(zipFile, label));
  const annotationsByFrame = new Map();
  const openlabelObjects = {};
  for (const [index, line] of labelText.split(/\r?\n/).entries()) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const fields = line.trim().split(/\s+/);
    const [frameNumber, trackId] = fields.slice(0, 2).map(Number);
    const rawType = fields[2]?.toLowerCase();
    if (rawType === 'dontcare') continue;
    const [height, width, length, x, yBottom, z, yaw] = fields.slice(10, 17).map(Number);
    if (
      fields.length < 17 || !Number.isSafeInteger(frameNumber) || frameNumber < 0 ||
      !Number.isSafeInteger(trackId) || trackId < 0 ||
      ![height, width, length, x, yBottom, z, yaw].every(Number.isFinite) ||
      height <= 0 || width <= 0 || length <= 0
    ) {
      throw new Error(`Dòng ${index + 1} trong "${label.filename}" có nhãn KITTI 3D không hợp lệ.`);
    }
    if (!lidar.has(frameNumber)) {
      throw new Error(`Sequence ${sceneName} thiếu LiDAR cho frame KITTI ${frameNumber}.`);
    }
    if (!annotationsByFrame.has(frameNumber)) annotationsByFrame.set(frameNumber, new Map());
    const annotations = annotationsByFrame.get(frameNumber);
    if (annotations.has(trackId)) {
      throw new Error(`Trùng track ID ${trackId} ở frame KITTI ${frameNumber}.`);
    }
    const className = KITTI_CLASS_ALIASES.get(rawType) ?? rawType;
    const labelId = CVAT_CLASS_INDEX.get(className) ?? CVAT_CLASS_INDEX.get('other');
    const center = transformPointSE3(cameraToLidar, [x, yBottom - height / 2, z]).map(round6);
    // At yaw zero the box's local front, left and up are +X, +Z and -Y in KITTI camera coordinates.
    const cameraYaw = [Math.cos(yaw / 2), 0, Math.sin(yaw / 2), 0];
    const cameraBoxAxes = [Math.SQRT1_2, Math.SQRT1_2, 0, 0];
    const rotation = normalizeQuat(quatMul(cameraToLidar.rotation, quatMul(cameraYaw, cameraBoxAxes)));
    const scale = [length, width, height].map(round6);
    const occluded = Number(fields[4]) > 0;
    annotations.set(trackId, { labelId, center, rotation, scale, occluded });
    const type = CANONICAL_CLASSES[labelId].openlabel;
    openlabelObjects[trackId] ??= { name: `${type}_${trackId}`, type };
  }

  const cvatItems = [];
  const openlabelFrames = {};
  const cvatMediaEntries = [];
  const batMediaEntries = [];
  const batDir = `input/nuscenes/${sceneName}`;
  const frames = [...lidar].sort(([a], [b]) => a - b);
  const hasCameras = frames.some(([frameNumber]) => cameras.has(frameNumber));
  let cuboidCount = 0;
  for (const [frameIndex, [frameNumber, lidarEntry]] of frames.entries()) {
    onStatus?.(`Đang chuyển đổi KITTI Tracking ${sceneName} (${frameIndex + 1}/${frames.length} frame)...`);
    const stem = String(frameIndex).padStart(6, '0');
    const pcdPath = `${hasCameras ? 'pointcloud/' : ''}${stem}.pcd`;
    const frameAnnotations = [];
    const frameObjects = {};
    for (const [trackId, annotation] of annotationsByFrame.get(frameNumber) ?? []) {
      const { labelId, center, rotation, scale, occluded } = annotation;
      frameAnnotations.push({
        id: ++cuboidCount,
        type: 'cuboid_3d',
        label_id: labelId,
        group: 0,
        position: center,
        rotation: quatToEulerXYZ(rotation).map(round6),
        scale,
        attributes: { track_id: trackId, occluded },
      });
      const [qw, qx, qy, qz] = rotation;
      frameObjects[trackId] = {
        object_data: {
          cuboid: [{ name: 'bbox3d', val: [...center, ...[qx, qy, qz, qw].map(round6), ...scale] }],
        },
      };
    }
    cvatItems.push({
      id: stem,
      attr: { frame: frameIndex },
      point_cloud: { path: pcdPath },
      annotations: frameAnnotations,
    });
    openlabelFrames[frameIndex] = { objects: frameObjects };

    const lidarBytes = await extractBytes(zipFile, lidarEntry);
    if (!lidarBytes.byteLength || lidarBytes.byteLength % 16 !== 0) {
      throw new Error(`Tệp LiDAR KITTI "${lidarEntry.filename}" không chứa các điểm XYZI float32 hợp lệ.`);
    }
    cvatMediaEntries.push({ name: pcdPath, data: convertPcdBinToPcd(lidarBytes, 'binary', 4) });
    batMediaEntries.push({
      name: `${batDir}/pointclouds/${stem}.pcd`,
      data: convertPcdBinToPcd(lidarBytes, 'ascii', 4),
    });
    for (const { channel, extension, entry } of cameras.get(frameNumber)?.values() ?? []) {
      const data = await extractBytes(zipFile, entry);
      cvatMediaEntries.push({ name: `related_images/${stem}_pcd/${channel}.${extension}`, data });
      const batChannel = channel === 'image_02' ? 'CAM_FRONT' : channel;
      batMediaEntries.push({ name: `${batDir}/images/${batChannel}/${stem}.${extension}`, data });
    }
  }

  onStatus?.(`Đang đóng gói ${frames.length} frame KITTI cho CVAT 3D và 3D-BAT...`);
  const cvatLabels = CANONICAL_CLASSES.map(({ cvat: name }) => ({ name, attributes: [] }));
  const openlabelJson = JSON.stringify({
    openlabel: {
      metadata: { schema_version: '1.0.0', scene_id: sceneName },
      coordinate_systems: { lidar_top: { type: 'sensor_cs', parent: 'ego' } },
      objects: openlabelObjects,
      frames: openlabelFrames,
    },
  });
  batMediaEntries.push({ name: `${batDir}/annotations/${sceneName}.json`, data: openlabelJson });
  return {
    sceneName,
    sourceFormat: 'kitti_tracking',
    targetFormat: 'cvat_datumaro',
    frameCount: frames.length,
    cuboidCount,
    cvatLabelsRawJson: JSON.stringify(cvatLabels.map((label) => ({ ...label, type: 'any' }))),
    cvatDatumaroDefaultJson: JSON.stringify({
      info: { format: 'datumaro_3d_cvat', coordinate_system: 'lidar_x_forward_y_left_z_up' },
      categories: { label: { labels: cvatLabels, attributes: ['occluded'] } },
      items: cvatItems,
    }),
    openlabelJson,
    cvatMediaZipBytes: buildStoreZipBytes(cvatMediaEntries),
    threeDBatZipBytes: buildStoreZipBytes(batMediaEntries),
  };
}
