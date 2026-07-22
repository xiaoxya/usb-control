import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";

export type Role = "admin" | "operator" | "approver";
export type User = { id: string; username: string; role: Role; sessionVersion: number };

const sessionClaims = z.object({
  sub: z.string().uuid(),
  username: z.string().min(1),
  role: z.enum(["admin", "operator", "approver"]),
  sessionVersion: z.number().int().positive(),
});

export class SessionTokens {
  private readonly key: Uint8Array;

  constructor(secret: string) {
    if (secret.length < 32) throw new Error("JWT secret must contain at least 32 characters.");
    this.key = new TextEncoder().encode(secret);
  }

  async sign(user: User): Promise<string> {
    return new SignJWT({ username: user.username, role: user.role, sessionVersion: user.sessionVersion })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setSubject(user.id)
      .setIssuer("usb-control")
      .setAudience("usb-control-web")
      .setIssuedAt()
      .setExpirationTime("8h")
      .sign(this.key);
  }

  async verify(token: string): Promise<User> {
    const { payload } = await jwtVerify(token, this.key, {
      algorithms: ["HS256"],
      issuer: "usb-control",
      audience: "usb-control-web",
      typ: "JWT",
      requiredClaims: ["sub", "iat", "exp"],
    });
    const claims = sessionClaims.parse(payload);
    return { id: claims.sub, username: claims.username, role: claims.role, sessionVersion: claims.sessionVersion };
  }
}
