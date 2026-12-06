import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  composeSE3,
  invertSE3,
  quatRotateVec,
  transformPointSE3,
} from '../core/math3d';
import { NUSCENES_MINI_CALIBRATION } from '../core/sampleData';
import { CanonicalCuboid, CanonicalScene, TransformSE3 } from '../core/types';
import {
  EGO_MODEL_LIDAR_HEIGHT,
  generateSyntheticLidarCloud,
  getEgoDisplayPose,
  SimulatorAppMode,
} from '../core/simulatorLoader';

export type SimulatorOverlayMode = 'both' | 'app' | 'source';

interface ThreeLidarCanvasProps {
  appMode: SimulatorAppMode;
  appScene?: CanonicalScene;
  sourceScene?: CanonicalScene;
  kittiGroundZ?: number;
  frameIndex: number;
  selectedObjectId: string | null;
  onSelectObject: (id: string | null) => void;
  overlayMode: SimulatorOverlayMode;
  isolateSelected: boolean;
  showCameraFrustum: boolean;
  cameraPreset: 'perspective' | 'top' | 'chase' | 'focus' | null;
  onCameraPresetHandled: () => void;
}

const CLASS_COLORS: Record<string, number> = {
  car: 0x38bdf8,
  truck: 0xf59e0b,
  bus: 0xa855f7,
  trailer: 0xf97316,
  construction: 0xeab308,
  pedestrian: 0xf43f5e,
  cyclist: 0x22c55e,
  motorcycle: 0x10b981,
  barrier: 0x94a3b8,
  traffic_cone: 0xfbbf24,
  pushable_pullable: 0xec4899,
  bicycle_rack: 0x14b8a6,
  animal: 0xfb7185,
  other: 0x64748b,
};

const SHORT_CLASS_TAG: Record<string, string> = {
  car: 'CAR',
  truck: 'TRK',
  bus: 'BUS',
  trailer: 'TRL',
  construction: 'CON',
  pedestrian: 'PED',
  cyclist: 'CYC',
  motorcycle: 'MOTO',
  barrier: 'BAR',
  traffic_cone: 'CONE',
  pushable_pullable: 'OBJ',
  bicycle_rack: 'RACK',
  animal: 'ANM',
  other: 'OTH',
};

function lidarPosToThree(p: [number, number, number]): THREE.Vector3 {
  return new THREE.Vector3(p[0], p[2], -p[1]);
}

function lidarQuatToThree(q: [number, number, number, number]): THREE.Quaternion {
  // q is [w, x, y, z] in right-handed LiDAR frame
  // Three mapping: (x, y, z)_lidar -> (x, z, -y)_three
  return new THREE.Quaternion(q[1], q[3], -q[2], q[0]).normalize();
}

function getEgoBasisInThree(lidarCalib?: TransformSE3, kittiGroundZ?: number): {
  egoToLidar: TransformSE3;
  originThree: THREE.Vector3;
  fwdThree: THREE.Vector3;
  rightThree: THREE.Vector3;
  groundY: number;
  fwdKey: string;
} {
  const egoToLidar = getEgoDisplayPose(lidarCalib, kittiGroundZ);
  const fwdLidar = quatRotateVec(egoToLidar.rotation, [1, 0, 0]);
  const leftLidar = quatRotateVec(egoToLidar.rotation, [0, 1, 0]);
  const originThree = lidarPosToThree(egoToLidar.translation);
  const fwdThree = lidarPosToThree(fwdLidar).normalize();
  const rightThree = lidarPosToThree([-leftLidar[0], -leftLidar[1], -leftLidar[2]]).normalize();
  const fwdKey = `${fwdLidar[0].toFixed(1)},${fwdLidar[1].toFixed(1)},${fwdLidar[2].toFixed(1)}`;
  return {
    egoToLidar,
    originThree,
    fwdThree,
    rightThree,
    groundY: egoToLidar.translation[2],
    fwdKey,
  };
}

function createLaserDotTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, 'rgba(255, 255, 255, 1.0)');
    grad.addColorStop(0.45, 'rgba(255, 255, 255, 0.85)');
    grad.addColorStop(0.85, 'rgba(255, 255, 255, 0.2)');
    grad.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCuboidTagSprite(tagText: string, accentHex: string, isSelected: boolean): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 56;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 256, 56);
    ctx.font = '700 21px "JetBrains Mono", monospace';
    const textW = Math.min(220, ctx.measureText(tagText).width);
    const boxW = textW + 26;
    const x0 = (256 - boxW) / 2;

    ctx.fillStyle = isSelected ? 'rgba(37, 99, 235, 0.94)' : 'rgba(15, 23, 42, 0.88)';
    ctx.beginPath();
    ctx.roundRect(x0, 10, boxW, 34, 8);
    ctx.fill();

    ctx.strokeStyle = isSelected ? '#bfdbfe' : accentHex;
    ctx.lineWidth = isSelected ? 2 : 1.2;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(tagText, 128, 27.5);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.05, 0.45, 1);
  sprite.renderOrder = isSelected ? 32 : 18;
  return sprite;
}

/**
 * Sculpted Autonomous Research Crossover CAD Mesh in Ego Chassis Coordinates
 * (origin = rear axle on ground y_ego=0, +X_ego = forward nose, -Z_three = Ego left).
 * Transformed at runtime via T_lidar_from_ego = invertSE3(lidarCalibration).
 */
