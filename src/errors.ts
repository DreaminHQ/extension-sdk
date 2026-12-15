/** Errors thrown by the DreaminHQ extension SDK. */

export class DreaminSdkError extends Error {
  /**
   * Stable machine-readable code so extensions can branch without parsing
   * the message text (for example `host-timeout`, `host-error`).
   */
  public readonly code: string;

  public constructor(message: string, code = "sdk-error") {
    super(message);
    this.name = "DreaminSdkError";
    this.code = code;
  }
}

/** Host did not answer the handshake within the timeout window. */
export class DreaminHandshakeTimeoutError extends DreaminSdkError {
  public constructor(timeoutMs: number) {
    super(
      `DreaminHQ host did not answer the extension handshake within ${timeoutMs}ms. ` +
        `Open the extension inside the DreaminHQ portal, or add ?dreamin_mock=1 to preview it locally.`,
      "host-timeout",
    );
    this.name = "DreaminHandshakeTimeoutError";
  }
}

/** Host returned an explicit error envelope. */
export class DreaminHostError extends DreaminSdkError {
  public constructor(message: string, code = "host-error") {
    super(message, code);
    this.name = "DreaminHostError";
  }
}

/** Gateway (HTTP) failure for the direct-fetch KV / API transport. */
export class DreaminApiError extends DreaminSdkError {
  public readonly status: number;

  public constructor(message: string, status: number) {
    super(message, "api-error");
    this.name = "DreaminApiError";
    this.status = status;
  }
}
