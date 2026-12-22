import { clamp } from "./helpers/validation"
import type { GraphEdge, GraphNode, QTCell } from "./types"

const DAMPING = 0.88
const BASE_REPULSION = 5000
const ATTRACTION = 0.008
const CENTER_GRAVITY = 0.015
const MIN_VELOCITY = 0.001
const BASE_IDEAL_LENGTH = 100

const ALPHA_INITIAL = 1
const ALPHA_MIN = 0.001
const ALPHA_DECAY = 0.0228

const BH_THETA_SQ = 0.81
const BH_NODE_THRESHOLD = 60
const BH_MAX_DEPTH = 40

const COINCIDENT_DISTANCE_SQ = 1e-12
const SEPARATION_STEP = 0.01
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5))

const REHEAT_ALPHA = 0.3

function qtNew(x0: number, y0: number, x1: number, y1: number): QTCell {
  return {
    x0,
    y0,
    x1,
    y1,
    cx: 0,
    cy: 0,
    mass: 0,
    bodyIdx: -1,
    children: [null, null, null, null],
  }
}

function qtQuadrant(px: number, py: number, mx: number, my: number) {
  return (px > mx ? 1 : 0) + (py > my ? 2 : 0)
}

function qtChild(cell: QTCell, quadrant: number): QTCell {
  if (cell.children[quadrant]) return cell.children[quadrant]!
  const mx = (cell.x0 + cell.x1) / 2
  const my = (cell.y0 + cell.y1) / 2
  const child = qtNew(
    quadrant & 1 ? mx : cell.x0,
    quadrant & 2 ? my : cell.y0,
    quadrant & 1 ? cell.x1 : mx,
    quadrant & 2 ? cell.y1 : my
  )
  cell.children[quadrant] = child
  return child
}

function qtInsert(
  cell: QTCell,
  index: number,
  px: number,
  py: number,
  xs: Float64Array,
  ys: Float64Array,
  depth: number,
  mass = 1
) {
  if (cell.mass === 0) {
    cell.bodyIdx = index
    cell.mass = mass
    return
  }

  const mx = (cell.x0 + cell.x1) / 2
  const my = (cell.y0 + cell.y1) / 2

  if (cell.bodyIdx >= 0) {
    const existingIndex = cell.bodyIdx
    const isCoincident = xs[existingIndex] === px && ys[existingIndex] === py
    if (isCoincident || depth >= BH_MAX_DEPTH) {
      cell.mass += mass
      return
    }
    cell.bodyIdx = -1
    qtInsert(
      qtChild(cell, qtQuadrant(xs[existingIndex], ys[existingIndex], mx, my)),
      existingIndex,
      xs[existingIndex],
      ys[existingIndex],
      xs,
      ys,
      depth + 1,
      cell.mass
    )
  }

  cell.mass += mass

  qtInsert(
    qtChild(cell, qtQuadrant(px, py, mx, my)),
    index,
    px,
    py,
    xs,
    ys,
    depth + 1,
    mass
  )
}

function qtMass(cell: QTCell, xs: Float64Array, ys: Float64Array) {
  if (cell.bodyIdx >= 0) {
    cell.cx = xs[cell.bodyIdx]
    cell.cy = ys[cell.bodyIdx]
    return
  }

  cell.cx = 0
  cell.cy = 0
  cell.mass = 0

  for (const child of cell.children) {
    if (!child) continue
    qtMass(child, xs, ys)
    cell.cx += child.cx * child.mass
    cell.cy += child.cy * child.mass
    cell.mass += child.mass
  }

  if (cell.mass > 0) {
    cell.cx /= cell.mass
    cell.cy /= cell.mass
  }
}