function buildCompositeEgoChassis(): THREE.Group {
  const ego = new THREE.Group();

  // Metallic dark titanium bodywork with automotive clearcoat
  const bodyMat = new THREE.MeshPhysicalMaterial({
    color: 0x1e293b,
    metalness: 0.62,
    roughness: 0.28,
    clearcoat: 0.8,
    clearcoatRoughness: 0.14,
  });

  // Lower rocker trim & diffusers
  const trimMat = new THREE.MeshStandardMaterial({
    color: 0x0b111d,
    metalness: 0.35,
    roughness: 0.65,
  });

  // Tinted panoramic glass canopy
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x050912,
    metalness: 0.15,
    roughness: 0.06,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    reflectivity: 0.95,
  });

  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x090d16,
    roughness: 0.88,
    metalness: 0.08,
  });

  const rimMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.22,
    metalness: 0.88,
  });

  const drlMat = new THREE.MeshBasicMaterial({ color: 0x67e8f9 });
  const tailMat = new THREE.MeshBasicMaterial({ color: 0xf43f5e });

  // 1. Sculpted Side Silhouette Extruded Bodywork (fastback crossover profile)
  const bodyShape = new THREE.Shape();
  bodyShape.moveTo(-0.78, 0.28);
  bodyShape.lineTo(-0.85, 0.62);
  bodyShape.quadraticCurveTo(-0.82, 0.96, -0.58, 1.04); // rear tailgate beltline
  bodyShape.lineTo(-0.18, 1.48); // fastback C-pillar
  bodyShape.quadraticCurveTo(0.25, 1.58, 0.92, 1.58); // sleek roofline
  bodyShape.lineTo(1.48, 1.54); // header
  bodyShape.lineTo(2.14, 1.04); // raked windshield
  bodyShape.quadraticCurveTo(2.75, 0.96, 3.26, 0.82); // aerodynamic hood
  bodyShape.quadraticCurveTo(3.46, 0.72, 3.48, 0.44); // front fascia
  bodyShape.lineTo(3.42, 0.26); // front splitter
  bodyShape.lineTo(2.98, 0.24);
  // Front wheel arch clearance
  bodyShape.absarc(2.58, 0.34, 0.41, 0, Math.PI, false);
  bodyShape.lineTo(0.45, 0.24);
  // Rear wheel arch clearance
  bodyShape.absarc(0.0, 0.34, 0.41, 0, Math.PI, false);
  bodyShape.lineTo(-0.78, 0.28);

  const bodyGeo = new THREE.ExtrudeGeometry(bodyShape, {
    depth: 1.66,
    bevelEnabled: true,
    bevelThickness: 0.1,
    bevelSize: 0.06,
    bevelSegments: 4,
    curveSegments: 16,
  });
  bodyGeo.translate(0, 0, -0.83);
  const bodyMesh = new THREE.Mesh(bodyGeo, bodyMat);
  ego.add(bodyMesh);

  // 2. Side Skirt / Rocker Sill Plates
  const rockerGeo = new THREE.BoxGeometry(1.75, 0.1, 1.82);
  const rocker = new THREE.Mesh(rockerGeo, trimMat);
  rocker.position.set(1.29, 0.27, 0);
  ego.add(rocker);

  // 3. Tinted Greenhouse Glass Canopy
  const glassShape = new THREE.Shape();
  glassShape.moveTo(-0.48, 1.04);
  glassShape.lineTo(-0.12, 1.46);
  glassShape.quadraticCurveTo(0.32, 1.54, 0.92, 1.54);
  glassShape.lineTo(1.44, 1.51);
  glassShape.lineTo(2.1, 1.02);
  glassShape.lineTo(-0.48, 1.04);

  const glassGeo = new THREE.ExtrudeGeometry(glassShape, {
    depth: 1.44,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.03,
    bevelSegments: 2,
    curveSegments: 12,
  });
  glassGeo.translate(0, 0, -0.72);
  const glassMesh = new THREE.Mesh(glassGeo, glassMat);
  ego.add(glassMesh);

  // 4. Dual Aero Roof Crossbars & Brushed Carbon Sensor Plinth
  // Sensor origin in Ego coordinates is (0.9437, 1.8402, 0) (y_three = 1.84)
  const railGeo = new THREE.BoxGeometry(1.15, 0.04, 0.06);
  [-0.52, 0.52].forEach((rz) => {
    const rail = new THREE.Mesh(railGeo, trimMat);
    rail.position.set(0.86, 1.6, rz);
    ego.add(rail);
  });
  const rackBase = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.06, 1.08), trimMat);
  rackBase.position.set(0.94, 1.64, 0);
  ego.add(rackBase);

  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.14, 0.16, 16), trimMat);
  mast.position.set(0.94, 1.74, 0);
  ego.add(mast);

  // 5. Front Ice-Cyan DRL Signature & Rear Crimson Taillight Bar
  const drlBar = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.06, 1.52), drlMat);
  drlBar.position.set(3.48, 0.68, 0);
  ego.add(drlBar);

  [-0.64, 0.64].forEach((zOff) => {
    const headPod = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.09, 0.28), drlMat);
    headPod.position.set(3.42, 0.66, zOff);
    ego.add(headPod);
  });

  const tailBar = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.07, 1.56), tailMat);
  tailBar.position.set(-0.86, 0.88, 0);
  ego.add(tailBar);

  // 6. 4 Sculpted Wheel & Alloy Rim Assemblies touching ground y_ego = 0
  const tireGeo = new THREE.CylinderGeometry(0.35, 0.35, 0.24, 24);
  tireGeo.rotateX(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.25, 18);
  rimGeo.rotateX(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(0.07, 0.07, 0.26, 14);
  hubGeo.rotateX(Math.PI / 2);

  const wheelPositions: [number, number, number][] = [
    [2.58, 0.35, 0.88],
    [2.58, 0.35, -0.88],
    [0.0, 0.35, 0.88],
    [0.0, 0.35, -0.88],
  ];
  wheelPositions.forEach(([wx, wy, wz]) => {
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.position.set(wx, wy, wz);
    ego.add(tire);

    const rim = new THREE.Mesh(rimGeo, rimMat);
    rim.position.set(wx, wy, wz);
    ego.add(rim);

    const hub = new THREE.Mesh(hubGeo, drlMat);
    hub.position.set(wx, wy, wz);
    ego.add(hub);
  });

  // 7. Subtle Ego Corridor Path & Heading Vector on Ground
  const laneFillGeo = new THREE.PlaneGeometry(8.5, 1.85);
  laneFillGeo.rotateX(-Math.PI / 2);
  const laneFillMat = new THREE.MeshBasicMaterial({
    color: 0x3b82f6,
    transparent: true,
    opacity: 0.05,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const laneFill = new THREE.Mesh(laneFillGeo, laneFillMat);
  laneFill.position.set(7.8, 0.015, 0);
  ego.add(laneFill);

  // Ego-aligned subtle lane markings (always aligned with Ego travel axis!)
  const stripeMat = new THREE.MeshBasicMaterial({
    color: 0x334155,
    transparent: true,
    opacity: 0.28,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const dashGeo = new THREE.PlaneGeometry(2.6, 0.08);
  dashGeo.rotateX(-Math.PI / 2);
  for (let dx = -12; dx <= 42; dx += 6) {
    [-1.9, 1.9].forEach((lz) => {
      const dash = new THREE.Mesh(dashGeo, stripeMat);
      dash.position.set(dx, 0.012, lz);
      ego.add(dash);
    });
  }

  // Crisp gold Ego nose indicator arrow ahead of front bumper (+X_ego = Ego nose)
  const arrowGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(3.52, 0.06, 0),
    new THREE.Vector3(4.55, 0.06, 0),
  ]);
  ego.add(
    new THREE.Line(
      arrowGeo,
      new THREE.LineBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.9 })
    )
  );
  const noseTip = new THREE.Mesh(
    new THREE.ConeGeometry(0.14, 0.38, 12),
    new THREE.MeshBasicMaterial({ color: 0xfacc15 })
  );
  noseTip.rotation.z = -Math.PI / 2;
  noseTip.position.set(4.62, 0.06, 0);
  ego.add(noseTip);

  return ego;
}

