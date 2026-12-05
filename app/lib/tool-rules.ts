// The rules that decide what the agent may do, kept free of third-party imports so they are cheap to unit test:
// which actions need a person's approval, how Discord tool arguments become API requests, and which network
// addresses are off limits.
import { isIP } from "node:net";
import type { AgentToolCall, AgentToolName } from "./agent-tools.ts";

// Tools that change or remove server state in a hard-to-undo way. The runner
// pauses the run for owner approval before executing one of these.
export const APPROVAL_TOOLS = new Set<AgentToolName>([
  "discord_delete_channel",
  "discord_delete_role",
  "discord_kick_member",
  "discord_ban_member",
  "discord_unban_member",
  "discord_edit_role_permissions",
  "discord_set_channel_permission",
  "discord_delete_channel_permission",
  // Handing out or taking away roles is how permissions escalate, so a person confirms each one.
  "discord_add_member_role",
  "discord_remove_member_role",
]);

// Tools that only read state and can never need approval: safe to fire several at once because they cannot
// change anything and their order does not matter. Everything else stays sequential — writes keep their
// order, and approval-gated calls are handled one at a time.
export const PARALLEL_SAFE_TOOLS = new Set<string>([
  "discord_get_guild",
  "discord_list_channels",
  "discord_list_roles",
  "discord_list_members",
  "discord_read_messages",
  "sandbox_web_search",
]);

// What a run may have learned from people or pages we do not control. Once a run has read any of it, its next
// move could be steered by text a stranger wrote (prompt injection), so the tools that can carry data out to the
// open internet then need a person's approval too.
export interface ApprovalContext {
  // The run has read content that is not trusted (Discord messages and names, web pages, HTTP responses).
  tainted?: boolean;
  // The run's sandbox can reach the open internet (Trial plan), not only package registries and code hosts.
  openNetwork?: boolean;
}

// True when a successful call of this tool leaves untrusted text in the run's conversation.
export function taintsRun(tool: string, ctx?: ApprovalContext): boolean {
  if (tool.startsWith("discord_")) return /^discord_(get|list|read)_/.test(tool);
  if (tool === "sandbox_exec") return Boolean(ctx?.openNetwork); // output of commands that touched the internet
  return tool === "sandbox_web_search" || tool === "sandbox_browse" || tool === "http_request";
}

// Approval is needed for hard-to-undo Discord tools and for every http_request. Even a plain GET can carry
// data out in its URL (everything the run has read from Discord or the web), so a person sees each URL first.
// The same reasoning covers the other two ways out: after the run has read untrusted content, opening a page in
// the browser, or running a command that has open internet access, also waits for a person.
export function requiresApproval(tool: string, _args?: Record<string, unknown>, ctx?: ApprovalContext) {
  if (APPROVAL_TOOLS.has(tool as AgentToolName) || tool === "http_request") return true;
  if (ctx?.tainted) {
    if (tool === "sandbox_browse") return true;
    if (tool === "sandbox_exec" && ctx.openNetwork) return true;
  }
  return false;
}

const PERMISSION_NAMES: [bigint, string][] = [
  [0x8n, "Administrator"],
  [0x20n, "Manage Server"],
  [0x10n, "Manage Channels"],
  [1n << 28n, "Manage Roles"],
  [1n << 29n, "Manage Webhooks"],
  [0x2n, "Kick Members"],
  [0x4n, "Ban Members"],
  [1n << 17n, "Mention Everyone"],
  [1n << 40n, "Moderate Members"],
];

// A permission bitfield on its own says nothing to a person, so the card names the powerful bits it contains.
function permissionNote(value: string): string {
  if (!/^\d{1,20}$/.test(value)) return "";
  const bits = BigInt(value);
  const names = PERMISSION_NAMES.filter(([bit]) => (bits & bit) !== 0n).map(([, name]) => name);
  return names.length ? ` [includes ${names.join(", ")}]` : "";
}

