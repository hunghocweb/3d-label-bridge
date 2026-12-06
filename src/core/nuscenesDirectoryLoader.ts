import { NuScenesBundle } from './formats/nuscenes';

export interface NuScenesSceneSummary {
  token: string;
  name: string;
  nbrSamples: number;
  description?: string;
}

export interface NuScenesTablesRaw {
  scenes: {
    token: string;
    name: string;
    first_sample_token: string;
    nbr_samples: number;
    description?: string;
  }[];
  samples: NuScenesBundle['samples'];
  ego_poses: NuScenesBundle['ego_poses'];
  calibrated_sensors: {
    token: string;
    sensor_token?: string;
    channel?: string;
    translation: [number, number, number];
    rotation: [number, number, number, number];
    camera_intrinsic?: number[][];
  }[];
  sensors?: {
    token: string;
    channel: string;
    modality?: string;
  }[];
  sample_data: {
    token: string;
    sample_token: string;
    ego_pose_token: string;
    calibrated_sensor_token: string;
    channel?: string;
    filename?: string;
    is_key_frame?: boolean;
    timestamp: number;
  }[];
  categories: NuScenesBundle['categories'];
  instances: NuScenesBundle['instances'];
  sample_annotations: NuScenesBundle['sample_annotations'];
}

export interface IndexedNuScenesTables {
  scenes: NuScenesTablesRaw['scenes'];
  samplesByScene: Map<string, NuScenesBundle['samples']>;
  sampleDataBySample: Map<string, NuScenesTablesRaw['sample_data']>;
  annotationsBySample: Map<string, NuScenesBundle['sample_annotations']>;
  egoPoseByToken: Map<string, NuScenesBundle['ego_poses'][number]>;
  calibByToken: Map<string, NuScenesTablesRaw['calibrated_sensors'][number]>;
  sensorChannelByToken: Map<string, string>;
  instanceByToken: Map<string, NuScenesBundle['instances'][number]>;
  categoryByToken: Map<string, NuScenesBundle['categories'][number]>;
}

const REQUIRED_NUSCENES_FILES = [
  'scene.json',
  'sample.json',
  'sample_data.json',
  'ego_pose.json',
  'calibrated_sensor.json',
  'category.json',
  'instance.json',
  'sample_annotation.json',
];

export function hasNuScenesSplitTables(filenames: string[]): boolean {
  const basenames = new Set(filenames.map((f) => f.split('/').pop()?.toLowerCase() ?? ''));
  return REQUIRED_NUSCENES_FILES.every((req) => basenames.has(req));
}

export function parseNuScenesSplitTables(
  filesByName: Record<string, string>
): NuScenesTablesRaw {
  const getTable = (name: string) => {
    const key = Object.keys(filesByName).find(
      (k) => (k.split('/').pop()?.toLowerCase() ?? '') === name
    );
    if (!key) throw new Error(`Thiếu bảng nuScenes "${name}".`);
    return JSON.parse(filesByName[key]);
  };

  const sensorKey = Object.keys(filesByName).find(
    (k) => (k.split('/').pop()?.toLowerCase() ?? '') === 'sensor.json'
  );

  return {
    scenes: getTable('scene.json'),
    samples: getTable('sample.json'),
    sample_data: getTable('sample_data.json'),
    ego_poses: getTable('ego_pose.json'),
    calibrated_sensors: getTable('calibrated_sensor.json'),
    sensors: sensorKey ? JSON.parse(filesByName[sensorKey]) : undefined,
    categories: getTable('category.json'),
    instances: getTable('instance.json'),
    sample_annotations: getTable('sample_annotation.json'),
  };
}

export function indexNuScenesTables(tables: NuScenesTablesRaw): IndexedNuScenesTables {
  const samplesByScene = new Map<string, NuScenesBundle['samples']>();
  for (const s of tables.samples) {
    let arr = samplesByScene.get(s.scene_token);
    if (!arr) {
      arr = [];
      samplesByScene.set(s.scene_token, arr);
    }
    arr.push(s);
  }

  const sampleDataBySample = new Map<string, NuScenesTablesRaw['sample_data']>();
  for (const sd of tables.sample_data) {
    if (sd.is_key_frame === false) continue;
    let arr = sampleDataBySample.get(sd.sample_token);
    if (!arr) {
      arr = [];
      sampleDataBySample.set(sd.sample_token, arr);
    }
    arr.push(sd);
  }

  const annotationsBySample = new Map<string, NuScenesBundle['sample_annotations']>();
  for (const ann of tables.sample_annotations) {
    let arr = annotationsBySample.get(ann.sample_token);
    if (!arr) {
      arr = [];
      annotationsBySample.set(ann.sample_token, arr);
    }
    arr.push(ann);
  }

  const egoPoseByToken = new Map(tables.ego_poses.map((e) => [e.token, e]));
  const calibByToken = new Map(tables.calibrated_sensors.map((c) => [c.token, c]));
  const sensorChannelByToken = new Map<string, string>();
  tables.sensors?.forEach((s) => sensorChannelByToken.set(s.token, s.channel));
  const instanceByToken = new Map(tables.instances.map((i) => [i.token, i]));
  const categoryByToken = new Map(tables.categories.map((c) => [c.token, c]));

  return {
    scenes: tables.scenes,
    samplesByScene,
    sampleDataBySample,
    annotationsBySample,
    egoPoseByToken,
    calibByToken,
    sensorChannelByToken,
    instanceByToken,
    categoryByToken,
  };
}

