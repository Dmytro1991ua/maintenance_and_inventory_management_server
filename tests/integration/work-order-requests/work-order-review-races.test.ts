import request from "supertest";

import app from "../../../src/app";
import { prisma } from "../../../src/config";
import { ALREADY_REVIEWED_MESSAGE } from "../../../src/modules/work-order-requests/work-order-requests.constants";

jest.mock("../../../src/shared/email.service", () => ({
  emailService: { sendTaskAssignment: jest.fn().mockResolvedValue(undefined) },
}));

import {
  asUser,
  createManagerUser,
  createTechnicianUser,
  createTestTask,
  createTestWorkOrderRequest,
} from "../helpers";

const approve = (manager: Parameters<typeof asUser>[0], id: string, body: object = {}) =>
  request(app).post(`/api/v1/work-order-requests/${id}/approve`).set(asUser(manager)).send(body);

const reject = (manager: Parameters<typeof asUser>[0], id: string) =>
  request(app)
    .post(`/api/v1/work-order-requests/${id}/reject`)
    .set(asUser(manager))
    .send({ reason: "Duplicate" });

const statuses = (responses: request.Response[]) => responses.map((r) => r.status).sort();

describe("reviewing a work order request at the same moment", () => {
  it("should create one task when the request is approved twice at once", async () => {
    const manager = await createManagerUser();
    const requester = await createTechnicianUser();
    const workOrder = await createTestWorkOrderRequest({ requestedBy: requester.id });

    const responses = await Promise.all([
      approve(manager, workOrder.id),
      approve(manager, workOrder.id),
    ]);

    expect(statuses(responses)).toEqual([200, 409]);
    expect(await prisma.task.count()).toBe(1);
  });

  it("should let only one of an approve and a reject win", async () => {
    const manager = await createManagerUser();
    const requester = await createTechnicianUser();
    const workOrder = await createTestWorkOrderRequest({ requestedBy: requester.id });

    const responses = await Promise.all([
      approve(manager, workOrder.id),
      reject(manager, workOrder.id),
    ]);

    expect(statuses(responses)).toEqual([200, 409]);

    const stored = await prisma.workOrderRequest.findUniqueOrThrow({ where: { id: workOrder.id } });
    expect(await prisma.task.count()).toBe(stored.status === "APPROVED" ? 1 : 0);
  });

  it("should not give one free technician two tasks from two approvals at once", async () => {
    const manager = await createManagerUser();
    const requester = await createTechnicianUser();
    const tech = await createTechnicianUser();
    const first = await createTestWorkOrderRequest({ requestedBy: requester.id });
    const second = await createTestWorkOrderRequest({ requestedBy: requester.id });

    const responses = await Promise.all([
      approve(manager, first.id, { assignedTo: tech.id }),
      approve(manager, second.id, { assignedTo: tech.id }),
    ]);

    expect(statuses(responses)).toEqual([200, 409]);
    expect(await prisma.task.count({ where: { assignedTo: tech.id } })).toBe(1);
  });

  it("should tell the second of two approvals of one request it was already reviewed", async () => {
    const manager = await createManagerUser();
    const requester = await createTechnicianUser();
    const tech = await createTechnicianUser();
    const workOrder = await createTestWorkOrderRequest({ requestedBy: requester.id });

    const responses = await Promise.all([
      approve(manager, workOrder.id, { assignedTo: tech.id }),
      approve(manager, workOrder.id, { assignedTo: tech.id }),
    ]);

    expect(statuses(responses)).toEqual([200, 409]);
    expect(responses.find((r) => r.status === 409)?.body.error.message).toBe(
      ALREADY_REVIEWED_MESSAGE,
    );
    expect(await prisma.task.count()).toBe(1);
  });

  it("should leave the request pending when its assignee is busy", async () => {
    const manager = await createManagerUser();
    const requester = await createTechnicianUser();
    const tech = await createTechnicianUser();
    await createTestTask({ assignedTo: tech.id, status: "IN_PROGRESS" });
    const workOrder = await createTestWorkOrderRequest({ requestedBy: requester.id });

    const response = await approve(manager, workOrder.id, { assignedTo: tech.id });

    expect(response.status).toBe(409);
    expect(
      await prisma.workOrderRequest.findUniqueOrThrow({ where: { id: workOrder.id } }),
    ).toMatchObject({ status: "PENDING", taskId: null });
    expect(await prisma.task.count()).toBe(1); // only the busy task
  });

  it("should approve a request whose requester was deleted", async () => {
    const manager = await createManagerUser();
    const workOrder = await createTestWorkOrderRequest({
      requestedBy: (await createTechnicianUser()).id,
    });
    await prisma.user.delete({ where: { id: workOrder.requestedBy ?? "" } });

    const response = await approve(manager, workOrder.id);

    expect(response.status).toBe(200);
  });
  it("should not deadlock with a user delete that has already locked the assignee", async () => {
    const manager = await createManagerUser();
    const technician = await createTechnicianUser();
    const workOrder = await createTestWorkOrderRequest({ requestedBy: technician.id });
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    let approving: Promise<request.Response> | undefined;

    // A user delete locks the user row first, then the requests it unlinks.
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM users WHERE id = ${technician.id} FOR UPDATE`;
        // supertest sends nothing until it is awaited, so start it with then().
        approving = approve(manager, workOrder.id, { assignedTo: technician.id }).then(
          (response) => response,
        );
        await sleep(1500);
        await tx.$queryRaw`SELECT 1 FROM work_order_requests WHERE id = ${workOrder.id} FOR UPDATE`;
      },
      { timeout: 20000 },
    );

    expect((await approving)?.status).toBe(200);
  });
});
