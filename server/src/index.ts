import { mkdir } from "node:fs/promises";
import { isIP } from "node:net";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { Pool } from "pg";
import { z } from "zod";
import { policyStatusSchema } from "./client-policy.js";
import { copyRequestSchema } from "./copy-request.js";
import { schema } from "./schema.js";
import { digest, hashSecret, newToken, verifySecret } from "./security.js";
import { SessionTokens, type Role, type User } from "./session.js";

const environment = z.object({
  DATABASE_URL: z.string().url(), REDIS_URL: z.string().url().optional(),
  JWT_SECRET: z.string().min(32), BOOTSTRAP_ADMIN_PASSWORD: z.string().min(8),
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
  const current = await pool.query<{ session_version: number }>("SELECT session_version FROM users WHERE id=$1 AND active=true", [user.id]);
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
  const result = await pool.query<{ id: string; username: string; role: Role; password_hash: string; session_version: number; active: boolean }>("SELECT * FROM users WHERE username=$1 AND active=true", [body.username]);
  const user = result.rows[0];
  if (!user || !verifySecret(body.password, user.password_hash)) throw httpError(401, "Invalid credentials");
  const sessionUser = { id: user.id, username: user.username, role: user.role, sessionVersion: user.session_version };
  await pool.query("UPDATE users SET last_login_at=now() WHERE id=$1", [user.id]);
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
    newPassword: z.string().min(8).max(128),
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

const userRoleSchema = z.enum(["admin", "approver", "auditor"]);
const usernameSchema = z.string().trim().regex(/^[\p{Script=Han}A-Za-z0-9._·-]{2,64}$/u, "用户名需为 2-64 个汉字、字母、数字或 . _ - ·");

app.get("/api/users", { preHandler: requireRoles("admin") }, async () => {
  const { rows } = await pool.query(
    "SELECT id,username,role,active,created_at AS \"createdAt\",last_login_at AS \"lastLoginAt\" FROM users ORDER BY created_at ASC",
  );
  return rows;
});

app.post("/api/users", { preHandler: requireRoles("admin") }, async (request, reply) => {
  const body = z.object({ username: usernameSchema, password: z.string().min(8).max(128), role: userRoleSchema }).parse(request.body);
  const existing = await pool.query("SELECT id FROM users WHERE username=$1", [body.username]);
  if (existing.rows[0]) throw httpError(409, "Username is already in use");
  const { rows } = await pool.query<{ id: string; username: string; role: Role; active: boolean; createdAt: string; lastLoginAt: string | null }>(
    "INSERT INTO users(username,password_hash,role) VALUES($1,$2,$3) RETURNING id,username,role,active,created_at AS \"createdAt\",last_login_at AS \"lastLoginAt\"",
    [body.username, hashSecret(body.password), body.role],
  );
  await audit("user_created", { actorUserId: request.user.id, payload: { userId: rows[0].id, username: rows[0].username, role: rows[0].role } });
  return reply.code(201).send(rows[0]);
});

app.patch("/api/users/:id", { preHandler: requireRoles("admin") }, async (request) => {
  const params = z.object({ id: z.string().uuid() }).parse(request.params);
  const body = z.object({ role: userRoleSchema.optional(), active: z.boolean().optional() }).refine((value) => value.role !== undefined || value.active !== undefined, "No user changes supplied").parse(request.body);
  const connection = await pool.connect();
  try {
    await connection.query("BEGIN");
    const target = await connection.query<{ id: string; username: string; role: Role; active: boolean }>("SELECT id,username,role,active FROM users WHERE id=$1 FOR UPDATE", [params.id]);
    const current = target.rows[0];
    if (!current) throw httpError(404, "User not found");
    const nextRole = body.role ?? current.role;
    const nextActive = body.active ?? current.active;
    if (current.id === request.user.id && (nextRole !== "admin" || !nextActive)) throw httpError(400, "You cannot remove your own administrator access");
    if (current.role === "admin" && current.active && (nextRole !== "admin" || !nextActive)) {
      const otherAdmins = await connection.query<{ count: string }>("SELECT count(*) FROM users WHERE role='admin' AND active=true AND id<>$1", [current.id]);
      if (Number(otherAdmins.rows[0].count) === 0) throw httpError(400, "At least one active administrator is required");
    }
    const { rows } = await connection.query<{ id: string; username: string; role: Role; active: boolean; createdAt: string; lastLoginAt: string | null }>(
      "UPDATE users SET role=$1,active=$2,session_version=session_version+1 WHERE id=$3 RETURNING id,username,role,active,created_at AS \"createdAt\",last_login_at AS \"lastLoginAt\"",
      [nextRole, nextActive, current.id],
    );
    await connection.query("INSERT INTO audit_events(actor_user_id,event_type,payload) VALUES($1,$2,$3)", [
      request.user.id,
      "user_updated",
      JSON.stringify({ userId: rows[0].id, username: rows[0].username, role: rows[0].role, active: rows[0].active }),
    ]);
    await connection.query("COMMIT");
    return rows[0];
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally {
    connection.release();
  }
});

app.delete("/api/users/:id", { preHandler: requireRoles("admin") }, async (request) => {
  const params = z.object({ id: z.string().uuid() }).parse(request.params);
  if (params.id === request.user.id) throw httpError(400, "You cannot delete your current account");
  const connection = await pool.connect();
  try {
    await connection.query("BEGIN");
    const target = await connection.query<{ id: string; username: string; role: Role; active: boolean }>("SELECT id,username,role,active FROM users WHERE id=$1 FOR UPDATE", [params.id]);
    const current = target.rows[0];
    if (!current) throw httpError(404, "User not found");
    if (current.role === "admin" && current.active) {
      const otherAdmins = await connection.query<{ count: string }>("SELECT count(*) FROM users WHERE role='admin' AND active=true AND id<>$1", [current.id]);
      if (Number(otherAdmins.rows[0].count) === 0) throw httpError(400, "At least one active administrator is required");
    }
    await connection.query(
      "UPDATE audit_events SET payload=jsonb_set(payload,'{actorUsername}',to_jsonb($2::text),true) WHERE actor_user_id=$1",
      [current.id, current.username],
    );
    await connection.query("DELETE FROM users WHERE id=$1", [current.id]);
    await connection.query("INSERT INTO audit_events(actor_user_id,event_type,payload) VALUES($1,$2,$3)", [
      request.user.id,
      "user_deleted",
      JSON.stringify({ userId: current.id, username: current.username, role: current.role }),
    ]);
    await connection.query("COMMIT");
    return { ok: true };
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally {
    connection.release();
  }
});

app.get("/api/clients", { preHandler: requireRoles("admin", "auditor", "approver") }, async () => {
  const { rows } = await pool.query("SELECT id, name, usb_storage_enabled AS \"usbStorageEnabled\", usb_write_protected AS \"usbWriteProtected\", policy_version AS \"policyVersion\", policy_state AS \"policyState\", last_seen_at AS \"lastSeenAt\", host(last_ip) AS \"lastIp\" FROM clients ORDER BY name");
  return rows;
});
app.get("/api/audit-events", { preHandler: requireRoles("admin", "auditor", "approver") }, async (request) => {
  const query = z.object({
    page: z.coerce.number().int().min(1).default(1),
    category: z.enum(["all", "policy", "copy", "device", "write"]).default("all"),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }).superRefine((value, context) => {
    if (value.from && value.to && value.from > value.to) {
      context.addIssue({ code: "custom", message: "from must not be after to" });
    }
  }).parse(request.query);
  const categoryEvents = {
    policy: ["usb_policy_requested", "usb_policy_applied", "usb_write_protection_requested"],
    copy: ["usb_copy_requested", "usb_copy_approved", "usb_copy_rejected", "usb_copy_completed", "usb_write_access_requested", "usb_write_access_approved", "usb_write_access_rejected", "usb_write_access_granted"],
    device: ["usb_device_inserted", "usb_device_removed"],
    write: ["usb_file_written"],
  } as const;
  const parameters: Array<string | number | string[]> = [];
  const conditions = [
    `audit.event_type IN (
      'usb_policy_requested', 'usb_policy_applied', 'usb_write_protection_requested', 'usb_copy_requested',
      'usb_copy_approved', 'usb_copy_rejected', 'usb_copy_completed', 'usb_write_access_requested',
      'usb_write_access_approved', 'usb_write_access_rejected', 'usb_write_access_granted',
      'usb_device_inserted', 'usb_device_removed', 'usb_file_written'
    )`,
  ];
  if (query.category !== "all") {
    parameters.push([...categoryEvents[query.category]]);
    conditions.push(`audit.event_type = ANY($${parameters.length}::text[])`);
  }
  if (query.from) {
    parameters.push(query.from);
    conditions.push(`audit.created_at >= $${parameters.length}::date`);
  }
  if (query.to) {
    parameters.push(query.to);
    conditions.push(`audit.created_at < ($${parameters.length}::date + interval '1 day')`);
  }
  const countResult = await pool.query<{ total: string }>(
    `SELECT count(*)::text AS total FROM audit_events AS audit WHERE ${conditions.join(" AND ")}`,
    parameters,
  );
  const pageSize = 30;
  parameters.push(pageSize, (query.page - 1) * pageSize);
  const { rows } = await pool.query(
    `SELECT audit.id, audit.event_type AS "eventType", audit.payload,
            audit.created_at AS "createdAt", audit.client_id AS "clientId",
            clients.name AS "clientName", COALESCE(users.username, audit.payload->>'actorUsername') AS "actorUsername"
       FROM audit_events AS audit
       LEFT JOIN clients ON clients.id=audit.client_id
       LEFT JOIN users ON users.id=audit.actor_user_id
     WHERE ${conditions.join(" AND ")}
      ORDER BY audit.created_at DESC
      LIMIT $${parameters.length - 1} OFFSET $${parameters.length}`,
    parameters,
  );
  return { items: rows, total: Number(countResult.rows[0].total), page: query.page, pageSize };
});
app.post("/api/clients/register", { preHandler: requireRoles("admin") }, async (request, reply) => {
  const body = z.object({ name: z.string().trim().min(1).max(100) }).parse(request.body);
  const apiKey = newToken();
  const requestToken = newToken();
  const connection = await pool.connect();
  try {
    await connection.query("BEGIN");
    const { rows } = await connection.query<{ id: string; name: string }>(
      "INSERT INTO clients(name,api_key_hash,request_token_hash) VALUES($1,$2,$3) RETURNING id,name",
      [body.name, digest(apiKey), digest(requestToken)],
    );
    const client = rows[0];
    await connection.query(
      "INSERT INTO audit_events(actor_user_id,client_id,event_type,payload) VALUES($1,$2,$3,$4)",
      [request.user.id, client.id, "client_registered_by_admin", JSON.stringify({ name: client.name })],
    );
    await connection.query("COMMIT");
    return reply.code(201).send({ clientId: client.id, name: client.name, apiKey, requestToken });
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
app.post("/api/clients/:id/write-protection", { preHandler: requireRoles("admin") }, async (request) => {
  const body = z.object({ usbWriteProtected: z.boolean() }).parse(request.body);
  const params = z.object({ id: z.string().uuid() }).parse(request.params);
  const { rows } = await pool.query<{ id: string; usb_write_protected: boolean; policy_version: number }>(
    "UPDATE clients SET usb_write_protected=$1,policy_version=policy_version+1,policy_state='disabling' WHERE id=$2 RETURNING id,usb_write_protected,policy_version",
    [body.usbWriteProtected, params.id],
  );
  const client = rows[0];
  if (!client) throw httpError(404, "Client not found");
  await audit("usb_write_protection_requested", { actorUserId: request.user.id, clientId: client.id, payload: body });
  await sendClient(client.id, { type: "usb_policy", writeProtected: client.usb_write_protected, version: client.policy_version });
  return { id: client.id, usbWriteProtected: client.usb_write_protected, policyVersion: client.policy_version };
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
app.post("/api/clients/:id/regenerate-configuration", { preHandler: requireRoles("admin") }, async (request) => {
  const params = z.object({ id: z.string().uuid() }).parse(request.params);
  const apiKey = newToken();
  const requestToken = newToken();
  const { rows } = await pool.query<{ id: string; name: string }>(
    "UPDATE clients SET api_key_hash=$1,request_token_hash=$2 WHERE id=$3 RETURNING id,name",
    [digest(apiKey), digest(requestToken), params.id],
  );
  if (!rows[0]) throw httpError(404, "Client not found");
  await audit("client_configuration_regenerated", { actorUserId: request.user.id, clientId: params.id });
  return { clientId: rows[0].id, name: rows[0].name, apiKey, requestToken };
});
app.delete("/api/clients/:id", { preHandler: requireRoles("admin") }, async (request) => {
  const params = z.object({ id: z.string().uuid() }).parse(request.params);
  const connection = await pool.connect();
  let client: { id: string; name: string } | undefined;
  try {
    await connection.query("BEGIN");
    const selected = await connection.query<{ id: string; name: string }>(
      "SELECT id,name FROM clients WHERE id=$1 AND last_seen_at IS NULL FOR UPDATE",
      [params.id],
    );
    client = selected.rows[0];
    if (!client) throw httpError(409, "Only clients that have never connected can be deleted");
    await connection.query("DELETE FROM audit_events WHERE client_id=$1", [client.id]);
    await connection.query("DELETE FROM tasks WHERE client_id=$1", [client.id]);
    await connection.query("DELETE FROM clients WHERE id=$1", [client.id]);
    await connection.query("COMMIT");
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally {
    connection.release();
  }
  await audit("client_deleted_before_first_connection", { actorUserId: request.user.id, payload: { clientId: client.id, name: client.name } });
  return { ok: true };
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
  const requestToken = newToken();
  const { rows } = await pool.query<{ id: string }>("INSERT INTO clients(name,api_key_hash,request_token_hash) VALUES($1,$2,$3) RETURNING id", [body.name, digest(apiKey), digest(requestToken)]);
  await audit("client_enrolled", { clientId: rows[0].id, payload: { name: body.name } });
  return { clientId: rows[0].id, apiKey, requestToken };
});

app.post("/api/client/copy-requests", async (request, reply) => {
  const body = copyRequestSchema.parse(request.body);
  const client = await pool.query<{ id: string }>(
    "SELECT id FROM clients WHERE id=$1 AND request_token_hash=$2",
    [body.clientId, digest(body.requestToken)],
  );
  if (!client.rows[0]) throw httpError(401, "Invalid client copy-request credential");
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO tasks(client_id,volume_serial,kind,state,source_path,destination_path,requested_by)
     VALUES($1,$2,'usb_copy','pending_approval',$3,$4,(SELECT id FROM users WHERE username='admin' ORDER BY created_at LIMIT 1))
     RETURNING id`,
    [body.clientId, body.volumeRoot, body.sourcePath, body.destinationPath],
  );
  await audit("usb_copy_requested", {
    clientId: body.clientId,
    payload: { taskId: rows[0].id, sourcePath: body.sourcePath, destinationPath: body.destinationPath },
  });
  return reply.code(201).send({ id: rows[0].id, state: "pending_approval" });
});

app.post("/api/client/write-requests", async (request, reply) => {
  const body = z.object({
    clientId: z.string().uuid(),
    clientName: z.string().trim().min(1).max(100).optional(),
    requestToken: z.string().min(20),
  }).parse(request.body);
  const client = await pool.query<{ id: string; name: string }>(
    "SELECT id,name FROM clients WHERE id=$1 AND request_token_hash=$2 AND usb_storage_enabled=true AND usb_write_protected=true",
    [body.clientId, digest(body.requestToken)],
  );
  if (!client.rows[0]) throw httpError(409, "USB write approval is unavailable because read-only control is not enabled");
  if (body.clientName && body.clientName !== client.rows[0].name) {
    throw httpError(401, "Client name does not match registration");
  }
  const outstanding = await pool.query(
    "SELECT id FROM tasks WHERE client_id=$1 AND kind='usb_write_access' AND state IN ('pending_approval','queued','running')",
    [body.clientId],
  );
  if (outstanding.rows[0]) throw httpError(409, "A USB write approval request is already pending");
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO tasks(client_id,volume_serial,kind,state,requested_by)
     VALUES($1,'usb-write-access','usb_write_access','pending_approval',(SELECT id FROM users WHERE username='admin' ORDER BY created_at LIMIT 1))
     RETURNING id`,
    [body.clientId],
  );
  await audit("usb_write_access_requested", {
    clientId: body.clientId,
    payload: { taskId: rows[0].id, clientName: client.rows[0].name },
  });
  return reply.code(201).send({ id: rows[0].id, state: "pending_approval" });
});

app.get("/api/client/write-requests/:id/status", async (request) => {
  const params = z.object({ id: z.string().uuid() }).parse(request.params);
  const query = z.object({ clientId: z.string().uuid(), requestToken: z.string().min(20) }).parse(request.query);
  const { rows } = await pool.query<{ state: string; detail: string | null }>(
    `SELECT tasks.state,tasks.error_message AS detail
       FROM tasks
       JOIN clients ON clients.id=tasks.client_id
      WHERE tasks.id=$1 AND tasks.client_id=$2 AND tasks.kind='usb_write_access'
        AND clients.request_token_hash=$3`,
    [params.id, query.clientId, digest(query.requestToken)],
  );
  if (!rows[0]) throw httpError(404, "Write request not found");
  return rows[0];
});

app.post("/api/tasks", { preHandler: requireRoles("admin") }, async (request) => {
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
app.get("/api/tasks/pending-copy-approvals", { preHandler: requireRoles("admin", "approver") }, async () => {
  const { rows } = await pool.query(
    `SELECT tasks.id, tasks.client_id AS "clientId", clients.name AS "clientName",
            tasks.kind, tasks.source_path AS "sourcePath", tasks.destination_path AS "destinationPath",
            tasks.created_at AS "createdAt"
       FROM tasks
       JOIN clients ON clients.id=tasks.client_id
      WHERE tasks.kind IN ('usb_copy','usb_write_access') AND tasks.state='pending_approval'
      ORDER BY tasks.created_at ASC`,
  );
  return rows;
});

app.post("/api/tasks/:id/approve", { preHandler: requireRoles("admin", "approver") }, async (request) => {
  const params = z.object({ id: z.string().uuid() }).parse(request.params);
  const { rows } = await pool.query<{ client_id: string; kind: string }>("UPDATE tasks SET state='queued',approved_by=$1,updated_at=now() WHERE id=$2 AND state='pending_approval' RETURNING client_id,kind", [request.user.id, params.id]);
  if (!rows[0]) throw httpError(409, "Task is not awaiting approval");
  await audit(rows[0].kind === "usb_copy" ? "usb_copy_approved" : rows[0].kind === "usb_write_access" ? "usb_write_access_approved" : "task_approved", { actorUserId: request.user.id, clientId: rows[0].client_id, payload: { taskId: params.id } });
  await sendClient(rows[0].client_id, { type: "task_available" });
  return { state: "queued" };
});

app.post("/api/tasks/:id/reject", { preHandler: requireRoles("admin", "approver") }, async (request) => {
  const params = z.object({ id: z.string().uuid() }).parse(request.params);
  const body = z.object({ reason: z.string().trim().max(1000).optional() }).parse(request.body);
  const { rows } = await pool.query<{ client_id: string; kind: string }>(
    "UPDATE tasks SET state='rejected',approved_by=$1,error_message=$2,updated_at=now() WHERE id=$3 AND state='pending_approval' AND kind IN ('usb_copy','usb_write_access') RETURNING client_id,kind",
    [request.user.id, body.reason ?? null, params.id],
  );
  if (!rows[0]) throw httpError(409, "Task is not awaiting approval");
  await audit(rows[0].kind === "usb_write_access" ? "usb_write_access_rejected" : "usb_copy_rejected", { actorUserId: request.user.id, clientId: rows[0].client_id, payload: { taskId: params.id, reason: body.reason } });
  return { state: "rejected" };
});

app.get("/api/client/tasks", async (request) => {
  const apiKey = request.headers["x-client-key"];
  const clientId = request.headers["x-client-id"];
  if (typeof apiKey !== "string" || typeof clientId !== "string") throw httpError(401);
  const authenticated = await pool.query("SELECT id,usb_storage_enabled FROM clients WHERE id=$1 AND api_key_hash=$2", [clientId, digest(apiKey)]);
  if (!authenticated.rows[0]) throw httpError(401);
  if (!authenticated.rows[0].usb_storage_enabled) return [];
  const tasks = await pool.query(`UPDATE tasks SET state='running',updated_at=now()
    WHERE id IN (SELECT id FROM tasks WHERE client_id=$1 AND kind IN ('usb_copy','usb_write_access') AND state='queued' ORDER BY created_at FOR UPDATE SKIP LOCKED)
    RETURNING id,kind,volume_serial AS "volumeRoot",source_path AS "sourcePath",destination_path AS "destinationPath"`, [clientId]);
  return tasks.rows;
});

app.post("/api/client/tasks/:id/complete", async (request) => {
  const apiKey = request.headers["x-client-key"];
  const clientId = request.headers["x-client-id"];
  const params = z.object({ id: z.string().uuid() }).parse(request.params);
  const body = z.object({ state: z.enum(["succeeded", "failed"]), errorMessage: z.string().max(1000).nullish() }).parse(request.body);
  if (typeof apiKey !== "string" || typeof clientId !== "string") throw httpError(401);
  const { rows } = await pool.query<{ id: string; kind: string }>(
    `UPDATE tasks SET state=$1,error_message=$2,updated_at=now()
      WHERE id=$3 AND client_id=$4 AND kind IN ('usb_copy','usb_write_access') AND state='running'
        AND EXISTS (SELECT 1 FROM clients WHERE id=$4 AND api_key_hash=$5)
      RETURNING id,kind`,
    [body.state, body.errorMessage ?? null, params.id, clientId, digest(apiKey)],
  );
  if (!rows[0]) throw httpError(409, "Task is not running or client is unauthorized");
  await audit(rows[0].kind === "usb_write_access" ? "usb_write_access_granted" : "usb_copy_completed", { clientId, payload: { taskId: params.id, state: body.state, detail: body.errorMessage ?? undefined } });
  return { ok: true };
});

app.get("/api/client/policy", async (request) => {
  const apiKey = request.headers["x-client-key"]; const clientId = request.headers["x-client-id"];
  const reportedIp = request.headers["x-client-ip"];
  const localIp = typeof reportedIp === "string" && isIP(reportedIp) === 4 ? reportedIp : null;
  const { rows } = await pool.query(
    "UPDATE clients SET last_seen_at=now(),last_ip=COALESCE($1,last_ip) WHERE id=$2 AND api_key_hash=$3 RETURNING usb_storage_enabled AS \"enabled\",usb_write_protected AS \"writeProtected\",policy_version AS version,policy_state AS state",
    [localIp, clientId, typeof apiKey === "string" ? digest(apiKey) : ""],
  );
  if (!rows[0]) throw httpError(401);
  return rows[0];
});
app.post("/api/client/policy/status", async (request) => {
  const parsed = policyStatusSchema.safeParse(request.body);
  if (!parsed.success) throw httpError(400, "Invalid policy status");
  const body = parsed.data;
  const changed = await pool.query("UPDATE clients SET policy_state=$1,last_seen_at=now() WHERE id=$2 AND api_key_hash=$3 RETURNING id", [body.state, body.clientId, digest(body.apiKey)]);
  if (!changed.rows[0]) throw httpError(401);
  await audit("usb_policy_applied", { clientId: body.clientId, payload: { state: body.state, detail: body.detail } });
  return { ok: true };
});
app.post("/api/client/usb-events", async (request) => {
  const apiKey = request.headers["x-client-key"];
  const clientId = request.headers["x-client-id"];
  const body = z.object({
    eventType: z.enum(["inserted", "removed"]),
    deviceName: z.string().trim().min(1).max(300),
    deviceId: z.string().trim().max(500).optional(),
    volumes: z.array(z.string().max(32)).max(20).optional(),
  }).parse(request.body);
  if (typeof apiKey !== "string" || typeof clientId !== "string") throw httpError(401);
  const changed = await pool.query<{ id: string }>(
    "UPDATE clients SET last_seen_at=now() WHERE id=$1 AND api_key_hash=$2 RETURNING id",
    [clientId, digest(apiKey)],
  );
  if (!changed.rows[0]) throw httpError(401);
  await audit(body.eventType === "inserted" ? "usb_device_inserted" : "usb_device_removed", {
    clientId,
    payload: { deviceName: body.deviceName, deviceId: body.deviceId, volumes: body.volumes ?? [] },
  });
  return { ok: true };
});
app.post("/api/client/usb-write-events", async (request) => {
  const apiKey = request.headers["x-client-key"];
  const clientId = request.headers["x-client-id"];
  const body = z.object({
    action: z.enum(["created", "updated", "renamed"]),
    volumeRoot: z.string().regex(/^[A-Za-z]:\\$/),
    fileName: z.string().trim().min(1).max(260),
    extension: z.string().trim().max(32),
    relativePath: z.string().trim().min(1).max(1000),
  }).parse(request.body);
  if (typeof apiKey !== "string" || typeof clientId !== "string") throw httpError(401);
  const changed = await pool.query<{ id: string }>(
    "UPDATE clients SET last_seen_at=now() WHERE id=$1 AND api_key_hash=$2 RETURNING id",
    [clientId, digest(apiKey)],
  );
  if (!changed.rows[0]) throw httpError(401);
  await audit("usb_file_written", { clientId, payload: body });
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
app.post("/api/client/uninstall/complete", async (request) => {
  const body = z.object({
    clientId: z.string().uuid(),
    apiKey: z.string().min(20),
    token: z.string().min(20),
  }).parse(request.body);
  const connection = await pool.connect();
  let client: { id: string; name: string } | undefined;
  try {
    await connection.query("BEGIN");
    const selected = await connection.query<{ id: string; name: string }>(
      `SELECT clients.id,clients.name
         FROM clients
         JOIN client_uninstall_tokens AS uninstall ON uninstall.client_id=clients.id
        WHERE clients.id=$1 AND clients.api_key_hash=$2 AND uninstall.token_hash=$3
          AND uninstall.consumed_at IS NOT NULL AND uninstall.expires_at>now()
        FOR UPDATE`,
      [body.clientId, digest(body.apiKey), digest(body.token)],
    );
    client = selected.rows[0];
    if (!client) throw httpError(401, "Invalid or expired uninstall completion authorization");
    await connection.query("DELETE FROM audit_events WHERE client_id=$1", [client.id]);
    await connection.query("DELETE FROM tasks WHERE client_id=$1", [client.id]);
    await connection.query("DELETE FROM clients WHERE id=$1", [client.id]);
    await connection.query("COMMIT");
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally {
    connection.release();
  }
  await audit("client_uninstalled", { payload: { clientId: client.id, name: client.name } });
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
  await pool.query("UPDATE users SET role='auditor',session_version=session_version+1 WHERE role='operator'");
  const admin = await pool.query("SELECT id FROM users WHERE username='admin'");
  if (!admin.rows[0]) await pool.query("INSERT INTO users(username,password_hash,role) VALUES('admin',$1,'admin')", [hashSecret(environment.BOOTSTRAP_ADMIN_PASSWORD)]);
  await mkdir(environment.FILE_STORAGE_PATH, { recursive: true });
}
async function close() { await pool.end(); }
await bootstrap();
app.addHook("onClose", close);
await app.listen({ host: "0.0.0.0", port: 3000 });