function qtForce(
  cell: QTCell,
  nodeIndex: number,
  nx: number,
  ny: number,
  repulsion: number,
  vx: Float64Array,
  vy: Float64Array
) {
  if (cell.mass === 0) return
  const dx = cell.cx - nx
  const dy = cell.cy - ny
  const distanceSquared = dx * dx + dy * dy

  if (cell.bodyIdx >= 0) {
    if (distanceSquared < COINCIDENT_DISTANCE_SQ) {
      const force = repulsion * SEPARATION_STEP * (cell.mass - 1)
      vx[nodeIndex] += Math.cos(nodeIndex * GOLDEN_ANGLE) * force
      vy[nodeIndex] += Math.sin(nodeIndex * GOLDEN_ANGLE) * force
    } else {
      const distance = Math.sqrt(distanceSquared)
      const force = (repulsion * cell.mass) / Math.max(distanceSquared, 1)
      vx[nodeIndex] -= (dx / distance) * force
      vy[nodeIndex] -= (dy / distance) * force
    }
    return
  }

  const width = cell.x1 - cell.x0
  if (distanceSquared > 0 && (width * width) / distanceSquared < BH_THETA_SQ) {
    const distance = Math.sqrt(distanceSquared)
    const force = (repulsion * cell.mass) / Math.max(distanceSquared, 1)
    vx[nodeIndex] -= (dx / distance) * force
    vy[nodeIndex] -= (dy / distance) * force
    return
  }

  for (const child of cell.children) {
    if (!child) continue
    qtForce(child, nodeIndex, nx, ny, repulsion, vx, vy)
  }
}

export class ForceSimulation<TNodeData = unknown, TEdgeData = unknown> {
  x = new Float64Array(0)
  y = new Float64Array(0)
  vx = new Float64Array(0)
  vy = new Float64Array(0)
  fixed = new Uint8Array(0)
  count = 0
  nodeIds: string[] = []
  nodeLabels: string[] = []

  private idToIndex = new Map<string, number>()
  private edgeSource = new Int32Array(0)
  private edgeTarget = new Int32Array(0)
  private edgeCount = 0

  alpha = ALPHA_INITIAL
  centerX = 300
  centerY = 250
  idealLength = 140
  boundaryMargin = 30

  syncNodes(nodes: GraphNode<TNodeData>[]) {
    const count = nodes.length
    if (count !== this.count) {
      this.x = new Float64Array(count)
      this.y = new Float64Array(count)
      this.vx = new Float64Array(count)
      this.vy = new Float64Array(count)
      this.fixed = new Uint8Array(count)
      this.count = count
    }

    this.nodeIds.length = 0
    this.nodeLabels.length = 0
    this.idToIndex.clear()

    nodes.forEach((node, index) => {
      this.nodeIds.push(node.id)
      this.nodeLabels.push(node.label)
      this.idToIndex.set(node.id, index)
      this.x[index] = Number.isFinite(node.x) ? node.x : this.centerX
      this.y[index] = Number.isFinite(node.y) ? node.y : this.centerY
      this.vx[index] = Number.isFinite(node.vx) ? node.vx : 0
      this.vy[index] = Number.isFinite(node.vy) ? node.vy : 0
      this.fixed[index] = node.fixed ? 1 : 0
    })
  }

  mergeSyncNodes(nodes: GraphNode<TNodeData>[]) {
    const previous = new Map(
      this.nodeIds.map((id, index) => [
        id,
        {
          x: this.x[index],
          y: this.y[index],
          vx: this.vx[index],
          vy: this.vy[index],
        },
      ])
    )

    this.syncNodes(
      nodes.map((node) => {
        const current = previous.get(node.id)
        return current && !node.fixed ? { ...node, ...current } : node
      })
    )
  }

  syncEdges(edges: GraphEdge<TEdgeData>[]) {
    const sources: number[] = []
    const targets: number[] = []

    for (const edge of edges) {
      const source = this.idToIndex.get(edge.source)
      const target = this.idToIndex.get(edge.target)
      if (source === undefined || target === undefined) continue
      sources.push(source)
      targets.push(target)
    }

    this.edgeCount = sources.length
    this.edgeSource = new Int32Array(sources)
    this.edgeTarget = new Int32Array(targets)
  }

