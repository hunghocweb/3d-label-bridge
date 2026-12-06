import {
  eulerXYZToQuat,
  normalizeQuat,
  Q_KITTI_CAM_TO_LIDAR,
  quatMul,
  yawZToQuat,
} from './math3d';
import { CalibrationProfile, FormatId } from './types';
import { NuScenesBundle } from './formats/nuscenes';
import { DatumaroDataset } from './formats/cvatDatumaro';
import { OpenLabelDataset } from './formats/openlabel3dbat';

// Authentic nuScenes LIDAR_TOP sensor mounting (~ -90 deg about Z wrt Ego chassis: +Y_lidar = Ego forward, +X_lidar = Ego right)
export const NUSCENES_REAL_LIDAR_ROTATION = normalizeQuat([0.7078, -0.0065, 0.0106, -0.7063]);

// Default Velodyne-aligned vehicle calibration profile (0-deg LiDAR yaw for CVAT/3D-BAT/KITTI samples, Front Camera forward +1.72m)
export const NUSCENES_MINI_CALIBRATION: CalibrationProfile = {
  egoPose: {
    translation: [411.3039, 1180.8904, 0.12],
    rotation: yawZToQuat(0.42),
  },
  lidarCalibration: {
    translation: [0.9437, 0.0, 1.8402],
    rotation: eulerXYZToQuat(0.008, -0.012, 0.015),
  },
  cameraCalibration: {
    translation: [1.722, 0.015, 1.494],
    // Camera optical axes (X-right, Y-down, Z-forward) oriented along vehicle +X with slight yaw/pitch
    rotation: normalizeQuat(quatMul(eulerXYZToQuat(0.005, 0.01, -0.008), Q_KITTI_CAM_TO_LIDAR)),
  },
};

