import { SetMetadata } from '@nestjs/common';

export const ALLOWED_WHILE_DELETING_KEY = 'allowedWhileDeleting';

/**
 * A write that still works in a workspace waiting to be erased: it downloads, or it is about the
 * person or the session rather than the workspace's data.
 */
export function AllowedWhileDeleting() {
  return SetMetadata(ALLOWED_WHILE_DELETING_KEY, true);
}
