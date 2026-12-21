import { readFile } from "node:fs/promises";
import { basename } from "node:path";

import { BandToolsApiError, BandToolsConnectionError } from "./errors.js";

const USER_AGENT = "bandtools-api-javascript-example/0.1.0";

const CONTENT_TYPES = new Map([
  [".csv", "text/csv"],
  [".gif", "image/gif"],
  [".jpeg", "image/jpeg"],
  [".jpg", "image/jpeg"],
  [".m4a", "audio/mp4"],
  [".m4v", "video/mp4"],
  [".mp3", "audio/mpeg"],
  [".mp4", "video/mp4"],
  [".mpeg", "video/mpeg"],
  [".mpg", "video/mpeg"],
  [".pdf", "application/pdf"],
  [".png", "image/png"],
  [".webp", "image/webp"],
]);

/**
 * Shared HTTP transport for BandTools resource clients.
 */
export class Transport {
  constructor(
    apiToken,
    { baseUrl, timeout = 30_000, uploadTimeout = 120_000, fetchImpl = globalThis.fetch } = {},
  ) {
    if (!apiToken) {
      throw new TypeError("apiToken is required");
    }
    if (typeof fetchImpl !== "function") {
      throw new TypeError("fetchImpl must be a function");
    }

    this.apiToken = apiToken;
    this.baseUrl = (baseUrl ?? "https://bandtools.app/api/v1").replace(/\/+$/, "");
    this.timeout = timeout;
    this.uploadTimeout = uploadTimeout;
    this.fetchImpl = fetchImpl;
  }

  async requestJson(method, path, options = {}) {
    return this.#jsonBody(await this.#request(method, path, options));
  }

  async requestJsonWithMetadata(method, path, options = {}) {
    const response = await this.#request(method, path, options);
    return {
      statusCode: response.status,
      location: response.headers.get("location"),
      body: await this.#jsonBody(response),
    };
  }

  async requestBytes(method, path, options = {}) {
    const response = await this.#request(method, path, options);
    if (response.status === 204) {
      throw new BandToolsApiError(0, "Expected a binary response");
    }
    return new Uint8Array(await response.arrayBuffer());
  }

  async requestText(method, path, options = {}) {
    const response = await this.#request(method, path, options);
    return response.text();
  }

  async requestNone(method, path, options = {}) {
    const response = await this.#request(method, path, options);
    await response.arrayBuffer();
  }

  async requestRedirect(path) {
    const response = await this.#request("GET", path, { expectRedirect: true });
    const location = response.headers.get("location");
    await response.body?.cancel();
    if (response.status !== 302 || !location) {
      throw new BandToolsApiError(response.status, "Expected a 302 redirect with a Location header");
    }
    return location;
  }

  async #request(
    method,
    path,
    { query, jsonBody, fileUpload, headers: extraHeaders, expectRedirect = false, upload = false } = {},
  ) {
    const url = this.#url(path, query);
    const headers = {
      ...extraHeaders,
      Accept: "application/json",
      Authorization: `Bearer ${this.apiToken}`,
      "User-Agent": USER_AGENT,
    };
    const init = {
      method,
      headers,
      signal: AbortSignal.timeout(upload || fileUpload !== undefined ? this.uploadTimeout : this.timeout),
    };
    if (expectRedirect) {
      init.redirect = "manual";
    }

    if (jsonBody !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(jsonBody);
    } else if (fileUpload !== undefined) {
      init.body = await this.#formData(fileUpload);
    }

    let response;
    try {
      response = await this.fetchImpl(url, init);
    } catch (error) {
      throw new BandToolsConnectionError(error.message, error);
    }

    if (!response.ok && !(expectRedirect && response.status === 302)) {
      await this.#raiseApiError(response);
    }
    return response;
  }

  async #jsonBody(response) {
    const text = await response.text();
    if (response.status === 204 || !text) {
      throw new BandToolsApiError(0, "Expected a JSON object response");
    }

    const contentType = response.headers.get("content-type") ?? "";
    const body = contentType.includes("application/json") ? JSON.parse(text) : { data: text };
    if (body === null) {
      throw new BandToolsApiError(0, "Expected a JSON object response");
    }
    return body;
  }

  #url(path, query) {
    const url = new URL(`${this.baseUrl}${path}`);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (Array.isArray(value)) {
          for (const entry of value) {
            url.searchParams.append(key, entry);
          }
        } else if (value !== undefined && value !== null) {
          url.searchParams.set(key, String(value));
        }
      }
    }
    return url.toString();
  }

  async #formData({ fieldName = "file", filePath, contentType, fields = {} }) {
    const filename = basename(filePath);
    const bytes = await readFile(filePath);
    const blob = new Blob([bytes], {
      type: contentType ?? contentTypeForFilename(filename),
    });
    const form = new FormData();
    form.append(fieldName, blob, filename);
    for (const [key, values] of Object.entries(fields)) {
      for (const value of values) {
        form.append(key, value);
      }
    }
    return form;
  }

  async #raiseApiError(response) {
    let parsed = null;
    let message = response.statusText || "Request failed";
    const contentType = response.headers.get("content-type") ?? "";

    if (contentType.includes("application/json")) {
      parsed = await response.json();
      if (typeof parsed?.error?.message === "string") {
        message = parsed.error.message;
      } else if (typeof parsed?.error?.detail === "string") {
        message = parsed.error.detail;
      } else if (typeof parsed?.message === "string") {
        message = parsed.message;
      }
    } else {
      const text = await response.text();
      if (text) {
        message = text;
      }
    }

    throw new BandToolsApiError(response.status, message, parsed, {
      location: response.headers.get("location"),
      retryAfter: response.headers.get("retry-after"),
    });
  }
}

function contentTypeForFilename(filename) {
  const index = filename.lastIndexOf(".");
  if (index === -1) {
    return "application/octet-stream";
  }
  return CONTENT_TYPES.get(filename.slice(index).toLowerCase()) ?? "application/octet-stream";
}
