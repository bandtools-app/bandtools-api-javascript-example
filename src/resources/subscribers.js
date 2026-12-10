/**
 * Operations for newsletter subscribers and subscriber imports.
 */
export class SubscribersResource {
  constructor(transport) {
    this.transport = transport;
  }

  list({ page, perPage, sort, filter, q } = {}) {
    return this.transport.requestJson("GET", "/subscribers", {
      query: { page, per_page: perPage, sort, filter, q },
    });
  }

  listActivity({ page, perPage, action } = {}) {
    return this.transport.requestJson("GET", "/subscribers/activity", {
      query: { page, per_page: perPage, action },
    });
  }

  /**
   * Download confirmed subscribers. Returns an array for JSON or a string for CSV.
   */
  async export({ format = "json" } = {}) {
    const text = await this.transport.requestText("GET", "/subscribers/export", {
      query: { format },
    });
    return format === "csv" ? text : JSON.parse(text);
  }

  add(emailAddress) {
    return this.transport.requestJson("POST", "/subscribers", {
      jsonBody: { email_address: emailAddress },
    });
  }

  deleteAll() {
    return this.transport.requestJson("DELETE", "/subscribers", {
      query: { confirm: "true" },
    });
  }

  /**
   * Remove up to 500 subscribers by ID. IDs not on the list are returned in `not_found`.
   */
  bulkDelete(subscriberIds) {
    return this.transport.requestJson("POST", "/subscribers/bulk-delete", {
      jsonBody: { ids: [...subscriberIds] },
    });
  }

  get(subscriberId) {
    return this.transport.requestJson("GET", `/subscribers/${subscriberId}`);
  }

  delete(subscriberId) {
    return this.transport.requestNone("DELETE", `/subscribers/${subscriberId}`);
  }

  listDeliveries(subscriberId, { page, perPage, sort } = {}) {
    return this.transport.requestJson("GET", `/subscribers/${subscriberId}/deliveries`, {
      query: { page, per_page: perPage, sort },
    });
  }

  importEmails(emailAddresses) {
    return this.transport.requestJson("POST", "/subscribers/imports", {
      jsonBody: { email_addresses: emailAddresses },
    });
  }

  importCsv(filePath) {
    return this.transport.requestJson("POST", "/subscribers/imports", {
      fileUpload: { filePath, contentType: "text/csv" },
    });
  }

  getImport(importId) {
    return this.transport.requestJson("GET", `/subscribers/imports/${importId}`);
  }
}