export const SAMPLE_NUSCENES_MINI: NuScenesBundle = {
  scene: {
    token: 'cc8c0bf57f984915a77078b10eb33198',
    name: 'scene-0061',
    first_sample_token: 'ca9a282c9e77460f8360f5641317abaf',
    nbr_samples: 3,
  },
  samples: [
    {
      token: 'ca9a282c9e77460f8360f5641317abaf',
      timestamp: 1532402927647951,
      scene_token: 'cc8c0bf57f984915a77078b10eb33198',
      prev: '',
      next: '39586f9d59004284a7114a68825e8eec',
    },
    {
      token: '39586f9d59004284a7114a68825e8eec',
      timestamp: 1532402928147847,
      scene_token: 'cc8c0bf57f984915a77078b10eb33198',
      prev: 'ca9a282c9e77460f8360f5641317abaf',
      next: '356d81f38dd9473ba590f39e266f54e5',
    },
    {
      token: '356d81f38dd9473ba590f39e266f54e5',
      timestamp: 1532402928647712,
      scene_token: 'cc8c0bf57f984915a77078b10eb33198',
      prev: '39586f9d59004284a7114a68825e8eec',
      next: '',
    },
  ],
  ego_poses: [
    {
      token: 'ego_001',
      timestamp: 1532402927647951,
      translation: [411.3039, 1180.8904, 0.0],
      rotation: yawZToQuat(0.42),
    },
    {
      token: 'ego_002',
      timestamp: 1532402928147847,
      translation: [415.1204, 1182.6122, 0.04],
      rotation: yawZToQuat(0.435),
    },
    {
      token: 'ego_003',
      timestamp: 1532402928647712,
      translation: [418.9912, 1184.4055, 0.08],
      rotation: yawZToQuat(0.45),
    },
  ],
  calibrated_sensors: [
    {
      token: 'calib_lidar_top',
      channel: 'LIDAR_TOP',
      translation: NUSCENES_MINI_CALIBRATION.lidarCalibration!.translation,
      rotation: NUSCENES_REAL_LIDAR_ROTATION,
    },
    {
      token: 'calib_cam_front',
      channel: 'CAM_FRONT',
      translation: NUSCENES_MINI_CALIBRATION.cameraCalibration!.translation,
      rotation: NUSCENES_MINI_CALIBRATION.cameraCalibration!.rotation,
    },
  ],
  sample_data: [
    {
      token: 'sd_l_1',
      sample_token: 'ca9a282c9e77460f8360f5641317abaf',
      ego_pose_token: 'ego_001',
      calibrated_sensor_token: 'calib_lidar_top',
      channel: 'LIDAR_TOP',
      timestamp: 1532402927647951,
    },
    {
      token: 'sd_c_1',
      sample_token: 'ca9a282c9e77460f8360f5641317abaf',
      ego_pose_token: 'ego_001',
      calibrated_sensor_token: 'calib_cam_front',
      channel: 'CAM_FRONT',
      timestamp: 1532402927647951,
    },
    {
      token: 'sd_l_2',
      sample_token: '39586f9d59004284a7114a68825e8eec',
      ego_pose_token: 'ego_002',
      calibrated_sensor_token: 'calib_lidar_top',
      channel: 'LIDAR_TOP',
      timestamp: 1532402928147847,
    },
    {
      token: 'sd_c_2',
      sample_token: '39586f9d59004284a7114a68825e8eec',
      ego_pose_token: 'ego_002',
      calibrated_sensor_token: 'calib_cam_front',
      channel: 'CAM_FRONT',
      timestamp: 1532402928147847,
    },
    {
      token: 'sd_l_3',
      sample_token: '356d81f38dd9473ba590f39e266f54e5',
      ego_pose_token: 'ego_003',
      calibrated_sensor_token: 'calib_lidar_top',
      channel: 'LIDAR_TOP',
      timestamp: 1532402928647712,
    },
    {
      token: 'sd_c_3',
      sample_token: '356d81f38dd9473ba590f39e266f54e5',
      ego_pose_token: 'ego_003',
      calibrated_sensor_token: 'calib_cam_front',
      channel: 'CAM_FRONT',
      timestamp: 1532402928647712,
    },
  ],
  categories: [
    { token: 'cat_car', name: 'vehicle.car' },
    { token: 'cat_truck', name: 'vehicle.truck' },
    { token: 'cat_ped', name: 'human.pedestrian.adult' },
    { token: 'cat_moto', name: 'vehicle.motorcycle' },
  ],
  instances: [
    { token: '9b445e31c7424a12', category_token: 'cat_car' },
    { token: '00042', category_token: 'cat_truck' },
    { token: 'ped_a81d90f', category_token: 'cat_ped' },
    { token: 'moto_3c91f2', category_token: 'cat_moto' },
  ],
  sample_annotations: [
    // Frame 1
    {
      token: 'ann_f1_001',
      sample_token: 'ca9a282c9e77460f8360f5641317abaf',
      instance_token: '9b445e31c7424a12',
      translation: [428.65, 1188.42, 0.88],
      size: [1.92, 4.68, 1.54], // [w, l, h]
      rotation: yawZToQuat(0.45),
      velocity: [6.2, 2.7, 0.0],
      num_lidar_pts: 84,
    },
    {
      token: 'ann_f1_002',
      sample_token: 'ca9a282c9e77460f8360f5641317abaf',
      instance_token: '00042',
      translation: [434.2, 1183.1, 1.62],
      size: [2.48, 7.35, 2.95],
      // Includes slight pitch & roll (e.g. sloped ramp) to test R_res preservation
      rotation: eulerXYZToQuat(0.04, -0.07, 0.42),
      velocity: [5.4, 2.1, 0.0],
      num_lidar_pts: 122,
    },
    {
      token: 'ann_f1_003',
      sample_token: 'ca9a282c9e77460f8360f5641317abaf',
      instance_token: 'ped_a81d90f',
      translation: [421.4, 1190.5, 0.92],
      size: [0.68, 0.72, 1.76],
      // Near -pi boundary yaw
      rotation: yawZToQuat(-3.11),
      velocity: [1.1, -0.4, 0.0],
      num_lidar_pts: 19,
    },
    {
      token: 'ann_f1_004',
      sample_token: 'ca9a282c9e77460f8360f5641317abaf',
      instance_token: 'moto_3c91f2',
      translation: [425.1, 1181.2, 0.79],
      size: [0.85, 2.15, 1.48],
      // Negative quaternion -q equivalence check
      rotation: (() => {
        const q = yawZToQuat(1.98);
        return [-q[0], -q[1], -q[2], -q[3]] as [number, number, number, number];
      })(),
      velocity: [4.2, 1.9, 0.0],
      num_lidar_pts: 28,
    },
    // Frame 2
    {
      token: 'ann_f2_001',
      sample_token: '39586f9d59004284a7114a68825e8eec',
      instance_token: '9b445e31c7424a12',
      translation: [431.75, 1189.77, 0.9],
      size: [1.92, 4.68, 1.54],
      rotation: yawZToQuat(0.46),
      velocity: [6.3, 2.75, 0.0],
      num_lidar_pts: 79,
    },
    {
      token: 'ann_f2_002',
      sample_token: '39586f9d59004284a7114a68825e8eec',
      instance_token: '00042',
      translation: [436.9, 1184.15, 1.64],
      size: [2.48, 7.35, 2.95],
      rotation: eulerXYZToQuat(0.035, -0.068, 0.43),
      velocity: [5.4, 2.1, 0.0],
      num_lidar_pts: 118,
    },
    // Frame 3
    {
      token: 'ann_f3_001',
      sample_token: '356d81f38dd9473ba590f39e266f54e5',
      instance_token: '9b445e31c7424a12',
      translation: [434.9, 1191.15, 0.92],
      size: [1.92, 4.68, 1.54],
      rotation: yawZToQuat(0.47),
      velocity: [6.3, 2.8, 0.0],
      num_lidar_pts: 75,
    },
  ],
};