export function buildNuScenesSceneBundleFromIndex(
  indexed: IndexedNuScenesTables,
  sceneToken: string
): NuScenesBundle {
  const scene = indexed.scenes.find((s) => s.token === sceneToken) ?? indexed.scenes[0];
  if (!scene) {
    throw new Error('Không tìm thấy scene hợp lệ trong bảng scene.json.');
  }

  const sceneSamples = indexed.samplesByScene.get(scene.token) ?? [];
  const sceneSampleData: NuScenesBundle['sample_data'] = [];
  const sceneAnnotations: NuScenesBundle['sample_annotations'] = [];
  const usedEgoTokens = new Set<string>();
  const usedCalibTokens = new Set<string>();
  const usedInstanceTokens = new Set<string>();

  for (const sample of sceneSamples) {
    const sds = indexed.sampleDataBySample.get(sample.token) ?? [];
    for (const sd of sds) {
      const cs = indexed.calibByToken.get(sd.calibrated_sensor_token);
      const ch =
        sd.channel ??
        cs?.channel ??
        (cs?.sensor_token ? indexed.sensorChannelByToken.get(cs.sensor_token) : undefined) ??
        (sd.filename?.includes('LIDAR_TOP')
          ? 'LIDAR_TOP'
          : sd.filename?.match(/\/(CAM_[A-Z_]+)\//)?.[1] ?? '');

      const isAllowedCam =
        ch === 'CAM_FRONT' ||
        ch === 'CAM_FRONT_LEFT' ||
        ch === 'CAM_FRONT_RIGHT' ||
        ch === 'CAM_BACK' ||
        ch === 'CAM_BACK_LEFT' ||
        ch === 'CAM_BACK_RIGHT';
      if (ch !== 'LIDAR_TOP' && !isAllowedCam) continue;

      usedEgoTokens.add(sd.ego_pose_token);
      usedCalibTokens.add(sd.calibrated_sensor_token);
      sceneSampleData.push({
        token: sd.token,
        sample_token: sd.sample_token,
        ego_pose_token: sd.ego_pose_token,
        calibrated_sensor_token: sd.calibrated_sensor_token,
        channel: ch,
        ...(sd.filename ? { filename: sd.filename } : {}),
        timestamp: sd.timestamp,
      });
    }

    const anns = indexed.annotationsBySample.get(sample.token) ?? [];
    for (const ann of anns) {
      sceneAnnotations.push(ann);
      usedInstanceTokens.add(ann.instance_token);
    }
  }

  const sceneInstances: NuScenesBundle['instances'] = [];
  const usedCategoryTokens = new Set<string>();
  for (const tok of usedInstanceTokens) {
    const inst = indexed.instanceByToken.get(tok);
    if (inst) {
      sceneInstances.push(inst);
      usedCategoryTokens.add(inst.category_token);
    }
  }

  const sceneCategories: NuScenesBundle['categories'] = [];
  for (const tok of usedCategoryTokens) {
    const cat = indexed.categoryByToken.get(tok);
    if (cat) sceneCategories.push(cat);
  }

  const sceneEgoPoses: NuScenesBundle['ego_poses'] = [];
  for (const tok of usedEgoTokens) {
    const ep = indexed.egoPoseByToken.get(tok);
    if (ep) sceneEgoPoses.push(ep);
  }

  const sceneCalibratedSensors: NuScenesBundle['calibrated_sensors'] = [];
  for (const tok of usedCalibTokens) {
    const c = indexed.calibByToken.get(tok);
    if (c) {
      sceneCalibratedSensors.push({
        token: c.token,
        channel:
          c.channel ??
          (c.sensor_token ? indexed.sensorChannelByToken.get(c.sensor_token) : undefined) ??
          'LIDAR_TOP',
        translation: c.translation,
        rotation: c.rotation,
        ...(c.camera_intrinsic ? { camera_intrinsic: c.camera_intrinsic } : {}),
      });
    }
  }

  return {
    scene: {
      token: scene.token,
      name: scene.name,
      first_sample_token: scene.first_sample_token,
      nbr_samples: sceneSamples.length,
    },
    samples: sceneSamples,
    ego_poses: sceneEgoPoses,
    calibrated_sensors: sceneCalibratedSensors,
    sample_data: sceneSampleData,
    categories: sceneCategories,
    instances: sceneInstances,
    sample_annotations: sceneAnnotations,
  };
}

export function buildNuScenesSceneBundle(
  tables: NuScenesTablesRaw,
  sceneToken: string
): NuScenesBundle {
  return buildNuScenesSceneBundleFromIndex(indexNuScenesTables(tables), sceneToken);
}