function buildLidarTurret(): THREE.Group {
  const turret = new THREE.Group();
  const baseRing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.11, 0.13, 0.06, 24),
    new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.85, roughness: 0.25 })
  );
  baseRing.position.y = -0.05;
  turret.add(baseRing);

  const opticRing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.105, 0.105, 0.08, 24),
    new THREE.MeshBasicMaterial({ color: 0x38bdf8 })
  );
  opticRing.position.y = 0.01;
  turret.add(opticRing);

  const topCap = new THREE.Mesh(
    new THREE.CylinderGeometry(0.095, 0.11, 0.04, 24),
    new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.8, roughness: 0.2 })
  );
  topCap.position.y = 0.065;
  turret.add(topCap);

  const haloGeo = new THREE.RingGeometry(0.19, 0.26, 36);
  haloGeo.rotateX(-Math.PI / 2);
  const halo = new THREE.Mesh(
    haloGeo,
    new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  halo.position.y = 0.01;
  turret.add(halo);

  return turret;
}

function makeAxisLabelSprite(text: string, colorHex: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 64, 64);
    ctx.font = '700 38px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 6;
    ctx.strokeStyle = 'rgba(7, 11, 18, 0.92)';
    ctx.strokeText(text, 32, 32);
    ctx.fillStyle = colorHex;
    ctx.fillText(text, 32, 32);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.62, 0.62, 0.62);
  sprite.renderOrder = 30;
  return sprite;
}

