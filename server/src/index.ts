import { mkdir } from "node:fs/promises";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { Pool } from "pg";
import { z } from "zod";
import { schema } from "./schema.js";
import { digest, hashSecret, newToken, verifySecret } from "./security.js";
import { SessionTokens, type Role, type User } from "./session.js";

const environment = z.object({
  DATABASE_URL: z.string().url(), REDIS_URL: z.string().url().optional(),
  JWT_SECRET: z.string().min(32), BOOTSTRAP_ADMIN_PASSWORD: z.string().min(12),
  FILE_STORAGE_PATH: z.string().default("./data/files"), CORS_ORIGIN: z.string().default("http://localhost:5173"),
  COOKIE_SECURE: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
}).parse(process.env);
const pool = new Pool({ connectionString: environment.DATABASE_URL });
const sockets = new Map<string, WebSocket>();
const sessions = new SessionTokens(environment.JWT_SECRET);
const sessionCookieName = "usb_control_session";
const allowedOrigins = environment.CORS_ORIGIN.split(",").map((origin) => origin.trim());
const trustedOrigins = new Set(allowedOrigins);
const sessionCookieOptions = {
  httpOnly: true,
  sameSite: "strict" as const,
  secure: environment.COOKIE_SECURE,
  path: "/api",
  maxAge: 8 * 60 * 60,
};

declare module "fastify" { interface FastifyRequest { user: User } }

const app = Fastify({ logger: true, bodyLimit: 1024 * 1024 });
await app.register(cookie);
await app.register(cors, { origin: allowedOrigins, credentials: true });
await app.register(websocket);
function httpError(statusCode: number, message = "Request failed") { const error = new Error(message) as Error & { statusCode: number }; error.statusCode = statusCode; return error; }
function setSessionCookie(reply: FastifyReply, token: string) {
  reply.setCookie(sessionCookieName, token, sessionCookieOptions);
}
async function validateTrustedOrigin(request: FastifyRequest) {
  const origin = request.headers.origin;
  if (origin && !trustedOrigins.has(origin)) throw httpError(403, "Untrusted request origin");
}

async function authenticate(request: FastifyRequest) {
  await validateTrustedOrigin(request);
  const token = request.cookies[sessionCookieName];
  if (!token) throw httpError(401, "Authentication required");
  let user: User;
  try {
    user = await sessions.verify(token);
  } catch {
    throw httpError(401, "Invalid or expired session");
  }
  const current = await pool.query<{ session_version: number }>("SELECT session_version FROM users WHERE id=$1", [user.id]);
  if (!current.rows[0] || current.rows[0].session_version !== user.sessionVersion) {
    throw httpError(401, "Invalid or expired session");
  }
  request.user = user;
}

function requireRoles(...roles: Role[]) {
  return async (request: FastifyRequest) => {
    await authenticate(request);
    if (!roles.includes(request.user.role)) throw httpError(403, "Insufficient role");
  };
}
async function audit(eventType: string, data: { actorUserId?: string; clientId?: string; payload?: object }) {
  await pool.query("INSERT INTO audit_events(actor_user_id, client_id, event_type, payload) VALUES($1,$2,$3,$4)",
    [data.actorUserId ?? null, data.clientId ?? null, eventType, JSON.stringify(data.payload ?? {})]);
}
async function sendClient(clientId: string, message: object) {
  const socket = sockets.get(clientId);
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

app.get("/health", async () => ({ status: "ok" }));
app.post("/api/auth/login", { preHandler: validateTrustedOrigin }, async (request, reply) => {
  const body = z.object({ username: z.string().min(1), password: z.string().min(1) }).parse(request.body);
  const result = await pool.query<{ id: string; username: string; role: Role; password_hash: string; session_version: number }>("SELECT * FROM users WHERE username=$1", [body.username]);
  const user = result.rows[0];
  if (!user || !verifySecret(body.password, user.password_hash)) throw httpError(401, "Invalid credentials");
  const sessionUser = { id: user.id, username: user.username, role: user.role, sessionVersion: user.session_version };
  setSessionCookie(reply, await sessions.sign(sessionUser));
  return reply.send({ user: { id: user.id, username: user.username, role: user.role } });
});

app.get("/api/auth/session", { preHandler: authenticate }, async (request) => ({
  user: { id: request.user.id, username: request.user.username, role: request.user.role },
}));

app.post("/api/auth/logout", { preHandler: validateTrustedOrigin }, async (_request, reply) => {
  reply.clearCookie(sessionCookieName, { path: "/api", secure: environment.COOKIE_SECURE, sameSite: "strict" });
  return { ok: true };
});

app.post("/api/auth/change-password", { preHandler: authenticate }, async (request, reply) => {
  const body = z.object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(12).max(128),
  }).parse(request.body);
  const result = await pool.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id=$1", [request.user.id]);
  const current = result.rows[0];
  if (!current || !verifySecret(body.currentPassword, current.password_hash)) throw httpError(401, "Current password is incorrect");
  if (verifySecret(body.newPassword, current.password_hash)) throw httpError(400, "New password must be different");
  const updated = await pool.query<{ session_version: number }>(
    "UPDATE users SET password_hash=$1,session_version=session_version+1 WHERE id=$2 RETURNING session_version",
    [hashSecret(body.newPassword), request.user.id],
  );
  const sessionUser = { ...request.user, sessionVersion: updated.rows[0].session_version };
  await audit("password_changed", { actorUserId: request.user.id });
  setSessionCookie(reply, await sessions.sign(sessionUser));
  return reply.send({
    user: { id: sessionUser.id, username: sessionUser.username, role: sessionUser.role },
  });
});

