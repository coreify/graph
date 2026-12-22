import { DEFAULT_CANVAS_SIZE, DEFAULT_CONFIG, DEFAULT_MAX_PARSED_NODES } from "./constants"
import { isValidNumber, parseInteger, parseNumber } from "./helpers/validation"
import type {
  GraphDirection,
  GraphEdge,
  GraphIndexMode,
  GraphNode,
  GraphState,
  ParseGraphResult,
  ParsedGraph,
  ValidationIssue,
} from "./types"

export interface ParseGraphTextOptions<TNodeData = unknown> {
  indexMode?: GraphIndexMode
  direction?: GraphDirection
  existingNodes?: GraphNode<TNodeData>[]
  customLabels?: Record<string, string>
  canvasSize?: GraphState<TNodeData, unknown>["canvasSize"]
  nodeRadius?: number
  random?: () => number
  maxNodes?: number
}

interface Token {
  value: string
  isQuoted: boolean
}

type NodeLookup<TNodeData> = Map<string, GraphNode<TNodeData>>

export interface GenerateGraphTextOptions {
  preferNamedFormat?: boolean
}

function stripComments(line: string) {
  let quote: string | null = null
  let escaped = false
  let result = ""

  for (const character of line) {
    if (escaped) {
      result += character
      escaped = false
      continue
    }
    if (character === "\\") {
      result += character
      escaped = true
      continue
    }
    if (quote) {
      if (character === quote) quote = null
      result += character
      continue
    }
    const isTokenStart = result === "" || /\s$/.test(result) || result.endsWith("->")
    if (isTokenStart && (character === "'" || character === "\"")) {
      quote = character
      result += character
      continue
    }
    if (character === "#") {
      break
    }
    result += character
  }

  return result.trim()
}

function unescapeQuotedToken(token: string) {
  let result = ""
  let escaped = false

  for (const character of token) {
    if (escaped) {
      switch (character) {
        case "n":
          result += "\n"
          break
        case "r":
          result += "\r"
          break
        case "t":
          result += "\t"
          break
        case "\\":
          result += "\\"
          break
        case "\"":
          result += "\""
          break
        case "'":
          result += "'"
          break
        default:
          result += character
          break
      }
      escaped = false
      continue
    }
    if (character === "\\") {
      escaped = true
      continue
    }
    result += character
  }

  return result
}

function tokenize(line: string): Token[] {
  const pattern = /->|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:(?!->)\S)+/g
  return Array.from(line.matchAll(pattern), ([token]) => {
    const isQuoted =
      token.length > 1 && /^["']/.test(token) && token[0] === token[token.length - 1]
    return {
      value: isQuoted ? unescapeQuotedToken(token.slice(1, -1)) : token,
      isQuoted,
    }
  })
}

function edgeKey(source: string, target: string, direction: GraphDirection) {
  return JSON.stringify(
    direction === "directed" || source < target ? [source, target] : [target, source]
  )
}

function getRandomPosition(
  options: ParseGraphTextOptions<unknown>,
  index: number
) {
  const random = options.random ?? Math.random
  const canvasSize = options.canvasSize ?? DEFAULT_CANVAS_SIZE
  const radius = options.nodeRadius ?? DEFAULT_CONFIG.nodeRadius
  const margin = radius + 16
  const minX = margin
  const minY = margin
  const maxX = Math.max(minX, canvasSize.width - margin)
  const maxY = Math.max(minY, canvasSize.height - margin)
  const x = minX + (maxX - minX) * random()
  const y = minY + (maxY - minY) * random()

  return {
    x: Number.isFinite(x) ? x : 120 + index * 20,
    y: Number.isFinite(y) ? y : 120 + index * 20,
  }
}

function buildNode<TNodeData>(
  id: string,
  label: string,
  index: number,
  options: ParseGraphTextOptions<TNodeData>,
  existingNodes: NodeLookup<TNodeData>
): GraphNode<TNodeData> {
  const existing = existingNodes.get(id)
  if (existing) {
    return {
      ...existing,
      label,
    }
  }

  const position = getRandomPosition(options as ParseGraphTextOptions<unknown>, index)
  return {
    id,
    label,
    x: position.x,
    y: position.y,
    vx: 0,
    vy: 0,
    fixed: false,
  }
}

function parseEdgeMetadata(tokens: Token[], startIndex: number) {
  const first = tokens[startIndex]
  const weight = first && !first.isQuoted ? parseNumber(first.value) : null
  const labelIndex = weight === null ? startIndex : startIndex + 1
  const label = tokens
    .slice(labelIndex)
    .map((token) => token.value)
    .join(" ")
    .trim()

  return {
    weight: weight ?? undefined,
    label: label || undefined,
  }
}

