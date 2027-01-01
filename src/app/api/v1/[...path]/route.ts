import { getApiBaseUrlForRequest } from "@/lib/api-root";
import { isPrivateRoute, privateApiSearch } from "@/lib/collaboration/private-route";
import { privateProxyResponse, proxyHeaders } from "@/lib/collaboration/proxy-headers";
import {
  BodyTooLargeError,
  bytesToBodyInit,
  bytesToNullableBodyInit,
  isAttachmentDownloadPath,
  payloadTooLargeResponse,
  requestBodyLimit,
  requestBodyWithLimit,
  responseBodyLimit,
  responseBodyWithLimit,
  upstreamResponseTooLargeResponse,
  workSessionFile,
} from "@/lib/proxy-body-limit";
import {
  upstreamUnavailableHeadResponse,
  upstreamUnavailableResponse,
} from "@/lib/upstream-response";

export const dynamic = "force-dynamic";

function upstreamURL(request: Request): string {
  const source = new URL(request.url);
  const path = source.pathname.replace(/^\/api\/v1\/?/, "");
  const suffix = path ? `/api/v1/${path}` : "/api/v1";
  return `${getApiBaseUrlForRequest(request)}${suffix}${privateApiSearch(source, request)}`;
}

async function proxy(request: Request): Promise<Response> {
  const path = new URL(request.url).pathname;
  const response = await forward(request, path);
  return privateProxyResponse(path, response);
}

async function forward(request: Request, path: string): Promise<Response> {
  const method = request.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";
  const errorPath = isPrivateRoute(path) ? "/api/v1/:private" : path;
  const bodyLimit = requestBodyLimit(method, path);
  let body: Uint8Array | undefined;
  try {
    body = hasBody ? await requestBodyWithLimit(request, bodyLimit) : undefined;
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      return payloadTooLargeResponse(errorPath, bodyLimit);
    }
    if (isPrivateRoute(path)) {
      return Response.json({ error: { code: "INVALID_REQUEST_BODY" } }, { status: 400 });
    }
    throw error;
  }

  const { headers, responseHeaders } = proxyHeaders(request, body);
  let upstream: Response;
  try {
    upstream = await fetch(upstreamURL(request), {
      method,
      headers,
      body: bytesToBodyInit(body),
      cache: "no-store",
      redirect: "manual",
      // The client going away ends the upstream request (event streams stay
      // open until then).
      signal: request.signal,
    });
  } catch {
    if (method === "HEAD") {
      return upstreamUnavailableHeadResponse();
    }
    return upstreamUnavailableResponse(errorPath);
  }

  if (method === "GET" && path.startsWith("/api/v1/collaboration/sessions/")) {
    const response = workSessionFile(path, upstream, responseHeaders(upstream));
    if (response) return response;
  }

  // Event streams are passed through as they arrive: buffering would hold
  // every snapshot until the run ends.
  if (
    method === "GET" &&
    !isPrivateRoute(path) &&
    upstream.ok &&
    upstream.body &&
    (upstream.headers.get("content-type") ?? "").toLowerCase().startsWith("text/event-stream")
  ) {
    const headers = responseHeaders(upstream);
    headers.set("cache-control", "no-store");
    headers.set("x-accel-buffering", "no");
    return new Response(upstream.body, { status: upstream.status, headers });
  }

  // Attachment downloads are streamed: Core bounds them (30 MB) and sets the
  // content type, disposition and sandbox headers, which are kept as sent.
  if (method === "GET" && upstream.ok && upstream.body && isAttachmentDownloadPath(path)) {
    return new Response(upstream.body, {
      status: upstream.status,
      headers: responseHeaders(upstream),
    });
  }

  const emptyBody =
    method === "HEAD" || upstream.status === 204 || upstream.status === 304;
  let responseBody: Uint8Array | null;
  const limit = responseBodyLimit(method, path);
  try {
    responseBody = await responseBodyWithLimit(upstream, emptyBody, limit);
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      return upstreamResponseTooLargeResponse(errorPath, limit);
    }
    return upstreamUnavailableResponse(errorPath);
  }

  return new Response(bytesToNullableBodyInit(responseBody), {
    status: upstream.status,
    headers: responseHeaders(upstream),
  });
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
export const OPTIONS = proxy;
export const HEAD = proxy;
