import { getCurrentAdmin, isSetupRequired } from "@local/lib/auth";
import { json } from "@local/lib/http";
import { prisma } from "@local/lib/prisma";
import { readCsrfToken } from "@local/lib/session";

export async function GET() {
  const [setupRequired, admin] = await Promise.all([isSetupRequired(), getCurrentAdmin()]);
  const subscriptionCount = admin ? await prisma.subscription.count({ where: { ownerId: admin.id } }) : 0;
  const now = new Date().toISOString();
  const csrfToken = await readCsrfToken();
  return json({
    setupRequired,
    authenticated: Boolean(admin),
    csrfToken,
    user: admin
      ? {
          id: admin.id,
          username: admin.username,
          name: admin.username,
          avatarUrl: null,
          trustLevel: 1,
          aiAssistantEnabled: false,
          isAdmin: true,
          isBanned: false,
          active: true,
          silenced: false,
          saveRequirementSatisfied: true,
          saveRequirementSatisfiedAt: now,
          createdAt: now,
          updatedAt: now,
          accounts: [],
          quota: {
            maxSubscriptions: 9999,
            maxNodesPerSubscription: 10000,
            maxImportSourcesPerType: 9999,
            canUseSubscriptionLink: true,
          },
          subscriptionCount,
        }
      : null,
  });
}
