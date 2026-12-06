import { CanonicalClass, FormatId } from './types';

export type SemanticMappingKind = 'exact' | 'policy_merge';

export interface ClassMappingEntry {
  canonical: CanonicalClass;
  nuscenes: string;
  nuscenesReadAliases: string[];
  cvat: string;
  openlabel: string;
  kitti: string;
  kittiReadAliases: string[];
  kittiWriteKind: SemanticMappingKind;
}

export const CLASS_MAPPING_TABLE: ClassMappingEntry[] = [
  {
    canonical: 'car',
    nuscenes: 'vehicle.car',
    nuscenesReadAliases: ['vehicle.car', 'vehicle.emergency.police'],
    cvat: 'car',
    openlabel: 'CAR',
    kitti: 'Car',
    kittiReadAliases: ['Car', 'Van'],
    kittiWriteKind: 'exact',
  },
  {
    canonical: 'truck',
    nuscenes: 'vehicle.truck',
    nuscenesReadAliases: ['vehicle.truck', 'vehicle.emergency.ambulance'],
    cvat: 'truck',
    openlabel: 'TRUCK',
    kitti: 'Truck',
    kittiReadAliases: ['Truck'],
    kittiWriteKind: 'exact',
  },
  {
    canonical: 'bus',
    nuscenes: 'vehicle.bus.rigid',
    nuscenesReadAliases: ['vehicle.bus.rigid', 'vehicle.bus.bendy'],
    cvat: 'bus',
    openlabel: 'BUS',
    kitti: 'Tram',
    kittiReadAliases: ['Tram'],
    kittiWriteKind: 'policy_merge',
  },
  {
    canonical: 'trailer',
    nuscenes: 'vehicle.trailer',
    nuscenesReadAliases: ['vehicle.trailer'],
    cvat: 'trailer',
    openlabel: 'TRAILER',
    kitti: 'Truck',
    kittiReadAliases: [],
    kittiWriteKind: 'policy_merge',
  },
  {
    canonical: 'construction',
    nuscenes: 'vehicle.construction',
    nuscenesReadAliases: ['vehicle.construction'],
    cvat: 'construction',
    openlabel: 'CONSTRUCTION',
    kitti: 'Truck',
    kittiReadAliases: [],
    kittiWriteKind: 'policy_merge',
  },
  {
    canonical: 'pedestrian',
    nuscenes: 'human.pedestrian.adult',
    nuscenesReadAliases: ['human.pedestrian.*'],
    cvat: 'pedestrian',
    openlabel: 'PEDESTRIAN',
    kitti: 'Pedestrian',
    kittiReadAliases: ['Pedestrian', 'Person_sitting'],
    kittiWriteKind: 'exact',
  },
  {
    canonical: 'cyclist',
    nuscenes: 'vehicle.bicycle',
    nuscenesReadAliases: ['vehicle.bicycle'],
    cvat: 'cyclist',
    openlabel: 'BICYCLE',
    kitti: 'Cyclist',
    kittiReadAliases: ['Cyclist'],
    kittiWriteKind: 'policy_merge',
  },
  {
    canonical: 'motorcycle',
    nuscenes: 'vehicle.motorcycle',
    nuscenesReadAliases: ['vehicle.motorcycle'],
    cvat: 'motorcycle',
    openlabel: 'MOTORCYCLE',
    kitti: 'Cyclist',
    kittiReadAliases: [],
    kittiWriteKind: 'policy_merge',
  },
  {
    canonical: 'barrier',
    nuscenes: 'movable_object.barrier',
    nuscenesReadAliases: ['movable_object.barrier'],
    cvat: 'barrier',
    openlabel: 'BARRIER',
    kitti: 'Misc',
    kittiReadAliases: [],
    kittiWriteKind: 'policy_merge',
  },
  {
    canonical: 'traffic_cone',
    nuscenes: 'movable_object.trafficcone',
    nuscenesReadAliases: ['movable_object.trafficcone'],
    cvat: 'traffic_cone',
    openlabel: 'TRAFFIC_CONE',
    kitti: 'Misc',
    kittiReadAliases: [],
    kittiWriteKind: 'policy_merge',
  },
  {
    canonical: 'pushable_pullable',
    nuscenes: 'movable_object.pushable_pullable',
    nuscenesReadAliases: ['movable_object.pushable_pullable'],
    cvat: 'pushable_pullable',
    openlabel: 'PUSHABLE_PULLABLE',
    kitti: 'Misc',
    kittiReadAliases: [],
    kittiWriteKind: 'policy_merge',
  },
  {
    canonical: 'bicycle_rack',
    nuscenes: 'static_object.bicycle_rack',
    nuscenesReadAliases: ['static_object.bicycle_rack'],
    cvat: 'bicycle_rack',
    openlabel: 'BICYCLE_RACK',
    kitti: 'Misc',
    kittiReadAliases: [],
    kittiWriteKind: 'policy_merge',
  },
  {
    canonical: 'animal',
    nuscenes: 'animal',
    nuscenesReadAliases: ['animal'],
    cvat: 'animal',
    openlabel: 'ANIMAL',
    kitti: 'Misc',
    kittiReadAliases: [],
    kittiWriteKind: 'policy_merge',
  },
  {
    canonical: 'other',
    nuscenes: 'movable_object.debris',
    nuscenesReadAliases: ['movable_object.debris'],
    cvat: 'other',
    openlabel: 'OTHER',
    kitti: 'Misc',
    kittiReadAliases: ['Misc'],
    kittiWriteKind: 'policy_merge',
  },
];

