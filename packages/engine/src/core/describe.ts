import type { HostRequest } from "./types";

export function buildDescribe(sql: string): HostRequest {
  return { id: `main:${sql}`, sql };
}
