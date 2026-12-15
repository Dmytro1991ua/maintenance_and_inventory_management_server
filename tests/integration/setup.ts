import "dotenv/config";

import { prisma, redis } from "../../src/config";

process.env.NODE_ENV = "test";

// Integration tests hit a real Postgres instance — allow more time per test
jest.setTimeout(15000);

// Clean tables before every test — order matters (children before parents, FK constraints)
beforeEach(async () => {
  await prisma.changeLog.deleteMany();
  await prisma.notification.deleteMany();
  await prisma.taskComment.deleteMany();
  await prisma.workOrderRequest.deleteMany();
  await prisma.task.deleteMany();
  await prisma.recurringTask.deleteMany();
  await prisma.meterReading.deleteMany();
  await prisma.meter.deleteMany();
  await prisma.asset.deleteMany();
  await prisma.reorder.deleteMany();
  await prisma.inventoryItem.deleteMany();
  await prisma.supplier.deleteMany();
  await prisma.userInvite.deleteMany();
  await prisma.user.deleteMany();
  await prisma.checklistTemplate.deleteMany();
});

afterAll(async () => {
  await prisma.$disconnect();
  redis.disconnect();
});
