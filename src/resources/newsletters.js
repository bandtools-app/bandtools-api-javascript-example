/**
 * Operations for newsletters, collaboration, locks, shared drafts, and attachments.
 */
export class NewslettersResource {
  constructor(transport) {
    this.transport = transport;
  }

  list({ page, perPage, status, sort, archived, openReview } = {}) {
    return this.transport.requestJson("GET", "/newsletters", {
      query: {
        page,
        per_page: perPage,
        status,
        sort,
        archived: archived ? "true" : undefined,
        open_review: openReview ? "true" : undefined,
      },
    });
  }

  /**
   * Delete every unscheduled draft except those someone else is editing, which
   * are returned in `locked`.
   */
  deleteAllDrafts() {
    return this.transport.requestJson("DELETE", "/newsletters", {
      query: { status: "draft", confirm: "true" },
    });
  }

  /**
   * Delete up to 500 drafts by ID. Scheduled and sent newsletters and drafts
   * someone else is editing are returned in `skipped`, and unknown IDs in
   * `not_found`. Drafts someone else is editing are also returned in `locked`.
   */
  bulkDelete(newsletterIds) {
    return this.transport.requestJson("POST", "/newsletters/bulk-delete", {
      jsonBody: { ids: [...newsletterIds] },
    });
  }

  renderPreview(data) {
    return this.transport.requestJson("POST", "/newsletters/rendered-preview", {
      jsonBody: data,
    });
  }

  /**
   * Create a draft newsletter. Pass the same `idempotencyKey` when retrying a
   * create, so that BandTools returns the newsletter it already made instead of
   * creating another. Keys use letters, digits, `_` and `-`, up to 255
   * characters, and expire after 24 hours.
   */
  create(data, { idempotencyKey } = {}) {
    return this.transport.requestJson("POST", "/newsletters", {
      jsonBody: data,
      headers: idempotencyKey === undefined ? undefined : { "Idempotency-Key": idempotencyKey },
    });
  }

  get(newsletterId) {
    return this.transport.requestJson("GET", `/newsletters/${newsletterId}`);
  }

  update(newsletterId, data) {
    return this.transport.requestJson("PATCH", `/newsletters/${newsletterId}`, {
      jsonBody: data,
    });
  }

  /**
   * Delete a draft. Throws a 409 `BandToolsApiError` with the code `locked` if
   * someone else is editing it, or `conflict` if it has been sent.
   */
  delete(newsletterId) {
    return this.transport.requestNone("DELETE", `/newsletters/${newsletterId}`);
  }

  addToArchive(newsletterId) {
    return this.transport.requestJson("POST", `/newsletters/${newsletterId}/archive`);
  }

  removeFromArchive(newsletterId) {
    return this.transport.requestJson("DELETE", `/newsletters/${newsletterId}/archive`);
  }

  duplicate(newsletterId) {
    return this.transport.requestJson("POST", `/newsletters/${newsletterId}/duplicate`);
  }

  sendPreview(newsletterId) {
    return this.transport.requestJson("POST", `/newsletters/${newsletterId}/preview`);
  }

  send(newsletterId) {
    return this.transport.requestJson("POST", `/newsletters/${newsletterId}/send`);
  }

  sendToNewSubscribers(newsletterId) {
    return this.transport.requestJson(
      "POST",
      `/newsletters/${newsletterId}/send-to-new-subscribers`,
    );
  }

  schedule(newsletterId, scheduledFor) {
    return this.transport.requestJson("POST", `/newsletters/${newsletterId}/schedule`, {
      jsonBody: { scheduled_for: scheduledFor },
    });
  }

  cancelSchedule(newsletterId) {
    return this.transport.requestJson("DELETE", `/newsletters/${newsletterId}/schedule`);
  }

  appeal(newsletterId) {
    return this.transport.requestJson("POST", `/newsletters/${newsletterId}/appeal`);
  }

  withdraw(newsletterId) {
    return this.transport.requestJson("POST", `/newsletters/${newsletterId}/withdraw`);
  }

  listDeliveries(newsletterId, { page, perPage, filter, q } = {}) {
    return this.transport.requestJson("GET", `/newsletters/${newsletterId}/deliveries`, {
      query: { page, per_page: perPage, filter, q },
    });
  }

  pin(newsletterId) {
    return this.transport.requestJson("POST", `/newsletters/${newsletterId}/pin`);
  }

  unpin(newsletterId) {
    return this.transport.requestJson("DELETE", `/newsletters/${newsletterId}/pin`);
  }

  listCollaborators(newsletterId) {
    return this.transport.requestJson("GET", `/newsletters/${newsletterId}/collaborators`);
  }

  inviteCollaborator(newsletterId, emailAddress) {
    return this.transport.requestJson("POST", `/newsletters/${newsletterId}/collaborators`, {
      jsonBody: { email_address: emailAddress },
    });
  }

  resendCollaboratorInvitation(newsletterId, collaboratorId) {
    return this.transport.requestJson(
      "POST",
      `/newsletters/${newsletterId}/collaborators/${collaboratorId}/resend`,
    );
  }

  revokeCollaborator(newsletterId, collaboratorId) {
    return this.transport.requestNone(
      "DELETE",
      `/newsletters/${newsletterId}/collaborators/${collaboratorId}`,
    );
  }

  acquireLock(newsletterId) {
    return this.transport.requestJson("POST", `/newsletters/${newsletterId}/lock`);
  }

  releaseLock(newsletterId) {
    return this.transport.requestNone("DELETE", `/newsletters/${newsletterId}/lock`);
  }

  refreshLock(newsletterId) {
    return this.transport.requestJson("PATCH", `/newsletters/${newsletterId}/lock/heartbeat`);
  }

  listShared() {
    return this.transport.requestJson("GET", "/shared-newsletters");
  }

  uploadAttachment(filePath, { contentType } = {}) {
    return this.transport.requestJson("POST", "/newsletters/attachments", {
      fileUpload: { filePath, contentType },
    });
  }
}