export const SAMPLE_CVAT_DATUMARO: DatumaroDataset = {
  info: { format: 'datumaro_3d_cvat', version: '1.0' },
  categories: {
    label: {
      labels: [{ name: 'car' }, { name: 'truck' }, { name: 'pedestrian' }, { name: 'motorcycle' }],
    },
  },
  items: [
    {
      id: 'lidar_frame_0001',
      attr: {
        frame: 0,
        scene_id: 'cvat_urban_01',
        timestamp: 1532402927647951,
        ego_pose: NUSCENES_MINI_CALIBRATION.egoPose,
        lidar_calibration: NUSCENES_MINI_CALIBRATION.lidarCalibration,
        camera_calibration: NUSCENES_MINI_CALIBRATION.cameraCalibration,
      },
      annotations: [
        {
          id: 101,
          type: 'cuboid_3d',
          label_id: 0,
          position: [15.42, -2.15, -0.82],
          rotation: [0.02, -0.03, 0.14],
          scale: [4.62, 1.94, 1.52],
          attributes: { track_id: '00017', occluded: false },
        },
        {
          id: 102,
          type: 'cuboid_3d',
          label_id: 1,
          position: [24.8, 3.65, -0.15],
          rotation: [0.04, 0.06, -1.52],
          scale: [7.2, 2.45, 2.9],
          attributes: { track_id: 'trk_heavy_9', occluded: false },
        },
        {
          id: 103,
          type: 'cuboid_3d',
          label_id: 2,
          position: [9.15, 4.2, -0.88],
          rotation: [0.0, 0.0, 3.11],
          scale: [0.74, 0.68, 1.75],
          attributes: { track_id: 7, occluded: false },
        },
      ],
    },
    {
      id: 'lidar_frame_0002',
      attr: {
        frame: 1,
        scene_id: 'cvat_urban_01',
        timestamp: 1532402928147847,
        ego_pose: {
          translation: [414.8, 1182.5, 0.14],
          rotation: yawZToQuat(0.43),
        },
        lidar_calibration: NUSCENES_MINI_CALIBRATION.lidarCalibration,
        camera_calibration: NUSCENES_MINI_CALIBRATION.cameraCalibration,
      },
      annotations: [
        {
          id: 201,
          type: 'cuboid_3d',
          label_id: 0,
          position: [14.1, -2.1, -0.81],
          rotation: [0.02, -0.03, 0.15],
          scale: [4.62, 1.94, 1.52],
          attributes: { track_id: '00017', occluded: false },
        },
        {
          id: 202,
          type: 'cuboid_3d',
          label_id: 3,
          position: [18.5, -5.4, -0.95],
          rotation: [0.0, 0.0, -3.12],
          scale: [2.12, 0.84, 1.46],
          attributes: { track_id: 'moto_04', occluded: false },
        },
      ],
    },
  ],
};