function buildSuccess<TNodeData, TEdgeData>(
  value: ParsedGraph<TNodeData, TEdgeData>
): ParseGraphResult<TNodeData, TEdgeData> {
  return { ok: true, value }
}

function buildFailure<TNodeData, TEdgeData>(
  issues: ValidationIssue[]
): ParseGraphResult<TNodeData, TEdgeData> {
  return { ok: false, issues }
}

export function parseGraphText<TNodeData = unknown, TEdgeData = unknown>(
  text: string,
  options: ParseGraphTextOptions<TNodeData> = {}
): ParseGraphResult<TNodeData, TEdgeData> {
  const direction = options.direction ?? "undirected"
  const rawLines = text.split("\n")
  const lines = rawLines
    .map((raw, index) => ({
      line: index + 1,
      value: stripComments(raw),
    }))
    .filter((entry) => entry.value.length > 0)

  if (lines.length === 0) {
    return buildSuccess({
      nodes: [],
      edges: [],
      customLabels: {},
      format: "indexed",
    })
  }

  const issues: ValidationIssue[] = []
  const existingNodes: NodeLookup<TNodeData> = new Map(
    (options.existingNodes ?? []).map((node) => [node.id, node])
  )
  const maxNodes = options.maxNodes ?? DEFAULT_MAX_PARSED_NODES
  const firstTokens = tokenize(lines[0].value)
  const declaredCount =
    firstTokens.length === 1 && !firstTokens[0].isQuoted
      ? parseInteger(firstTokens[0].value)
      : null

  if (declaredCount !== null) {
    if (declaredCount < 0) {
      return buildFailure([{ line: lines[0].line, message: "Node count must be >= 0." }])
    }
    if (declaredCount > maxNodes) {
      return buildFailure([
        { line: lines[0].line, message: `Node count must be at most ${maxNodes}.` },
      ])
    }

    const indexMode = options.indexMode ?? "0-index"
    const offset = indexMode === "1-index" ? 1 : 0
    const customLabels = { ...(options.customLabels ?? {}) }
    const nodes = Array.from({ length: declaredCount }, (_, index) => {
      const id = String(index)
      const label =
        indexMode === "custom" ? customLabels[id] ?? String(index) : String(index + offset)
      return buildNode(id, label, index, options, existingNodes)
    })

    const edges: GraphEdge<TEdgeData>[] = []
    const seen = new Set<string>()

    for (const entry of lines.slice(1)) {
      const tokens = tokenize(entry.value)
      if (tokens.length === 1) {
        const isolatedNode = parseInteger(tokens[0].value)
        if (isolatedNode === null) {
          issues.push({
            line: entry.line,
            message: "Expected a node declaration or edge declaration.",
          })
          continue
        }
        const normalized = indexMode === "1-index" ? isolatedNode - 1 : isolatedNode
        if (normalized < 0 || normalized >= declaredCount) {
          issues.push({
            line: entry.line,
            message: `Node ${tokens[0].value} is outside the declared node count.`,
          })
        }
        continue
      }

      if (tokens.length < 2) {
        issues.push({
          line: entry.line,
          message: "Edge declarations must contain at least source and target nodes.",
        })
        continue
      }

      let source = parseInteger(tokens[0].value)
      let target = parseInteger(tokens[1].value)
      if (source === null || target === null) {
        issues.push({
          line: entry.line,
          message: "Indexed graph format expects integer source and target nodes.",
        })
        continue
      }

      if (indexMode === "1-index") {
        source -= 1
        target -= 1
      }

      if (source < 0 || source >= declaredCount || target < 0 || target >= declaredCount) {
        issues.push({
          line: entry.line,
          message: "Edge references a node outside the declared node count.",
        })
        continue
      }

      if (source === target) {
        issues.push({
          line: entry.line,
          message: "Self-loops are not supported by the text parser.",
        })
        continue
      }

      const key = edgeKey(String(source), String(target), direction)
      if (seen.has(key)) continue
      seen.add(key)
      const metadata = parseEdgeMetadata(tokens, 2)
      edges.push({
        source: String(source),
        target: String(target),
        ...(metadata.weight === undefined ? {} : { weight: metadata.weight }),
        ...(metadata.label ? { label: metadata.label } : {}),
      })
    }

    if (issues.length > 0) return buildFailure(issues)
    return buildSuccess({
      nodes,
      edges,
      customLabels,
      format: "indexed",
    })
  }

  const nodesById = new Map<string, GraphNode<TNodeData>>()
  const edges: GraphEdge<TEdgeData>[] = []
  const seen = new Set<string>()

  for (const entry of lines) {
    const tokens = tokenize(entry.value)
    if (tokens.length === 0) continue

    if (tokens.length === 1) {
      const id = tokens[0].value
      if (!id.trim()) {
        issues.push({ line: entry.line, message: "Node name cannot be empty." })
        continue
      }
      if (!nodesById.has(id)) {
        nodesById.set(id, buildNode(id, id, nodesById.size, options, existingNodes))
      }
      continue
    }

    if (tokens.length >= 3 && tokens[1].value === "->" && !tokens[1].isQuoted) {
      const source = tokens[0].value
      const target = tokens[2].value
      if (!source.trim() || !target.trim()) {
        issues.push({
          line: entry.line,
          message: "Named edge declarations require both source and target node names.",
        })
        continue
      }
      if (source === target) {
        issues.push({ line: entry.line, message: "Self-loops are not supported by the text parser." })
        continue
      }
      if (!nodesById.has(source)) {
        nodesById.set(source, buildNode(source, source, nodesById.size, options, existingNodes))
      }
      if (!nodesById.has(target)) {
        nodesById.set(target, buildNode(target, target, nodesById.size, options, existingNodes))
      }

      const key = edgeKey(source, target, direction)
      if (seen.has(key)) continue
      seen.add(key)
      const metadata = parseEdgeMetadata(tokens, 3)
      edges.push({
        source,
        target,
        ...(metadata.weight === undefined ? {} : { weight: metadata.weight }),
        ...(metadata.label ? { label: metadata.label } : {}),
      })
      continue
    }

    issues.push({
      line: entry.line,
      message: "Named graph format expects `node` lines or `source -> target` edges.",
    })
  }

  if (nodesById.size > maxNodes) {
    issues.push({ line: lines[0].line, message: `Node count must be at most ${maxNodes}.` })
  }
  if (issues.length > 0) return buildFailure(issues)
  return buildSuccess({
    nodes: Array.from(nodesById.values()),
    edges,
    customLabels: {},
    format: "named",
  })
}

