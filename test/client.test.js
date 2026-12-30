import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { BandToolsApiError, BandToolsClient, BandToolsConnectionError } from "../src/index.js";

function jsonResponse(body, { status = 200, statusText = "OK", headers = {} } = {}) {
  return new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { "content-type": "application/json", ...headers },
  });
}

function createFetch(response = jsonResponse({ data: { id: "acct_123" } })) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (response instanceof Error) {
      throw response;
    }
    return response.clone();
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

test("media list sends repeated tags and preserves pagination and file properties", async () => {
  const body = {
    data: [{ id: "med_1", width: 1280, height: 720, frame_rate: 29.97 }],
    meta: { pagination: { unknown_tags: ["press & radio"] } },
  };
  const fetchImpl = createFetch(jsonResponse(body));
  const { mediaLibrary } = new BandToolsClient("test-token", { fetchImpl });
  const result = await mediaLibrary.list({
    page: 2, perPage: 5, status: "removed", type: "video", sort: "size_desc",
    tags: ["live", "press & radio"],
  });

  assert.deepEqual(result, body);
  const url = new URL(fetchImpl.calls[0].url);
  assert.equal(url.pathname, "/api/v1/media-library");
  assert.deepEqual([...url.searchParams], [
    ["page", "2"], ["per_page", "5"], ["status", "removed"], ["type", "video"],
    ["sort", "size_desc"], ["tags[]", "live"], ["tags[]", "press & radio"],
  ]);
});

