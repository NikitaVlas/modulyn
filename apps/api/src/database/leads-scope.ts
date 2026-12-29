import type { Prisma } from '../generated/prisma/client.js';

/** «Мои» в списке «На сегодня» и утреннем письме (N4): назначенные мне, без ответственного и у отключённых участников. */
export function leadsInScope(userId: string): Prisma.LeadWhereInput {
  return { OR: [{ assignedToId: userId }, { assignedToId: null }, { assignee: { is: { isActive: false } } }] };
}
