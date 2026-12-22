<div align="center">

<img src="assets/icon.png" alt="" width="96" height="96">

# Coreify Graph

Store, lay out and analyze graphs in any JavaScript app. You draw them however you like: SVG, canvas, or React.

[Documentation](https://graph.js.org) · [npm](https://www.npmjs.com/package/@coreify/graph) · [Report a bug](https://github.com/coreify/graph/issues)

</div>

## Get positions, not a widget

Give it nodes and edges, and it gives you coordinates. The same graph below is arranged three ways, with the shortest route from Depot to Harbour found by `dijkstra`.

<img src="assets/layouts.png" alt="One graph of eleven places in a force, a layered and a circular layout, with the shortest route highlighted in green" width="800">

## Quick start

```bash
npm install @coreify/graph
```

```ts
import { createGraphStore, dijkstra } from "@coreify/graph"

const store = createGraphStore()

store.parseFromText(`
  Depot -> Market 4
  Depot -> School 3
  School -> Station 5
  Market -> Station 6
`)
store.arrangeLayered()

const { nodes, edges } = store.getState()
const route = dijkstra(nodes, edges, "Depot")

route.pathTo("Station")
route.distances.Station
```

The path is `["Depot", "School", "Station"]` and the distance is `8`. Every node now has an `x` and a `y`, ready to draw.

## Undo comes built in

Every change goes through the store, so `undo()` and `redo()` work without extra code. Listen to everything, or only to what you need.

```ts
import { createGraphStore } from "@coreify/graph"

const store = createGraphStore()

store.on("node:add", (node) => console.log("Added", node.id))

store.addNode({ id: "a", label: "A", x: 80, y: 80, vx: 0, vy: 0, fixed: false })
store.undo()
```

Pass `{ recordHistory: false }` to any change that should not become an undo step, such as each move while dragging.

## Re-render only what changed

The React hooks take your store, and a selector picks the part a component needs. React is optional and only used by `@coreify/graph/react`.

```tsx
import { createGraphStore } from "@coreify/graph"
import { useGraphSelector, useGraphStore } from "@coreify/graph/react"

const store = createGraphStore()

export function GraphPanel() {
  const { nodes } = useGraphStore(store)
  const edgeCount = useGraphSelector(store, (state) => state.edges.length)

  return (
    <p>
      {nodes.length} nodes, {edgeCount} edges
    </p>
  )
}
```

When a selector builds a new array or object, pass a comparison as the third argument to skip renders where the contents are equal.

## Keep the page smooth

`createWorkerSimulation` runs the force layout in a Web Worker. Your node `data` stays on the page and is never copied to the worker.

```ts
import { createGraphStore } from "@coreify/graph"
import { createWorkerSimulation } from "@coreify/graph/worker"

const store = createGraphStore()
const { nodes, edges } = store.getState()
const simulation = createWorkerSimulation()

await simulation.sync(nodes, edges, { centerX: 400, centerY: 300 })

let frame = await simulation.tick()
while (frame.running) {
  store.setNodes(frame.nodes, { recordHistory: false })
  frame = await simulation.tick()
}

simulation.terminate()
```

Call `reheat()` to start moving again after it settles. Without a worker, `createInlineSimulation` has the same methods and returns results directly.

With Vite, add this to your config so the worker file is found during development:

```ts
export default {
  optimizeDeps: { exclude: ["@coreify/graph"] },
}
```

## And the rest

| Feature | Details |
| --- | --- |
| **Layouts** | Force, layered, circular, and grid |
| **Paths** | `bfs`, `dfs`, `dijkstra`, `bellmanFord` |
| **Structure** | `connectedComponents`, `stronglyConnectedComponents`, `hasCycle`, `topoSort` |
| **Trees and importance** | `kruskal`, `prim`, `degreeCentrality`, `betweennessCentrality` |
| **Export** | JSON, Graphviz DOT, adjacency list, adjacency matrix |
| **Share links** | `encodeGraphStateForShare` turns a graph into URL-safe text |
| **Saving** | `createPersistPlugin` keeps a store in `localStorage` or any other storage |
| **TypeScript** | Types included, also for your own `data` on nodes and edges |

It has no runtime dependencies and sends nothing over the network.

## Write a graph as text

Name the nodes, or start with a number to use indexes. A weight and a label can follow each edge, and `#` starts a comment.

```txt
Alice -> Bob 2 "best friends"
Carol
```

```txt
4
0 1 3.5 "road A"
1 2
3
```

When something is wrong, `parseFromText` returns `ok: false` with the line number and the reason, and leaves your graph as it was.

## Imports

`@coreify/graph` has everything except React and the worker. Smaller entry points are there if you want them.

| Import | What is inside |
| --- | --- |
| `@coreify/graph/core` | Store, text format, layouts, simulation |
| `@coreify/graph/algorithms` | Paths, structure, trees, importance |
| `@coreify/graph/serialization` | JSON, DOT, adjacency, share links |
| `@coreify/graph/persist` | Saving and loading |
| `@coreify/graph/react` | `useGraphStore`, `useGraphSelector` |
| `@coreify/graph/worker` | `createWorkerSimulation` |
| `@coreify/graph/worker/thread` | The worker file, for your own `workerFactory` |

## Settings

| Setting | Default | Purpose |
| --- | --- | --- |
| `createGraphStore({ historyLimit })` | `200` | How many steps can be undone |
| `createGraphStore({ maxParsedNodes })` | `100000` | The most nodes `parseFromText` accepts |
| `createPersistPlugin({ saveDelay })` | `0` | Milliseconds to group saves. Use it while dragging or animating |
| `encodeGraphStateForShare(state, { includeData })` | `true` | Set to `false` to keep node and edge `data` out of the link |

## Before you rely on it

- **A share link is not encrypted.** Anyone who has it can read the labels, and the `data` unless you leave it out.
- **Treat a decoded link like any user input.** Its shape is checked, but labels and colors can contain any text. Escape them if you build HTML yourself.
- **Algorithms read edges as undirected** unless you pass `{ direction: "directed" }`. `topoSort` and `stronglyConnectedComponents` are always directed.
- **Some inputs throw.** A start node that does not exist, a negative weight in `dijkstra`, a cycle in `topoSort`, and a disconnected graph in `prim`.
- **Your `data` stays yours.** The store never copies or freezes it, so changing it in place does not notify anyone. Use `updateNode`.
- **The worker needs a bundler or a server.** It loads its own file, so a content security policy must allow `worker-src 'self'`.

## Links

[Website](https://graph.js.org) · [Report a bug](https://github.com/coreify/graph/issues) · [MIT license](LICENSE)
