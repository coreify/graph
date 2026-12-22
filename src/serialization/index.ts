import { DEFAULT_CANVAS_SIZE, DEFAULT_CONFIG } from "../core/constants"
import type {
  GraphCanvasSize,
  GraphConfig,
  GraphDirection,
  GraphEdge,
  GraphNode,
  GraphState,
  ShareableGraphState,
} from "../core/types"

const INVALID_PAYLOAD = "Invalid graph state payload."

function toBase64Url(value: string) {
  const binary = encodeURIComponent(value).replace(/%([\dA-F]{2})/g, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16))
  )
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")
}

function fromBase64Url(value: string) {
  const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"))
  try {
    return decodeURIComponent(
      binary.replace(
        /[%\x80-\xff]/g,
        (character) => `%${character.charCodeAt(0).toString(16).padStart(2, "0")}`
      )
    )
  } catch {
    return binary
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}

function escapeQuotedText(value: string) {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t")
}

function isValidNode(node: unknown): node is GraphNode<unknown> {
  if (!isRecord(node)) return false
  return (
    typeof node.id === "string" &&
    typeof node.label === "string" &&
    isFiniteNumber(node.x) &&
    isFiniteNumber(node.y) &&
    isFiniteNumber(node.vx) &&
    isFiniteNumber(node.vy) &&
    typeof node.fixed === "boolean"
  )
}

function isValidEdge(edge: unknown): edge is GraphEdge<unknown> {
  if (!isRecord(edge)) return false
  return (
    typeof edge.source === "string" &&
    typeof edge.target === "string" &&
    (edge.weight === undefined || isFiniteNumber(edge.weight)) &&
    (edge.label === undefined || typeof edge.label === "string")
  )
}

export function isShareableGraphState<TNodeData = unknown, TEdgeData = unknown>(
  value: unknown
): value is ShareableGraphState<TNodeData, TEdgeData> {
  if (!value || typeof value !== "object") return false
  const candidate = value as Record<string, unknown>
  const canvasSize = candidate.canvasSize
  const canvasSizeValid = canvasSize === undefined || isRecord(canvasSize)
  return (
    Array.isArray(candidate.nodes) &&
    candidate.nodes.every(isValidNode) &&
    Array.isArray(candidate.edges) &&
    candidate.edges.every(isValidEdge) &&
    (candidate.direction === "undirected" || candidate.direction === "directed") &&
    (candidate.indexMode === "0-index" ||
      candidate.indexMode === "1-index" ||
      candidate.indexMode === "custom") &&
    isRecord(candidate.config) &&
    isRecord(candidate.customLabels) &&
    canvasSizeValid
  )
}

function restoreConfig(config: Record<string, unknown>): GraphConfig {
  const restored: Record<string, unknown> = { ...config }
  for (const [key, fallback] of Object.entries(DEFAULT_CONFIG)) {
    const value = restored[key]
    const isValid =
      typeof fallback === "number"
        ? isFiniteNumber(value) && value >= 0
        : typeof value === "string"
    if (!isValid) restored[key] = fallback
  }
  return restored as unknown as GraphConfig
}

function restoreCanvasSize(canvasSize: unknown): GraphCanvasSize {
  const candidate = isRecord(canvasSize) ? canvasSize : {}
  const { width, height } = candidate
  return {
    width: isFiniteNumber(width) && width >= 0 ? width : DEFAULT_CANVAS_SIZE.width,
    height: isFiniteNumber(height) && height >= 0 ? height : DEFAULT_CANVAS_SIZE.height,
  }
}

function withoutData<TItem extends { data?: unknown }>(item: TItem) {
  const { data, ...rest } = item
  return rest
}

export function serialize<TNodeData = unknown, TEdgeData = unknown>(
  state: ShareableGraphState<TNodeData, TEdgeData>
) {
  if (!isShareableGraphState(state)) {
    throw new Error(INVALID_PAYLOAD)
  }
  return JSON.stringify(state)
}

export function deserialize<TNodeData = unknown, TEdgeData = unknown>(
  value: string
): GraphState<TNodeData, TEdgeData> {
  const candidate = JSON.parse(value) as unknown
  if (!isShareableGraphState<TNodeData, TEdgeData>(candidate)) {
    throw new Error(INVALID_PAYLOAD)
  }
  const nodes = new Map<string, GraphNode<TNodeData>>()
  for (const node of candidate.nodes) {
    if (!nodes.has(node.id)) nodes.set(node.id, { ...node })
  }
  return {
    nodes: Array.from(nodes.values()),
    edges: candidate.edges
      .filter((edge) => nodes.has(edge.source) && nodes.has(edge.target))
      .map((edge) => ({ ...edge })),
    direction: candidate.direction,
    indexMode: candidate.indexMode,
    config: restoreConfig(candidate.config as unknown as Record<string, unknown>),
    customLabels: Object.fromEntries(
      Object.entries(candidate.customLabels).filter(([, label]) => typeof label === "string")
    ),
    canvasSize: restoreCanvasSize(candidate.canvasSize),
  }
}

export function encodeGraphStateForShare<TNodeData = unknown, TEdgeData = unknown>(
  state: ShareableGraphState<TNodeData, TEdgeData>,
  options: { includeData?: boolean } = {}
) {
  if (options.includeData ?? true) return toBase64Url(serialize(state))
  return toBase64Url(
    serialize({
      ...state,
      nodes: state.nodes.map(withoutData),
      edges: state.edges.map(withoutData),
    })
  )
}

export function decodeGraphStateFromShare<TNodeData = unknown, TEdgeData = unknown>(
  value: string
) {
  let json: string
  try {
    json = fromBase64Url(value)
    JSON.parse(json)
  } catch {
    throw new Error(INVALID_PAYLOAD)
  }
  return deserialize<TNodeData, TEdgeData>(json)
}

export function toAdjacencyList<TNodeData, TEdgeData>(
  nodes: GraphNode<TNodeData>[],
  edges: GraphEdge<TEdgeData>[],
  options?: { direction?: GraphDirection; weighted?: false }
): Map<string, string[]>
export function toAdjacencyList<TNodeData, TEdgeData>(
  nodes: GraphNode<TNodeData>[],
  edges: GraphEdge<TEdgeData>[],
  options: { direction?: GraphDirection; weighted: true }
): Map<string, Array<{ id: string; weight: number }>>
export function toAdjacencyList<TNodeData, TEdgeData>(
  nodes: GraphNode<TNodeData>[],
  edges: GraphEdge<TEdgeData>[],
  options: { direction?: GraphDirection; weighted?: boolean } = {}
) {
  const direction = options.direction ?? "undirected"
  const adjacency = new Map<string, string[] | Array<{ id: string; weight: number }>>()

  for (const node of nodes) {
    adjacency.set(node.id, [])
  }
  for (const edge of edges) {
    if (!adjacency.has(edge.source) || !adjacency.has(edge.target)) continue
    const value = options.weighted
      ? { id: edge.target, weight: edge.weight ?? 1 }
      : edge.target
    ;(adjacency.get(edge.source) as Array<typeof value>)?.push(value)
    if (direction === "undirected") {
      const reverse = options.weighted
        ? { id: edge.source, weight: edge.weight ?? 1 }
        : edge.source
      ;(adjacency.get(edge.target) as Array<typeof reverse>)?.push(reverse)
    }
  }

  return adjacency
}

export function toAdjacencyMatrix<TNodeData, TEdgeData>(
  nodes: GraphNode<TNodeData>[],
  edges: GraphEdge<TEdgeData>[],
  options: { direction?: GraphDirection; weighted?: boolean } = {}
): number[][] {
  const direction = options.direction ?? "undirected"
  const indexById = new Map(nodes.map((node, index) => [node.id, index]))
  const matrix = Array.from({ length: nodes.length }, () =>
    Array.from({ length: nodes.length }, () => 0)
  )

  for (const edge of edges) {
    const source = indexById.get(edge.source)
    const target = indexById.get(edge.target)
    if (source === undefined || target === undefined) continue
    matrix[source][target] = options.weighted ? edge.weight ?? 1 : 1
    if (direction === "undirected") {
      matrix[target][source] = options.weighted ? edge.weight ?? 1 : 1
    }
  }

  return matrix
}

export function toDOT<TNodeData, TEdgeData>(
  nodes: GraphNode<TNodeData>[],
  edges: GraphEdge<TEdgeData>[],
  options: { directed?: boolean; graphName?: string } = {}
) {
  const directed = options.directed ?? false
  const connector = directed ? "->" : "--"
  const lines = [
    `${directed ? "digraph" : "graph"} ${
      options.graphName ? `"${escapeQuotedText(options.graphName)}"` : "G"
    } {`,
  ]

  for (const node of nodes) {
    lines.push(`  "${escapeQuotedText(node.id)}" [label="${escapeQuotedText(node.label)}"];`)
  }

  for (const edge of edges) {
    const attributes: string[] = []
    if (isFiniteNumber(edge.weight)) {
      attributes.push(`weight=${edge.weight}`)
    }
    if (edge.label) {
      attributes.push(`label="${escapeQuotedText(edge.label)}"`)
    }
    lines.push(
      `  "${escapeQuotedText(edge.source)}" ${connector} "${escapeQuotedText(edge.target)}"${
        attributes.length > 0 ? ` [${attributes.join(", ")}]` : ""
      };`
    )
  }

  lines.push("}")
  return lines.join("\n")
}