function escapeQuotedText(value: string) {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t")
}

function quoteIfNeeded(value: string) {
  if (value.length === 0 || isValidNumber(value) || /[\s#"'\\]|->/.test(value)) {
    return `"${escapeQuotedText(value)}"`
  }
  return value
}

function isNumericId(id: string) {
  return id === "0" || /^[1-9]\d*$/.test(id)
}

function getIndexedOffset<TNodeData, TEdgeData>(
  state: Pick<GraphState<TNodeData, TEdgeData>, "nodes" | "indexMode">
) {
  if (state.indexMode === "custom") return null
  const count = state.nodes.length
  const ids = new Set(state.nodes.map((node) => node.id))
  if (ids.size !== count || !state.nodes.every((node) => isNumericId(node.id))) return null
  const indexes = state.nodes.map((node) => Number(node.id))
  if (indexes.every((index) => index < count)) return state.indexMode === "1-index" ? 1 : 0
  if (state.indexMode === "1-index" && indexes.every((index) => index >= 1 && index <= count)) {
    return 0
  }
  return null
}

export function generateGraphText<TNodeData, TEdgeData>(
  state: Pick<
    GraphState<TNodeData, TEdgeData>,
    "nodes" | "edges" | "indexMode" | "customLabels"
  >,
  options: GenerateGraphTextOptions = {}
) {
  const nodeIds = new Set(state.nodes.map((node) => node.id))
  const edges = state.edges.filter(
    (edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target)
  )
  const offset = options.preferNamedFormat ? null : getIndexedOffset(state)

  if (offset === null) {
    const lines: string[] = []
    for (const node of state.nodes) {
      lines.push(`"${escapeQuotedText(node.id)}"`)
    }
    for (const edge of edges) {
      const parts = [
        `"${escapeQuotedText(edge.source)}"`,
        "->",
        `"${escapeQuotedText(edge.target)}"`,
      ]
      if (typeof edge.weight === "number" && Number.isFinite(edge.weight)) {
        parts.push(String(edge.weight))
      }
      if (edge.label?.trim()) {
        parts.push(quoteIfNeeded(edge.label.trim()))
      }
      lines.push(parts.join(" "))
    }
    return lines.join("\n")
  }

  const lines = [String(state.nodes.length)]

  for (const edge of edges) {
    const source = Number(edge.source) + offset
    const target = Number(edge.target) + offset
    const parts = [`${source}`, `${target}`]
    if (typeof edge.weight === "number" && Number.isFinite(edge.weight)) {
      parts.push(String(edge.weight))
    }
    if (edge.label?.trim()) {
      parts.push(quoteIfNeeded(edge.label.trim()))
    }
    lines.push(parts.join(" "))
  }

  const declared = new Set<string>()
  for (const edge of edges) {
    declared.add(edge.source)
    declared.add(edge.target)
  }
  for (const node of state.nodes) {
    if (declared.has(node.id)) continue
    lines.push(String(Number(node.id) + offset))
  }

  return lines.join("\n")
}