  setCenter(x: number, y: number) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    this.centerX = x
    this.centerY = y
  }

  setIdealLength(length: number) {
    if (!Number.isFinite(length) || length <= 0) return
    this.idealLength = length
  }

  reheat(alpha = REHEAT_ALPHA) {
    this.alpha = Math.max(this.alpha, alpha)
  }

  indexOfId(id: string) {
    return this.idToIndex.get(id) ?? -1
  }

  setPosition(index: number, x: number, y: number) {
    if (index < 0 || index >= this.count) return
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    this.x[index] = x
    this.y[index] = y
    this.vx[index] = 0
    this.vy[index] = 0
  }

  setFixed(index: number, fixed: boolean) {
    if (index < 0 || index >= this.count) return
    this.fixed[index] = fixed ? 1 : 0
  }

  tick() {
    const count = this.count
    if (count === 0) return false

    this.alpha += (0 - this.alpha) * ALPHA_DECAY
    if (this.alpha < ALPHA_MIN) {
      this.alpha = 0
      return false
    }

    const min = this.boundaryMargin
    const maxX = Math.max(min, this.centerX * 2 - min)
    const maxY = Math.max(min, this.centerY * 2 - min)
    const availableLength = Math.sqrt((Math.max(maxX - min, 1) * Math.max(maxY - min, 1)) / count)
    const spacing =
      count > BH_NODE_THRESHOLD ? Math.min(this.idealLength, availableLength) : this.idealLength
    const scale = spacing / BASE_IDEAL_LENGTH
    const repulsion = BASE_REPULSION * scale * scale * this.alpha

    if (count > BH_NODE_THRESHOLD) {
      let left = this.x[0]
      let top = this.y[0]
      let right = this.x[0]
      let bottom = this.y[0]

      for (let index = 1; index < count; index += 1) {
        left = Math.min(left, this.x[index])
        top = Math.min(top, this.y[index])
        right = Math.max(right, this.x[index])
        bottom = Math.max(bottom, this.y[index])
      }

      const size = Math.max(right - left, bottom - top, 1) + 2
      const root = qtNew(
        (left + right) / 2 - size / 2,
        (top + bottom) / 2 - size / 2,
        (left + right) / 2 + size / 2,
        (top + bottom) / 2 + size / 2
      )

      for (let index = 0; index < count; index += 1) {
        qtInsert(root, index, this.x[index], this.y[index], this.x, this.y, 0)
      }

      qtMass(root, this.x, this.y)

      for (let index = 0; index < count; index += 1) {
        if (this.fixed[index] === 1) continue
        qtForce(
          root,
          index,
          this.x[index],
          this.y[index],
          repulsion,
          this.vx,
          this.vy
        )
      }
    } else {
      for (let left = 0; left < count; left += 1) {
        for (let right = left + 1; right < count; right += 1) {
          let dx = this.x[right] - this.x[left]
          let dy = this.y[right] - this.y[left]
          if (dx * dx + dy * dy < COINCIDENT_DISTANCE_SQ) {
            const angle = (left * count + right) * GOLDEN_ANGLE
            dx = Math.cos(angle) * SEPARATION_STEP
            dy = Math.sin(angle) * SEPARATION_STEP
          }
          const distanceSquared = Math.max(dx * dx + dy * dy, 1)
          const distance = Math.sqrt(distanceSquared)
          const force = repulsion / distanceSquared
          const fx = (dx / distance) * force
          const fy = (dy / distance) * force

          if (this.fixed[left] === 0) {
            this.vx[left] -= fx
            this.vy[left] -= fy
          }
          if (this.fixed[right] === 0) {
            this.vx[right] += fx
            this.vy[right] += fy
          }
        }
      }
    }

    const attraction = ATTRACTION * this.alpha
    for (let index = 0; index < this.edgeCount; index += 1) {
      const source = this.edgeSource[index]
      const target = this.edgeTarget[index]
      const dx = this.x[target] - this.x[source]
      const dy = this.y[target] - this.y[source]
      const distance = Math.max(Math.sqrt(dx * dx + dy * dy), 1)
      const force = attraction * (distance - this.idealLength)
      const fx = (dx / distance) * force
      const fy = (dy / distance) * force

      if (this.fixed[source] === 0) {
        this.vx[source] += fx
        this.vy[source] += fy
      }
      if (this.fixed[target] === 0) {
        this.vx[target] -= fx
        this.vy[target] -= fy
      }
    }

    const gravity = (CENTER_GRAVITY / scale) * this.alpha
    for (let index = 0; index < count; index += 1) {
      if (this.fixed[index] === 1) continue
      this.vx[index] += (this.centerX - this.x[index]) * gravity
      this.vy[index] += (this.centerY - this.y[index]) * gravity
    }

    const maxStep = count > BH_NODE_THRESHOLD ? spacing : Number.POSITIVE_INFINITY

    for (let index = 0; index < count; index += 1) {
      if (this.fixed[index] === 1) continue
      this.vx[index] *= DAMPING
      this.vy[index] *= DAMPING
      const speed = Math.sqrt(
        this.vx[index] * this.vx[index] + this.vy[index] * this.vy[index]
      )
      if (speed > maxStep) {
        this.vx[index] *= maxStep / speed
        this.vy[index] *= maxStep / speed
      }
      if (Math.abs(this.vx[index]) < MIN_VELOCITY) this.vx[index] = 0
      if (Math.abs(this.vy[index]) < MIN_VELOCITY) this.vy[index] = 0

      this.x[index] += this.vx[index]
      this.y[index] += this.vy[index]
      const isOutside =
        this.x[index] < min || this.x[index] > maxX || this.y[index] < min || this.y[index] > maxY
      if (!isOutside) continue
      const inset = count > BH_NODE_THRESHOLD ? (index / count) * spacing * this.alpha : 0
      const insetX = inset * Math.abs(Math.cos(index))
      const insetY = inset * Math.abs(Math.sin(index))
      const x = clamp(this.x[index], min, maxX)
      const y = clamp(this.y[index], min, maxY)
      this.x[index] = clamp(x + (x < this.centerX ? insetX : -insetX), min, maxX)
      this.y[index] = clamp(y + (y < this.centerY ? insetY : -insetY), min, maxY)
    }

    return true
  }

  writeBack(nodes: GraphNode<TNodeData>[]) {
    return nodes.map((node) => {
      const index = this.idToIndex.get(node.id)
      if (index === undefined) return node
      return {
        ...node,
        x: this.x[index],
        y: this.y[index],
        vx: this.vx[index],
        vy: this.vy[index],
        fixed: this.fixed[index] === 1,
      }
    })
  }
}

