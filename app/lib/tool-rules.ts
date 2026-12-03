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

// Approval is needed for hard-to-undo Discord tools and for every http_request. Even a plain GET can carry
// data out in its URL (everything the run has read from Discord or the web), so a person sees each URL first.
export function requiresApproval(tool: string, _args?: Record<string, unknown>) {
  return APPROVAL_TOOLS.has(tool as AgentToolName) || tool === "http_request";
}

// What the approval card shows. Built from the real tool and arguments, never from the model's own wording
// (call.label), so injected content can't dress up a ban as something harmless.
export function describeCall(call: AgentToolCall): string {
  const args = call.arguments ?? {};
  const text = (key: string, max = 80) =>
    typeof args[key] === "string" || typeof args[key] === "number" ? String(args[key]).slice(0, max) : "";
  if (call.tool === "http_request") {
    return `${(text("method", 10) || "GET").toUpperCase()} ${text("url", 200)}`.trim();
  }
  const action = call.tool.replace(/^discord_/, "").replace(/_/g, " ");
  const details = ["channel_id", "role_id", "user_id", "target_id", "name", "permissions", "reason"]
    .map((key) => (text(key) ? `${key.replace(/_id$/, "")}: ${text(key)}` : ""))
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

