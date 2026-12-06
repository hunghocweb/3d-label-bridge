export type FormatId =
  | 'cvat_datumaro'
  | '3dbat_openlabel'
  | 'nuscenes'
  | 'kitti_tracking';

export type CoordinateFrame = 'global' | 'ego' | 'lidar' | 'camera';

export type CanonicalClass =
  | 'car'
  | 'truck'
  | 'bus'
  | 'trailer'
  | 'construction'
  | 'pedestrian'
  | 'cyclist'
  | 'motorcycle'
  | 'barrier'
  | 'traffic_cone'
  | 'pushable_pullable'
  | 'bicycle_rack'
  | 'animal'
  | 'other';

export interface Vec3 {
  0: number;
  1: number;
  2: number;
}

/** Quaternion stored strictly as [w, x, y, z] */
export type QuatWXYZ = [number, number, number, number];

export interface TransformSE3 {
  translation: [number, number, number];
  rotation: QuatWXYZ;
}

export interface TypedId {
  value: string | number;
  valueType: 'string' | 'number';
  sourceField: string;
  synthetic?: boolean;
}

export interface CanonicalCuboid {
  recordKey: string;
  objectId: TypedId;
  annotationId?: TypedId;
  label: CanonicalClass;
  sourceLabel: string;
  /** Geometric center [x, y, z] in meters */
  center: [number, number, number];
  /** Explicit dimensions in meters */
  dimensions: {
    length: number;
    width: number;
    height: number;
  };
  /** Orientation [w, x, y, z] */
  rotation: QuatWXYZ;
  coordinateFrame: CoordinateFrame;
  velocity?: [number, number, number];
  attributes?: Record<string, string | number | boolean>;
}

export interface KittiIgnoredRegion {
  frameId: string;
  frameIndex: number;
  rawLine: string;
  bbox: [number, number, number, number];
}

export interface FrameCameraView {
  channel: string;
  filename?: string;
  egoPose?: TransformSE3;
  calibration: TransformSE3;
  intrinsic?: number[][];
  projection?: number[];
  imageOnly?: boolean;
}

export interface KittiTrackingMedia {
  sequenceId: string;
  calibrationText?: string;
  camerasByFrame: Record<number, { channel: string; filename: string }[]>;
  lidarByFrame?: Record<number, string>;
}

export interface CanonicalFrame {
  frameId: string;
  frameIndex: number;
  timestamp?: number;
  /** ego -> global (at LiDAR / sample timestamp) */
  egoPose?: TransformSE3;
  /** ego -> global (at CAM_FRONT timestamp when camera differs from LiDAR timestamp) */
  cameraEgoPose?: TransformSE3;
  /** lidar -> ego */
  lidarCalibration?: TransformSE3;
  /** camera -> ego */
  cameraCalibration?: TransformSE3;
  /** optional source LiDAR point cloud relative path (e.g. samples/LIDAR_TOP/...pcd.bin) */
  lidarFilename?: string;
  /** optional source front camera relative path (e.g. samples/CAM_FRONT/...jpg) */
  cameraFilename?: string;
  /** optional 3x3 pinhole intrinsic matrix [[fx,0,cx],[0,fy,cy],[0,0,1]] */
  cameraIntrinsic?: number[][];
  /** all available synchronized camera views (e.g. 6-cam nuScenes rig) */
  cameraViews?: FrameCameraView[];
  cuboids: CanonicalCuboid[];
  ignoredRegions?: KittiIgnoredRegion[];
}

export interface CanonicalScene {
  sceneId: string;
  sourceFormat: FormatId;
  coordinateFrame: CoordinateFrame;
  calibrationSource: 'real_nuscenes' | 'user_provided' | 'synthetic_demo';
  frames: CanonicalFrame[];
}

export interface SidecarRecordEntry {
  sceneId: string;
  frameId: string;
  targetFrameId?: string;
  targetIndex: number;
  targetTrackId: string | number;
  targetAnnotationId?: string | number;
  originalObjectId: TypedId;
  originalAnnotationId?: TypedId;
  originalLabel: string;
  sourceCoordinateFrame: CoordinateFrame;
  /** Residual rotation R_res = inverse(P) * R in object local frame when target is yaw-only */
  rotationResidualQuat?: QuatWXYZ;
  /** Target yaw deviation in radians due to yaw-only projection */
  projectionAngleRad?: number;
  lossNotes: string[];
  originalVelocity?: [number, number, number];
  originalAttributes?: Record<string, string | number | boolean>;
}