// What the approval card shows. Built from the real tool and arguments, never from the model's own wording
// (call.label), so injected content can't dress up a ban as something harmless.
export function describeCall(call: AgentToolCall, names?: Record<string, string>): string {
  const args = call.arguments ?? {};
  const text = (key: string, max = 80) =>
    typeof args[key] === "string" || typeof args[key] === "number" ? String(args[key]).slice(0, max) : "";
  if (call.tool === "http_request") {
    const parts = [`${(text("method", 10) || "GET").toUpperCase()} ${text("url", 200)}`.trim()];
    // The URL is not the only thing that leaves: the body and headers are sent too, so they are shown as well.
    const body = typeof args.body === "string" ? args.body : "";
    if (body) parts.push(`body (${body.length} chars): ${JSON.stringify(body.slice(0, 300))}${body.length > 300 ? "…" : ""}`);
    const headers = args.headers && typeof args.headers === "object" && !Array.isArray(args.headers) ? args.headers : null;
    if (headers) {
      const shown = Object.entries(headers as Record<string, unknown>)
        .slice(0, 20)
        .map(([name, value]) => `${name.slice(0, 60)}: ${typeof value === "string" ? value.slice(0, 80) : "?"}`);
      if (shown.length) parts.push(`headers: ${shown.join("; ")}`);
    }
    return parts.join(" | ");
  }
  if (call.tool === "sandbox_exec") return `run command: ${JSON.stringify(text("command", 400))}`;
  if (call.tool === "sandbox_browse") {
    const instruction = text("instruction", 120);
    return `open ${text("url", 200)}${instruction ? ` and ${JSON.stringify(instruction)}` : ""}`.trim();
  }
  const action = call.tool.replace(/^discord_/, "").replace(/_/g, " ");
  const keys = [
    "channel_id", "role_id", "user_id", "target_id", "target_type", "type", "name", "topic",
    "permissions", "allow", "deny", "delete_message_seconds", "reason",
  ];
  const details = keys
    .map((key) => {
      const value = text(key);
      if (!value) return "";
      const note = key === "permissions" || key === "allow" || key === "deny" ? permissionNote(value) : "";
      // IDs mean nothing to a person: show the real name next to them when it is known.
      const known = key.endsWith("_id") ? names?.[value] : undefined;
      return `${key.replace(/_id$/, "")}: ${known ? `${known} (${value})` : value}${note}`;
    })
    .filter(Boolean);
  return details.length ? `${action} (${details.join(", ")})` : action;
}

export function requiredString(args: Record<string, unknown>, key: string, max = 100): string {
  const value = args[key];
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    throw new Error(`"${key}" must be a non-empty string of at most ${max} characters`);
  }
  return value.trim();
}

export function optionalString(args: Record<string, unknown>, key: string, max = 100): string | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length > max) {
    throw new Error(`"${key}" must be a string of at most ${max} characters`);
  }
  return value.trim();
}

export function snowflake(args: Record<string, unknown>, key: string): string {
  const value = requiredString(args, key, 20);
  if (!/^\d{17,20}$/.test(value)) throw new Error(`"${key}" must be a Discord ID`);
  return value;
}

export function integer(args: Record<string, unknown>, key: string, min: number, max: number, fallback: number) {
  const value = args[key];
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`"${key}" must be an integer between ${min} and ${max}`);
  }
  return value;
}

export function permissionBits(args: Record<string, unknown>, key: string): string {
  const value = requiredString(args, key, 20);
  if (!/^\d+$/.test(value)) throw new Error(`"${key}" must be a decimal permission bitfield`);
  return value;
}

// Discord tools that are one request with nothing but IDs in the path. {guild} is the connected server; every other
// placeholder is a Discord ID the model must supply, validated in the order it appears.
const DISCORD_ROUTES: Partial<Record<AgentToolName, readonly [method: string, path: string]>> = {
  discord_get_guild: ["GET", "/guilds/{guild}"],
  discord_list_channels: ["GET", "/guilds/{guild}/channels"],
  discord_delete_channel: ["DELETE", "/channels/{channel_id}"],
  discord_list_roles: ["GET", "/guilds/{guild}/roles"],
  discord_delete_role: ["DELETE", "/guilds/{guild}/roles/{role_id}"],
  discord_delete_channel_permission: ["DELETE", "/channels/{channel_id}/permissions/{target_id}"],
  discord_add_member_role: ["PUT", "/guilds/{guild}/members/{user_id}/roles/{role_id}"],
  discord_remove_member_role: ["DELETE", "/guilds/{guild}/members/{user_id}/roles/{role_id}"],
  discord_kick_member: ["DELETE", "/guilds/{guild}/members/{user_id}"],
  discord_unban_member: ["DELETE", "/guilds/{guild}/bans/{user_id}"],
};

