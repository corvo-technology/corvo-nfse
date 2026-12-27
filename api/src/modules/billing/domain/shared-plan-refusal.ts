import { ForbiddenException } from '@nestjs/common';

/** Buying, changing and seeing a plan belong to the workspace that pays for it. */
export const sharedPlanRefusal = () =>
  new ForbiddenException({
    code: 'WORKSPACE_PLAN_SHARED',
    message:
      'This workspace uses the plan of another one; plans and purchases are managed there',
  });