export interface SidecarFrameCalibration {
  sceneId: string;
  frameId: string;
  targetFrameId?: string;
  frameIndex: number;
  timestamp?: number;
  egoPose?: TransformSE3;
  cameraEgoPose?: TransformSE3;
  lidarCalibration?: TransformSE3;
  cameraCalibration?: TransformSE3;
}

export interface SidecarMetadata {
  schemaVersion: '1.0.0';
  packageId: string;
  payloadDigest: string;
  metadataDigest?: string;
  sourceFormat: FormatId;
  targetFormat: FormatId;
  createdAt: string;
  calibrationSource: CanonicalScene['calibrationSource'];
  frameCalibrations: SidecarFrameCalibration[];
  records: SidecarRecordEntry[];
  ignoredRegions?: KittiIgnoredRegion[];
}

export interface DiagnosticIssue {
  code: string;
  message: string;
  sceneId?: string;
  frameId?: string;
  objectId?: string;
}

export interface FieldDisposition {
  field: string;
  status: 'direct' | 'metadata' | 'dropped';
  note: string;
}

export interface AccountingReport {
  totalInput: number;
  converted: number;
  rejected: number;
  simplified: number;
  preservedViaMetadata: number;
  warnings: DiagnosticIssue[];
  errors: DiagnosticIssue[];
  fieldDisposition: FieldDisposition[];
}

export interface ConversionOutputFile {
  filename: string;
  content: string;
  mimeType: string;
}

export interface ConversionResult {
  ok: boolean;
  sourceFormat: FormatId;
  targetFormat: FormatId;
  sourceIr?: CanonicalScene;
  targetIr?: CanonicalScene;
  files: ConversionOutputFile[];
  metadata?: SidecarMetadata;
  accounting: AccountingReport;
  durationMs: number;
}

export interface ObjectComparisonRow {
  sceneId: string;
  frameId: string;
  sourceObjectId: string;
  sourceObjectIdType: 'string' | 'number';
  targetTrackId: string;
  restoredObjectId: string;
  restoredObjectIdType: 'string' | 'number';
  idExactMatch: boolean;
  annotationIdMatch: boolean;
  sourceLabel: string;
  restoredLabel: string;
  classMatch: boolean;
  centerErrorM: number;
  maxDimErrorM: number;
  maxCornerErrorM: number;
  targetProjectionDeltaRad: number;
  restoredRotErrorRad: number;
  passed: boolean;
  notes: string[];
}

export interface RoundTripReport {
  ok: boolean;
  forward: ConversionResult;
  backward?: ConversionResult;
  comparisons: ObjectComparisonRow[];
  summary: {
    totalEvaluated: number;
    fullPassCount: number;
    idExactMatchCount: number;
    maxCenterErrorM: number;
    p95CenterErrorM: number;
    meanCenterErrorM: number;
    maxDimErrorM: number;
    maxCornerErrorM: number;
    maxRotErrorRad: number;
    maxTargetProjectionDeltaRad: number;
    thresholds: {
      positionM: number;
      dimensionM: number;
      cornerM: number;
      rotationRad: number;
    };
  };
  errors: DiagnosticIssue[];
}

export interface CalibrationProfile {
  egoPose?: TransformSE3;
  cameraEgoPose?: TransformSE3;
  lidarCalibration?: TransformSE3;
  cameraCalibration?: TransformSE3;
}

export interface ConvertOptions {
  kittiTrackingMedia?: KittiTrackingMedia;
  decimalPrecision?: number;
  calibrationProfile?: CalibrationProfile;
  sidecarMetadataJson?: string;
  allowSyntheticDemo?: boolean;
  useMetadataForReverse?: boolean;
  cameraPoseSync?: 'camera_timestamp' | 'lidar_timestamp';
}