export const SAMPLE_3DBAT_OPENLABEL: OpenLabelDataset = {
  openlabel: {
    metadata: {
      schema_version: '1.0.0',
      scene_id: '3dbat_highway_04',
    },
    objects: {
      'obj_00088': { name: 'CAR_00088', type: 'CAR' },
      'obj_bus_2': { name: 'BUS_2', type: 'BUS' },
      'obj_cyc_3': { name: 'BICYCLE_3', type: 'BICYCLE' },
    },
    frames: {
      '0': {
        frame_properties: {
          timestamp: 1532402927647951,
          ego_pose: NUSCENES_MINI_CALIBRATION.egoPose,
          lidar_calibration: NUSCENES_MINI_CALIBRATION.lidarCalibration,
          camera_calibration: NUSCENES_MINI_CALIBRATION.cameraCalibration,
        },
        objects: {
          'obj_00088': {
            object_data: {
              cuboid: [
                {
                  name: 'bbox3d',
                  // [x, y, z, qx, qy, qz, qw, l, w, h]
                  val: [18.2, -1.85, -0.78, 0.015, -0.025, 0.08, 0.996365, 4.75, 1.96, 1.5],
                },
              ],
            },
          },
          'obj_bus_2': {
            object_data: {
              cuboid: [
                {
                  name: 'bbox3d',
                  val: [29.4, 4.1, 0.1, 0.0, 0.0, -0.707107, 0.707107, 10.8, 2.55, 3.25],
                },
              ],
            },
          },
        },
      },
      '1': {
        frame_properties: {
          timestamp: 1532402928147847,
          ego_pose: {
            translation: [415.0, 1182.7, 0.14],
            rotation: yawZToQuat(0.43),
          },
          lidar_calibration: NUSCENES_MINI_CALIBRATION.lidarCalibration,
          camera_calibration: NUSCENES_MINI_CALIBRATION.cameraCalibration,
        },
        objects: {
          'obj_00088': {
            object_data: {
              cuboid: [
                {
                  name: 'bbox3d',
                  val: [16.9, -1.8, -0.78, 0.015, -0.025, 0.085, 0.995955, 4.75, 1.96, 1.5],
                },
              ],
            },
          },
          'obj_cyc_3': {
            object_data: {
              cuboid: [
                {
                  name: 'bbox3d',
                  val: [11.6, 2.9, -0.92, 0.0, 0.0, 0.9999, 0.014, 1.85, 0.65, 1.62],
                },
              ],
            },
          },
        },
      },
    },
  },
};

export const SAMPLE_KITTI_TRACKING = [
  '0 1 Car 0 0 -1.57 612.1 174.3 688.4 221.5 1.540000 1.920000 4.680000 1.840000 1.490000 16.500000 -1.540000',
  '0 2 Truck 0 1 0.12 240.0 155.2 412.5 289.1 2.950000 2.480000 7.350000 -6.420000 1.620000 24.100000 0.050000',
  '0 3 Pedestrian 0 0 1.48 820.4 162.8 858.1 241.0 1.760000 0.680000 0.720000 4.120000 1.580000 11.800000 1.570796',
  '1 1 Car 0 0 -1.55 615.0 175.0 692.0 223.0 1.540000 1.920000 4.680000 1.780000 1.490000 15.200000 -1.520000',
  '1 4 Cyclist 0 0 -3.10 410.0 169.0 456.0 232.0 1.620000 0.650000 1.850000 -3.150000 1.550000 13.400000 -3.120000',
].join('\n');

export function getSampleInputForFormat(format: FormatId): string {
  switch (format) {
    case 'nuscenes':
      return JSON.stringify(SAMPLE_NUSCENES_MINI, null, 2);
    case 'cvat_datumaro':
      return JSON.stringify(SAMPLE_CVAT_DATUMARO, null, 2);
    case '3dbat_openlabel':
      return JSON.stringify(SAMPLE_3DBAT_OPENLABEL, null, 2);
    case 'kitti_tracking':
      return SAMPLE_KITTI_TRACKING;
  }
}

/** Deliberate fault cases for AC09 validation demo */
export const FAULT_DUPLICATE_ID_CVAT = JSON.stringify(
  {
    categories: { label: { labels: [{ name: 'car' }] } },
    items: [
      {
        id: 'fault_frame_0',
        attr: { frame: 0, scene_id: 'fault_dup_scene' },
        annotations: [
          {
            id: 1,
            type: 'cuboid_3d',
            label_id: 0,
            position: [10, 0, 0],
            rotation: [0, 0, 0],
            scale: [4.5, 1.9, 1.5],
            attributes: { track_id: 'DUP_99' },
          },
          {
            id: 2,
            type: 'cuboid_3d',
            label_id: 0,
            position: [15, 2, 0],
            rotation: [0, 0, 0],
            scale: [4.5, 1.9, 1.5],
            attributes: { track_id: 'DUP_99' },
          },
        ],
      },
    ],
  },
  null,
  2
);
