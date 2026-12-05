import { ErrorResponseSchema, registry } from "../../config/openapi";
import {
  ChangeLogFiltersResponseSchema,
  ChangeLogListResponseSchema,
  ChangeLogQuerySchema,
} from "./change-log.schemas";

const bearerAuth = [{ bearerAuth: [] }];

const forbidden = {
  description: "ADMIN or MANAGER role required",
  content: { "application/json": { schema: ErrorResponseSchema } },
};

registry.registerPath({
  method: "get",
  path: "/change-log",
  description:
    "Who changed what, newest first. ADMIN/MANAGER only. Paginated; filter by `action`, `entityType`, `entityId`, `userId` and a `from`/`to` date range (a plain `to` date includes that day). " +
    "Each entry lists the changed fields with old and new values; passwords show as `[hidden]`. " +
    "Item stock also changes when a task uses parts or a reorder is received. Those are recorded on the part usage and the reorder, not here, so an item's quantity can differ between two entries.",
  tags: ["Change log"],
  security: bearerAuth,
  request: { query: ChangeLogQuerySchema },
  responses: {
    200: {
      description: "Paginated change log entries",
      content: { "application/json": { schema: ChangeLogListResponseSchema } },
    },
    400: {
      description: "Invalid filter, or `from` after `to`",
      content: { "application/json": { schema: ErrorResponseSchema } },
    },
    403: forbidden,
  },
});

registry.registerPath({
  method: "get",
  path: "/change-log/filters",
  description:
    "Actions, entity types and users that appear in the change log, to fill filter dropdowns. ADMIN/MANAGER only. Deleted users are not listed.",
  tags: ["Change log"],
  security: bearerAuth,
  responses: {
    200: {
      description: "Available filter values",
      content: { "application/json": { schema: ChangeLogFiltersResponseSchema } },
    },
    403: forbidden,
  },
});