test("media upload and enrolment expose completion status and send distinct tag encodings", async () => {
  const location = "https://bandtools.app/api/v1/media-library/med_1";
  const body = { data: { id: "med_1", state: "processing" } };
  const fetchImpl = createFetch(jsonResponse(body, { status: 202, headers: { location } }));
  const { mediaLibrary } = new BandToolsClient("test-token", { fetchImpl });
  const dir = await mkdtemp(join(tmpdir(), "bandtools-media-"));
  try {
    const filePath = join(dir, "rehearsal.bin");
    await writeFile(filePath, "audio");
    assert.deepEqual(
      await mediaLibrary.upload(filePath, {
        contentType: "audio/mp4", tags: ["live", "press"], mode: "batch",
      }),
      { statusCode: 202, location, body },
    );
    const form = fetchImpl.calls[0].init.body;
    assert.equal(form.get("file").name, "rehearsal.bin");
    assert.equal(form.get("file").type, "audio/mp4");
    assert.equal(await form.get("file").text(), "audio");
    assert.deepEqual(form.getAll("tags[]"), ["live", "press"]);
    assert.equal(form.get("mode"), "batch");

    assert.deepEqual(
      await mediaLibrary.enrol("att_1", { tags: ["press"], mode: "batch" }),
      { statusCode: 202, location, body },
    );
    assert.deepEqual(JSON.parse(fetchImpl.calls[1].init.body), {
      attachment_id: "att_1", tags: ["press"], mode: "batch",
    });
    for (const { url, init } of fetchImpl.calls) {
      assert.equal(url, "https://bandtools.app/api/v1/media-library");
      assert.equal(init.method, "POST");
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("media item and deletion methods use the documented routes and bodies", async () => {
  const location = "https://bandtools.app/api/v1/media-library/deletions/mpr_1";
  const body = { data: { id: "mpr_1", state: "queued" } };
  const fetchImpl = createFetch(jsonResponse(body, { status: 202, headers: { location } }));
  const { mediaLibrary } = new BandToolsClient("test-token", { fetchImpl });
  await mediaLibrary.get("med_1");
  await mediaLibrary.updateTags("med_1", [], 0);
  await mediaLibrary.restore("med_1");
  assert.deepEqual(await mediaLibrary.purge("med_1"), { statusCode: 202, location, body });
  await mediaLibrary.getDeletion("mpr_1");
  await mediaLibrary.listTags();
  await mediaLibrary.storage();
  assert.deepEqual(fetchImpl.calls.map(({ url, init }) => [new URL(url).pathname, init.method]), [
    ["/api/v1/media-library/med_1", "GET"],
    ["/api/v1/media-library/med_1", "PATCH"],
    ["/api/v1/media-library/med_1/restore", "POST"],
    ["/api/v1/media-library/med_1/purge", "POST"],
    ["/api/v1/media-library/deletions/mpr_1", "GET"],
    ["/api/v1/media-library/tags", "GET"],
    ["/api/v1/media-library/storage", "GET"],
  ]);
  assert.deepEqual(JSON.parse(fetchImpl.calls[1].init.body), { tags: [], lock_version: 0 });

  const removeFetch = createFetch(new Response(null, { status: 204 }));
  const removeClient = new BandToolsClient("test-token", { fetchImpl: removeFetch });
  assert.equal(await removeClient.mediaLibrary.remove("med_1"), undefined);
  assert.equal(removeFetch.calls[0].init.method, "DELETE");
  assert.equal(new URL(removeFetch.calls[0].url).pathname, "/api/v1/media-library/med_1");
});

test("media download returns the storage URL without following the redirect", async () => {
  const location = "https://storage.example.test/signed";
  const fetchImpl = createFetch(Response.redirect(location));
  const { mediaLibrary } = new BandToolsClient("test-token", { fetchImpl });

  assert.equal(await mediaLibrary.downloadUrl("med_1"), location);
  assert.equal(fetchImpl.calls.length, 1);
  assert.equal(fetchImpl.calls[0].url, "https://bandtools.app/api/v1/media-library/med_1/download");
  assert.equal(fetchImpl.calls[0].init.redirect, "manual");
  assert.equal(fetchImpl.calls[0].init.headers.Authorization, "Bearer test-token");
});

test("API errors preserve the code and media recovery headers", async () => {
  const location = "https://bandtools.app/api/v1/media-library/med_1";
  const body = { error: { code: "storage_unavailable", message: "Retry later" } };
  const fetchImpl = createFetch(jsonResponse(body, {
    status: 503, headers: { location, "retry-after": "5" },
  }));
  const { mediaLibrary } = new BandToolsClient("test-token", { fetchImpl });

  await assert.rejects(mediaLibrary.enrol("att_1"), {
    name: "BandToolsApiError", statusCode: 503, code: "storage_unavailable",
    location, retryAfter: "5", response: body,
  });
});

test("client can be created from environment with custom API URL", async () => {
  const originalToken = process.env.BANDTOOLS_API_TOKEN;
  const originalUrl = process.env.BANDTOOLS_API_URL;
  process.env.BANDTOOLS_API_TOKEN = "env-token";
  process.env.BANDTOOLS_API_URL = "https://sandbox.example.test/api/v1";
  const fetchImpl = createFetch();

  try {
    const client = BandToolsClient.fromEnvironment({ fetchImpl, timeout: 5_000 });

    await client.account.get();

    assert.equal(fetchImpl.calls[0].url, "https://sandbox.example.test/api/v1/account");
    assert.equal(fetchImpl.calls[0].init.headers.Authorization, "Bearer env-token");
    assert.equal(fetchImpl.calls[0].init.signal.constructor.name, "AbortSignal");
  } finally {
    restoreEnv("BANDTOOLS_API_TOKEN", originalToken);
    restoreEnv("BANDTOOLS_API_URL", originalUrl);
  }
});

test("client from environment falls back to production API URL", async () => {
  const originalToken = process.env.BANDTOOLS_API_TOKEN;
  const originalUrl = process.env.BANDTOOLS_API_URL;
  process.env.BANDTOOLS_API_TOKEN = "env-token";
  delete process.env.BANDTOOLS_API_URL;
  const fetchImpl = createFetch();

  try {
    const client = BandToolsClient.fromEnvironment({ fetchImpl });

    await client.account.get();

    assert.equal(fetchImpl.calls[0].url, "https://bandtools.app/api/v1/account");
  } finally {
    restoreEnv("BANDTOOLS_API_TOKEN", originalToken);
    restoreEnv("BANDTOOLS_API_URL", originalUrl);
  }
});

test("account responses include plan features", async () => {
  const fetchImpl = createFetch(
    jsonResponse({
      data: {
        id: "acct_123",
        features: {
          automatic_newsletters: true,
          duplicate_newsletter: true,
          subscriber_limit: 1000,
          unlimited_newsletters: true,
        },
      },
    }),
  );
  const client = new BandToolsClient("test-token", {
    baseUrl: "https://example.test/api/v1",
    fetchImpl,
  });

  const result = await client.account.get();

  assert.equal(result.data.features.automatic_newsletters, true);
  assert.equal(result.data.features.subscriber_limit, 1000);
  assert.equal(fetchImpl.calls[0].url, "https://example.test/api/v1/account");
});

test("account responses include social profile links", async () => {
  const fetchImpl = createFetch(
    jsonResponse({
      data: {
        id: "acct_123",
        social_links: {
          bandcamp: "https://testuser.bandcamp.com",
          bluesky: "https://bsky.app/profile/testuser.example",
          instagram: "https://instagram.com/testuser",
          soundcloud: "https://soundcloud.com/testuser",
          spotify: "https://open.spotify.com/artist/example",
          tiktok: "https://tiktok.com/@testuser",
          x: "https://x.com/testuser",
          youtube: "https://youtube.com/@testuser",
        },
      },
    }),
  );
  const client = new BandToolsClient("test-token", {
    baseUrl: "https://example.test/api/v1",
    fetchImpl,
  });

  const result = await client.account.get();

  assert.equal(result.data.social_links.bandcamp, "https://testuser.bandcamp.com");
  assert.equal(result.data.social_links.bluesky, "https://bsky.app/profile/testuser.example");
  assert.equal(result.data.social_links.x, "https://x.com/testuser");
});

test("the permanent account ID is returned separately from the username", async () => {
  const fetchImpl = createFetch(jsonResponse({
    data: { id: "newname", account_id: "acct_3f9c1b7e2a5d4c8096e1f0a7b2d43c58", username: "newname" },
  }));
  const client = new BandToolsClient("test-token", { fetchImpl });

  const { data } = await client.account.get();

  assert.equal(data.account_id, "acct_3f9c1b7e2a5d4c8096e1f0a7b2d43c58");
  assert.equal(data.id, data.username);
});

test("account updates can set and clear social profile links", async () => {
  const fetchImpl = createFetch(jsonResponse({ data: { id: "acct_123" } }));
  const client = new BandToolsClient("test-token", {
    baseUrl: "https://example.test/api/v1",
    fetchImpl,
  });

  await client.account.update({
    account: {
      social_links: {
        bandcamp: "https://testuser.bandcamp.com",
        bluesky: "https://bsky.app/profile/testuser.example",
        facebook: null,
        instagram: "",
        soundcloud: "https://soundcloud.com/testuser",
        spotify: "https://open.spotify.com/artist/example",
        tiktok: "https://tiktok.com/@testuser",
        x: "https://x.com/testuser",
        youtube: "https://youtube.com/@testuser",
      },
    },
  });

  assert.equal(fetchImpl.calls[0].url, "https://example.test/api/v1/account");
  assert.equal(fetchImpl.calls[0].init.method, "PATCH");
  assert.deepEqual(JSON.parse(fetchImpl.calls[0].init.body), {
    account: {
      social_links: {
        bandcamp: "https://testuser.bandcamp.com",
        bluesky: "https://bsky.app/profile/testuser.example",
        facebook: null,
        instagram: "",
        soundcloud: "https://soundcloud.com/testuser",
        spotify: "https://open.spotify.com/artist/example",
        tiktok: "https://tiktok.com/@testuser",
        x: "https://x.com/testuser",
        youtube: "https://youtube.com/@testuser",
      },
    },
  });
});

test("GET requests include auth headers and query params", async () => {
  const fetchImpl = createFetch();
  const client = new BandToolsClient("test-token", {
    baseUrl: "https://example.test/api/v1",
    fetchImpl,
  });

  const result = await client.subscribers.list({ page: 2, perPage: 50, sort: "email_desc" });

  assert.deepEqual(result, { data: { id: "acct_123" } });
  assert.equal(
    fetchImpl.calls[0].url,
    "https://example.test/api/v1/subscribers?page=2&per_page=50&sort=email_desc",
  );
  assert.equal(fetchImpl.calls[0].init.method, "GET");
  assert.equal(fetchImpl.calls[0].init.headers.Authorization, "Bearer test-token");
  assert.equal(fetchImpl.calls[0].init.headers.Accept, "application/json");
});

test("JSON requests encode bodies", async () => {
  const fetchImpl = createFetch(jsonResponse({ data: { id: "sub_123" } }, { status: 201 }));
  const client = new BandToolsClient("test-token", {
    baseUrl: "https://example.test/api/v1",
    fetchImpl,
  });

  const result = await client.subscribers.add("fan@example.com");

  assert.deepEqual(result, { data: { id: "sub_123" } });
  assert.equal(fetchImpl.calls[0].init.method, "POST");
  assert.equal(fetchImpl.calls[0].init.headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(fetchImpl.calls[0].init.body), {
    email_address: "fan@example.com",
  });
});

test("204 responses return undefined from no-body helpers", async () => {
  const fetchImpl = createFetch(new Response(null, { status: 204 }));
  const client = new BandToolsClient("test-token", {
    baseUrl: "https://example.test/api/v1",
    fetchImpl,
  });

  const result = await client.subscribers.delete("sub_123");

  assert.equal(result, undefined);
  assert.equal(fetchImpl.calls[0].init.method, "DELETE");
});

test("binary responses are returned as bytes", async () => {
  const fetchImpl = createFetch(new Response(new Uint8Array([1, 2, 3])));
  const client = new BandToolsClient("test-token", {
    baseUrl: "https://example.test/api/v1",
    fetchImpl,
  });

  const result = await client.account.downloadPicture();

  assert.deepEqual([...result], [1, 2, 3]);
});

test("file uploads use multipart FormData", async () => {
  const fetchImpl = createFetch(jsonResponse({ data: { id: "att_123" } }, { status: 201 }));
  const client = new BandToolsClient("test-token", {
    baseUrl: "https://example.test/api/v1",
    fetchImpl,
  });
  const directory = await mkdtemp(join(tmpdir(), "bandtools-js-test-"));
  const filePath = join(directory, "cover.jpg");
  await writeFile(filePath, "image-bytes");

  const result = await client.newsletters.uploadAttachment(filePath);

  assert.deepEqual(result, { data: { id: "att_123" } });
  assert.equal(fetchImpl.calls[0].init.method, "POST");
  assert.equal(fetchImpl.calls[0].init.body.constructor.name, "FormData");
  assert.equal(fetchImpl.calls[0].init.headers["Content-Type"], undefined);
});

test("file uploads use the API upload timeout by default", async () => {
  const fetchImpl = createFetch(jsonResponse({ data: { id: "att_123" } }, { status: 201 }));
  const client = new BandToolsClient("test-token", {
    baseUrl: "https://example.test/api/v1",
    fetchImpl,
  });

  assert.equal(client.transport.uploadTimeout, 120_000);
  const directory = await mkdtemp(join(tmpdir(), "bandtools-js-test-"));
  const filePath = join(directory, "cover.jpg");
  await writeFile(filePath, "image-bytes");
  await client.newsletters.uploadAttachment(filePath);
  assert.equal(fetchImpl.calls[0].init.signal.constructor.name, "AbortSignal");
});

test("attachment uploads use API-supported content types", async () => {
  const fetchImpl = createFetch(jsonResponse({ data: { id: "att_123" } }, { status: 201 }));
  const client = new BandToolsClient("test-token", {
    baseUrl: "https://example.test/api/v1",
    fetchImpl,
  });
  const directory = await mkdtemp(join(tmpdir(), "bandtools-js-test-"));

  for (const [extension, contentType] of [
    ["pdf", "application/pdf"],
    ["m4a", "audio/mp4"],
    ["mp3", "audio/mpeg"],
    ["mp4", "video/mp4"],
    ["mpeg", "video/mpeg"],
  ]) {
    const filePath = join(directory, `attachment.${extension}`);
    await writeFile(filePath, "attachment-bytes");
    await client.newsletters.uploadAttachment(filePath);

    assert.equal(fetchImpl.calls.at(-1).init.body.get("file").type, contentType);
  }
});

test("attachment uploads allow an explicit content type override", async () => {
  const fetchImpl = createFetch(jsonResponse({ data: { id: "att_123" } }, { status: 201 }));
  const client = new BandToolsClient("test-token", {
    baseUrl: "https://example.test/api/v1",
    fetchImpl,
  });
  const directory = await mkdtemp(join(tmpdir(), "bandtools-js-test-"));
  const filePath = join(directory, "track.bin");
  await writeFile(filePath, "audio-bytes");

  await client.newsletters.uploadAttachment(filePath, { contentType: "audio/mp4" });

  assert.equal(fetchImpl.calls[0].init.body.get("file").type, "audio/mp4");
});

test("newsletter updates pass collaborator lock versions", async () => {
  const fetchImpl = createFetch(jsonResponse({ data: { id: "nws_123" } }));
  const client = new BandToolsClient("test-token", {
    baseUrl: "https://example.test/api/v1",
    fetchImpl,
  });

  await client.newsletters.update("nws_123", {
    subject: "Updated subject",
    lock_version: 7,
  });

  assert.deepEqual(JSON.parse(fetchImpl.calls[0].init.body), {
    subject: "Updated subject",
    lock_version: 7,
  });
});

test("newsletter operations use schema paths and bodies", async () => {
  const fetchImpl = createFetch(jsonResponse({ data: { id: "nws_123" } }, { status: 202 }));
  const client = new BandToolsClient("test-token", {
    baseUrl: "https://example.test/api/v1",
    fetchImpl,
  });

  await client.newsletters.addToArchive("nws_123");
  await client.newsletters.removeFromArchive("nws_123");
  await client.newsletters.duplicate("nws_123");
  await client.newsletters.sendToNewSubscribers("nws_123");
  await client.newsletters.schedule("nws_123", "2026-06-01T10:00:00Z");

  assert.equal(fetchImpl.calls[0].url, "https://example.test/api/v1/newsletters/nws_123/archive");
  assert.equal(fetchImpl.calls[0].init.method, "POST");
  assert.equal(fetchImpl.calls[1].url, "https://example.test/api/v1/newsletters/nws_123/archive");
  assert.equal(fetchImpl.calls[1].init.method, "DELETE");
  assert.equal(fetchImpl.calls[2].url, "https://example.test/api/v1/newsletters/nws_123/duplicate");
  assert.equal(
    fetchImpl.calls[3].url,
    "https://example.test/api/v1/newsletters/nws_123/send-to-new-subscribers",
  );
  assert.deepEqual(JSON.parse(fetchImpl.calls[4].init.body), {
    scheduled_for: "2026-06-01T10:00:00Z",
  });
});

function callSummary(fetchImpl) {
  return fetchImpl.calls.map(({ url, init }) => {
    const parsed = new URL(url);
    return [init.method, `${parsed.pathname}${parsed.search}`];
  });
}

test("subscriber search, deliveries, and activity use documented query params", async () => {
  const fetchImpl = createFetch(jsonResponse({ data: [], meta: { counts: { Subscribed: 1 } } }));
  const { subscribers } = new BandToolsClient("test-token", { fetchImpl });

  await subscribers.list({ perPage: 10, q: "fan@" });
  await subscribers.listDeliveries("sub_1", { page: 2, perPage: 5, sort: "sent_asc" });
  await subscribers.listActivity({ page: 3, action: "Unsubscribed" });

  assert.deepEqual(callSummary(fetchImpl), [
    ["GET", "/api/v1/subscribers?per_page=10&q=fan%40"],
    ["GET", "/api/v1/subscribers/sub_1/deliveries?page=2&per_page=5&sort=sent_asc"],
    ["GET", "/api/v1/subscribers/activity?page=3&action=Unsubscribed"],
  ]);
});

test("subscriber export returns parsed JSON or CSV text", async () => {
  const rows = [{ email_address: "fan@example.com", subscribe_date: "2026-12-01T10:00:00Z" }];
  const jsonFetch = createFetch(jsonResponse(rows));
  const jsonClient = new BandToolsClient("test-token", { fetchImpl: jsonFetch });
  assert.deepEqual(await jsonClient.subscribers.export(), rows);
  assert.deepEqual(callSummary(jsonFetch), [["GET", "/api/v1/subscribers/export?format=json"]]);

  const csv = "email_address,subscribe_date\nfan@example.com,2026-12-01\n";
  const csvFetch = createFetch(new Response(csv, { headers: { "content-type": "text/csv" } }));
  const csvClient = new BandToolsClient("test-token", { fetchImpl: csvFetch });
  assert.equal(await csvClient.subscribers.export({ format: "csv" }), csv);
  assert.deepEqual(callSummary(csvFetch), [["GET", "/api/v1/subscribers/export?format=csv"]]);
});

test("subscriber export rate limits raise BandToolsApiError with Retry-After", async () => {
  const fetchImpl = createFetch(jsonResponse(
    { error: { code: "rate_limited", message: "Too many exports" } },
    { status: 429, headers: { "retry-after": "3600" } },
  ));
  const { subscribers } = new BandToolsClient("test-token", { fetchImpl });

  await assert.rejects(() => subscribers.export(), (error) => {
    assert.equal(error instanceof BandToolsApiError, true);
    assert.equal(error.statusCode, 429);
    assert.equal(error.retryAfter, "3600");
    return true;
  });
});

test("adding a subscriber at the confirmation limit raises BandToolsApiError with Retry-After", async () => {
  const fetchImpl = createFetch(jsonResponse(
    {
      error: {
        code: "confirmation_limit_reached",
        message: "Confirmation email limit reached for this address.",
        details: [],
      },
    },
    { status: 429, headers: { "retry-after": "3600" } },
  ));
  const { subscribers } = new BandToolsClient("test-token", { fetchImpl });

  await assert.rejects(() => subscribers.add("fan@example.com"), (error) => {
    assert.equal(error instanceof BandToolsApiError, true);
    assert.equal(error.statusCode, 429);
    assert.equal(error.code, "confirmation_limit_reached");
    assert.equal(error.retryAfter, "3600");
    return true;
  });
  assert.deepEqual(callSummary(fetchImpl), [["POST", "/api/v1/subscribers"]]);
});

test("account usage, sharing, SendTo, and previews use documented routes and bodies", async () => {
  const fetchImpl = createFetch(jsonResponse({ data: { html: "<p>Preview</p>" } }));
  const { account } = new BandToolsClient("test-token", { fetchImpl });

  await account.getUsage();
  await account.getShare();
  await account.getSendToSettings();
  await account.updateSendToSettings({ send_to_settings: { send_to_public: true } });
  await account.regenerateSendToAddress();
  assert.deepEqual(
    await account.previewPageDesign("archive", { archive_page: { content: "<p>Hi</p>" } }),
    { data: { html: "<p>Preview</p>" } },
  );
  await account.previewConfirmationEmail({ confirmation_email: { subject: "Confirm" } });

  assert.deepEqual(callSummary(fetchImpl), [
    ["GET", "/api/v1/account/usage"],
    ["GET", "/api/v1/account/share"],
    ["GET", "/api/v1/account/send-to-settings"],
    ["PATCH", "/api/v1/account/send-to-settings"],
    ["POST", "/api/v1/account/send-to-settings/regenerate"],
    ["POST", "/api/v1/account/archive-page/preview"],
    ["POST", "/api/v1/account/confirmation-email/preview"],
  ]);
  assert.deepEqual(JSON.parse(fetchImpl.calls[3].init.body), {
    send_to_settings: { send_to_public: true },
  });
  assert.deepEqual(JSON.parse(fetchImpl.calls[5].init.body), {
    archive_page: { content: "<p>Hi</p>" },
  });
  assert.deepEqual(JSON.parse(fetchImpl.calls[6].init.body), {
    confirmation_email: { subject: "Confirm" },
  });
  assert.throws(() => account.previewPageDesign("landing", {}), TypeError);
});

test("newsletter listing filters, review actions, deliveries, and previews", async () => {
  const fetchImpl = createFetch(jsonResponse({ data: { removed: 2 } }));
  const { newsletters } = new BandToolsClient("test-token", { fetchImpl });

  await newsletters.list({ status: "sent", perPage: 1, archived: true });
  await newsletters.list({ status: "held", openReview: true });
  await newsletters.list({ status: "draft", sort: "updated_desc" });
  assert.deepEqual(await newsletters.deleteAllDrafts(), { data: { removed: 2 } });
  await newsletters.renderPreview({ subject: "Hello", message: "<p>Hi {{name}}</p>" });
  await newsletters.appeal("nws_1");
  await newsletters.withdraw("nws_1");
  await newsletters.listDeliveries("nws_1", { page: 2, filter: "permanent_fail", q: "example" });
  await newsletters.resendCollaboratorInvitation("nws_1", 7);

  assert.deepEqual(callSummary(fetchImpl), [
    ["GET", "/api/v1/newsletters?per_page=1&status=sent&archived=true"],
    ["GET", "/api/v1/newsletters?status=held&open_review=true"],
    ["GET", "/api/v1/newsletters?status=draft&sort=updated_desc"],
    ["DELETE", "/api/v1/newsletters?status=draft&confirm=true"],
    ["POST", "/api/v1/newsletters/rendered-preview"],
    ["POST", "/api/v1/newsletters/nws_1/appeal"],
    ["POST", "/api/v1/newsletters/nws_1/withdraw"],
    ["GET", "/api/v1/newsletters/nws_1/deliveries?page=2&filter=permanent_fail&q=example"],
    ["POST", "/api/v1/newsletters/nws_1/collaborators/7/resend"],
  ]);
  assert.deepEqual(JSON.parse(fetchImpl.calls[4].init.body), {
    subject: "Hello", message: "<p>Hi {{name}}</p>",
  });
});

test("newsletter appeal conflicts raise BandToolsApiError", async () => {
  const fetchImpl = createFetch(jsonResponse(
    { error: { code: "conflict", message: "The appeal window has closed" } },
    { status: 409 },
  ));
  const { newsletters } = new BandToolsClient("test-token", { fetchImpl });

  await assert.rejects(() => newsletters.appeal("nws_1"), (error) => {
    assert.equal(error.statusCode, 409);
    assert.equal(error.apiMessage, "The appeal window has closed");
    return true;
  });
});

test("media untagged filter and duplicate lookup encode documented fields", async () => {
  const body = { data: { matches: [{ id: "med_1", filename: "a.png", removed: false }, null] } };
  const fetchImpl = createFetch(jsonResponse(body));
  const { mediaLibrary } = new BandToolsClient("test-token", { fetchImpl });

  await mediaLibrary.list({ untagged: true });
  assert.deepEqual(await mediaLibrary.findDuplicates([
    { checksum: "rL0Y20zC+Fzt72VPzMSk2A==", byteSize: 3, contentType: "image/png" },
    { checksum: "CY9rzUYh03PK3k6DJie09g==", byteSize: 4, contentType: "audio/mpeg" },
  ]), body);

  assert.deepEqual(callSummary(fetchImpl), [
    ["GET", "/api/v1/media-library?untagged=1"],
    ["POST", "/api/v1/media-library/duplicates"],
  ]);
  assert.deepEqual(JSON.parse(fetchImpl.calls[1].init.body), {
    files: [
      { checksum: "rL0Y20zC+Fzt72VPzMSk2A==", byte_size: 3, content_type: "image/png" },
      { checksum: "CY9rzUYh03PK3k6DJie09g==", byte_size: 4, content_type: "audio/mpeg" },
    ],
  });
});

test("media thumbnails return bytes and previews return the storage URL", async () => {
  const thumbFetch = createFetch(new Response(new Uint8Array([82, 73, 70, 70]), {
    headers: { "content-type": "image/webp" },
  }));
  const thumbClient = new BandToolsClient("test-token", { fetchImpl: thumbFetch });
  assert.deepEqual(await thumbClient.mediaLibrary.thumbnail("med_1"), new Uint8Array([82, 73, 70, 70]));
  assert.deepEqual(callSummary(thumbFetch), [["GET", "/api/v1/media-library/med_1/thumbnail"]]);

  const location = "https://storage.example.test/preview";
  const previewFetch = createFetch(Response.redirect(location));
  const previewClient = new BandToolsClient("test-token", { fetchImpl: previewFetch });
  assert.equal(await previewClient.mediaLibrary.previewUrl("med_1"), location);
  assert.equal(previewFetch.calls[0].url, "https://bandtools.app/api/v1/media-library/med_1/preview");
  assert.equal(previewFetch.calls[0].init.redirect, "manual");
});

test("bulk deletion posts chosen subscriber and draft IDs", async () => {
  const body = { data: { removed: 1, skipped: ["nws_sent"], not_found: ["nws_gone"] } };
  const fetchImpl = createFetch(jsonResponse(body));
  const { subscribers, newsletters } = new BandToolsClient("test-token", { fetchImpl });

  await subscribers.bulkDelete(new Set(["hash_1", "hash_2"]));
  assert.deepEqual(await newsletters.bulkDelete(["nws_1", "nws_sent", "nws_gone"]), body);

  assert.deepEqual(callSummary(fetchImpl), [
    ["POST", "/api/v1/subscribers/bulk-delete"],
    ["POST", "/api/v1/newsletters/bulk-delete"],
  ]);
  assert.deepEqual(JSON.parse(fetchImpl.calls[0].init.body), { ids: ["hash_1", "hash_2"] });
  assert.deepEqual(JSON.parse(fetchImpl.calls[1].init.body), {
    ids: ["nws_1", "nws_sent", "nws_gone"],
  });
});

test("draft deletion returns the drafts someone else is editing", async () => {
  const locked = [{ id: "nws_locked", subject: "Tour diary" }];
  const allBody = { data: { removed: 2, locked } };
  const chosenBody = { data: { removed: 1, skipped: ["nws_locked"], locked, not_found: [] } };

  const all = new BandToolsClient("test-token", { fetchImpl: createFetch(jsonResponse(allBody)) });
  assert.deepEqual(await all.newsletters.deleteAllDrafts(), allBody);

  const chosen = new BandToolsClient("test-token", {
    fetchImpl: createFetch(jsonResponse(chosenBody)),
  });
  assert.deepEqual(await chosen.newsletters.bulkDelete(["nws_1", "nws_locked"]), chosenBody);
});

test("deleting a draft someone else is editing raises BandToolsApiError", async () => {
  const fetchImpl = createFetch(jsonResponse(
    { error: { code: "locked", message: "Someone else is editing this draft. It has been kept." } },
    { status: 409 },
  ));
  const { newsletters } = new BandToolsClient("test-token", { fetchImpl });

  await assert.rejects(() => newsletters.delete("nws_locked"), (error) => {
    assert.equal(error instanceof BandToolsApiError, true);
    assert.equal(error.statusCode, 409);
    assert.equal(error.code, "locked");
    return true;
  });
  assert.deepEqual(callSummary(fetchImpl), [["DELETE", "/api/v1/newsletters/nws_locked"]]);
});

test("completed imports report rows left out at the subscriber limit", async () => {
  const body = {
    data: { id: "imp_1", status: "completed", skipped_count: 1, left_out_rows_count: 12 },
  };
  const fetchImpl = createFetch(jsonResponse(body));
  const { subscribers } = new BandToolsClient("test-token", { fetchImpl });

  assert.deepEqual(await subscribers.getImport("imp_1"), body);
});

test("bulk deletion validation errors raise BandToolsApiError", async () => {
  const fetchImpl = createFetch(jsonResponse(
    { error: { code: "validation_failed", message: "Provide between 1 and 500 ids" } },
    { status: 422 },
  ));
  const { subscribers } = new BandToolsClient("test-token", { fetchImpl });

  await assert.rejects(() => subscribers.bulkDelete([]), (error) => {
    assert.equal(error.statusCode, 422);
    assert.equal(error.apiMessage, "Provide between 1 and 500 ids");
    return true;
  });
});

test("API error responses raise BandToolsApiError", async () => {
  const fetchImpl = createFetch(
    jsonResponse(
      { error: { message: "Email address is invalid" } },
      { status: 422, statusText: "Unprocessable Entity" },
    ),
  );
  const client = new BandToolsClient("test-token", { fetchImpl });

  await assert.rejects(() => client.subscribers.add("not-an-email"), (error) => {
    assert.equal(error instanceof BandToolsApiError, true);
    assert.equal(error.statusCode, 422);
    assert.equal(error.apiMessage, "Email address is invalid");
    assert.deepEqual(error.response, { error: { message: "Email address is invalid" } });
    return true;
  });
});

test("connection errors are wrapped", async () => {
  const fetchImpl = createFetch(new Error("network down"));
  const client = new BandToolsClient("test-token", { fetchImpl });

  await assert.rejects(() => client.account.get(), BandToolsConnectionError);
});

test("invalid page design slugs are rejected before request", async () => {
  const fetchImpl = createFetch();
  const client = new BandToolsClient("test-token", { fetchImpl });

  assert.throws(() => client.account.getPageDesign("landing"), TypeError);
  assert.equal(fetchImpl.calls.length, 0);
});

function restoreEnv(name, value) {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}

test("newsletter create sends an Idempotency-Key header only when given", async () => {
  const body = { data: { id: "nws_1", subject: "Spring tour dates" } };
  const fetchImpl = createFetch(jsonResponse(body, { status: 201 }));
  const { newsletters } = new BandToolsClient("test-token", { fetchImpl });

  await newsletters.create({ subject: "Spring tour dates" });
  assert.deepEqual(
    await newsletters.create({ subject: "Spring tour dates" }, { idempotencyKey: "tour-2027-spring" }),
    body,
  );

  assert.deepEqual(callSummary(fetchImpl), [
    ["POST", "/api/v1/newsletters"],
    ["POST", "/api/v1/newsletters"],
  ]);
  assert.equal("Idempotency-Key" in fetchImpl.calls[0].init.headers, false);
  assert.equal(fetchImpl.calls[1].init.headers["Idempotency-Key"], "tour-2027-spring");
  assert.equal(fetchImpl.calls[1].init.headers.Authorization, "Bearer test-token");
  assert.deepEqual(JSON.parse(fetchImpl.calls[1].init.body), { subject: "Spring tour dates" });
});

test("a replayed newsletter create returns the existing newsletter", async () => {
  const body = { data: { id: "nws_1", subject: "Spring tour dates" } };
  const fetchImpl = createFetch(jsonResponse(body, { headers: { "Idempotent-Replayed": "true" } }));
  const { newsletters } = new BandToolsClient("test-token", { fetchImpl });

  assert.deepEqual(
    await newsletters.create({ subject: "Spring tour dates" }, { idempotencyKey: "tour-2027-spring" }),
    body,
  );
});

test("reusing an idempotency key with a different body raises BandToolsApiError", async () => {
  const errorBody = {
    error: {
      code: "validation_failed",
      message: "Idempotency-Key was already used with a different request",
      details: [{ field: "Idempotency-Key", code: "key_reused" }],
    },
  };
  const fetchImpl = createFetch(jsonResponse(errorBody, { status: 422 }));
  const { newsletters } = new BandToolsClient("test-token", { fetchImpl });

  await assert.rejects(
    () => newsletters.create({ subject: "Different" }, { idempotencyKey: "tour-2027-spring" }),
    (error) => {
      assert.equal(error instanceof BandToolsApiError, true);
      assert.equal(error.statusCode, 422);
      assert.equal(error.code, "validation_failed");
      assert.equal(error.response.error.details[0].code, "key_reused");
      return true;
    },
  );
});

test("permanent newsletter IDs are sent exactly as the API returned them", async () => {
  const id = "NL_7f476d6ca03e42afb91b7e6cca82a04a";
  const fetchImpl = createFetch(jsonResponse({ data: { id, subject: "Renamed", lock: null } }));
  const { newsletters } = new BandToolsClient("test-token", { fetchImpl });

  const renamed = await newsletters.update(id, { subject: "Renamed" });
  await newsletters.get(renamed.data.id);
  await newsletters.listCollaborators(id);
  await newsletters.refreshLock(id);
  await newsletters.bulkDelete([id]);

  assert.deepEqual(callSummary(fetchImpl), [
    ["PATCH", `/api/v1/newsletters/${id}`],
    ["GET", `/api/v1/newsletters/${id}`],
    ["GET", `/api/v1/newsletters/${id}/collaborators`],
    ["PATCH", `/api/v1/newsletters/${id}/lock/heartbeat`],
    ["POST", "/api/v1/newsletters/bulk-delete"],
  ]);
  assert.deepEqual(JSON.parse(fetchImpl.calls[4].init.body), { ids: [id] });
});
