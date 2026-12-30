# BandTools API JavaScript Example

[![CI](https://github.com/bandtools-app/bandtools-api-javascript-example/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/bandtools-app/bandtools-api-javascript-example/actions/workflows/ci.yml)

This repository contains example JavaScript code for authenticating with and using the BandTools REST API.
It is intended as a practical starting point for developers who want to build their own integrations with BandTools.
This is example code rather than an official SDK. The [BandTools API reference](https://bandtools.app/help/api) remains the source of truth for supported endpoints, request formats, and response formats.

## Requirements

Use Node.js 20 or newer. The client uses built-in `fetch`, `FormData`, and `Blob`.

```bash
npm install
```

## Usage

Create a client with a BandTools API token. `BandToolsClient.fromEnvironment()` reads the required token from `BANDTOOLS_API_TOKEN`. Set `BANDTOOLS_API_URL` only when you need to point the example client at a non-production API endpoint; otherwise it falls back to the production API URL.

```bash
export BANDTOOLS_API_TOKEN="your-api-token"
# Optional:
export BANDTOOLS_API_URL="https://bandtools.app/api/v1"
```

```js
import { BandToolsClient } from "./src/index.js";

const client = BandToolsClient.fromEnvironment();
```

The client is organised by resource area:

```js
client.subscribers;
client.account;
client.newsletters;
client.mediaLibrary;
client.automaticNewsletters;
client.webhooks;
```

### Subscribers

List, create, fetch, delete, and import subscribers.

```js
const subscribers = await client.subscribers.list({
  perPage: 25,
  sort: "subscribed_recent",
  filter: "confirmed",
});
console.log(subscribers);

const subscriber = await client.subscribers.add("fan@example.com");
const subscriberId = subscriber.data.id;

const sameSubscriber = await client.subscribers.get(subscriberId);
console.log(sameSubscriber);

await client.subscribers.delete(subscriberId);
```

Remove chosen subscribers in one request by passing up to 500 subscriber IDs
(each subscriber's `email_address_hash`). IDs that are not on the list are
returned in `data.not_found` rather than failing the request. This is limited
to 30 requests per credential per hour.

```js
const result = await client.subscribers.bulkDelete(["c3f9b6…", "a81d0e…"]);
console.log(result.data.removed, result.data.not_found);
```

Bulk imports can be sent as JSON or uploaded from a CSV file:

```js
const importJob = await client.subscribers.importEmails([
  "first@example.com",
  "second@example.com",
]);

const csvImportJob = await client.subscribers.importCsv("subscribers.csv");

const status = await client.subscribers.getImport(importJob.data.id);
console.log(status, csvImportJob);
```

Once an import has completed, `data.left_out_rows_count` gives the number of
rows left unprocessed because the list reached its subscriber limit. It is zero
if the import reached the end, and null until then. These rows are separate from
`data.skipped_count`, which counts addresses such as duplicates.

Creating a subscriber can return `sending_paused` (422) or
`confirmation_limit_reached` (429) when a confirmation email needs to be sent.
Confirmation emails are queued, so they may take a while to arrive.

Each account can request five confirmation emails an hour, and ten in 24 hours,
for the same address. Web additions, API requests and imports all count. New
accounts also have a daily allowance. At either limit the subscriber isn't
added. Wait for the number of seconds in the error's
`retryAfter` before trying again.

Search by email address with `q`, list the newsletters a subscriber has
received, and review subscriber activity. Activity responses include totals for
each action in `meta.counts`.

```js
const matches = await client.subscribers.list({ q: "example.com" });
const received = await client.subscribers.listDeliveries(subscriberId, { sort: "sent_asc" });
const activity = await client.subscribers.listActivity({ action: "Unsubscribed" });
console.log(matches, received, activity.meta.counts);
```

Export confirmed subscribers as JSON (an array of objects) or CSV (a string).
Exports are limited to three per account per hour.

```js
const exported = await client.subscribers.export();
const csv = await client.subscribers.export({ format: "csv" });
```

### Account Settings

Read and update account, app, newsletter, theme, page design, and confirmation email settings.

To recognise an account, store its permanent `data.account_id`, such as
`acct_3f9c1b7e2a5d4c8096e1f0a7b2d43c58`. It never changes and is never given to
another account. Keep the exact value and don't rely on its format. Don't use
`data.id` for this: it is the same as `data.username`, which can change and then
be taken by another account.

```js
const account = await client.account.get();
console.log(account.data.account_id, account.data.username);
console.log(account.data.features.subscriber_limit);
console.log(account.data.social_links);
console.log(account.data.sending_paused, account.data.sending_paused_since);

await client.account.update({
  account: {
    name: "Example Band",
    website_url: "https://example.com",
    social_links: {
      bandcamp: "https://example.bandcamp.com",
      instagram: "https://instagram.com/exampleband",
      youtube: "https://youtube.com/@exampleband",
    },
  },
});

// Supported social link keys are bandcamp, bluesky, facebook, instagram,
// soundcloud, spotify, tiktok, x, and youtube. Omit a platform to leave it
// unchanged, or send null/"" to clear it.
await client.account.update({
  account: {
    social_links: {
      x: "https://x.com/exampleband",
      facebook: null,
    },
  },
});

await client.account.updateNewsletterSettings({
  newsletter_settings: {
    newsletter_name: "Example Band Updates",
    newsletter_description: "News, tour dates, and releases.",
    display_social_links_in_footer: true,
  },
});

const theme = await client.account.createTheme({
  theme: {
    name: "High contrast",
    body_background_colour: "#ffffff",
    body_text_colour: "#111111",
    link_colour: "#005fcc",
  },
});

await client.account.updatePageDesign("subscribe", {
  subscribe_page: {
    page_theme_id: theme.data.id,
    content: "<p>Join the mailing list.</p>",
  },
});
```

Preview unsaved page designs and confirmation emails before saving them. Each
preview takes the same body as the corresponding update and returns the
rendered HTML in `data.html`.

```js
const pagePreview = await client.account.previewPageDesign("subscribe", {
  subscribe_page: { content: "<p>Join us.</p>" },
});
const emailPreview = await client.account.previewConfirmationEmail({
  confirmation_email: { subject: "Please confirm" },
});
console.log(pagePreview.data.html, emailPreview.data.html);
```

Check plan usage, and get the subscribe link and embeddable form.

```js
const usage = await client.account.getUsage();
console.log(usage.data.newsletters_this_month, usage.data.newsletter_limit);

const share = await client.account.getShare();
console.log(share.data.subscribe_url, share.data.embed_code);
```

SendTo settings require the `newsletter_from_email` feature and a read/write
token, because the private address can submit newsletters. Regenerating the
address stops mail to the previous one from creating newsletters.

```js
const sendTo = await client.account.getSendToSettings();
console.log(sendTo.data.address);

await client.account.updateSendToSettings({
  send_to_settings: { send_to_public: true, send_to_reply_to_enabled: false },
});
await client.account.regenerateSendToAddress();
```

### Newsletters

Request bodies are objects that mirror the BandTools API reference.

```js
const draft = await client.newsletters.create({
  subject: "Spring tour dates",
  message: "<p>Tickets are on sale now.</p>",
});

await client.newsletters.sendPreview(draft.data.id);
```

Each newsletter has a permanent ID, such as
`NL_7f476d6ca03e42afb91b7e6cca82a04a`. Store the exact `data.id` value the API
returns, including its upper and lower case letters, and don't rely on its
format. It stays the same when the subject changes. Duplicating a newsletter
creates a new ID.

To retry a create safely after a timeout or connection failure, pass an
`idempotencyKey` and reuse the same key and body on every attempt. BandTools
returns the newsletter the first attempt made instead of creating another.
Keys use letters, digits, `_` and `-` (up to 255 characters) and expire after
24 hours. Reusing a key with a different body raises a `BandToolsApiError`
with status 422 and a `key_reused` detail.

```js
import { randomUUID } from "node:crypto";
import { BandToolsConnectionError } from "./src/index.js";

const idempotencyKey = randomUUID();
const newsletter = { subject: "Spring tour dates", message: "<p>Tickets are on sale now.</p>" };

let created;
for (let attempt = 1; !created; attempt += 1) {
  try {
    created = await client.newsletters.create(newsletter, { idempotencyKey });
  } catch (error) {
    if (!(error instanceof BandToolsConnectionError) || attempt === 3) {
      throw error;
    }
  }
}
```

List newsletters by `status` (`draft`, `sent`, `scheduled`, or `held`). Add
`archived: true` for newsletters shown in the public archive, or
`openReview: true` for held newsletters whose review is still open. Sort drafts
by when they were last saved with `updated_desc` or `updated_asc`.

```js
const recentDrafts = await client.newsletters.list({ status: "draft", sort: "updated_desc" });
const archived = await client.newsletters.list({ status: "sent", archived: true, perPage: 1 });
console.log(archived.meta.pagination.total);
const inReview = await client.newsletters.list({ status: "held", openReview: true });
console.log(recentDrafts, inReview);
```

Render unsaved content with merge tags filled in, without saving or emailing
it. The response contains `data.subject` and `data.html`.

```js
const rendered = await client.newsletters.renderPreview({
  subject: "Spring tour dates",
  message: "<p>Tickets are on sale now.</p>",
});
console.log(rendered.data.html);
```

Delete every unscheduled draft at once, except those someone else is editing.
The response gives the number removed in `data.removed` and lists the `id` and
`subject` of each draft kept in `data.locked`. Your own editing lock does not
prevent deletion. This is limited to three requests per credential per hour.

```js
const removal = await client.newsletters.deleteAllDrafts();
console.log(removal.data.removed, removal.data.locked);
```

To delete chosen drafts instead, pass up to 500 newsletter IDs. Scheduled and
sent newsletters and drafts someone else is editing are kept, and their IDs are
returned in `data.skipped`. The drafts being edited are also listed in
`data.locked`. IDs that are not yours or no longer exist are in
`data.not_found`. This is limited to 30 requests per credential per hour.

```js
const drafts = await client.newsletters.bulkDelete([draftId, otherDraftId]);
console.log(drafts.data.removed, drafts.data.skipped, drafts.data.locked, drafts.data.not_found);
```

Deleting a single draft with `newsletters.delete(newsletterId)` raises `BandToolsApiError`
with status 409 and the code `locked` if someone else is editing it, or
`conflict` if the newsletter has been sent.

Creation also accepts `scheduled_for` when the account has the scheduling
feature. The time must be in the future, on a whole hour, and within 32 days.
Newsletter attachment references in `message` use the opaque ID from
`uploadAttachment` or a ready media item. Use neutral
`<attachment id="att_…"></attachment>` references. The API stores and
returns `<h1>` headings as `<h2>`.

Newsletter drafts can be updated, duplicated, scheduled, sent, archived, pinned, and deleted.

```js
const newsletterId = draft.data.id;

await client.newsletters.update(newsletterId, {
  subject: "Spring tour dates announced",
  message: "<p>New shows have been added.</p>",
});

const copy = await client.newsletters.duplicate(newsletterId);
const copyId = copy.data.id;

await client.newsletters.schedule(newsletterId, "2026-06-01T10:00:00Z");
await client.newsletters.cancelSchedule(newsletterId);

await client.newsletters.send(newsletterId);
```

Sending submits a newsletter for assessment. Check `moderation_status` and
`held_reason` on the newsletter. Preflight failures expose a code such as
`sending_paused` or `plan_limit_reached`. Once the newsletter has been sent,
you can change its archive placement.

Appeal a rejected newsletter, or withdraw one awaiting review back to drafts.
Both return the updated newsletter, or raise a 409 `conflict` when the action
is not available.

```js
await client.newsletters.appeal(newsletterId);
await client.newsletters.withdraw(newsletterId);
```

List the recipients of a sent newsletter. Filter by delivery status with
`filter` and search by email address with `q`. `meta.counts` gives the number
of deliveries with each status before filtering.

```js
const recipients = await client.newsletters.listDeliveries(newsletterId, {
  filter: "permanent_fail",
  q: "example.com",
});
console.log(recipients.meta.counts);
```

```js
await client.newsletters.addToArchive(newsletterId);
await client.newsletters.pin(newsletterId);
await client.newsletters.unpin(newsletterId);
await client.newsletters.removeFromArchive(newsletterId);

await client.newsletters.delete(copyId);
```

When updating a shared draft as a collaborator, first load the newsletter and
include its current `lock_version`. Owners may omit this field.

```js
const latest = await client.newsletters.get(newsletterId);
await client.newsletters.update(newsletterId, {
  message: "<p>Updated by a collaborator.</p>",
  lock_version: latest.data.lock_version,
});
```

An approved, previously sent newsletter can also be sent to subscribers who
joined after the original send.

```js
const result = await client.newsletters.sendToNewSubscribers(newsletterId);
console.log(result.data.new_subscribers_count);
```

Each newsletter in `newsletters.list` and `sharedNewsletters.list` includes a
`lock` with the current editor and when their lock expires, or null if nobody is
editing. Taking or releasing a lock does not change `lock_version`, so list the
newsletters again to see the latest locks. Lists leave out `message` and `html`;
get a single newsletter to read them.

Collaborator and lock helpers are available for shared editing workflows.
Invitations can return `sending_paused` (422) during a pause or suspension.

```js
const invitation = await client.newsletters.inviteCollaborator(
  newsletterId,
  "collaborator@example.com",
);
await client.newsletters.resendCollaboratorInvitation(newsletterId, invitation.data.id);
const collaborators = await client.newsletters.listCollaborators(newsletterId);

const lock = await client.newsletters.acquireLock(newsletterId);
await client.newsletters.refreshLock(newsletterId);
await client.newsletters.releaseLock(newsletterId);

console.log(collaborators, lock);
```

### Uploads

Uploads accept filesystem paths.

Newsletter attachments can be PDF, JPEG, PNG, GIF, WebP, MP3, MP4, or MPEG
video files up to 20 MiB. The content type is inferred from the filename; pass
`contentType` when the filename does not identify it or when uploading MP4
audio. Uploads allow up to 120 seconds by default; customise this with the
client's `uploadTimeout` option when needed.

```js
const attachment = await client.newsletters.uploadAttachment("poster.jpg");
const audio = await client.newsletters.uploadAttachment("track.bin", {
  contentType: "audio/mp4",
});
console.log(attachment);

await client.account.uploadPicture("profile.png");
await client.account.uploadPageBackgroundImage("subscribe", "background.jpg");
```

### Media Library

The media library is available on every plan. Media uploads and newsletter
attachments share the plan’s storage allowance. Media files use the same
allowlist and 20 MiB limit as newsletter attachments. Use `client.mediaLibrary.storage()`
for the account’s usage and allowance.

Upload a new file, or enrol an owned `att_…` attachment without sending the
file again. In batch mode, a 202 response means completion is queued. Poll the
media item by its `med_…` ID until its state is `ready` or `failed`. The upload
and enrolment results include the HTTP status, the `Location` header, and the
JSON body. If a 503 includes `Location`, wait for `Retry-After` and poll the
item at that location before resubmitting the file. Repeating JSON enrolment
with the same attachment ID reuses its reservation.

A ready item’s `attachment_id` can be used in a newsletter’s
`<attachment id="att_…"></attachment>` reference. The download and preview
helpers return the original’s storage URL. Fetch it separately without the BandTools bearer
token. Private storage URLs expire after five minutes.

Use the current `lock_version` when replacing tags. An empty tag array clears
them. List filters match all selected tags. The response includes unknown tags
in `meta.pagination.unknown_tags`. Removing an item retains the file and allows
it to be restored. Permanent deletion requires an eligible removed item. Poll
the returned `mpr_…` operation until it completes.

```js
const media = client.mediaLibrary;
const upload = await media.upload("poster.jpg", { tags: ["tour"], mode: "batch" });
console.log(upload.statusCode, upload.location);
const itemId = upload.body.data.id;

const enrolled = await media.enrol("att_123", { tags: ["press"] });
const page = await media.list({ type: "image", tags: ["tour"], perPage: 10 });
const untagged = await media.list({ untagged: true });
const tags = await media.listTags();
```

Before uploading, check whether files are already in the library. Send 1–40
files with a Base64 MD5 checksum, byte size, and content type. `data.matches`
has one entry per file, in order, which is null when there is no match. Read
tokens can use this lookup.

```js
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const bytes = await readFile("poster.jpg");
const duplicates = await media.findDuplicates([{
  checksum: createHash("md5").update(bytes).digest("base64"),
  byteSize: bytes.length,
  contentType: "image/jpeg",
}]);
console.log(duplicates.data.matches[0]);
```

Once the item is ready, use its current lock version to update it.

```js
const item = await media.get(itemId);
await media.updateTags(itemId, ["tour", "press"], item.data.lock_version);
const url = await media.downloadUrl(itemId);
const original = await fetch(url);

// A WebP thumbnail (or video poster) as bytes, when `thumbnail_url` is set.
const thumbnail = await media.thumbnail(itemId);
// The storage URL for viewing the original inline, when `preview_url` is set.
const previewUrl = await media.previewUrl(itemId);

await media.remove(itemId);
await media.restore(itemId);
```

To permanently delete an eligible removed item, request a purge and poll its
operation.

```js
await media.remove(itemId);
const deletion = await media.purge(itemId);
const operation = await media.getDeletion(deletion.body.data.id);
```

### Automatic Newsletters

Automatic newsletters can be created from feed URLs, paused, resumed, and validated.

```js
const validation = await client.automaticNewsletters.validateFeed("https://example.com/feed.xml");
console.log(validation);

const automatic = await client.automaticNewsletters.create({
  automatic_newsletter: {
    name: "Blog updates",
    feed_url: "https://example.com/feed.xml",
    behaviour: "draft",
    frequency: "daily",
  },
});

const automaticId = automatic.data.id;
await client.automaticNewsletters.pause(automaticId);
await client.automaticNewsletters.resume(automaticId);
```

### Webhooks

Use webhooks to receive BandTools events in your own application.
`newsletter.sent` fires on approval for an initial send. Poll the newsletter
for its moderation status.

```js
const webhook = await client.webhooks.create({
  webhook: {
    name: "Production sync",
    url: "https://example.com/bandtools/webhooks",
    event_types: ["subscriber.created", "newsletter.sent"],
  },
});

const webhookId = webhook.data.id;
await client.webhooks.rotateSigningSecret(webhookId);
await client.webhooks.update(webhookId, { webhook: { enabled: true } });
await client.webhooks.delete(webhookId);
```

### Error Handling

API errors expose the machine-readable `code` and any recovery headers.
Use `location` to resume media operations. `retryAfter` is the number of
seconds to wait before trying again, such as after a 429. For `rate_limited`
errors this is the shortest time to wait. Most limits last an hour, so wait
longer after each further 429.

Stop using a token as soon as it returns a 401. After 600 failed
authentications in an hour, BandTools refuses requests from your IP address with
a 429 for up to an hour, even those with a valid token.

API errors raise `BandToolsApiError`; connection failures raise `BandToolsConnectionError`.

```js
import { BandToolsApiError, BandToolsConnectionError } from "./src/index.js";

try {
  await client.subscribers.get("sub_123");
} catch (error) {
  if (error instanceof BandToolsApiError) {
    console.error(error.statusCode, error.code, error.apiMessage);
  } else if (error instanceof BandToolsConnectionError) {
    console.error(`Could not reach BandTools: ${error.message}`);
  } else {
    throw error;
  }
}
```

## Development

Run the test suite and linting locally:

```bash
npm test
npm run lint
```

GitHub Actions runs the unit tests and ESLint on Node.js 20 and 22.

## Copyright

Copyright (c) 2026 BandTools Ltd.

This project is licensed under the MIT license. See [LICENSE](LICENSE).
