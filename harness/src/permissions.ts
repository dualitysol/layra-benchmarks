import type { PermissionManifest } from '@layra/rbac';

// Minimal single-permission layout — enough to exercise a real
// bitmask check (@layra/rbac's PermissionEngine.check), same mechanism
// as a production RBAC-guarded endpoint.
export const permissions: PermissionManifest = {
  layoutVersion: 1,
  maxBits: 32,
  permissions: [{ name: 'aggregate.read', bit: 0 }],
};
