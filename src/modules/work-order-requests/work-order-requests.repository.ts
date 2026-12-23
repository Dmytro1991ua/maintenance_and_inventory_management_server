import { prisma } from "../../config";
import { Prisma, type WorkOrderRequestStatus } from "../../generated/prisma/client";
import { getSkipValue, getTotalPages, normalizeSearch, resolveSortField } from "../../utils";
import {
  WORK_ORDER_REQUEST_ENTITY_ALLOWED_SORT_FIELDS,
  WORK_ORDER_REQUEST_ENTITY_DEFAULT_SORT_FIELD,
  WORK_ORDER_REQUEST_SELECT,
} from "./work-order-requests.constants";
import type { CreateWorkOrderRequest, WorkOrderRequestsQuery } from "./work-order-requests.schemas";

// `requestedBy` scopes the list to a single requester (non-managers see only
// their own); omitted for ADMIN/MANAGER, who see the whole triage queue.
type FindAllOptions = { query: WorkOrderRequestsQuery; requestedBy?: string };

const buildWhere = (
  search: string | undefined,
  status: WorkOrderRequestsQuery["status"],
  requestedBy?: string,
): Prisma.WorkOrderRequestWhereInput | undefined => {
  const normalizedSearch = normalizeSearch(search);

  if (!normalizedSearch && !status && !requestedBy) return undefined;

  return {
    ...(status && { status }),
    ...(requestedBy && { requestedBy }),
    ...(normalizedSearch && {
      OR: [
        { title: { contains: normalizedSearch, mode: "insensitive" } },
        { description: { contains: normalizedSearch, mode: "insensitive" } },
      ],
    }),
  };
};

// Throws to refuse a review of a request in this status.
type AssertPending = (status: WorkOrderRequestStatus) => void;

const lockForReview = async (
  tx: Prisma.TransactionClient,
  id: string,
  assertPending: AssertPending,
): Promise<void> => {
  await tx.$queryRaw`SELECT 1 FROM work_order_requests WHERE id = ${id} FOR UPDATE`;
  const { status } = await tx.workOrderRequest.findUniqueOrThrow({
    where: { id },
    select: { status: true },
  });

  assertPending(status);
};

export const workOrderRequestsRepository = {
  findAll: async ({ query, requestedBy }: FindAllOptions) => {
    const { page, limit, sortBy, sortOrder, search, status } = query;

    const field = resolveSortField(
      sortBy,
      WORK_ORDER_REQUEST_ENTITY_ALLOWED_SORT_FIELDS,
      WORK_ORDER_REQUEST_ENTITY_DEFAULT_SORT_FIELD,
    );
    const skip = getSkipValue(page, limit);
    const where = buildWhere(search, status, requestedBy);

    const [total, data] = await Promise.all([
      prisma.workOrderRequest.count({ where }),
      prisma.workOrderRequest.findMany({
        where,
        select: WORK_ORDER_REQUEST_SELECT,
        orderBy: { [field]: sortOrder },
        skip,
        take: limit,
      }),
    ]);

    return { data, meta: { total, page, limit, pages: getTotalPages(total, limit) } };
  },

  findById: (id: string) =>
    prisma.workOrderRequest.findUnique({ where: { id }, select: WORK_ORDER_REQUEST_SELECT }),

  create: (data: CreateWorkOrderRequest, requestedBy: string) =>
    prisma.workOrderRequest.create({
      data: { ...data, requestedBy },
      select: WORK_ORDER_REQUEST_SELECT,
    }),

  // Locked and re-checked in the write's transaction: of two reviews only one wins.
  // `prepare` runs before the request row is locked: user rows go first, like a user delete.
  approve: <T extends { id: string }>(
    id: string,
    {
      reviewedBy,
      assertPending,
      prepare,
      createTask,
    }: {
      reviewedBy: string;
      assertPending: AssertPending;
      prepare?: (tx: Prisma.TransactionClient) => Promise<void>;
      createTask: (tx: Prisma.TransactionClient) => Promise<T>;
    },
  ) =>
    prisma.$transaction(async (tx) => {
      await prepare?.(tx);
      await lockForReview(tx, id, assertPending);

      const task = await createTask(tx);
      const request = await tx.workOrderRequest.update({
        where: { id },
        data: { status: "APPROVED", taskId: task.id, reviewedBy, reviewedAt: new Date() },
        select: WORK_ORDER_REQUEST_SELECT,
      });

      return { request, task };
    }),

  reject: (
    id: string,
    {
      reason,
      reviewedBy,
      assertPending,
    }: { reason: string; reviewedBy: string; assertPending: AssertPending },
  ) =>
    prisma.$transaction(async (tx) => {
      await lockForReview(tx, id, assertPending);

      return tx.workOrderRequest.update({
        where: { id },
        data: {
          status: "REJECTED",
          rejectionReason: reason,
          reviewedBy,
          reviewedAt: new Date(),
        },
        select: WORK_ORDER_REQUEST_SELECT,
      });
    }),
};