export function validateDiscordArguments(call: AgentToolCall, guildId: string): { method: string; path: string; body?: unknown; reason?: string } {
  const args = call.arguments;
  const route = DISCORD_ROUTES[call.tool];
  if (route) {
    return {
      method: route[0],
      path: route[1].replace(/\{(\w+)\}/g, (_, key: string) => (key === "guild" ? guildId : snowflake(args, key))),
    };
  }
  switch (call.tool) {
    case "discord_create_channel": {
      const name = requiredString(args, "name", 100);
      const types = { text: 0, voice: 2, category: 4, forum: 15 } as const;
      const type = args.type;
      if (typeof type !== "string" || !(type in types)) {
        throw new Error('"type" must be text, voice, category, or forum');
      }
      const topic = optionalString(args, "topic", 1024);
      return {
        method: "POST",
        path: `/guilds/${guildId}/channels`,
        body: { name, type: types[type as keyof typeof types], ...(topic ? { topic } : {}) },
      };
    }
    case "discord_edit_channel": {
      const channelId = snowflake(args, "channel_id");
      const name = optionalString(args, "name", 100);
      const topic = optionalString(args, "topic", 1024);
      if (name === undefined && topic === undefined) throw new Error("Provide a channel name or topic to change");
      return { method: "PATCH", path: `/channels/${channelId}`, body: { ...(name ? { name } : {}), ...(topic !== undefined ? { topic } : {}) } };
    }
    case "discord_create_role":
      return {
        method: "POST",
        path: `/guilds/${guildId}/roles`,
        body: { name: requiredString(args, "name", 100) },
      };
    case "discord_edit_role":
      return {
        method: "PATCH",
        path: `/guilds/${guildId}/roles/${snowflake(args, "role_id")}`,
        body: { name: requiredString(args, "name", 100) },
      };
    case "discord_edit_role_permissions":
      return {
        method: "PATCH",
        path: `/guilds/${guildId}/roles/${snowflake(args, "role_id")}`,
        body: { permissions: permissionBits(args, "permissions") },
      };
    case "discord_set_channel_permission": {
      const targetType = args.target_type;
      if (targetType !== "role" && targetType !== "member") {
        throw new Error('"target_type" must be role or member');
      }
      return {
        method: "PUT",
        path: `/channels/${snowflake(args, "channel_id")}/permissions/${snowflake(args, "target_id")}`,
        body: {
          type: targetType === "role" ? 0 : 1,
          allow: permissionBits(args, "allow"),
          deny: permissionBits(args, "deny"),
        },
      };
    }
    case "discord_list_members":
      return {
        method: "GET",
        path: `/guilds/${guildId}/members?limit=${integer(args, "limit", 1, 100, 25)}`,
      };
    case "discord_ban_member": {
      const reason = optionalString(args, "reason", 400);
      return {
        method: "PUT",
        path: `/guilds/${guildId}/bans/${snowflake(args, "user_id")}`,
        body: { delete_message_seconds: integer(args, "delete_message_seconds", 0, 604800, 0) },
        ...(reason ? { reason } : {}),
      };
    }
    case "discord_read_messages":
      return {
        method: "GET",
        path: `/channels/${snowflake(args, "channel_id")}/messages?limit=${integer(args, "limit", 1, 100, 25)}`,
      };
    case "discord_send_message":
      return {
        method: "POST",
        path: `/channels/${snowflake(args, "channel_id")}/messages`,
        // No mention is allowed to ping anyone, so a message can never notify @everyone, @here or a whole role.
        body: { content: requiredString(args, "content", 2000), allowed_mentions: { parse: [] } },
      };
    default:
      throw new Error("Not a Discord tool");
  }
}

function privateIPv4(a: number, b: number, c: number) {
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link-local, cloud metadata
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

export function isPrivateIp(raw: string): boolean {
  const ip = raw.replace(/^\[|\]$/g, "").toLowerCase();
  if (isIP(ip) === 4) {
    const [a, b, c] = ip.split(".").map(Number);
    return privateIPv4(a, b, c);
  }
  if (isIP(ip) === 6) {
    if (ip === "::" || ip === "::1") return true;
    if (/^f[cd]/.test(ip) || /^fe[89ab]/.test(ip) || ip.startsWith("64:ff9b:")) return true; // unique-local, link-local, NAT64
    // 6to4 (2002:AABB:CCDD::) and Teredo (2001:0::) wrap an IPv4 address; refuse them rather than unpack them.
    if (/^2002:/.test(ip) || /^2001:0{0,4}:/.test(ip)) return true;
    const compatible = /^::(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
    if (compatible) return isPrivateIp(compatible[1]);
    const mapped = /^::ffff:(.+)$/.exec(ip);
    if (mapped) {
      const rest = mapped[1];
      if (rest.includes(".")) return isPrivateIp(rest);
      const groups = rest.split(":").map((g) => parseInt(g, 16));
      if (groups.length === 2 && groups.every((g) => Number.isFinite(g))) {
        return privateIPv4(groups[0] >> 8, groups[0] & 255, groups[1] >> 8);
      }
      return true;
    }
    return false;
  }
  return true; // not an IP at all: refuse rather than guess
}