function buildLidarAxesGroup(): THREE.Group {
  const group = new THREE.Group();
  const origin = new THREE.Vector3(0, 0, 0);

  // LiDAR convention mapped to Three.js (x_lidar, z_lidar, -y_lidar):
  // +X = Red | +Y = Green | +Z = Blue
  const axesSpec: {
    dir: THREE.Vector3;
    len: number;
    colorNum: number;
    colorHex: string;
    label: string;
  }[] = [
    { dir: new THREE.Vector3(1, 0, 0), len: 2.8, colorNum: 0xef4444, colorHex: '#f87171', label: 'X' },
    { dir: new THREE.Vector3(0, 0, -1), len: 2.8, colorNum: 0x22c55e, colorHex: '#4ade80', label: 'Y' },
    { dir: new THREE.Vector3(0, 1, 0), len: 2.3, colorNum: 0x3b82f6, colorHex: '#60a5fa', label: 'Z' },
  ];

  axesSpec.forEach(({ dir, len, colorNum, colorHex, label }) => {
    const end = dir.clone().multiplyScalar(len);
    const lineGeo = new THREE.BufferGeometry().setFromPoints([origin, end]);
    const lineMat = new THREE.LineBasicMaterial({ color: colorNum });
    group.add(new THREE.Line(lineGeo, lineMat));

    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(0.085, 0.24, 12),
      new THREE.MeshBasicMaterial({ color: colorNum })
    );
    cone.position.copy(end);
    cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    group.add(cone);

    const sprite = makeAxisLabelSprite(label, colorHex);
    sprite.position.copy(dir.clone().multiplyScalar(len + 0.35));
    group.add(sprite);
  });

  return group;
}

function buildCuboidGroup(
  cuboid: CanonicalCuboid,
  isSelected: boolean,
  isOverlay: boolean,
  overlayMode: SimulatorOverlayMode,
  dimmed: boolean
): THREE.Group {
  const group = new THREE.Group();
  const { length, width, height } = cuboid.dimensions;

  const appCompareColor = isSelected ? 0x22d3ee : CLASS_COLORS[cuboid.label] ?? 0x38bdf8;
  const baseColor = isOverlay
    ? 0xf472b6
    : dimmed
      ? 0x475569
      : overlayMode === 'both'
        ? appCompareColor
        : isSelected
          ? 0xfacc15
          : CLASS_COLORS[cuboid.label] ?? 0x38bdf8;

  const boxGeo = new THREE.BoxGeometry(length, height, width);
  const edgesGeo = new THREE.EdgesGeometry(boxGeo);

  if (isOverlay) {
    if (overlayMode === 'source') {
      const hitMat = new THREE.MeshBasicMaterial({
        color: 0xf472b6,
        transparent: true,
        opacity: isSelected ? 0.14 : 0.05,
        depthWrite: false,
      });
      const hitMesh = new THREE.Mesh(boxGeo, hitMat);
      hitMesh.layers.set(1);
      hitMesh.userData.objectId = String(cuboid.objectId.value);
      group.add(hitMesh);
    }

    const lineMat = new THREE.LineDashedMaterial({
      color: isSelected ? 0xff4da6 : baseColor,
      dashSize: 0.45,
      gapSize: 0.34,
      transparent: true,
      opacity: dimmed ? 0.18 : isSelected ? 1.0 : 0.9,
      depthWrite: false,
      depthTest: !(isSelected && overlayMode === 'both'),
    });
    const edges = new THREE.LineSegments(edgesGeo, lineMat);
    edges.computeLineDistances();
    edges.renderOrder = isSelected ? 20 : 10;
    group.add(edges);

    if (!dimmed) {
      const noseGeo = new THREE.SphereGeometry(isSelected ? 0.12 : 0.08, 10, 10);
      const noseMat = new THREE.MeshBasicMaterial({
        color: 0xff4da6,
        depthTest: !isSelected,
      });
      const nose = new THREE.Mesh(noseGeo, noseMat);
      nose.position.set(length / 2 + Math.max(0.32, length * 0.2), 0, 0);
      nose.renderOrder = isSelected ? 21 : 11;
      group.add(nose);
    }
  } else {
    const fillMat = new THREE.MeshBasicMaterial({
      color: baseColor,
      transparent: true,
      opacity: dimmed ? 0.02 : isSelected ? (overlayMode === 'both' ? 0.14 : 0.24) : 0.075,
      depthWrite: false,
    });
    const fillMesh = new THREE.Mesh(boxGeo, fillMat);
    fillMesh.layers.set(1);
    fillMesh.userData.objectId = String(cuboid.objectId.value);
    fillMesh.renderOrder = 1;
    group.add(fillMesh);

    // Grounded footprint shadow pad at base of cuboid
    if (!dimmed) {
      const basePadGeo = new THREE.PlaneGeometry(length, width);
      basePadGeo.rotateX(-Math.PI / 2);
      const basePadMat = new THREE.MeshBasicMaterial({
        color: baseColor,
        transparent: true,
        opacity: isSelected ? 0.32 : 0.14,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const basePad = new THREE.Mesh(basePadGeo, basePadMat);
      basePad.position.y = -height / 2 + 0.015;
      basePad.renderOrder = 1;
      group.add(basePad);
    }

    const edgeMat = new THREE.LineBasicMaterial({
      color: baseColor,
      transparent: true,
      opacity: dimmed ? 0.22 : isSelected ? 0.98 : 0.78,
      depthWrite: false,
    });
    const edges = new THREE.LineSegments(edgesGeo, edgeMat);
    edges.renderOrder = 2;
    group.add(edges);

    if (!dimmed) {
      // Sculpted forward heading arrow (+X_obj)
      const arrowLen = Math.max(0.65, length * 0.42);
      const arrowPts = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(length / 2 + arrowLen * 0.55, 0, 0),
      ]);
      const arrowLine = new THREE.Line(
        arrowPts,
        new THREE.LineBasicMaterial({
          color: isSelected ? 0xe0f2fe : 0xffffff,
          transparent: true,
          opacity: 0.85,
          depthWrite: false,
        })
      );
      group.add(arrowLine);

      const noseCone = new THREE.Mesh(
        new THREE.ConeGeometry(0.12, 0.3, 10),
        new THREE.MeshBasicMaterial({ color: baseColor })
      );
      noseCone.rotation.z = -Math.PI / 2;
      noseCone.position.set(length / 2 + arrowLen * 0.55, 0, 0);
      group.add(noseCone);

      // Show crisp floating ID badge ONLY on the selected cuboid (keeps 3D viewport sleek & uncluttered)
      if (isSelected) {
        const shortTag = `${SHORT_CLASS_TAG[cuboid.label] ?? 'OBJ'} #${String(cuboid.objectId.value).slice(0, 6)}`;
        const accentHex = `#${baseColor.toString(16).padStart(6, '0')}`;
        const sprite = makeCuboidTagSprite(shortTag, accentHex, true);
        sprite.position.set(0, height / 2 + 0.56, 0);
        group.add(sprite);
      }
    }
  }

  group.position.copy(lidarPosToThree(cuboid.center));
  group.quaternion.copy(lidarQuatToThree(cuboid.rotation));

  return group;
}

