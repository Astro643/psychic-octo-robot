// Shape the server-rendered system status frame region passes around.

export interface SystemStatus {
  overall: "operational" | "degraded"
  label: string
  updated: string
  components: { name: string; detail: string; status: "operational" | "outage" }[]
}
