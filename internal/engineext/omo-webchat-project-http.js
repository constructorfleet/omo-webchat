import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

export async function requestProjectHttp({ url, method, body, timeoutMs, signal }) {
  const bodyBuffer = body === undefined ? undefined : Buffer.from(body);
  return new Promise((resolve, reject) => {
    let settled = false;
    let timedOut = false;
    let cancelled = false;
    let timer;
    let request;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abortForSignal);
      resolve(result);
    };
    const abortForSignal = () => {
      cancelled = true;
      finish({ status: "cancelled" });
      request?.destroy();
    };
    if (signal?.aborted) {
      abortForSignal();
      return;
    }
    signal?.addEventListener("abort", abortForSignal, { once: true });
    try {
      request = (url.protocol === "https:" ? httpsRequest : httpRequest)(url, {
        method,
        ...(bodyBuffer === undefined ? {} : {
          headers: {
            "content-type": "application/json",
            "content-length": String(bodyBuffer.length),
          },
        }),
      }, (response) => {
        finish({ status: "response", statusCode: response.statusCode ?? 0 });
        response.destroy();
      });
    } catch (error) {
      signal?.removeEventListener("abort", abortForSignal);
      if (!settled) reject(error);
      return;
    }
    timer = setTimeout(() => {
      timedOut = true;
      finish({ status: "timeout" });
      request.destroy();
    }, timeoutMs);
    request.once("error", (error) => {
      if (error instanceof Error) {
        finish({ status: cancelled ? "cancelled" : timedOut ? "timeout" : "unavailable" });
      }
      else {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abortForSignal);
        reject(error);
      }
    });
    try {
      request.end(bodyBuffer);
    } catch (error) {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abortForSignal);
      if (!settled) reject(error);
    }
  });
}