const _cornerLocal = new THREE.Vector3();
const _cornerPos = new THREE.Vector3();
const _cornerQuat = new THREE.Quaternion();

function buildOverlayCornerPoints(
  cuboids: CanonicalCuboid[],
  selectedObjectId: string | null,
  isolateSelected: boolean
): THREE.Points | null {
  const active = isolateSelected
    ? cuboids.filter((c) => String(c.objectId.value) === selectedObjectId)
    : cuboids;
  if (active.length === 0) return null;

  const positions = new Float32Array(active.length * 8 * 3);
  const colors = new Float32Array(active.length * 8 * 3);
  let ptr = 0;

  active.forEach((c) => {
    const hx = c.dimensions.length / 2;
    const hy = c.dimensions.height / 2;
    const hz = c.dimensions.width / 2;
    const isSel = String(c.objectId.value) === selectedObjectId;
    const r = isSel ? 1.0 : 0.98;
    const g = isSel ? 0.38 : 0.28;
    const b = isSel ? 0.72 : 0.62;

    _cornerPos.copy(lidarPosToThree(c.center));
    _cornerQuat.copy(lidarQuatToThree(c.rotation));

    const signs = [-1, 1];
    for (const sx of signs) {
      for (const sy of signs) {
        for (const sz of signs) {
          _cornerLocal.set(sx * hx, sy * hy, sz * hz).applyQuaternion(_cornerQuat).add(_cornerPos);
          positions[ptr] = _cornerLocal.x;
          positions[ptr + 1] = _cornerLocal.y;
          positions[ptr + 2] = _cornerLocal.z;
          colors[ptr] = r;
          colors[ptr + 1] = g;
          colors[ptr + 2] = b;
          ptr += 3;
        }
      }
    }
  });

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.PointsMaterial({
    size: 7.5,
    sizeAttenuation: false,
    vertexColors: true,
    depthTest: false,
    depthWrite: false,
  });
  const pts = new THREE.Points(geo, mat);
  pts.renderOrder = 25;
  return pts;
}

