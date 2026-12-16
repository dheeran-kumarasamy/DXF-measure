const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const PLATFORM_ROOT = path.resolve(__dirname, "..");

test("migrations directory excludes destructive cleanup_data.sql", () => {
  const migrationFiles = fs.readdirSync(path.join(PLATFORM_ROOT, "migrations"));
  assert.ok(!migrationFiles.includes("cleanup_data.sql"));
  const sqlFiles = migrationFiles.filter((f) => f.endsWith(".sql"));
  assert.equal(sqlFiles.length, 39);
  assert.ok(fs.existsSync(path.join(PLATFORM_ROOT, "scripts", "sql", "cleanup_data.sql")));
});

test("jwt helper fails closed in production when JWT_SECRET is missing", () => {
  const jwtPath = path.join(PLATFORM_ROOT, "dist", "src", "config", "jwt.js");
  delete require.cache[require.resolve(jwtPath)];

  const prevEnv = process.env.NODE_ENV;
  const prevSecret = process.env.JWT_SECRET;
  try {
    process.env.NODE_ENV = "production";
    delete process.env.JWT_SECRET;
    const { getJwtSecret } = require(jwtPath);
    assert.throws(() => getJwtSecret(), /JWT_SECRET environment variable is required/);

    process.env.JWT_SECRET = "unit-test-secret-value-at-least-32-chars";
    const { signAuthToken, verifyAuthToken } = require(jwtPath);
    const token = signAuthToken({
      userId: "user-123",
      role: "architect",
      organizationId: "org-1",
      orgRole: "head",
    });
    const decoded = verifyAuthToken(token);
    assert.equal(decoded.userId, "user-123");
    assert.equal(decoded.role, "architect");
  } finally {
    if (prevEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv;
    if (prevSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevSecret;
  }
});

test("googleOAuthCallback rejects unverified client profile JSON payloads", async () => {
  const controller = require(path.join(PLATFORM_ROOT, "dist", "src", "modules", "auth", "oauth.controller.js"));

  let statusCode = 200;
  let body = null;
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(payload) {
      body = payload;
      return this;
    },
  };

  await controller.googleOAuthCallback(
    {
      body: {
        profile: { id: "fake-sub", emails: [{ value: "admin@planohub.in" }] },
        role: "architect",
      },
    },
    res
  );

  assert.equal(statusCode, 400);
  assert.match(body.error, /credential token is required/i);
});

test("verifyGoogleIdToken fails closed when GOOGLE_CLIENT_ID is unset", async () => {
  const prevClientId = process.env.GOOGLE_CLIENT_ID;
  try {
    delete process.env.GOOGLE_CLIENT_ID;
    const { verifyGoogleIdToken } = require(path.join(
      PLATFORM_ROOT,
      "dist",
      "src",
      "modules",
      "auth",
      "oauth.service.js"
    ));
    await assert.rejects(() => verifyGoogleIdToken("some.fake.jwt"), /GOOGLE_CLIENT_ID is not configured/);
  } finally {
    if (prevClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = prevClientId;
  }
});

test("app /health responds 200 and enforces planohub.in CORS allowlist", async () => {
  // Set local dummy DATABASE_URL so db.ts initializes without throwing outside test Postgres
  process.env.NODE_ENV = process.env.NODE_ENV || "test";
  process.env.DATABASE_URL = process.env.DATABASE_URL || "postgresql://localhost/construction_db";
  const { app } = require(path.join(PLATFORM_ROOT, "dist", "src", "app.js"));

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    const healthRes = await fetch(`${baseUrl}/health`, {
      headers: { Origin: "https://planohub.in" },
    });
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get("access-control-allow-origin"), "https://planohub.in");
    const healthJson = await healthRes.json();
    assert.equal(healthJson.status, "ok");

    const blockedRes = await fetch(`${baseUrl}/health`, {
      headers: { Origin: "https://untrusted-origin.example.com" },
    });
    assert.equal(blockedRes.headers.get("access-control-allow-origin"), null);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
