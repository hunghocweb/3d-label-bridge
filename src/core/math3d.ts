import { QuatWXYZ, TransformSE3 } from './types';

export type Mat3 = [
  [number, number, number],
  [number, number, number],
  [number, number, number]
];

export const IDENTITY_QUAT: QuatWXYZ = [1, 0, 0, 0];

export const IDENTITY_SE3: TransformSE3 = {
  translation: [0, 0, 0],
  rotation: [1, 0, 0, 0],
};

export function wrapAnglePi(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a <= -Math.PI) a += 2 * Math.PI;
  return a;
}

export function normalizeQuat(q: QuatWXYZ): QuatWXYZ {
  const [w, x, y, z] = q;
  const n = Math.hypot(w, x, y, z);
  if (n < 1e-12) return [1, 0, 0, 0];
  return [w / n, x / n, y / n, z / n];
}

export function quatMul(a: QuatWXYZ, b: QuatWXYZ): QuatWXYZ {
  const [aw, ax, ay, az] = a;
  const [bw, bx, by, bz] = b;
  return [
    aw * bw - ax * bx - ay * by - az * bz,
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
  ];
}

export function quatInv(q: QuatWXYZ): QuatWXYZ {
  const [w, x, y, z] = normalizeQuat(q);
  return [w, -x, -y, -z];
}

export function quatRotateVec(q: QuatWXYZ, v: [number, number, number]): [number, number, number] {
  const nq = normalizeQuat(q);
  const qv: QuatWXYZ = [0, v[0], v[1], v[2]];
  const res = quatMul(quatMul(nq, qv), quatInv(nq));
  return [res[1], res[2], res[3]];
}

export function quatToMat3(q: QuatWXYZ): Mat3 {
  const [w, x, y, z] = normalizeQuat(q);
  const xx = x * x;
  const yy = y * y;
  const zz = z * z;
  const xy = x * y;
  const xz = x * z;
  const yz = y * z;
  const wx = w * x;
  const wy = w * y;
  const wz = w * z;

  return [
    [1 - 2 * (yy + zz), 2 * (xy - wz), 2 * (xz + wy)],
    [2 * (xy + wz), 1 - 2 * (xx + zz), 2 * (yz - wx)],
    [2 * (xz - wy), 2 * (yz + wx), 1 - 2 * (xx + yy)],
  ];
}

export function mat3ToQuat(m: Mat3): QuatWXYZ {
  const trace = m[0][0] + m[1][1] + m[2][2];
  let w: number, x: number, y: number, z: number;

  if (trace > 0) {
    const s = Math.sqrt(trace + 1.0) * 2;
    w = 0.25 * s;
    x = (m[2][1] - m[1][2]) / s;
    y = (m[0][2] - m[2][0]) / s;
    z = (m[1][0] - m[0][1]) / s;
  } else if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) {
    const s = Math.sqrt(1.0 + m[0][0] - m[1][1] - m[2][2]) * 2;
    w = (m[2][1] - m[1][2]) / s;
    x = 0.25 * s;
    y = (m[0][1] + m[1][0]) / s;
    z = (m[0][2] + m[2][0]) / s;
  } else if (m[1][1] > m[2][2]) {
    const s = Math.sqrt(1.0 + m[1][1] - m[0][0] - m[2][2]) * 2;
    w = (m[0][2] - m[2][0]) / s;
    x = (m[0][1] + m[1][0]) / s;
    y = 0.25 * s;
    z = (m[1][2] + m[2][1]) / s;
  } else {
    const s = Math.sqrt(1.0 + m[2][2] - m[0][0] - m[1][1]) * 2;
    w = (m[1][0] - m[0][1]) / s;
    x = (m[0][2] + m[2][0]) / s;
    y = (m[1][2] + m[2][1]) / s;
    z = 0.25 * s;
  }
  return normalizeQuat([w, x, y, z]);
}

export function mat3Mul(a: Mat3, b: Mat3): Mat3 {
  const out: Mat3 = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      out[i][j] = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j];
    }
  }
  return out;
}

