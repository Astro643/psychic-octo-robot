// An HTTP client for the agent's http_request tool that cannot be steered at private or internal addresses.
//
// Resolving a name, checking the address and then calling fetch() (which resolves the name again) leaves a gap: a
// DNS server can answer with a public address for the check and a private one for the connection (DNS rebinding).
// Here the check runs inside the socket's own lookup, so the address that is validated is the address that is
// connected to. IP literals never reach a lookup, so they are checked up front. The response body is read with a
// byte cap, so a huge or endless body cannot fill the server's memory.
import * as dns from "node:dns";
import * as http from "node:http";
import * as https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { isPrivateIp } from "./tool-rules.ts";

export const PRIVATE_DESTINATION_ERROR = "Requests to private or internal addresses are not allowed.";

const BLOCKED_NAME = /^(localhost|.*\.localhost|.*\.local|.*\.internal)$/i;

// Synchronous part of the check: protocol, reserved names and IP literals.
export function assertPublicTarget(url: URL): void {
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Only http(s) URLs can be requested.");
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (!host || BLOCKED_NAME.test(host)) throw new Error(PRIVATE_DESTINATION_ERROR);
  if (isIP(host) && isPrivateIp(host)) throw new Error(PRIVATE_DESTINATION_ERROR);
}

type Resolver = (
  hostname: string,
  options: dns.LookupAllOptions,
  callback: (error: NodeJS.ErrnoException | null, addresses: dns.LookupAddress[]) => void,
) => void;

// A socket lookup that refuses any name with even one private address.
export function makeSafeLookup(resolver: Resolver = dns.lookup as unknown as Resolver): LookupFunction {
  return ((hostname: string, options: dns.LookupOptions, callback: (...args: unknown[]) => void) => {
    resolver(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) return callback(error);
      if (!addresses?.length || addresses.some((entry) => isPrivateIp(entry.address))) {
        return callback(new Error(PRIVATE_DESTINATION_ERROR));
      }
      if (options.all) return callback(null, addresses);
      callback(null, addresses[0].address, addresses[0].family);
    });
  }) as LookupFunction;
}

// Headers that may follow a redirect to a different site. Anything else (API keys, custom auth headers) stays.
const PORTABLE_HEADERS = new Set(["accept", "accept-language", "content-type", "user-agent"]);

export function headersForRedirect(headers: Record<string, string>, sameOrigin: boolean): Record<string, string> {
  if (sameOrigin) return { ...headers };
  return Object.fromEntries(Object.entries(headers).filter(([name]) => PORTABLE_HEADERS.has(name.toLowerCase())));
}

export interface SafeResponse {
  status: number;
  statusText: string;
  contentType: string;
  location: string | null;
  text: string;
  truncated: boolean;
}

export interface SafeRequestOptions {
  method: string;
  headers: Record<string, string>;
  body?: string;
  signal: AbortSignal;
  maxBytes: number;
  lookup?: LookupFunction;
}

export function safeRequest(url: URL, options: SafeRequestOptions): Promise<SafeResponse> {
  return new Promise<SafeResponse>((resolve, reject) => {
    try {
      assertPublicTarget(url);
    } catch (error) {
      reject(error);
      return;
    }
    const headers: Record<string, string> = { "user-agent": "ControllerAgent/1.0", ...options.headers };
    if (options.body !== undefined) headers["content-length"] = String(Buffer.byteLength(options.body));
    const transport = url.protocol === "https:" ? https : http;
    const request = transport.request(
      url,
      { method: options.method, headers, lookup: options.lookup ?? makeSafeLookup(), signal: options.signal },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        let truncated = false;
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          const location = response.headers.location;
          resolve({
            status: response.statusCode ?? 0,
            statusText: response.statusMessage ?? "",
            contentType: String(response.headers["content-type"] ?? ""),
            location: typeof location === "string" ? location : null,
            text: Buffer.concat(chunks).toString("utf8"),
            truncated,
          });
        };
        response.on("data", (chunk: Buffer) => {
          if (truncated) return;
          size += chunk.length;
          if (size > options.maxBytes) {
            chunks.push(chunk.subarray(0, chunk.length - (size - options.maxBytes)));
            truncated = true;
            response.destroy();
            finish();
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", finish);
        response.on("close", finish);
        response.on("error", (error) => {
          if (settled) return;
          settled = true;
          reject(error);
        });
      },
    );
    request.on("error", reject);
    request.end(options.body);
  });
}
