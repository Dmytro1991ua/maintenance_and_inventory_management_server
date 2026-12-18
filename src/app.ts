// openapi config MUST be imported first — extendZodWithOpenApi() must run
// before any schema file (which calls .openapi()) is imported below.
// Side-effect imports — register each module's paths with the OpenAPI registry.
// Must run after openapi config (above) and before generateOpenApiDocument().
import "./modules/asset-downtimes/asset-downtimes.openapi";
import "./modules/assets/assets.openapi";
import "./modules/auth/auth.openapi";
import "./modules/change-log/change-log.openapi";
import "./modules/checklist-templates/checklist-templates.openapi";
import "./modules/dashboard/dashboard.openapi";
import "./modules/inventory/inventory.openapi";
import "./modules/meters/meters.openapi";
import "./modules/notifications/notifications.openapi";
import "./modules/recurring-tasks/recurring-tasks.openapi";
import "./modules/reorders/reorders.openapi";
import "./modules/reports/reports.openapi";
import "./modules/suppliers/suppliers.openapi";
import "./modules/task-comments/task-comments.openapi";
import "./modules/task-time-entries/task-time-entries.openapi";
import "./modules/tasks/tasks.openapi";
import "./modules/users/users.openapi";
import "./modules/work-order-requests/work-order-requests.openapi";

import cookieParser from "cookie-parser";
import express, { Application } from "express";
import swaggerUi from "swagger-ui-express";

import { env } from "./config";
import { generateOpenApiDocument } from "./config/openapi";
import { API_PREFIX } from "./constants";
import {
  corsMiddleware,
  errorHandler,
  generalLimiter,
  helmetMiddleware,
  jsonSizeLimit,
  notFoundHandler,
  requestLogger,
  urlencodedSizeLimit,
} from "./middleware";
import assetsRouter from "./modules/assets/assets.routes";
import authRouter from "./modules/auth/auth.routes";
import changeLogRouter from "./modules/change-log/change-log.routes";
import checklistTemplatesRouter from "./modules/checklist-templates/checklist-templates.routes";
import dashboardRouter from "./modules/dashboard/dashboard.routes";
import inventoryRouter from "./modules/inventory/inventory.routes";
import metersRouter from "./modules/meters/meters.routes";
import notificationsRouter from "./modules/notifications/notifications.routes";
import recurringTasksRouter from "./modules/recurring-tasks/recurring-tasks.routes";
import reordersRouter from "./modules/reorders/reorders.routes";
import reportsRouter from "./modules/reports/reports.routes";
import suppliersRouter from "./modules/suppliers/suppliers.routes";
import tasksRouter from "./modules/tasks/tasks.routes";
import usersRouter from "./modules/users/users.routes";
import workOrderRequestsRouter from "./modules/work-order-requests/work-order-requests.routes";

const app: Application = express();

app.disable("x-powered-by");

// Trust Railway's proxy (prod only) so req.ip is the real client, not the
// proxy — otherwise express-rate-limit buckets every client together.
if (env.NODE_ENV === "production") app.set("trust proxy", 1);

app.use(helmetMiddleware);
app.use(corsMiddleware);

app.use(requestLogger);
app.use(generalLimiter);
app.use(jsonSizeLimit);
app.use(urlencodedSizeLimit);
app.use(cookieParser());

app.get("/health", (_req, res) => {
  res.json({ success: true, data: { status: "ok", commit: env.RAILWAY_GIT_COMMIT_SHA ?? null } });
});

const openApiDocument = generateOpenApiDocument();

app.use("/docs", swaggerUi.serve, swaggerUi.setup(openApiDocument));
app.get("/docs.json", (_req, res) => res.json(openApiDocument));

app.use(`${API_PREFIX}/auth`, authRouter);
app.use(`${API_PREFIX}/assets`, assetsRouter);
app.use(`${API_PREFIX}/dashboard`, dashboardRouter);
app.use(`${API_PREFIX}/users`, usersRouter);
app.use(`${API_PREFIX}/work-order-requests`, workOrderRequestsRouter);
app.use(`${API_PREFIX}/inventory`, inventoryRouter);
app.use(`${API_PREFIX}/suppliers`, suppliersRouter);
app.use(`${API_PREFIX}/meters`, metersRouter);
app.use(`${API_PREFIX}/recurring-tasks`, recurringTasksRouter);
app.use(`${API_PREFIX}/change-log`, changeLogRouter);
app.use(`${API_PREFIX}/reorders`, reordersRouter);
app.use(`${API_PREFIX}/reports`, reportsRouter);
app.use(`${API_PREFIX}/tasks`, tasksRouter);
app.use(`${API_PREFIX}/checklist-templates`, checklistTemplatesRouter);
app.use(`${API_PREFIX}/notifications`, notificationsRouter);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