export function mat3Transpose(m: Mat3): Mat3 {
  return [
    [m[0][0], m[1][0], m[2][0]],
    [m[0][1], m[1][1], m[2][1]],
    [m[0][2], m[1][2], m[2][2]],
  ];
}

export function mat3MulVec(m: Mat3, v: [number, number, number]): [number, number, number] {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

/**
 * Geodesic angular distance between two rotations, invariant to q vs -q.
 */
export function quatAngularDistance(q1: QuatWXYZ, q2: QuatWXYZ): number {
  const a = normalizeQuat(q1);
  const b = normalizeQuat(q2);
  const dot = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  const clamped = Math.min(1.0, Math.max(-1.0, dot));
  return 2 * Math.acos(clamped);
}

/** Intrinsic / extrinsic Euler XYZ [rx, ry, rz] (in radians) -> Quaternion [w, x, y, z] */
export function eulerXYZToQuat(rx: number, ry: number, rz: number): QuatWXYZ {
  const qx: QuatWXYZ = [Math.cos(rx / 2), Math.sin(rx / 2), 0, 0];
  const qy: QuatWXYZ = [Math.cos(ry / 2), 0, Math.sin(ry / 2), 0];
  const qz: QuatWXYZ = [Math.cos(rz / 2), 0, 0, Math.sin(rz / 2)];
  return normalizeQuat(quatMul(qz, quatMul(qy, qx)));
}

/** Quaternion [w, x, y, z] -> Euler XYZ [rx, ry, rz] (in radians) */
export function quatToEulerXYZ(q: QuatWXYZ): [number, number, number] {
  const [w, x, y, z] = normalizeQuat(q);
  const sinrCosp = 2 * (w * x + y * z);
  const cosrCosp = 1 - 2 * (x * x + y * y);
  const rx = Math.atan2(sinrCosp, cosrCosp);

  const sinp = 2 * (w * y - z * x);
  const ry = Math.abs(sinp) >= 1 ? Math.sign(sinp) * (Math.PI / 2) : Math.asin(sinp);

  const sinyCosp = 2 * (w * z + x * y);
  const cosyCosp = 1 - 2 * (y * y + z * z);
  const rz = Math.atan2(sinyCosp, cosyCosp);

  return [rx, ry, rz];
}

export function yawZToQuat(yaw: number): QuatWXYZ {
  return [Math.cos(yaw / 2), 0, 0, Math.sin(yaw / 2)];
}

export function quatToYawZ(q: QuatWXYZ): number {
  const [w, x, y, z] = normalizeQuat(q);
  return Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
}

export function transformPointSE3(se3: TransformSE3, p: [number, number, number]): [number, number, number] {
  const rp = quatRotateVec(se3.rotation, p);
  return [
    rp[0] + se3.translation[0],
    rp[1] + se3.translation[1],
    rp[2] + se3.translation[2],
  ];
}

export function invertSE3(se3: TransformSE3): TransformSE3 {
  const invR = quatInv(se3.rotation);
  const negT: [number, number, number] = [
    -se3.translation[0],
    -se3.translation[1],
    -se3.translation[2],
  ];
  return {
    rotation: invR,
    translation: quatRotateVec(invR, negT),
  };
}

export function composeSE3(a: TransformSE3, b: TransformSE3): TransformSE3 {
  const rot = normalizeQuat(quatMul(a.rotation, b.rotation));
  const t = transformPointSE3(a, b.translation);
  return {
    translation: t,
    rotation: rot,
  };
}

/**
 * Basis rotation: LiDAR (X-forward, Y-left, Z-up) -> KITTI Camera (X-right, Y-down, Z-forward).
 * Determinant = +1.
 */
export const R_LIDAR_TO_KITTI_CAM: Mat3 = [
  [0, -1, 0],
  [0, 0, -1],
  [1, 0, 0],
];

export const R_KITTI_CAM_TO_LIDAR: Mat3 = mat3Transpose(R_LIDAR_TO_KITTI_CAM);

export const Q_LIDAR_TO_KITTI_CAM: QuatWXYZ = mat3ToQuat(R_LIDAR_TO_KITTI_CAM);
export const Q_KITTI_CAM_TO_LIDAR: QuatWXYZ = mat3ToQuat(R_KITTI_CAM_TO_LIDAR);

/**
 * Object local frame (front, left, up) expressed in KITTI Camera frame when rotation_y = 0:
 * front = +X_cam, left = +Z_cam, up = -Y_cam
 */
export const B_OBJ_IN_KITTI_CAM0: Mat3 = [
  [1, 0, 0],
  [0, 0, -1],
  [0, 1, 0],
];

export function rotYCamMat3(ry: number): Mat3 {
  const c = Math.cos(ry);
  const s = Math.sin(ry);
  return [
    [c, 0, s],
    [0, 1, 0],
    [-s, 0, c],
  ];
}

/**
 * Project a full 3D orientation in KITTI Camera frame (where object local is front=+X_obj, left=+Y_obj, up=+Z_obj)
 * to KITTI rotation_y and compute residual R_res = P^-1 * R.
 */
export function projectCamOrientationToKittiYaw(
  qCam: QuatWXYZ,
  decimals?: number
): {
  ry: number;
  rySerialized: number;
  projectedQuatCam: QuatWXYZ;
  residualQuat: QuatWXYZ;
  projectionAngleRad: number;
  nearVerticalHeading: boolean;
} {
  const R_cam = quatToMat3(qCam);
  // Front axis of object in camera frame
  const frontCam: [number, number, number] = [R_cam[0][0], R_cam[1][0], R_cam[2][0]];
  const horiz = Math.hypot(frontCam[0], frontCam[2]);
  const nearVerticalHeading = horiz < 1e-3;
  const ry = nearVerticalHeading ? 0 : wrapAnglePi(Math.atan2(-frontCam[2], frontCam[0]));
  const rySerialized = decimals !== undefined ? roundNumber(ry, decimals) : ry;

  // Compute P and R_res using the exact serialized ry so P(rySerialized) * R_res === R_cam
  const P_cam = mat3Mul(rotYCamMat3(rySerialized), B_OBJ_IN_KITTI_CAM0);
  const projectedQuatCam = mat3ToQuat(P_cam);
  const R_res = mat3Mul(mat3Transpose(P_cam), R_cam);
  const residualQuat = mat3ToQuat(R_res);
  const projectionAngleRad = quatAngularDistance(projectedQuatCam, qCam);

  return {
    ry,
    rySerialized,
    projectedQuatCam,
    residualQuat,
    projectionAngleRad,
    nearVerticalHeading,
  };
}

export function reconstructCamOrientationFromKittiYaw(
  ry: number,
  residualQuat?: QuatWXYZ
): QuatWXYZ {
  const P_cam = mat3Mul(rotYCamMat3(ry), B_OBJ_IN_KITTI_CAM0);
  const P_quat = mat3ToQuat(P_cam);
  if (!residualQuat) return P_quat;
  return normalizeQuat(quatMul(P_quat, residualQuat));
}

/**
 * Independent 8-corner computation for any canonical cuboid (length along local X, width along local Y, height along local Z).
 */
export function computeCuboidCorners(
  center: [number, number, number],
  dimensions: { length: number; width: number; height: number },
  rotation: QuatWXYZ
): [number, number, number][] {
  const hl = dimensions.length / 2;
  const hw = dimensions.width / 2;
  const hh = dimensions.height / 2;

  const localCorners: [number, number, number][] = [
    [hl, hw, hh],
    [hl, -hw, hh],
    [-hl, -hw, hh],
    [-hl, hw, hh],
    [hl, hw, -hh],
    [hl, -hw, -hh],
    [-hl, -hw, -hh],
    [-hl, hw, -hh],
  ];

  return localCorners.map((lc) => {
    const r = quatRotateVec(rotation, lc);
    return [center[0] + r[0], center[1] + r[1], center[2] + r[2]];
  });
}

export function roundNumber(val: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(val * factor) / factor;
}

export function computeDigest(text: string): string {
  // Deterministic 64-bit FNV-1a style hex digest for payload integrity checks
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const p1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const p2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `fnv1a64:${p1}${p2}`;
}