export function toCanonicalClass(rawLabel: string): {
  canonical: CanonicalClass;
  exactKnown: boolean;
} {
  const norm = rawLabel.trim().toLowerCase();
  if (norm === 'vehicle.car' || norm === 'car' || norm === 'vehicle.emergency.police' || norm === 'van') {
    return { canonical: 'car', exactKnown: true };
  }
  if (norm === 'vehicle.truck' || norm === 'truck' || norm === 'vehicle.emergency.ambulance') {
    return { canonical: 'truck', exactKnown: true };
  }
  if (norm.startsWith('vehicle.bus') || norm === 'bus' || norm === 'tram') {
    return { canonical: 'bus', exactKnown: true };
  }
  if (norm === 'vehicle.trailer' || norm === 'trailer') {
    return { canonical: 'trailer', exactKnown: true };
  }
  if (norm === 'vehicle.construction' || norm === 'construction') {
    return { canonical: 'construction', exactKnown: true };
  }
  if (norm.startsWith('human.pedestrian') || norm === 'pedestrian' || norm === 'person_sitting') {
    return { canonical: 'pedestrian', exactKnown: true };
  }
  if (norm === 'vehicle.bicycle' || norm === 'cyclist' || norm === 'bicycle') {
    return { canonical: 'cyclist', exactKnown: true };
  }
  if (norm === 'vehicle.motorcycle' || norm === 'motorcycle') {
    return { canonical: 'motorcycle', exactKnown: true };
  }
  if (norm === 'movable_object.barrier' || norm === 'barrier') {
    return { canonical: 'barrier', exactKnown: true };
  }
  if (norm === 'movable_object.trafficcone' || norm === 'traffic_cone') {
    return { canonical: 'traffic_cone', exactKnown: true };
  }
  if (norm === 'movable_object.pushable_pullable' || norm === 'pushable_pullable') {
    return { canonical: 'pushable_pullable', exactKnown: true };
  }
  if (norm === 'static_object.bicycle_rack' || norm === 'bicycle_rack') {
    return { canonical: 'bicycle_rack', exactKnown: true };
  }
  if (norm === 'animal') {
    return { canonical: 'animal', exactKnown: true };
  }
  if (norm === 'misc' || norm === 'other' || norm === 'movable_object.debris') {
    return { canonical: 'other', exactKnown: true };
  }
  return { canonical: 'other', exactKnown: false };
}

export function fromCanonicalClass(
  canonical: CanonicalClass,
  targetFormat: FormatId
): { targetLabel: string; lossyMerge: boolean } {
  const entry =
    CLASS_MAPPING_TABLE.find((e) => e.canonical === canonical) ??
    CLASS_MAPPING_TABLE[CLASS_MAPPING_TABLE.length - 1];
  switch (targetFormat) {
    case 'nuscenes':
      return {
        targetLabel: entry.nuscenes,
        lossyMerge: canonical === 'other',
      };
    case 'cvat_datumaro':
      return { targetLabel: entry.cvat, lossyMerge: false };
    case '3dbat_openlabel':
      return { targetLabel: entry.openlabel, lossyMerge: false };
    case 'kitti_tracking': {
      return {
        targetLabel: entry.kitti,
        lossyMerge: entry.kittiWriteKind === 'policy_merge',
      };
    }
  }
}