export interface SimulationSyncOptions {
  centerX?: number
  centerY?: number
  idealLength?: number
}

export interface InlineSimulation<TNodeData = unknown, TEdgeData = unknown> {
  sync(
    nodes: GraphNode<TNodeData>[],
    edges: GraphEdge<TEdgeData>[],
    options?: SimulationSyncOptions
  ): void
  tick(): {
    running: boolean
    nodes: GraphNode<TNodeData>[]
  }
  reheat(alpha?: number): void
}

function hasSameNodes(previous: GraphNode<unknown>[], next: GraphNode<unknown>[]) {
  return (
    previous.length === next.length &&
    previous.every((node, index) => {
      const candidate = next[index]
      if (node.id !== candidate.id || node.fixed !== candidate.fixed) return false
      return !node.fixed || (node.x === candidate.x && node.y === candidate.y)
    })
  )
}

function hasSameEdges(previous: GraphEdge<unknown>[], next: GraphEdge<unknown>[]) {
  return (
    previous.length === next.length &&
    previous.every(
      (edge, index) => edge.source === next[index].source && edge.target === next[index].target
    )
  )
}

export function createInlineSimulation<TNodeData = unknown, TEdgeData = unknown>(): InlineSimulation<
  TNodeData,
  TEdgeData
> {
  const simulation = new ForceSimulation<TNodeData, TEdgeData>()
  let nodes: GraphNode<TNodeData>[] = []
  let edges: GraphEdge<TEdgeData>[] = []

  return {
    sync(nextNodes, nextEdges, options = {}) {
      const { centerX, centerY, idealLength } = simulation
      const isSameGraph = hasSameNodes(nodes, nextNodes) && hasSameEdges(edges, nextEdges)
      nodes = nextNodes.map((node) => ({ ...node }))
      edges = nextEdges.map((edge) => ({ ...edge }))
      simulation.setCenter(options.centerX ?? centerX, options.centerY ?? centerY)
      simulation.setIdealLength(options.idealLength ?? idealLength)
      simulation.mergeSyncNodes(nodes)
      simulation.syncEdges(edges)

      const isSameSpace =
        centerX === simulation.centerX &&
        centerY === simulation.centerY &&
        idealLength === simulation.idealLength
      if (!isSameGraph || !isSameSpace) simulation.reheat(REHEAT_ALPHA)
    },
    tick() {
      const running = simulation.tick()
      return { running, nodes: simulation.writeBack(nodes) }
    },
    reheat(alpha = REHEAT_ALPHA) {
      simulation.reheat(alpha)
    },
  }
}
