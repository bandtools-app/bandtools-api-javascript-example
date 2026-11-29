const PATH = "/media-library";

function itemPath(id) {
  return `${PATH}/${encodeURIComponent(id)}`;
}

/**
 * Operations for reusable newsletter media.
 */
export class MediaLibraryResource {
  constructor(transport) {
    this.transport = transport;
  }

  list({ page, perPage, status, type, sort, tags } = {}) {
    return this.transport.requestJson("GET", PATH, {
      query: { page, per_page: perPage, status, type, sort, "tags[]": tags },
    });
  }

  get(id) {
    return this.transport.requestJson("GET", itemPath(id));
  }

  upload(filePath, { contentType, tags = [], mode = "inline" } = {}) {
    return this.transport.requestJsonWithMetadata("POST", PATH, {
      fileUpload: { filePath, contentType, fields: { "tags[]": tags, mode: [mode] } },
    });
  }

  enrol(attachmentId, { tags = [], mode = "inline" } = {}) {
    return this.transport.requestJsonWithMetadata("POST", PATH, {
      jsonBody: { attachment_id: attachmentId, tags, mode },
      upload: true,
    });
  }

  listTags() {
    return this.transport.requestJson("GET", `${PATH}/tags`);
  }

  storage() {
    return this.transport.requestJson("GET", `${PATH}/storage`);
  }

  updateTags(id, tags, lockVersion) {
    return this.transport.requestJson("PATCH", itemPath(id), {
      jsonBody: { tags, lock_version: lockVersion },
    });
  }

  remove(id) {
    return this.transport.requestNone("DELETE", itemPath(id));
  }

  downloadUrl(id) {
    return this.transport.requestRedirect(`${itemPath(id)}/download`);
  }

  restore(id) {
    return this.transport.requestJson("POST", `${itemPath(id)}/restore`);
  }

  purge(id) {
    return this.transport.requestJsonWithMetadata("POST", `${itemPath(id)}/purge`);
  }

  getDeletion(operationId) {
    return this.transport.requestJson("GET", `${PATH}/deletions/${encodeURIComponent(operationId)}`);
  }
}