export const ThreeLidarCanvas: React.FC<ThreeLidarCanvasProps> = ({
  appMode,
  appScene,
  sourceScene,
  kittiGroundZ,
  frameIndex,
  selectedObjectId,
  onSelectObject,
  overlayMode,
  isolateSelected,
  showCameraFrustum,
  cameraPreset,
  onCameraPresetHandled,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const onSelectRef = useRef(onSelectObject);
  onSelectRef.current = onSelectObject;
  const [webglError, setWebglError] = useState<string | null>(null);

  const sceneRefs = useRef<{
    renderer?: THREE.WebGLRenderer;
    scene?: THREE.Scene;
    camera?: THREE.PerspectiveCamera;
    controls?: OrbitControls;
    dynamicGroup?: THREE.Group;
    egoChassis?: THREE.Group;
    roadMesh?: THREE.Mesh;
    grid?: THREE.GridHelper;
    rings?: THREE.Mesh[];
    laserSpriteTex?: THREE.CanvasTexture;
    lastCalibFwdKey?: string;
    requestRender?: () => void;
    isSoftwareGl?: boolean;
    camTransition?: {
      active: boolean;
      goalPos: THREE.Vector3;
      goalTarget: THREE.Vector3;
      lastTime: number;
    };
  }>({});

  // Initialize Three.js once
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglError('Trình duyệt không khởi tạo được WebGL2 cho sân khấu 3D.');
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.1;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth || 800, container.clientHeight || 540);

    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError('Bối cảnh đồ họa WebGL tạm ngưng — đang chờ khôi phục...');
    };
    const onContextRestored = () => {
      setWebglError(null);
      sceneRefs.current.requestRender?.();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(appMode === 'cvat3d' ? 0x0c1322 : 0x0a101d);
    scene.fog = new THREE.FogExp2(appMode === 'cvat3d' ? 0x0c1322 : 0x0a101d, 0.0062);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    pmremGenerator.dispose();

    // 3-Point Studio Perception Lighting (Key + Hemisphere Fill + Subtle Rim)
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x0b1220, 0.95);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xfff7ed, 1.45);
    key.position.set(16, 26, 14);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x60a5fa, 0.85);
    rim.position.set(-18, 12, -16);
    scene.add(rim);

    // Asphalt Road Plane + Precision Grid
    const roadMesh = new THREE.Mesh(
      new THREE.CircleGeometry(70, 72),
      new THREE.MeshBasicMaterial({ color: 0x0f172a, transparent: true, opacity: 0.72 })
    );
    roadMesh.rotation.x = -Math.PI / 2;
    roadMesh.position.y = -1.86;
    scene.add(roadMesh);

    const grid = new THREE.GridHelper(110, 55, 0x24344d, 0x162133);
    grid.position.y = -1.84;
    scene.add(grid);

    // Concentric LiDAR range rings (10m, 20m, 30m, 40m)
    const rings: THREE.Mesh[] = [10, 20, 30, 40].map((radius, idx) => {
      const ringGeo = new THREE.RingGeometry(radius - 0.045, radius + 0.045, 96);
      ringGeo.rotateX(-Math.PI / 2);
      const ringMat = new THREE.MeshBasicMaterial({
        color: idx === 0 ? 0x38bdf8 : 0x334155,
        transparent: true,
        opacity: idx === 0 ? 0.2 : 0.18,
        side: THREE.DoubleSide,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.y = -1.83;
      scene.add(ring);
      return ring;
    });

    // LiDAR Coordinate Axes & Sculpted Sensor Turret fixed at origin (0,0,0)
    scene.add(buildLidarAxesGroup());
    scene.add(buildLidarTurret());

    // Sculpted Autonomous Vehicle Chassis oriented via invertSE3(lidarCalibration)
    const egoChassis = buildCompositeEgoChassis();
    scene.add(egoChassis);

    const dynamicGroup = new THREE.Group();
    scene.add(dynamicGroup);

    const laserSpriteTex = createLaserDotTexture();

    const camera = new THREE.PerspectiveCamera(
      48,
      (container.clientWidth || 800) / (container.clientHeight || 540),
      0.2,
      300
    );
    camera.position.set(-14, 14, 16);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.target.set(14, -0.5, 0);
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.update();

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    };

    const requestRender = () => {
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame((now) => {
        renderDirty = false;
        const tr = sceneRefs.current.camTransition;
        if (tr && tr.active) {
          const dt = Math.min(0.05, Math.max(0.001, (now - tr.lastTime) / 1000));
          tr.lastTime = now;
          const alpha = 1 - Math.exp(-9 * dt);
          camera.position.lerp(tr.goalPos, alpha);
          controls.target.lerp(tr.goalTarget, alpha);
          if (
            camera.position.distanceTo(tr.goalPos) < 0.04 &&
            controls.target.distanceTo(tr.goalTarget) < 0.04
          ) {
            camera.position.copy(tr.goalPos);
            controls.target.copy(tr.goalTarget);
            tr.active = false;
          } else {
            renderDirty = true;
          }
        }

        controls.update();
        renderer.render(scene, camera);
        const done = () => {
          renderBusy = false;
          if (renderDirty) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };

    const handleControlStart = () => {
      if (sceneRefs.current.camTransition) {
        sceneRefs.current.camTransition.active = false;
      }
    };

    controls.addEventListener('start', handleControlStart);
    controls.addEventListener('change', requestRender);

    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointer = new THREE.Vector2();
    let downPos = { x: 0, y: 0 };

    const handlePointerDown = (e: PointerEvent) => {
      downPos = { x: e.clientX, y: e.clientY };
    };

    const handlePointerUp = (e: PointerEvent) => {
      const moveDist = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
      if (moveDist > 5) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(dynamicGroup.children, true);
      if (hits.length > 0 && hits[0].object.userData.objectId) {
        onSelectRef.current(String(hits[0].object.userData.objectId));
      }
    };

    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    renderer.domElement.addEventListener('pointerup', handlePointerUp);

    const ro = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w <= 0 || h <= 0) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    ro.observe(container);

    sceneRefs.current = {
      renderer,
      scene,
      camera,
      controls,
      dynamicGroup,
      egoChassis,
      roadMesh,
      grid,
      rings,
      laserSpriteTex,
      lastCalibFwdKey: '',
      requestRender,
      isSoftwareGl,
    };

    requestRender();

    return () => {
      ro.disconnect();
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      controls.removeEventListener('start', handleControlStart);
      controls.removeEventListener('change', requestRender);
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      renderer.domElement.removeEventListener('pointerup', handlePointerUp);
      controls.dispose();
      laserSpriteTex.dispose();
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
        const mat = (obj as THREE.Mesh).material;
        const disposeMat = (m: THREE.Material) => {
          if ((m as THREE.SpriteMaterial).map) {
            (m as THREE.SpriteMaterial).map?.dispose();
          }
          m.dispose();
        };
        if (Array.isArray(mat)) mat.forEach(disposeMat);
        else if (mat) disposeMat(mat);
      });
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  // Update background tint when switching between CVAT 3D and 3D-BAT
  useEffect(() => {
    const { scene, requestRender } = sceneRefs.current;
    if (!scene) return;
    const bgHex = appMode === 'cvat3d' ? 0x0c1322 : 0x0a101d;
    scene.background = new THREE.Color(bgHex);
    scene.fog = new THREE.FogExp2(bgHex, 0.0062);
    requestRender?.();
  }, [appMode]);

  // Handle camera presets relative to active Ego vehicle forward direction
  useEffect(() => {
    const { camera, controls, requestRender } = sceneRefs.current;
    if (!cameraPreset || !camera || !controls) return;

    const activeFrame = appScene?.frames[frameIndex] ?? sourceScene?.frames[frameIndex];
    const basis = getEgoBasisInThree(activeFrame?.lidarCalibration, kittiGroundZ);
    const { originThree, fwdThree, rightThree } = basis;

    const goalPos = new THREE.Vector3();
    const goalTarget = new THREE.Vector3();

    if (cameraPreset === 'top') {
      goalTarget.copy(originThree).addScaledVector(fwdThree, 15).add(new THREE.Vector3(0, 1.3, 0));
      goalPos.copy(goalTarget).add(new THREE.Vector3(0, 46.5, 0)).addScaledVector(fwdThree, -0.12);
    } else if (cameraPreset === 'chase') {
      goalPos.copy(originThree).addScaledVector(fwdThree, -8.5).add(new THREE.Vector3(0, 5.8, 0));
      goalTarget.copy(originThree).addScaledVector(fwdThree, 18).add(new THREE.Vector3(0, 1.3, 0));
    } else if (cameraPreset === 'focus') {
      const appCuboid = appScene?.frames[frameIndex]?.cuboids.find(
        (c) => String(c.objectId.value) === selectedObjectId
      );
      const srcCuboid = sourceScene?.frames[frameIndex]?.cuboids.find(
        (c) => String(c.objectId.value) === selectedObjectId
      );
      const targetCuboid = appCuboid ?? srcCuboid;
      if (targetCuboid) {
        const center3 = lidarPosToThree(targetCuboid.center);
        const span = Math.max(
          targetCuboid.dimensions.length,
          targetCuboid.dimensions.width,
          targetCuboid.dimensions.height,
          2.2
        );
        goalTarget.copy(center3);
        goalPos
          .copy(center3)
          .addScaledVector(fwdThree, -span * 1.55)
          .addScaledVector(rightThree, span * 1.45)
          .add(new THREE.Vector3(0, span * 1.15, 0));
      } else {
        onCameraPresetHandled();
        return;
      }
    } else {
      goalPos
        .copy(originThree)
        .addScaledVector(fwdThree, -13)
        .addScaledVector(rightThree, 15)
        .add(new THREE.Vector3(0, 14.5, 0));
      goalTarget.copy(originThree).addScaledVector(fwdThree, 14).add(new THREE.Vector3(0, 1.3, 0));
    }

    if (sceneRefs.current.isSoftwareGl) {
      camera.position.copy(goalPos);
      controls.target.copy(goalTarget);
      controls.update();
    } else {
      sceneRefs.current.camTransition = {
        active: true,
        goalPos,
        goalTarget,
        lastTime: performance.now(),
      };
    }
    requestRender?.();
    onCameraPresetHandled();
  }, [cameraPreset, onCameraPresetHandled, appScene, sourceScene, frameIndex, selectedObjectId]);

  // Rebuild frame point cloud, Ego pose, cuboids, and camera frustum
  useEffect(() => {
    const {
      dynamicGroup,
      egoChassis,
      roadMesh,
      grid,
      rings,
      laserSpriteTex,
      camera,
      controls,
      requestRender,
    } = sceneRefs.current;
    if (!dynamicGroup) return;

    while (dynamicGroup.children.length > 0) {
      const child = dynamicGroup.children[0];
      dynamicGroup.remove(child);
      child.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
        const mat = (obj as THREE.Mesh).material;
        const disposeMat = (m: THREE.Material) => {
          if ((m as THREE.SpriteMaterial).map && (m as THREE.SpriteMaterial).map !== laserSpriteTex) {
            (m as THREE.SpriteMaterial).map?.dispose();
          }
          m.dispose();
        };
        if (Array.isArray(mat)) mat.forEach(disposeMat);
        else if (mat) disposeMat(mat);
      });
    }

    const appFrame = appScene?.frames[frameIndex];
    const srcFrame = sourceScene?.frames[frameIndex];
    const activeFrame = appFrame ?? srcFrame;
    const appCuboids = appFrame?.cuboids ?? [];
    const srcCuboids = srcFrame?.cuboids ?? [];

    // 0. Orient Ego Vehicle Chassis & Ground Grid from active frame's lidarCalibration
    const lidarCalib = activeFrame?.lidarCalibration;
    const basis = getEgoBasisInThree(lidarCalib, kittiGroundZ);
    if (egoChassis) {
      egoChassis.position.copy(basis.originThree);
      egoChassis.quaternion.copy(lidarQuatToThree(basis.egoToLidar.rotation));
      egoChassis.scale.y = kittiGroundZ === undefined ? 1 : -kittiGroundZ / EGO_MODEL_LIDAR_HEIGHT;
    }
    if (roadMesh) roadMesh.position.y = basis.groundY - 0.02;
    if (grid) grid.position.y = basis.groundY;
    if (rings) {
      rings.forEach((r) => {
        r.position.y = basis.groundY + 0.01;
      });
    }

    // Re-orient default camera behind Ego vehicle when switching calibration yaw
    const displayKey = `${basis.fwdKey}:${basis.groundY.toFixed(2)}`;
    if (camera && controls && sceneRefs.current.lastCalibFwdKey !== displayKey) {
      sceneRefs.current.lastCalibFwdKey = displayKey;
      const initPos = basis.originThree
        .clone()
        .addScaledVector(basis.fwdThree, -13)
        .addScaledVector(basis.rightThree, 15)
        .add(new THREE.Vector3(0, 14.5, 0));
      const initTarget = basis.originThree
        .clone()
        .addScaledVector(basis.fwdThree, 14)
        .add(new THREE.Vector3(0, 1.3, 0));
      camera.position.copy(initPos);
      controls.target.copy(initTarget);
      controls.update();
    }

    // 1. Circular Laser Point Cloud Sprite Rendering
    const cloudSource = srcCuboids.length > 0 ? srcCuboids : appCuboids;
    const { positions, colors } = generateSyntheticLidarCloud(
      cloudSource, frameIndex, invertSE3(basis.egoToLidar)
    );
    const threePos = new Float32Array(positions.length);
    for (let i = 0; i < positions.length; i += 3) {
      threePos[i] = positions[i];
      threePos[i + 1] = positions[i + 2];
      threePos[i + 2] = -positions[i + 1];
    }

    const ptGeo = new THREE.BufferGeometry();
    ptGeo.setAttribute('position', new THREE.BufferAttribute(threePos, 3));
    ptGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const ptMat = new THREE.PointsMaterial({
      size: 0.14,
      map: laserSpriteTex,
      vertexColors: true,
      sizeAttenuation: true,
      transparent: true,
      alphaTest: 0.05,
      depthWrite: false,
      opacity: isolateSelected ? 0.52 : 0.92,
    });
    const cloud = new THREE.Points(ptGeo, ptMat);
    dynamicGroup.add(cloud);

    // 2. App Cuboids (converted CVAT 3D or 3D-BAT)
    if (overlayMode === 'both' || overlayMode === 'app') {
      appCuboids.forEach((c) => {
        const isSelected = selectedObjectId === String(c.objectId.value);
        const dimmed = isolateSelected && !isSelected;
        dynamicGroup.add(buildCuboidGroup(c, isSelected, false, overlayMode, dimmed));
      });
    }

    // 3. Source Overlay / Source-Only Cuboids
    if ((overlayMode === 'both' || overlayMode === 'source') && srcCuboids.length > 0) {
      srcCuboids.forEach((c) => {
        const isSelected = selectedObjectId === String(c.objectId.value);
        const dimmed = isolateSelected && !isSelected;
        if (isolateSelected && !isSelected && overlayMode === 'both') return;
        dynamicGroup.add(buildCuboidGroup(c, isSelected, true, overlayMode, dimmed));
      });

      const cornerPts = buildOverlayCornerPoints(srcCuboids, selectedObjectId, isolateSelected);
      if (cornerPts) {
        dynamicGroup.add(cornerPts);
      }
    }

    // 4. Optional CAM_FRONT FOV Frustum transformed via actual camToLidar extrinsics
    if (showCameraFrustum) {
      const effLidarCalib = lidarCalib ?? NUSCENES_MINI_CALIBRATION.lidarCalibration!;
      const effCamCalib = activeFrame?.cameraCalibration ?? NUSCENES_MINI_CALIBRATION.cameraCalibration!;
      const effEgo = activeFrame?.egoPose;
      const effCamEgo = activeFrame?.cameraEgoPose ?? effEgo;
      const lidarToCam =
        effEgo && effCamEgo
          ? composeSE3(
              invertSE3(composeSE3(effCamEgo, effCamCalib)),
              composeSE3(effEgo, effLidarCalib)
            )
          : composeSE3(invertSE3(effCamCalib), effLidarCalib);
      const camToLidar = invertSE3(lidarToCam);

      const frustumLen = 28;
      const halfW = frustumLen * 0.65;
      const halfH = frustumLen * 0.36;
      const camPos = lidarPosToThree(transformPointSE3(camToLidar, [0, 0, 0]));
      const camCornersOptical: [number, number, number][] = [
        [-halfW, -halfH, frustumLen],
        [halfW, -halfH, frustumLen],
        [halfW, halfH, frustumLen],
        [-halfW, halfH, frustumLen],
      ];
      const corners = camCornersOptical.map((pt) =>
        lidarPosToThree(transformPointSE3(camToLidar, pt))
      );

      const lines: number[] = [];
      corners.forEach((pt, i) => {
        lines.push(camPos.x, camPos.y, camPos.z, pt.x, pt.y, pt.z);
        const next = corners[(i + 1) % 4];
        lines.push(pt.x, pt.y, pt.z, next.x, next.y, next.z);
      });
      const frustumGeo = new THREE.BufferGeometry();
      frustumGeo.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
      const frustumLines = new THREE.LineSegments(
        frustumGeo,
        new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.34 })
      );
      dynamicGroup.add(frustumLines);
    }

    requestRender?.();
  }, [
    appScene,
    sourceScene,
    kittiGroundZ,
    frameIndex,
    selectedObjectId,
    overlayMode,
    isolateSelected,
    showCameraFrustum,
  ]);

  if (webglError) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[#070b14] text-slate-300 text-sm px-6 text-center">
        {webglError}
      </div>
    );
  }

  return <div ref={mountRef} className="w-full h-full relative select-none" />;
};