app.get("/api/clients", { preHandler: requireRoles("admin", "operator", "approver") }, async () => {
  const { rows } = await pool.query("SELECT id, name, usb_storage_enabled AS \"usbStorageEnabled\", policy_version AS \"policyVersion\", policy_state AS \"policyState\", last_seen_at AS \"lastSeenAt\" FROM clients ORDER BY name");
  return rows;
});
app.post("/api/clients/register", { preHandler: requireRoles("admin") }, async (request, reply) => {
  const body = z.object({ name: z.string().trim().min(1).max(100) }).parse(request.body);
  const apiKey = newToken();
  const connection = await pool.connect();
  try {
    await connection.query("BEGIN");
    const { rows } = await connection.query<{ id: string; name: string }>(
      "INSERT INTO clients(name,api_key_hash) VALUES($1,$2) RETURNING id,name",
      [body.name, digest(apiKey)],
    );
    const client = rows[0];
    await connection.query(
      "INSERT INTO audit_events(actor_user_id,client_id,event_type,payload) VALUES($1,$2,$3,$4)",
      [request.user.id, client.id, "client_registered_by_admin", JSON.stringify({ name: client.name })],
    );
    await connection.query("COMMIT");
    return reply.code(201).send({ clientId: client.id, name: client.name, apiKey });
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally {
    connection.release();
  }
});
app.post("/api/clients/:id/policy", { preHandler: requireRoles("admin") }, async (request) => {
  const body = z.object({ usbStorageEnabled: z.boolean() }).parse(request.body);
  const params = z.object({ id: z.string().uuid() }).parse(request.params);
  const { rows } = await pool.query("UPDATE clients SET usb_storage_enabled=$1, policy_version=policy_version+1, policy_state=$2 WHERE id=$3 RETURNING id, usb_storage_enabled AS \"usbStorageEnabled\", policy_version AS \"policyVersion\"", [body.usbStorageEnabled, body.usbStorageEnabled ? "enabled" : "disabling", params.id]);
  const client = rows[0];
  if (!client) throw httpError(404, "Client not found");
  await audit("usb_policy_requested", { actorUserId: request.user.id, clientId: client.id, payload: body });
  await sendClient(client.id, { type: "usb_policy", enabled: client.usbStorageEnabled, version: client.policyVersion });
  return client;
});
app.post("/api/clients/:id/uninstall-token", { preHandler: requireRoles("admin") }, async (request) => {
  const params = z.object({ id: z.string().uuid() }).parse(request.params);
  const client = await pool.query<{ id: string }>("SELECT id FROM clients WHERE id=$1", [params.id]);
  if (!client.rows[0]) throw httpError(404, "Client not found");
  const token = newToken();
  const connection = await pool.connect();
  try {
    await connection.query("BEGIN");
    await connection.query(
      "UPDATE client_uninstall_tokens SET consumed_at=now() WHERE client_id=$1 AND consumed_at IS NULL",
      [params.id],
    );
    const created = await connection.query<{ expires_at: string }>(
      "INSERT INTO client_uninstall_tokens(client_id,token_hash,expires_at,created_by) VALUES($1,$2,now()+interval '10 minutes',$3) RETURNING expires_at",
      [params.id, digest(token), request.user.id],
    );
    await connection.query(
      "INSERT INTO audit_events(actor_user_id,client_id,event_type,payload) VALUES($1,$2,$3,$4)",
      [request.user.id, params.id, "client_uninstall_token_created", JSON.stringify({ expiresInMinutes: 10 })],
    );
    await connection.query("COMMIT");
    return { token, expiresAt: created.rows[0].expires_at };
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally {
    connection.release();
  }
});
app.post("/api/enrollment-tokens", { preHandler: requireRoles("admin") }, async (request) => {
  const body = z.object({ expiresInMinutes: z.number().int().min(5).max(1440).default(60) }).parse(request.body);
  const token = newToken();
  await pool.query("INSERT INTO enrollment_tokens(token_hash, expires_at, created_by) VALUES($1,now()+($2 || ' minutes')::interval,$3)", [digest(token), body.expiresInMinutes, request.user.id]);
  await audit("enrollment_token_created", { actorUserId: request.user.id });
  return { token, expiresInMinutes: body.expiresInMinutes };
});
app.post("/api/clients/enroll", async (request) => {
  const body = z.object({ token: z.string().min(20), name: z.string().min(1).max(100) }).parse(request.body);
  const tokenResult = await pool.query<{ id: string }>("UPDATE enrollment_tokens SET consumed_at=now() WHERE token_hash=$1 AND consumed_at IS NULL AND expires_at>now() RETURNING id", [digest(body.token)]);
  if (!tokenResult.rows[0]) throw httpError(401, "Invalid or expired enrollment token");
  const apiKey = newToken();
  const { rows } = await pool.query<{ id: string }>("INSERT INTO clients(name,api_key_hash) VALUES($1,$2) RETURNING id", [body.name, digest(apiKey)]);
  await audit("client_enrolled", { clientId: rows[0].id, payload: { name: body.name } });
  return { clientId: rows[0].id, apiKey };
});

app.post("/api/tasks", { preHandler: requireRoles("admin", "operator") }, async (request) => {
  const body = z.object({ clientId: z.string().uuid(), volumeSerial: z.string().min(1), kind: z.enum(["inventory", "read_file", "write_file"]), sourcePath: z.string().optional(), destinationPath: z.string().optional(), fileId: z.string().uuid().optional() }).superRefine((task, ctx) => {
    if (task.kind === "read_file" && !task.sourcePath) ctx.addIssue({ code: "custom", message: "sourcePath is required" });
    if (task.kind === "write_file" && (!task.destinationPath || !task.fileId)) ctx.addIssue({ code: "custom", message: "destinationPath and fileId are required" });
  }).parse(request.body);
  const state = body.kind === "write_file" ? "pending_approval" : "queued";
  const { rows } = await pool.query<{ id: string }>("INSERT INTO tasks(client_id,volume_serial,kind,state,source_path,destination_path,file_id,requested_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id", [body.clientId, body.volumeSerial, body.kind, state, body.sourcePath ?? null, body.destinationPath ?? null, body.fileId ?? null, request.user.id]);
  await audit("task_created", { actorUserId: request.user.id, clientId: body.clientId, payload: { taskId: rows[0].id, kind: body.kind } });
  if (state === "queued") await sendClient(body.clientId, { type: "task_available" });
  return { id: rows[0].id, state };
});
app.post("/api/tasks/:id/approve", { preHandler: requireRoles("approver") }, async (request) => {
  const params = z.object({ id: z.string().uuid() }).parse(request.params);
  const { rows } = await pool.query<{ client_id: string }>("UPDATE tasks SET state='queued',approved_by=$1,updated_at=now() WHERE id=$2 AND state='pending_approval' RETURNING client_id", [request.user.id, params.id]);
  if (!rows[0]) throw httpError(409, "Task is not awaiting approval");
  await audit("task_approved", { actorUserId: request.user.id, clientId: rows[0].client_id, payload: { taskId: params.id } });
  await sendClient(rows[0].client_id, { type: "task_available" });
  return { state: "queued" };
});

app.get("/api/client/tasks", async (request) => {
  const apiKey = request.headers["x-client-key"];
  const clientId = request.headers["x-client-id"];
  if (typeof apiKey !== "string" || typeof clientId !== "string") throw httpError(401);
  const authenticated = await pool.query("SELECT id,usb_storage_enabled FROM clients WHERE id=$1 AND api_key_hash=$2", [clientId, digest(apiKey)]);
  if (!authenticated.rows[0]) throw httpError(401);
  if (!authenticated.rows[0].usb_storage_enabled) return [];
  const tasks = await pool.query("UPDATE tasks SET state='running',updated_at=now() WHERE id IN (SELECT id FROM tasks WHERE client_id=$1 AND state='queued' ORDER BY created_at FOR UPDATE SKIP LOCKED) RETURNING *", [clientId]);
  return tasks.rows;
});

app.get("/api/client/policy", async (request) => {
  const apiKey = request.headers["x-client-key"]; const clientId = request.headers["x-client-id"];
  const { rows } = await pool.query("SELECT usb_storage_enabled AS \"enabled\",policy_version AS version,policy_state AS state FROM clients WHERE id=$1 AND api_key_hash=$2", [clientId, typeof apiKey === "string" ? digest(apiKey) : ""]);
  if (!rows[0]) throw httpError(401);
  return rows[0];
});
app.post("/api/client/policy/status", async (request) => {
  const body = z.object({ clientId: z.string().uuid(), apiKey: z.string(), state: z.enum(["enabled", "disabled", "enable_failed", "disable_pending_busy"]), detail: z.string().max(1000).optional() }).parse(request.body);
  const changed = await pool.query("UPDATE clients SET policy_state=$1,last_seen_at=now() WHERE id=$2 AND api_key_hash=$3 RETURNING id", [body.state, body.clientId, digest(body.apiKey)]);
  if (!changed.rows[0]) throw httpError(401);
  await audit("usb_policy_applied", { clientId: body.clientId, payload: { state: body.state, detail: body.detail } });
  return { ok: true };
});
app.post("/api/client/uninstall/authorize", async (request) => {
  const body = z.object({
    clientId: z.string().uuid(),
    apiKey: z.string().min(20),
    token: z.string().min(20),
  }).parse(request.body);
  const authorized = await pool.query<{ id: string }>(
    `UPDATE client_uninstall_tokens AS uninstall
       SET consumed_at=now()
      FROM clients
     WHERE uninstall.client_id=clients.id
       AND clients.id=$1 AND clients.api_key_hash=$2
       AND uninstall.token_hash=$3 AND uninstall.consumed_at IS NULL AND uninstall.expires_at>now()
     RETURNING uninstall.id`,
    [body.clientId, digest(body.apiKey), digest(body.token)],
  );
  if (!authorized.rows[0]) throw httpError(401, "Invalid or expired uninstall authorization");
  await audit("client_uninstall_authorized", { clientId: body.clientId });
  return { ok: true };
});

app.get("/api/client/connect", { websocket: true }, (socket, request) => {
  const clientId = request.headers["x-client-id"]; const apiKey = request.headers["x-client-key"];
  if (typeof clientId !== "string" || typeof apiKey !== "string") return socket.close(1008, "Unauthorized");
  void pool.query("SELECT id FROM clients WHERE id=$1 AND api_key_hash=$2", [clientId, digest(apiKey)]).then(async ({ rows }) => {
    if (!rows[0]) return socket.close(1008, "Unauthorized");
    sockets.set(clientId, socket); await pool.query("UPDATE clients SET last_seen_at=now() WHERE id=$1", [clientId]);
    socket.on("close", () => { if (sockets.get(clientId) === socket) sockets.delete(clientId); });
  });
});

async function bootstrap() {
  await pool.query(schema);
  const admin = await pool.query("SELECT id FROM users WHERE username='admin'");
  if (!admin.rows[0]) await pool.query("INSERT INTO users(username,password_hash,role) VALUES('admin',$1,'admin')", [hashSecret(environment.BOOTSTRAP_ADMIN_PASSWORD)]);
  await mkdir(environment.FILE_STORAGE_PATH, { recursive: true });
}
async function close() { await pool.end(); }
await bootstrap();
app.addHook("onClose", close);
await app.listen({ host: "0.0.0.0", port: 3000 });
